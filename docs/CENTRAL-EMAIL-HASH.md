> **Superseded in 1.60.0 — kept for the record.** `src/lib/central-sync.mjs` was deleted: the browser no longer
> contacts the platform, verifies its answer, or holds a pepper. Read anything below about the client-side path as
> history. The live design is `docs/LICENSE-AUTHORITY.md`; the only caller of the platform is
> `supabase/functions/license-sync`.

# The licence check stops sending the owner's address (SEC-16)

**Where this stands:** the client half is done and shipped. The Central half is a **file you can
run**, written against the *actual* Central schema — `rajeshlande/myClinicLicenseAuthority` v4 at
`da36c7b`, vendored byte-for-byte at `supabase/central/vendor/` — with a rollback beside it and
**51 checks** that apply both to PostgreSQL in WASM (`npm run qa:central`). It is still **not
applied**: Central is a different project and its keys are not here. Applying it is one `psql`
command (§3.1), and until then the app works exactly as it did — it detects an older Central from
Central's own error and falls back once (§4).

---

## 1. What was wrong

Every open tab posts to the Central project every thirty minutes:

```
POST https://<central>/rest/v1/rpc/sync_clinic_subscription
{ p_email: "owner@clinic.example", p_origin: "https://clinic.example.github.io", p_device_id: "…" }
```

The origin and the device id are facts about a *deployment*; the email is a fact about a *person*.
It is the owner's staff address, it lands in a table on a second Supabase project, and it stays
there after the clinic stops paying. Task 11 disclosed that honestly (notice, `docs/DPDP.md` §9,
DPA note); disclosure is not the same as not needing it.

The address is only ever used as a **lookup key**: Central finds the row pinned to this owner and
answers with the plan. A digest is sufficient for that, and a digest is what the client now sends.

## 2. What the client sends now

| | Before | After |
|---|---|---|
| field | `p_email` | `p_email_hash` |
| value | `owner@clinic.example` | `sha256("myclinic:central:email:v1␟" + "owner@clinic.example")` |
| wire | the address | 64 hex characters |

Three details that are load-bearing:

- **Normalisation is part of the contract.** The digest is over `trim()` + `lowercase()` — the
  same `normalizeEmail()` the address path already used, so "Owner@Clinic.Example " and
  "owner@clinic.example" are one identity. If the two sides normalise differently, a licence that
  exists reads as *missing*, which is the worst failure this feature can have. The SQL equivalent
  is in §3 and it is not negotiable.
- **Domain separation.** The digest is not a bare `sha256(email)`; the prefix stops a digest
  computed by some *other* system for the same address from matching here. The separator is
  **U+241F** (`␟`, `chr(9247)` in SQL), not NUL: PostgreSQL refuses `chr(0)` outright
  (`null character not permitted`, SQLSTATE 54000), so a NUL separator could never be
  reproduced on the Central side at all. That was found by executing the SQL, not by reading it.
- **`btrim(x)` is not enough.** Postgres' one-argument `btrim` strips **spaces only**;
  JavaScript's `trim()` strips tabs and newlines too — so an address pasted with a trailing
  newline hashed differently on the two sides. Both sides now trim one explicit ASCII set,
  `E' \t\r\n\f\v'` / `/^[ \t\r\n\f\v]+|…$/`, and `central-email-hash.test.mjs` pins it.
- **Never both.** The request that carries the digest does not also carry the address "just in
  case". `tests/central-email-hash.test.mjs` asserts that, including in the headers.

## 3. The Central project's half

The authority repository is not this one, so the migration was written against its published schema
rather than against a guess. `supabase/central/vendor/myClinicLicenseAuthority-schema-v4.sql` is
`supabase/schema.sql` from that repository at `@da36c7b` (2026-11-11), copied byte-for-byte and
pinned by sha256 in `vendor/SOURCE.md`, and `npm run qa:central` applies **it** — every table,
trigger, RLS policy, the rate limiter, the refusal audit and the real 570-line RPC — then the
migration on top.

### 3.1 Apply it

```bash
psql "$CENTRAL_DATABASE_URL" -v ON_ERROR_STOP=1 \
  -f supabase/central/2026-12-02-owner-email-hash.sql
```

Or paste the file into Central → SQL Editor and run it whole. It is one transaction, and it is
idempotent: a second run changes nothing. Then paste **`supabase/central/verify-applied.sql`** — it
returns one row per check with a `pass` column, and every row must be `true`. That file is
read-only, and the suite runs it too, so it cannot drift into printing green over a migration that
did not take.

### 3.2 What it changes — and what it refuses to touch

`sync_clinic_subscription` in that repository is ~570 lines: dual email/URL routing, TOFU origin
locking, a per-IP SHA-256 rate limiter, deterministic seat fingerprints, near-miss refusal
attribution and tier mapping. **None of it is copied here and none of it is edited.**

| Step | What | Why this shape |
|---|---|---|
| `owner_email_hash(text)` | one immutable SQL function holding the digest expression | so the client's prefix and the database's cannot drift by a character |
| `customer_email_hash` | nullable column + `^[a-f0-9]{64}$` check + partial index | next to the address it is derived from; a URL-only subscription has neither |
| `trg_subscriptions_email_hash` | `before insert or update of customer_email` | `create_subscription_with_license()` writes the address directly; without the trigger a subscription created tomorrow would have no digest and its clinic would be told *no subscription* |
| backfill | row-scoped, `where … is distinct from owner_email_hash(…)` | repairs a disagreement rather than carrying it, and re-runs to nothing |
| **rename** | `sync_clinic_subscription` → `sync_clinic_subscription_legacy`, body untouched | a copy of that function would drift on Central's next release, and a stale licence check fails in the worst direction |
| **resolver** | new `sync_clinic_subscription(p_email_hash, p_origin, p_device_id, p_email)`, all defaulted | turns the digest back into the address Central already holds, then calls the legacy function with it — so every behaviour is *inherited* |
| grants | `anon` reaches the resolver only | the public surface stays exactly one function |

The proof that Central's logic is untouched is not a promise: `qa:central` records
`md5(prosrc)` of the function before the migration and compares it after.

**What that adds up to, as schema objects.** Five new objects, one rename, one index, one
constraint, and no loss of anything:

| Added | `public.owner_email_hash(text)` · `public.subscriptions.customer_email_hash` (nullable) ·
`subscriptions_customer_email_hash_valid` check · `trg_subscriptions_email_hash` (and its trigger
function `touch_customer_email_hash()`) · `idx_subscriptions_customer_email_hash` (partial) ·
`public.sync_clinic_subscription(p_email_hash, p_origin, p_device_id, p_email)` |
|---|---|
| **Renamed** | `public.sync_clinic_subscription(text, text, text)` → `…_legacy` — the body is not touched |
| **Data written** | `customer_email_hash` only. No existing column is updated, no row is deleted |
| **Left alone** | `subscriptions.customer_email` and every other column, `licenses`, `activated_machines`, `sync_attempts`, `sync_rate_limits`, every RLS policy, every other function |
| **`app_meta.schema_version`** | **Unchanged — stays 4.** This is deliberately not a Central schema version: bumping it would make every newer client expect a different contract, and `schema_migrations` would claim a release the authority repository does not have |

**One consequence worth knowing before you apply it.** Central's `schema.sql` says *"run it whole,
any time"* and re-creates the three-argument `sync_clinic_subscription`. So after any future
`schema.sql` reload there are briefly **two** functions under one name, and a three-argument call
becomes ambiguous — PostgREST answers 300 and every deployed client stops resolving. The migration
handles that: its rename step digests both bodies, and if the re-created function is identical to
the preserved copy it drops the duplicate (the only `drop function` in the file); if the bodies
differ it stops and says so rather than choosing. **So the rule is: re-run this migration after any
`schema.sql` reload.** Three checks in `qa:central` do exactly that sequence.

### 3.3 What it refuses to do

| Guard | Why it exists |
|---|---|
| `owner_email_hash() returned null for a non-empty address` | pgcrypto is not reachable from `public`/`extensions`. Fail here, not inside a backfill. |
| `% address(es) appear twice in public.subscriptions with the same origin` | two rows sharing an address *and* a pinned origin means Central's own `order by … limit 1` decides which licence a clinic gets. That ambiguity predates this change; hashing makes it invisible to the operator. Merge them first. |
| `backfill left % row(s) whose digest does not match the address` | the two sides' expressions have diverged — the failure this whole change exists to prevent. |

### 3.4 The retention step is a decision, not a script

Once every deployed client sends a digest, the stored addresses can go:

```sql
-- Only after the last deployment on a build that sends p_email_hash.
update public.subscriptions set customer_email = null where customer_email_hash is not null;
```

`customer_email` already allows null — a URL-only subscription is a supported shape — so this is
possible, not merely tidy. It is still a **data-retention decision** for whoever runs Central: it is
irreversible here, it does not reach backups or point-in-time recovery, and any client still sending
`p_email` would stop resolving. It stays in a comment in the migration, with its reasoning.

### 3.5 What the resolver costs, stated plainly

- **One indexed lookup** before the function it wraps. If the digest matches no row, the call is
  delegated with no address at all, so Central answers `SUBSCRIPTION_NOT_FOUND` exactly as it does
  for an unknown address — but the audit row for that specific refusal carries the origin and not a
  masked-email hint, because the address was never in the request. Every other refusal path
  (paused, expired, inactive, seat limit, rate limit, origin mismatch) resolves the address first and
  audits exactly as before.
- **Two subscriptions on one address**: the resolver prefers the row pinned to the origin the
  deployment claims, which is the row that answered before hashing. If two rows share both the
  address and the origin, the migration refuses to run (§3.3) rather than pick one.

### 3.6 What was verified, and how

`npm run qa:central` — **51 checks**, each one an assertion against the real schema:

- Central's schema v4 applies from blank (schema version 4), then the migration, then the migration
  again with no change;
- the original RPC still exists with a **byte-identical body** (`md5(prosrc)`), and exactly one
  public function answers to the old name;
- the backfilled digest equals the hex `src/lib/central-sync.mjs` computes in the browser, and the
  SQL function, executed, agrees for four spellings of one address (spaces, tab, newline);
- a subscription created *after* the migration is born with a digest, and changing an address
  re-derives it — both by the trigger;
- hash and address return the same plan, tier, plan mapping, expiry, grace window and seat cap;
- **every routing shape still works**: dual email+URL, email-only, URL-only (no address sent at
  all), and a wrong origin still failing the dual pin;
- **every refusal still fires**: deactivated licence → `SUBSCRIPTION_PAUSED`, suspended →
  `SUBSCRIPTION_INACTIVE`, past expiry → `SUBSCRIPTION_EXPIRED`, second device over the cap →
  `SEAT_LIMIT_REACHED`, unknown digest → `SUBSCRIPTION_NOT_FOUND`, no identity →
  `MISSING_IDENTITY`, health probe → `sync_ready` at schema 4;
- refusals are still written to `sync_attempts`, with digests;
- the resolver is four defaulted arguments, `security definer`, `search_path = public, extensions`;
  `anon` may execute it, `anon` may **not** execute the legacy function under any name, and `anon`
  still cannot read `subscriptions`;
- both guards fire, the backfill repairs a drifted digest, and the rollback restores the
  three-argument function byte-for-byte while keeping the digests;
- **one address on two subscriptions** (different origins): each deployment keeps the licence and
  the seat cap of the row pinned to the origin it claims;
- and **re-running Central's own `schema.sql` after the migration** leaves two functions under one
  name, which the migration then resolves — after which both an old and a new client still
  resolve.

Two things that only came out of testing against the real schema, both now covered:
`subscriptions_customer_email_valid` already refuses padded addresses at write time (so the stored
side was never the messy one — the *incoming* value is), and a cloud origin fingerprints its seat as
`web:<origin>`, so a seat-limit test has to use a local origin to see two distinct machines.

What it **cannot** check is the live project: how PostgREST resolves a three-argument call against
four defaulted parameters. `npm run qa:central -- --against-project` does that over HTTPS against
the real endpoint — it needs `CENTRAL_URL`, `CENTRAL_ANON_KEY`, `OWNER_EMAIL` and `OWNER_ORIGIN`,
prints none of them, and is one of the five live checks in `docs/LIVE-VERIFICATION.md`.

## 4. Rollout order — and why the app can go first

The client **detects** an older Central instead of being configured for it:

1. It posts `{ p_email_hash, p_origin, p_device_id }`.
2. An older Central has no function with that signature, so PostgREST answers `404` with
   `PGRST202` in the body — a specific error, not a generic failure.
3. The client sees that code, retries **once** with `{ p_email, p_origin, p_device_id }`, records
   `identity: 'email'` on the result, and carries on. Any other failure — a real refusal, a plain
   404, a 5xx — does **not** trigger the retry, because spending the address on an unrelated error
   would be the failure this change exists to prevent.

So any order works:

| Order | What happens |
|---|---|
| App first (this repository) | Every request falls back to the address until Central moves. Correct, and no clinic notices. |
| Central first | New clients send digests; old clients send addresses and are hashed server-side by the same expression. No app needs to change. |
| Both together | The steady state: no address ever crosses the wire. |

## 5. Verifying it on the day

Local and CI first:

```bash
npm run qa:central                       # 51 checks, no database required beyond PGlite
npm run qa:central -- --against-project  # the same questions, over HTTPS against real Central
```

By hand, from a browser console on the deployed app after a sync (Settings → Subscription shows the
result), or with curl:

```bash
# U+241F is three bytes in UTF-8: E2 90 9F. Written as \xe2\x90\x9f rather than a literal so the
# shell cannot mangle it.
HASH=$(printf 'myclinic:central:email:v1\xe2\x90\x9fowner@clinic.example' | sha256sum | cut -d' ' -f1)

curl -sS -X POST "https://<central>/rest/v1/rpc/sync_clinic_subscription" \
  -H "apikey: <central anon key>" -H "content-type: application/json" \
  -d "{\"p_email_hash\":\"$HASH\",\"p_origin\":\"https://clinic.example.github.io\",\"p_device_id\":\"healthcheck\"}"
```

- **Both versions of the query return the same plan, tier and expiry.** That is the whole test: the
  digest is the same identity, not a new one.

**Normative check, already run.** The expression above was executed in a real PostgreSQL (19,
WASM) against four inputs — `' Owner@Clinic.Example '`, `'\tOWNER@Clinic.Example\n'`,
`'owner@clinic.example'`, `'  owner@clinic.example\r\n'` — and the bytes fed to `digest()` were
identical to the bytes the browser feeds `SHA-256` in every case. The two halves of this change
were compared rather than assumed; that comparison is what turned up both the NUL and the
`btrim` problems.
- `identity` on the sync result reads `hash`; if it reads `email` against a Central you have already
  migrated, the migration did not take (check the function signature, not the app).
- A wrong digest returns the same `SUBSCRIPTION_NOT_FOUND` an unknown address did. Nothing leaks
  about which addresses exist — that was already true, and it stays true.

## 6. What this does and does not buy

**It buys:** Central no longer holds addresses in a column a support engineer, a database dump, a
misconfigured export or a backup can read. Matching still works; the plan still arrives. A person
looking at a Central row sees a deployment and a digest, not a named human.

**It does not buy anonymity.** A SHA-256 of an email is *pseudonymisation*, and the honest limit is
this: the address space is small enough to enumerate, so whoever holds the digest **and** a list of
candidate addresses can confirm a match in milliseconds — and the origin already narrows it to one
deployment. What the digest removes is the *readable* copy and the *casual* leak; it does not
survive a determined party with a candidate list. Closing that gap needs a keyed digest (an HMAC
with a secret Central holds and the browser never does), which is a further change on both sides
and is **not** implemented here.

**Still true after this change:** the origin, the device id and the plan still identify a
deployment, and they still reach a second project. If a clinic must avoid the transfer entirely,
an offline licence file is the alternative; it is not implemented.

## 7. What is in this repository, and what is not

| In this repository (done) | On the Central project (yours) |
|---|---|
| `emailLookupHash()` / `hashEmailInput()` — one normalisation, one digest, pinned against SQL | the migration in §3 |
| the client posts the digest, never the address, and never both | the backfill of existing rows |
| detection of an older Central (`PGRST202`), one retry, `identity` on the result | the drop of `p_email` once every deployment has moved |
| `tests/central-email-hash.test.mjs` — 7 tests, including "no address on the wire" and "no retry on a real refusal" | the DPA and the retention note for the digests that remain |
| `centralIdentityLabel()` for the subscription card | — |
