# The vendored Central schema

`myClinicLicenseAuthority-schema-v4.sql` is **not** a model and **not** written by this repository.
It is `supabase/schema.sql` from

    https://github.com/rajeshlande/myClinicLicenseAuthority
    commit da36c7be4938acee46a6ff63ec81ac5ee63d0af2   (main, 2026-11-11)
    schema v4 · app v3.1.0

copied byte-for-byte, so that `npm run qa:central` can apply **the real thing** to PostgreSQL in
WASM and prove the migration against it. It is applied to a throwaway in-memory database only; it
is never run against a live project by anything in this repository.

| | |
|---|---|
| sha256 | `a3395c0889c068109b0f6a7d40cf6c7a460e1414e4866fdf8d60dc255b9c01b9` |
| lines | 1720 |
| licence | same author, same MIT terms as the authority repository |

## Why a copy, and not a fetch

A test that downloads its fixture is a test that fails in CI, and a test that silently skips is
worse. A copy also makes drift **visible**: `tests/central-migration.test.mjs` pins the sha256
above and the schema version, so when the authority moves to v5 this file stops matching and
somebody has to refresh it on purpose — which is exactly the moment to re-read the migration
against the new `sync_clinic_subscription`.

## Refreshing it

```bash
curl -sSLo supabase/central/vendor/myClinicLicenseAuthority-schema-v4.sql \
  https://raw.githubusercontent.com/rajeshlande/myClinicLicenseAuthority/main/supabase/schema.sql
sha256sum supabase/central/vendor/myClinicLicenseAuthority-schema-v4.sql
npm run qa:central          # the migration must still apply, and the function body stay untouched
```

Then update the sha256 and the commit above, and rename the file if the schema version moved.
If `qa:central` fails after a refresh, read the failure: it is telling you that Central's RPC
changed shape, and the resolver in `../2026-12-02-owner-email-hash.sql` needs the same attention.

## What is stubbed when it runs

Two roles and one function, because PGlite is bare PostgreSQL and Supabase is not:

```sql
create role anon nologin;
create role authenticated nologin;
create schema auth;
create function auth.jwt() returns jsonb ...   -- reads request.jwt.claims, as Supabase's does
```

Nothing else. The tables, indexes, triggers, RLS, grants, rate limiter, audit and the 570-line
`sync_clinic_subscription` are the real ones.
