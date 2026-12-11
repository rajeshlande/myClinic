# One licence authority — and it is not the browser

**Status:** schema **41** · app **1.59.0**. The database half is shipped and verified; the client half is the
checklist in §5 and is *not* done yet, on purpose (see §6).

> **The rule this document exists to state.** The licence is what decides whether a clinic may write a patient
> record. A number that decides that must live in one place, be written by a function that authorises, and be
> impossible for a browser to mint. Anything else is a second authority, and a second authority is a bug waiting
> for a disagreement.

---

## 1. The architecture

```
                        ┌──────────────────────────────────────────────────────────┐
                        │  CENTRAL (a different Supabase project, or any HTTPS API)│
                        │  knows the contracts, the money and the payment receipts │
                        │  signs every answer:  HMAC-SHA256(secret, ts.nonce.body) │
                        └───────────────▲──────────────────────────┬───────────────┘
                                        │  question: clinic + nonce │  answer: signed verdict
                                        │  (no secret in the URL)   │  (+ receipt, if money moved)
                                        │                           │
   ┌────────────────────────────────────┴───────────────────────────▼───────────────┐
   │  EDGE FUNCTION  license-sync        secrets live ONLY here (Supabase Secrets)   │
   │  deployments/license-sync/index.ts                                             │
   │                                                                                │
   │   path 1  cron  — x-license-cron: <secret>  → license_sync_due() → every clinic │
   │   path 2  app   — Authorization: Bearer <user JWT> → clinic DERIVED from staff  │
   │                                                                                │
   │   verifies: signature (constant time) · ±5 min window · nonce we sent           │
   │   spends:   record_authority_answer()  ← replay becomes a primary-key conflict  │
   └───────────────┬────────────────────────────────────────────────────────────────┘
                   │  service_role only — the browser cannot call either door
                   ▼
   ┌────────────────────────────────────────────────────────────────────────────────┐
   │  POSTGRES  (the clinic's own project)                                          │
   │                                                                                │
   │   apply_authority_license()   verdict door   DOWNWARD ONLY                     │
   │   apply_keyless_grant()       grant  door    ONE receipt, one use, 30 minutes  │
   │                                                                                │
   │              ┌───────────────────────── BEFORE UPDATE ──────────────────────┐  │
   │              │ license_transition_guard()  names the writer and judges it    │  │
   │              │   authority → may only lower, may stamp its own bookkeeping   │  │
   │              │   grant     → may raise, only against an unconsumed receipt   │  │
   │              │   clinic    → a signed-in owner through an RPC; refused bound │  │
   │              │   admin     → SQL editor / migration / service role, audited  │  │
   │              └───────────────────────────────────────────────────────────────┘  │
   │                                                                                │
   │   clinic_subscriptions   ← THE authority. Every reader and every function reads │
   │     insert/update/delete REVOKED from anon + authenticated                      │
   │     staff may still SELECT (the banner is drawn from it)                        │
   │                                                                                │
   │   clinic_can_write() · license_state() · plan_seat_limit()   signatures intact  │
   └───────────────▲────────────────────────────────────────────────────────────────┘
                   │  SELECT (RLS: is_clinic_staff) + one RPC: request_license_refresh()
                   │  the app never fetches Central, never holds a key, never verifies anything
   ┌───────────────┴────────────────────────────────────────────────────────────────┐
   │  BROWSER                                                                        │
   │   reads:  status · plan · days_left · ends_at · authority.synced_at             │
   │   writes: nothing. "Check now" inserts a queue row, at most once a minute.      │
   └────────────────────────────────────────────────────────────────────────────────┘
```

**Fail-open, stated as a rule.** If Central is unreachable, the Edge Function writes nothing and the row stands.
The clinic keeps writing on the licence it last confirmed, and the screen says *"last confirmed 3 h ago"*. What
the row says is what the database enforces; the network is never consulted at the moment of a write.

**What was wrong before §41.** Three things, in order of how much they cost:

1. `authenticated` could write `clinic_subscriptions` **directly** — the `clinic_subscriptions_owner_write`
   policy was live and the grant had never been revoked. The owner RPCs were the polite path, not the only one.
2. A verdict through the authority door could raise a licence as freely as lower it, and a captured one could be
   replayed after a renewal — a paying clinic put into read-only by a stale payload.
3. The newer keyless path put a seal **and its pepper** in the bundle so the browser could verify a licence it
   had fetched itself. A pepper in a bundle is not a secret; it stops a DevTools edit and nothing else. Worse, it
   gave the app a second opinion that could disagree with the database — which is how a banner says "renews soon"
   while every write is refused.

---

## 2. The migration

One block, `supabase/schema.sql` §41, guarded by `app_schema_version()` and re-runnable. It is additive: nothing
is dropped except one policy, and no existing function loses a parameter.

```
             table                    purpose
────────────────────────────────────────────────────────────────────────────────────
authority_grants         one row per receipt: single use, 30-minute window, unique nonce
authority_reports        one row per signed answer: the replay guard and the ordering gate
license_refresh_requests "check now" as a row; served by the Edge Function, one a minute
```

Order of application (all inside `do $migration41$ … end`):

1. the three tables above, with RLS: staff may read them, nobody may write them from a browser;
2. `license_rank(text)` and `plan_weight(text)` — the two comparisons the guard needs, so "downward" and "bigger
   plan" are arithmetic rather than opinion;
3. `license_transition_guard()` — the `BEFORE UPDATE` trigger that names the writer and judges it;
4. `revoke insert, update, delete on public.clinic_subscriptions from anon, authenticated` and
   `drop policy clinic_subscriptions_owner_write`, keeping `clinic_subscriptions_read`;
5. `apply_authority_license()` — the §18 door, re-emitted with one added line: it declares
   `myclinic.license_writer = 'authority'`, because `auth.uid()` survives a service-role call and cannot tell the
   platform from the tenant;
6. `record_authority_answer()` — spends the nonce, refuses an answer signed before the last one applied, refuses
   anything outside a ten-minute window;
7. `apply_keyless_grant()` — the only upward door: `service_role` only, writes its own single-use receipt;
8. `request_license_refresh()`, `license_sync_due()`, `mark_license_refresh_served()` — the client's door, the
   cron's list, and the bookkeeping;
9. `license_state()` — same signature, same keys, plus `sync_requested_at` (the `authority` block is unchanged);
10. grants: the three doors to `service_role` only; `request_license_refresh` to `authenticated`.

Verify after the paste:

```sql
select schema_version from public.app_meta;                        -- 41
select prosrc ~ 'license_writer' from pg_proc where proname = 'apply_authority_license';  -- t
select has_table_privilege('authenticated', 'public.clinic_subscriptions', 'UPDATE');     -- false
```

## 3. What the guard actually enforces

| writer | may lower | may raise | may stamp `authority_synced_at` | may bind / rebind |
|---|---|---|---|---|
| `authority` (verdict door) | yes | **no** — *"a licence can only be lowered here — raise it with a payment receipt"* | yes | may bind once; never rebind |
| `grant` (receipt door) | yes | yes, **once per receipt**, within 30 minutes | yes | no |
| `clinic` (a signed-in owner via an RPC) | yes | yes, if no authority is bound | no | no |
| `admin` (SQL editor, migration, service role) | yes | yes | yes | yes, audited |
| `anon` / `authenticated` directly | **no grant at all** | — | — | — |

Every change by `authority`, `grant` or `admin` writes a row into `license_events` with the before and after, so
"why is my plan this" has an answer that is not a guess.

## 4. The sync function

`supabase/functions/license-sync/index.ts`. Deploy with `--no-verify-jwt` (the JWT is checked *inside*, because
the cron path has none) and set:

| secret | what it is |
|---|---|
| `CENTRAL_LICENSE_URL` | the Central API base, no trailing slash |
| `CENTRAL_HMAC_SECRET` | the shared secret Central signs with — **the only place it exists** |
| `LICENSE_SYNC_CRON_SECRET` | a long random string; the cron sends it as `x-license-cron` |

Cron every 15 minutes:

```
POST https://<ref>.supabase.co/functions/v1/license-sync
x-license-cron: <LICENSE_SYNC_CRON_SECRET>
```

The "Check now" button calls the same URL with the user's bearer token and no body; the function resolves the
caller and **the clinic they own** from `staff`, so a client cannot ask about a clinic it does not own and
cannot see the answer.

Central must sign `${x-central-timestamp}.${nonce}.${rawBody}` — where `nonce` is the one **we** sent in the
request — with HMAC-SHA256 and return it in `x-central-signature: hmac-sha256=<hex>`. The function checks, in
this order, and stops at the first failure:

1. `|now − timestamp| ≤ 300 s` → `answer-outside-window`
2. signature matches, compared in constant time → `bad-signature`
3. `body.nonce` is the nonce we sent → `answer-for-another-request`
4. `record_authority_answer()` accepts the nonce and the signing time → `stale-answer`
5. the verdict door applies it → `applied`
6. if the verdict would raise the licence: a `receipt` in the signed body → `applied-with-receipt`; otherwise
   `upgrade-without-receipt`, and the licence is left exactly as it was.

An outcome is a word, never a payload. That is the whole reason the pepper can leave the bundle.

## 5. Frontend cleanup checklist — **done in 1.60.0**


Nothing in this list was required for the database to be safe — §41 already refused every browser write. It was
required for the **bundle** to stop carrying a second authority, and 1.60.0 did it: `central-sync.mjs` is deleted
(1,129 lines, including `CENTRAL_SEAL_PEPPER`), the card reads the licence row, a check is one RPC, and the build
fails in CI if the string `pepper` ever appears in `dist/assets` again.

- [x] **Delete `src/lib/central-sync.mjs`** (with `CENTRAL_SEAL_PEPPER`, `sealLease`, `openLease`,
      `probeCentralReadiness`, `centralSubscriptionRow`, `CENTRAL_CACHE_PREFIX`) — 700 lines whose only purpose
      was verifying an answer the browser should never have received.
- [x] **`src/lib/licensing-adapter.js`**: `resolveLicense()` loses its `central` branch and returns
      `licenseState(subscription, now)` unconditionally. Keep `CENTRAL_UNAVAILABLE_SUBSCRIPTION` only if a screen
      still needs a placeholder; otherwise delete it.
- [x] **`src/lib/store.jsx`**: remove `centralSubscription`, `centralState`, `centralEnabled`, `centralProbe`,
      the `CENTRAL_SYNC_INTERVAL_MS` effect, `applyLicense`'s `assertPlanIsLocal(centralEnabled)` and the
      `centralIdentity()` helper. `serverCanWrite` (already a plain read of the row) stays — it is the only
      opinion the app needs.
- [x] **"Check now"** becomes one RPC, no fetch:
      `await supabase.rpc('request_license_refresh', { p_clinic: clinic.id })`, then show
      *"a check is queued — the answer will appear on this screen"* from `license_state().sync_requested_at`.
- [x] **The card** shows `authority.synced_at` as *"last confirmed …"* instead of Central's cached `syncedAt`,
      and never says "offline grace" — the grace is the database's seven days, not a lease.
- [x] **`src/pages/Subscription.jsx`**: drop `centrallyManaged` from the client's own Central state; read
      `license.authority.bound` (already published) instead.
- [x] **`src/components/CentralDiagnostics.jsx`**: delete, or reduce to a read of
      `license_state().authority` — it must not be able to call Central.
- [x] **Workflows**: remove `VITE_CENTRAL_SUPABASE_URL` / `VITE_CENTRAL_SUPABASE_ANON_KEY` from
      `.github/workflows/ci.yml` and `pages.yml`, and the half-configured warning with them. Add
      `supabase functions deploy license-sync` to the deploy job instead.
- [x] **`.env.example` / `AGENTS.md` / `docs/SUBSCRIPTION.md`**: the client no longer reads either variable; the
      Edge Function reads `CENTRAL_LICENSE_URL` and `CENTRAL_HMAC_SECRET` from Supabase Secrets.
- [x] **Tests to delete or rewrite**: `tests/central-sync.test.mjs`, the Central half of
      `tests/licensing-adapter.test.mjs`, `tests/central-migration.test.mjs` (that one is about the central
      *project's* own schema — keep it if you keep that repo, move it out of this bundle if not).
- [x] **`src/lib/csp.mjs`**: `connect-src` no longer needs the Central origin.
- [x] **After the deletion**, `grep -r "central" src/` should return nothing but comments, and
      `npm run build` should show a bundle with no `pepper` string in it:
      `grep -c pepper dist/assets/*.js` → `0`.

## 6. What is deliberately not done yet

The Edge Function and the schema are shipped; the client still contains its old Central path. The order matters:
the database refuses a browser write **now**, so the old path can only ever *disagree* with the row — it can no
longer widen a licence. Deleting 700 lines from the bundle plus the store surface is its own slice with its own
gates, and doing it in the same commit as the migration would make a red gate ambiguous about which half broke.

The one thing to watch until it lands: a clinic running an old build will still *show* Central's verdict while
the database enforces the row's. If they disagree, the row wins and the screen is the defect.
