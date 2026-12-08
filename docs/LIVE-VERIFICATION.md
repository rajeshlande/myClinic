# The five things a local build cannot prove — and how to close each one

`FINAL-VERIFICATION.md` §4 lists five claims this repository's test suite does **not** establish.
That is not a gap in effort; it is a gap in environment: each one needs either a real Supabase
project or a host other than GitHub Pages.

This page is the runbook for closing them. It is written so that the person who does it — you, on
a laptop with the keys — does not have to rediscover what "proven" means for each item.

`scripts/qa/live-probe.mjs` runs four of the five. A check with no credentials reports
**skipped**, never passed: the whole reason these items are listed is that a green local suite was
once read as if it covered them.

```bash
SUPABASE_URL=https://<clinic-ref>.supabase.co \
SUPABASE_ANON_KEY=<anon key> \
TEST_EMAIL=qa@clinic.example TEST_PASSWORD=<password> \
APP_URL=https://clinic.example.github.io \
node scripts/qa/live-probe.mjs
```

Nothing it prints contains a token, a password or the owner's address.

---

## Before you start

| | Why |
|---|---|
| A **scratch** Supabase project, not the clinic's | The MFA check enrols and deletes a factor; the sign-out check ends a session. Both are harmless, neither belongs in a live clinic. |
| `supabase/schema.sql` applied to it | `npm run qa:central`-style proof of the schema is `scripts/qa/schema-pglite.mjs`; a real project proves the parts PGlite approximates. |
| Authentication → Providers → **MFA (TOTP) enabled** | Otherwise the enrolment call answers 422 and the check fails for the wrong reason. |
| One confirmed test user | `TEST_EMAIL` / `TEST_PASSWORD` above. Create it in Authentication → Users, "Auto confirm". |
| A build deployed to a host | `APP_URL` for the platform check. |

---

## 1. A real second factor (SEC-07)

**What is already proven locally:** the policy (17 tests), the wall rendering with no factor, the
shell wiring. **What is not:** that a code is accepted by a real project and that the session
becomes `aal2`.

```bash
SUPABASE_URL=… SUPABASE_ANON_KEY=… TEST_EMAIL=… TEST_PASSWORD=… node scripts/qa/live-probe.mjs
```

The probe enrols a TOTP factor, generates the code itself (RFC 6238, `totp()` in
`scripts/qa/live-probe.mjs`, pinned against the RFC's test vectors in `tests/live-probe.test.mjs`),
verifies it, and reads the `aal` claim out of the returned access token. Then it deletes the
factor, because an unverified factor is not a second factor.

| Result to record | Meaning |
|---|---|
| `aal=aal2` | The factor is real: enrolment, challenge and verification all work against a live project. |
| `aal=aal1` with a 200 | The code was accepted but did not lift the level — check that the project has TOTP enabled and that the user has no *other* verified factor. |
| a 4xx on verify | The code or the clock is wrong. The probe uses the device clock; a machine more than 30 s out will fail. |

## 2. The Supabase half of sign-out (SEC-05b)

**Already proven:** the device half — sign-out refuses while work is pending, then shreds the
snapshot, the queue and the key. **Not proven:** that the *server* ended the session.

The probe signs in, calls `POST /auth/v1/logout`, then tries to spend the **refresh token**. A
refresh that still works means the session was never ended and "sign out" only cleared a device.

| Result | Meaning |
|---|---|
| `refresh refused (400)` | Correct. Nothing on the server honours that session any more. |
| `THE REFRESH TOKEN STILL WORKS` | A real finding: sign-out is local-only against this project. |

## 3. The live-mode boot path (SEC-05)

**Already proven:** the crypto, with real WebCrypto and real IndexedDB — sealed, unsealed, and the
plaintext gone from storage after a lock. **Not proven:** that path *with a session*, after a
reload, against a real project.

This one is a manual checklist on purpose. A headless browser signing into a clinic account is a
worse idea than two minutes of looking:

1. Sign in at the deployed app; open two patient records so the snapshot is written.
2. Reload. DevTools → Application → Session Storage: the snapshot must be ciphertext, not names.
3. Reload again with Network → **Offline**: the shell boots from the service worker and the board
   renders from the sealed snapshot.
4. Lock the screen, unlock with the passphrase: the queue unseals and the pending badge matches.
5. Sign out: the snapshot and the queue are gone from storage; the next boot asks for sign-in.
6. Record the build id from Settings → About next to each line.

## 4. The Central licence check against the real project (SEC-16)

The migration itself is a file, and **43 checks** execute it (`npm run qa:central`) against
Central's *real* published schema — `rajeshlande/myClinicLicenseAuthority` v4 at `@da36c7b`,
vendored byte-for-byte, including the actual 570-line `sync_clinic_subscription` (which the
migration renames rather than copies, and the suite proves unchanged by `md5(prosrc)`). So the
routing, the refusal codes, the seat fingerprints and the audit are all real.

What a local PostgreSQL still cannot answer is PostgREST's own argument resolution: whether a call
carrying `p_email_hash` resolves to the four-argument resolver over HTTPS rather than answering
`PGRST202`. That is what this check measures.

```bash
CENTRAL_URL=https://<central-ref>.supabase.co CENTRAL_ANON_KEY=<anon key> \
OWNER_EMAIL=<the address the live row is pinned to> OWNER_ORIGIN=<its origin> \
npm run qa:central -- --against-project
```

| Result | Meaning |
|---|---|
| `the endpoint answers the digest call without PGRST202` | The migration took: the function accepts `p_email_hash`. |
| `the old address-shaped call still resolves` | Old clients are still served — the deploy order stays free. |
| `the migrated Central reports the digest as the identifying fact` (`match_mode=hash`) | The row was matched on the digest, not hashed-then-matched by accident. |

## 5. Platform behaviour

Two assumptions the repository cannot test, because they belong to other people's servers:

| Assumption | What the probe reports |
|---|---|
| GitHub Pages **ignores `public/_headers`**, so `frame-ancestors` and HSTS must come from a header-aware host — the meta tag carries the CSP only | `CSP ABSENT` on Pages is the expected observation, not a failure. If you deploy behind Cloudflare or Netlify, the same check should say **present**. |
| PostgREST resolves an RPC by name for the `anon` role | `POST /rest/v1/rpc/app_schema_version` answers with the schema number. A `PGRST202` here would mean the function is missing or its argument set does not match. |

---

## Recording the outcome

Fill this in and copy the row into `FINAL-VERIFICATION.md` §4 — with a date and a build id, so
the claim is attributable:

| # | Check | Date | Build | Result | Evidence |
|---|---|---|---|---|---|
| 1 | Second factor | | | | |
| 2 | Server-side sign-out | | | | |
| 3 | Live-mode boot | | | | |
| 4 | Central digest match | | | | |
| 5 | Host headers / RPC resolution | | | | |

Until a row has a date, `FINAL-VERIFICATION.md` keeps saying these five are unproven. That is the
honest state, and it is better than a tick nobody can trace.
