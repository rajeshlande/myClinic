> **Superseded in 1.60.0 — kept for the record.** `src/lib/central-sync.mjs` was deleted: the browser no longer
> contacts the platform, verifies its answer, or holds a pepper. Read anything below about the client-side path as
> history. The live design is `docs/LICENSE-AUTHORITY.md`; the only caller of the platform is
> `supabase/functions/license-sync`.

# The licence loop does not close — and that is why writes were refused with 2 days left

**Symptom.** Central says the plan is live with days left on it. The banner says so. Every write is
refused with *"this clinic licence is read-only"*.

**Cause.** There are two copies of the licence and only one of them is enforced.

| copy | who writes it | who reads it |
|---|---|---|
| Central (`subscriptions` in the vendor project) | the vendor, by hand or by invoice | the **browser**, through the keyless auto-sync → the banner |
| `public.clinic_subscriptions` in the clinic database | **nothing, any more** | `clinic_can_write()` → every write guard, including `upsert_patient()` |

The keyless Central path (`src/lib/central-sync.mjs`) fetches a *lease* — `{ allowed, tier, started_at,
expires_at, code }` — and stores it in **browser state**. It never writes the clinic database. The only
code that has ever written `clinic_subscriptions` from an authority is the Edge Function
`sync-clinic-license`, which belongs to the older RS256 design: it verifies a signed capability token
against `LICENSE_KEY` / `LICENSE_PUBLIC_KEY` and calls `apply_authority_license()` with `service_role`.
That function is still deployed or not — but the keyless design never gives it a token to verify, so the
loop ends in the browser.

Result: the database keeps the last verdict it was told, and it goes stale. A clinic that renewed
yesterday is locked out today, and the app blames the subscription.

## What closing the loop requires

Two things, and **no schema change** — `apply_authority_license()` already exists, already translates a
tier to a plan, already downgrades on expiry, and is already restricted to `service_role`:

```sql
apply_authority_license(
  p_clinic uuid, p_subscription_id text, p_tier text, p_fingerprint text,
  p_expires_at timestamptz, p_token_exp timestamptz, p_origin text default null
) returns jsonb
```

1. **A writer with `service_role`.** An Edge Function (`sync-clinic-license` extended, or a new
   `apply-central-lease`) that:
   - reads Central's lease for this clinic (the same request the browser makes — clinic identity plus
     origin, no secret of the clinic's own),
   - calls `apply_authority_license(this_clinic, lease.code, lease.tier, 'central:<origin>',
     lease.expires_at, now(), origin)` with the service key the platform injects,
   - returns what it applied.

   `p_fingerprint` is `not null` and length-checked; the keyless lease has no fingerprint, so the
   function must be called with a stable, non-secret stand-in (`central:<origin>`) rather than inventing
   one that looks like a device binding it is not.

2. **A trigger for it.** Either an owner-only button in **Settings → Plan & data** ("Check my plan
   against Central") — the button that once existed and was removed with the keys — or a Supabase cron
   schedule (`pg_cron` + `net.http_post`, or the platform's scheduled functions) running it daily. Both
   are safe: the function holds the service key, the browser never sees it, and a browser cannot forge a
   verdict because it cannot call `apply_authority_license()` at all.

## What must not be built

- **An owner-callable RPC that writes their own `clinic_subscriptions`.** It is one line of SQL, it would
  fix this in an afternoon, and it deletes the paywall: any clinic could grant itself a permanent chain
  plan by opening DevTools. `schema-tests.sql` already asserts that `apply_authority_license` is not
  executable by the tenant; keep it that way.
- **Trusting the lease in the browser.** The keyless lease is unsigned JSON from a project the clinic
  does not control. Believing it is fine for *display*; writing it into the enforcing table from the
  browser would make DevTools the licence authority.

## Until it is built

The database's copy has to be corrected deliberately, by someone with the database:

```sql
update public.clinic_subscriptions
   set status = 'active',
       plan = 'growth',                              -- must match Central's tier
       current_period_start = coalesce(current_period_start, now()),
       current_period_end = '<Central expiry date>',
       notes = trim(both ' ' from coalesce(notes,'') || ' | aligned with Central 2026-12-09')
 where clinic_id = (select id from public.clinics order by created_at limit 1)
returning status, plan, current_period_end, public.clinic_can_write(clinic_id) as can_write;
```

That is an operator action, recorded in `notes`, and it is exactly what a scheduled function would do
with a service key instead of a human.

## How to recognise it without reading code

1. Central (or the banner) shows a live plan with days left.
2. `select public.clinic_can_write('<clinic uuid>');` returns **false**.
3. `select status, current_period_end from public.clinic_subscriptions;` shows a lapsed or `read_only`
   row.

Three facts, one conclusion: the copy the database enforces is not the copy the screen shows.
