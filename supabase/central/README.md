# The Central project's half of the licence check

These files are for **the Central project** — the separate Supabase project
(`rajeshlande/myClinicLicenseAuthority`) that issues licences. Nothing here is applied
automatically by a clinic deployment, and nothing here is part of the clinic app's own database.

| File | What it is | Applied by |
|---|---|---|
| `2026-12-02-owner-email-hash.sql` | **The migration.** One transaction: a digest helper, a nullable `customer_email_hash` column with a trigger that keeps it true, a row-scoped backfill, a partial index, and a small **resolver** in front of Central's existing RPC. | whoever holds Central's keys |
| `2026-12-02-owner-email-hash.rollback.sql` | The reverse: the resolver is dropped and the original three-argument RPC is renamed back, byte for byte. It keeps the column and the digests. | the same person, if it must come out |
| `verify-applied.sql` | **Read-only.** Paste into the SQL Editor after the migration: one row per check, with a `pass` column that must be `true` on every line. The suite executes it too, so it cannot drift. | you, immediately after applying |
| `vendor/myClinicLicenseAuthority-schema-v4.sql` | Central's schema v4, vendored byte-for-byte from `@da36c7b`. The migration is **tested against this**, not against a model. See `vendor/SOURCE.md`. | nobody — it is a test fixture |

## How the migration avoids owning Central's function

`sync_clinic_subscription` in that repository is ~570 lines: dual email/URL routing, TOFU origin
locking, a per-IP SHA-256 rate limiter, seat fingerprints, a refusal audit, tier mapping. Copying it
here would drift the first time Central adds a branch, and a stale copy of a licence check fails in
the worst possible direction.

So the migration **renames it** to `sync_clinic_subscription_legacy` — body untouched — and puts a
resolver in front under the original name. The resolver turns a digest back into the address
Central already holds, then calls the legacy function with it. Every behaviour is inherited, not
reimplemented, and `npm run qa:central` proves the body is unchanged by comparing `md5(prosrc)`
before and after.

## Applying it

```bash
# The Central project — note the ref. This is not the clinic's database.
psql "$CENTRAL_DATABASE_URL" -v ON_ERROR_STOP=1 \
  -f supabase/central/2026-12-02-owner-email-hash.sql
```

Or paste the file into Central → SQL Editor and run it whole. It is idempotent, so a second run
changes nothing.

Then prove the live endpoint, from this repository:

```bash
CENTRAL_URL=https://<central-ref>.supabase.co \
CENTRAL_ANON_KEY=<anon key> \
OWNER_EMAIL=<the address the live subscription is pinned to> \
OWNER_ORIGIN=<its clinic URL> \
npm run qa:central -- --against-project
```

`--against-project` asks the same questions the local suite asks, over HTTPS against real
PostgREST: that a digest-shaped call no longer gets `PGRST202`, that the address-shaped call still
resolves, and that both return the same plan. That is the only way to prove the live function
resolution — everything else is already executed locally against the real schema.

## What the migration does not do

It does not delete the stored addresses, and it does not touch `sync_clinic_subscription`'s logic.
Nulling `customer_email` once every deployment sends a digest is a **retention decision** for
whoever runs Central, and it does not reach backups or point-in-time recovery — so it stays in a
comment in the migration, argued in `docs/CENTRAL-EMAIL-HASH.md` §3.4.
