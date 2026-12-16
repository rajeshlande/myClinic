# Security

This page records the security posture of myClinic: the audit that was run, what
it found, and what changed. It is written for whoever next touches the database
layer.

> Re-run the audit with the Cloudflare `security-audit` skill (vendored at
> `.claude/skills/security-audit/`) before shipping a schema change. The v1.1.0
> findings below are fixed in v1.2.0; the v1.19.1 run is recorded first, because
> it is the current state of the database.

## How to verify the fixes

```bash
# 1. apply supabase/schema.sql to a SCRATCH project, then:
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/schema-tests.sql
# → a clean run means every RLS and licensing assertion passed (it prints
#   ALL RLS CHECKS COMPLETED / ALL LICENSING CHECKS COMPLETED); all fixtures
#   are rolled back, so the scratch project is left exactly as it was

# 2. the client-side role matrix and sync engine:
npm test
```

## Audit report (v1.1.0)

**Target** `/home/user/myclinic` @ v1.1.0 working tree · **Profile** `quick` · **Policy** `sandboxed-source-and-local-only`

**Coverage**: 12 units in `coverage-ledger.json` — 8 covered, 3 blocked on hosted configuration, 1 not applicable. No prior run exists for this repository, so this is **partial coverage by construction**, not a clean bill of health.

**Execution**: no target code was executed. PostgreSQL/Supabase is unavailable in this sandbox, so the SQL candidates are source-traced and their reproduction steps are the exact statements an operator runs. `supabase/schema-tests.sql` is the runnable proof for the RLS findings once a scratch project exists.

## Summary

| # | Finding | Verdict | Severity |
|---|---|---|---|
| 1 | Any signed-in user can self-assign the owner role of an existing clinic via the staff table | confirmed | **critical** |
| 2 | Offline store persists the whole clinic (including PHI) to localStorage with no expiry, scope or wipe | confirmed | **high** |
| 3 | Role model is not enforced: front desk can delete patients, consultations and invoices | confirmed | **high** |
| 4 | issue_token() does not verify that the patient and doctor belong to the caller's clinic | confirmed | **medium** |
| 5 | Any authenticated user may create unlimited clinics and becomes their owner | confirmed | **medium** |
| 6 | Auth hardening (email confirmation, rate limits, MFA, session lifetime) is configured outside the repo | needs_validation | — |
| 7 | Patient data retention, PITR backups and staff access to backups are not defined in-repo | needs_validation | — |

The dominant issue is that **membership and role were client-asserted** rather than granted: one staff-policy gap chained into full cross-tenant access to patient and billing data. The other confirmed findings are consequences of the same design — roles enforced only in the UI, ids trusted inside SECURITY DEFINER functions, and a device cache that was neither scoped nor expired.

## Audit report (v1.19.1) — the full six-phase run

**Target** the whole repository · **Profile** full six phases (reconnaissance →
coverage-led hunting → candidate validation → structured output → independent
record verification → report) · **Policy** source-and-local-only: nothing was
executed as audit evidence, so every candidate that needed a running database was
filed as `needs_validation` with no severity.

**Coverage**: 14 units in the ledger — 12 covered, 2 blocked on hosted
configuration, 0 not applicable. **Verdicts**: 5 confirmed, 2 needs_validation,
6 rejected. Artifacts, including the per-agent artifacts and the two validators'
output, are kept outside the repository.

| # | Finding | Verdict | Severity | Fixed in |
|---|---|---|---|---|
| 1 | A phone number plus a slot returns somebody else's booking reference and appointment time | confirmed | **high** | schema 17 |
| 2 | The offline cache survives sign-out on a shared device | confirmed | **medium** | 1.19.1 |
| 3 | A tenant can write its own licence (`set_license_status`, `change_plan`, `renew_subscription`) | confirmed | **medium** | schema 17 |
| 4 | `next_token_no` / `next_invoice_number` answer for another clinic | confirmed | **low** | schema 17 |
| 5 | A write can name another clinic's `patient_id` | confirmed | **low** | schema 17 |
| 6 | No effective rate limit on the public booking RPCs | needs_validation | — | partial: per-phone caps added |
| 7 | `accept_invite` trusts an email that the invite flow has not verified | needs_validation | — | open |

### What changed

- **`public_book(text, uuid, date, time, text, text, text, uuid)`** — the eighth
  argument is the booking page's own random client id. The duplicate branch
  returns the reference only when the caller sends the same `p_client`; anyone
  else gets `booking:already`, with no time and no reference. The client maps any
  `:detail` suffix an un-migrated database still appends to the same neutral
  sentence, so the disclosure cannot reappear through an old project. A third
  booking per phone per day is refused next to the existing 40-per-hour cap.
- **`clearAllCache()` on sign-out, `purgeExpiredCache()` at boot** — the cache is
  per user and per clinic and expires after 24 hours, but until 1.19.1 it was only
  *ignored* when stale and only removed when that clinic was opened again. Theme
  and other non-clinical keys are untouched.
- **Licensing** — `set_license_status` is `service_role` only; `change_plan` moves
  plan and interval and leaves the status alone; `renew_subscription(clinic,
  reference, months)` requires a collection reference of ≥ 4 characters, caps a
  self-renewal at 12 months and logs a `renew` event; `start_trial` refuses a
  second trial. The new `license_events` table is owner-readable and
  service-role-writable, so a clinic can see what it claimed but cannot write it.
- **Counters** — `next_token_no` and `next_invoice_number` raise `not a member of
  this clinic` rather than answering.
- **Write policies** — `appointments`, `consultations` and `invoices` require a
  same-clinic `patient_id` (and `doctor_id` where present) on insert and update.
- **How a policy states a role (schema 51).** The same rule, written to be answered
  once instead of once per row. Every read and write policy expresses membership as
  `clinic_id in (select m.clinic_id from public.staff m where m.user_id = (select
  auth.uid()) and m.active and m.role = any (array[…]))` — uncorrelated, so the planner
  builds the set once per statement and probes it, and the role list in the array is
  the list the policy always had. The two staff tables (`public.staff`,
  `public.staff_branches`) and the branch guard ask `public.my_clinic_ids()` and
  `public.my_branches()` instead, both `security definer` and returning a set, because a
  policy on `staff` that reads `staff` is an infinite policy recursion — PostgreSQL
  refuses it, and it is right to. `has_role()`, `is_clinic_staff()` and
  `is_clinic_owner()` remain, and remain the rule inside every `security definer` RPC
  body; only the policies changed. **The rules did not move**: `scripts/qa/
  rls-plan.mjs` compares the visible id set per table per seat on both sides of the
  migration and fails on any difference, and it runs in `release:gate`.

### Residual risk, stated plainly

- Booking is still identified by a phone number: a stranger can learn *that* a
  number already has an appointment today, just not when, with whom, or under which
  reference. That is the deliberate trade — the alternative was requiring an SMS
  round-trip before the page would answer.
- The public booking RPCs remain the only `anon` surface. Server-side rate limiting
  is a Supabase/proxy setting and is not expressible in `schema.sql`; the per-phone
  caps are advisory, not a defence against a determined flood from many numbers.
- `accept_invite` is unchanged: it trusts the address the invite was sent to, and
  email confirmation for that address is a hosted-project setting. Enable "Confirm
  email" in Supabase Auth.
- An operator who holds the `service_role` key can still set any licence. That key
  is not in the app, not in the bundle and not in this repository.

## Confirmed findings

### 1. Any signed-in user can self-assign the owner role of an existing clinic via the staff table

`rls/staff-self-privilege-escalation` · severity **critical** (likelihood high, impact critical) · confidence high

The `staff_insert` policy lets an authenticated user insert a staff row whenever `user_id = auth.uid()`, regardless of clinic. The `staff_update` policy similarly allows a member to update their own row. A front-desk user (or any authenticated account that knows a clinic UUID) can insert themselves into another clinic as `owner`, or update their own existing row from `frontdesk` to `owner`, and then read and write every clinical record in that clinic through the per-clinic policies that trust `clinic_role(clinic_id) = 'owner'`.

**Root cause** — Membership is self-asserted. The insert check treats 'this row is mine' as equivalent to 'I may join this clinic', and the update check never constrains the `role` or `clinic_id` columns, so privilege is a client-supplied field.

**Intended behaviour** — Membership must be granted by an existing owner (or by the service role), and a staff member must never be able to change their own role. Only `create_clinic()` may create the first owner row.

**Trace**

- `supabase/schema.sql:239` (entrypoint, staff_insert policy) — WITH CHECK (user_id = auth.uid() OR clinic_role(clinic_id) = 'owner') accepts any clinic id as long as the row claims the caller's own user id.
- `supabase/schema.sql:243` (propagation, staff_update policy) — USING/WITH CHECK allow a member to update their own row, including the role column, with no column-level restriction.
- `supabase/schema.sql:265` (sink, per-table delete policy) — Every clinical table authorises destructive operations on clinic_role(clinic_id) in ('owner','doctor'), so the escalated role yields full read/write/delete over another clinic's patients, consultations and invoices.

**Reproduction (operator, scratch project)**

_A front-desk user of clinic A, who also holds an account, wants to read and delete records of clinic B._

1. Sign in as a low-privilege user with the published anon key.
2. Insert a staff row for the target clinic with user_id set to the caller's own id and role 'owner'.
3. Re-read the invoices/patients tables; the per-clinic policies now authorise the caller for that clinic.

```js
supabase.from('staff').insert({ clinic_id: '<clinic-B-uuid>', user_id: '<my-uid>', full_name: 'x', role: 'owner' })
supabase.from('staff').update({ role: 'owner' }).eq('id', '<my-staff-row-in-clinic-A>')
supabase.from('invoices').select('*')
```

**Fix applied** — Remove self-service membership entirely: owners insert/update staff rows through a SECURITY DEFINER function that verifies the caller is an owner of that clinic and refuses to change the caller's own role or the clinic_id of an existing row. Add a trigger that rejects role escalation on self-update, and require invitations to be accepted by the invited user.

### 2. Offline store persists the whole clinic (including PHI) to localStorage with no expiry, scope or wipe

`offline/phi-unbounded-localstorage` · severity **high** (likelihood medium, impact high) · confidence high

The store persists every table to `localStorage['myclinic.demo.v1']` and the planned offline queue will persist real clinical records likewise. localStorage is readable by any script on the origin (including any third-party script later added), survives logout, has no TTL, and is not cleared when a user signs out or switches accounts. On a shared reception machine the next user can read the previous clinic's patients from devtools or from a stale app state.

**Root cause** — Persistence is a single unnamespaced JSON blob keyed by a constant, with no per-user/per-clinic key, no expiry, and no purge on sign-out.

**Intended behaviour** — Cached clinical data must be scoped to the signed-in user and clinic, expire (e.g. 24 h), be purged on sign-out and role change, and be resettable by an owner.

**Trace**

- `src/lib/store.jsx:21` (entrypoint, writeDemo) — Whole workspace serialised under a constant key.
- `src/lib/store.jsx:7` (sink, DEMO_KEY) — Single constant key shared by every account on the device; no purge on auth state change.

**Reproduction (operator, scratch project)**

_A locum doctor on the reception PC opens devtools._

1. Sign in, then sign out.
2. Read localStorage in devtools, or reopen the app on a shared machine.

```js
localStorage.getItem('myclinic.demo.v1')
```

**Fix applied** — Namespace the cache per user and clinic, add a timestamp with TTL enforcement, purge on sign-out and on role/clinic change, and offer an owner-triggered 'clear offline data' action.

### 3. Role model is not enforced: front desk can delete patients, consultations and invoices

`rls/frontdesk-clinical-delete` · severity **high** (likelihood medium, impact high) · confidence high

All four clinical tables share a delete policy of `clinic_role(clinic_id) in ('owner','doctor')`, but there is no compensating restriction on update or insert, and no server-side notion of what a front-desk user may do. Because the roles are enforced only by these coarse predicates, any member — including front desk — can update clinical content (diagnoses, prescriptions, invoice totals) and can move money fields. The intended role matrix is only implemented in the UI, which is not a security boundary.

**Root cause** — Authorization is a UI-level role check plus four coarse RLS predicates; the database has no per-role column policy, so 'front desk cannot edit clinical notes / cannot void invoices' is not enforced.

**Intended behaviour** — Front desk: patients, appointments, tokens, invoice creation and payment collection. Doctor: consultations, prescriptions, follow-ups. Owner: everything including team and settings. Financial voids and deletions require owner.

**Trace**

- `supabase/schema.sql:263` (entrypoint, per-table update policy) — UPDATE is allowed for any staff member on consultations and invoices.
- `src/pages/Billing.jsx:1` (sink, client role gate) — Billing screens hide actions by role in the UI only; the API accepts the call regardless.

**Reproduction (operator, scratch project)**

_Front-desk member edits a diagnosis and marks an unpaid invoice as paid._

1. Sign in as front desk.
2. PATCH the consultation or invoice row through the REST API.

```js
supabase.from('consultations').update({ diagnoses: ['x'], advice: 'y' }).eq('id', '<consult-id>')
supabase.from('invoices').update({ status: 'paid', paid_paise: 0 }).eq('id', '<invoice-id>')
```

**Fix applied** — Replace the shared policies with per-role policies (owner/doctor/frontdesk) and constrain clinical columns to clinical roles; keep payment collection for front desk but reserve voids, deletes and amount edits after payment to owner. Mirror the matrix in a single client module so UI and docs agree.

### 4. issue_token() does not verify that the patient and doctor belong to the caller's clinic

`idor/issue-token-cross-clinic` · severity **medium** (likelihood low, impact medium) · confidence high

`issue_token(p_clinic, p_patient, p_doctor, ...)` checks membership of `p_clinic` but then inserts an appointment referencing `p_patient` and `p_doctor` without checking that those ids belong to `p_clinic`. A member of clinic A can create an appointment in clinic A pointing at clinic B's patient, and the token numbering loop then reads clinic B's appointment data through the doctor's day (`next_token_no` is SECURITY DEFINER over all rows).

**Root cause** — Two of the three foreign keys are treated as trusted inputs; the membership check covers only the clinic argument.

**Intended behaviour** — Every row referenced by an insert must be re-derived inside the SECURITY DEFINER function and re-checked against the clinic under which the caller is authorised.

**Trace**

- `supabase/schema.sql:342` (entrypoint, issue_token) — Membership is checked for p_clinic only.
- `supabase/schema.sql:347` (propagation, issue_token) — The function then reads staff.day_start/day_end for p_doctor and inserts a row with p_patient, without clinic checks.
- `supabase/schema.sql:316` (sink, next_token_no) — SECURITY DEFINER token counter is scoped only by doctor id, so cross-clinic doctors leak numbering state.

**Reproduction (operator, scratch project)**

_Clinic A's receptionist links clinic B's patient into a local appointment to read their name back._

1. Sign in as clinic A staff.
2. Call issue_token with a patient id from clinic B.
3. Read the returned appointment row, which now contains clinic B's patient id and the appointment is visible in clinic A.

```js
supabase.rpc('issue_token', { p_clinic: '<clinic-A>', p_patient: '<clinic-B-patient>', p_doctor: '<clinic-A-doctor>' })
```

**Fix applied** — Re-derive every referenced row inside the function with a clinic predicate, and raise if any row is missing. Add a composite-FK backstop so a patient/doctor from another clinic cannot be referenced at all.

### 5. Any authenticated user may create unlimited clinics and becomes their owner

`rls/clinic-insert-open` · severity **medium** (likelihood medium, impact medium) · confidence high

`clinics_insert` is `with check (true)`, so any authenticated session can insert a clinic row directly instead of going through `create_clinic()`. The row is then owned by the caller (staff insert policy aside), enabling tenant sprawl and, combined with the staff-insert flaw, arbitrary claim of clinics.

**Root cause** — The write path that should be exclusively served by the `create_clinic()` SECURITY DEFINER RPC is also exposed as a direct table insert with no predicate.

**Intended behaviour** — Clinics may only be created through `create_clinic()`, which creates the clinic and its owner membership atomically and enforces plan/seat limits.

**Trace**

- `supabase/schema.sql:233` (entrypoint, clinics_insert policy) — WITH CHECK (true) admits every authenticated insert.
- `supabase/schema.sql:303` (sink, create_clinic()) — The intended, atomic creation path is bypassable, so its validation and membership wiring are not enforced.

**Reproduction (operator, scratch project)**

_A signed-in user with no clinic creates clinics in a loop._

1. Sign in.
2. POST a clinic row to /rest/v1/clinics with the anon key and the user's JWT.

```js
supabase.from('clinics').insert({ name: 'x', plan: 'chain' })
```

**Fix applied** — Drop the direct insert policy; make `create_clinic()` the only creation path and have it enforce ownership and plan limits.

## Remediation status

| Finding | Status | Where |
|---|---|---|
| `rls/staff-self-privilege-escalation` | Fixed | RLS v2: `staff_insert`/`staff_update` require `is_clinic_owner()`; `staff_guard()` trigger refuses self role/clinic/user/active changes; new `invites` + `invite_staff()`/`accept_invite()` path |
| `rls/clinic-insert-open` | Fixed | `clinics_insert` policy dropped; creation only through `create_clinic()` |
| `rls/frontdesk-clinical-delete` | Fixed | Per-role policies for patients/appointments/consultations/invoices; `invoice_guard()` reserves voids and paid-invoice edits for owners |
| `idor/issue-token-cross-clinic` | Fixed | `issue_token()` re-resolves patient and doctor under `p_clinic`, locks the doctor-day with `pg_advisory_xact_lock` |
| `offline/phi-unbounded-localstorage` | Fixed | `src/lib/offline.js`: per-user+clinic cache key, 24 h TTL, purge on sign-out, outbox separate per user |
| `rls/role-matrix-not-enforced` | Fixed (schema 10, v1.11.6) | The policies let every seat read every table: `consultations_read` accepted `'frontdesk'` and `invoices_read`/`_write`/`_update` accepted `'doctor'`, so the API granted what the Team page said it did not. Schema 10 narrows both to the roles the product prints (owner+doctor for notes, owner+front desk for money). `supabase/schema-tests.sql` suite F signs in as each seat and checks read/raise/settle; `tests/rbac.test.mjs` fails the build if the SQL role lists and `ROLE_MATRIX` drift apart again |

## Booking surface rate limits (schema 24)

SEC-09 asked for the chosen numbers to be written down here, so they are.

The public booking RPCs are `security definer` and executable by `anon`, so the limit lives
inside them — it cannot be bypassed by talking to PostgREST directly. Every attempt is
counted **before** any work is done, in `public.anon_rate_hit()`, and a refused caller gets
`booking:slow` ("Too many tries from here just now").

| Surface | Dimension (key) | Limit |
|---|---|---|
| `public_book` | caller | 6 / hour |
| `public_book` | phone number (pre-existing) | 3 / day |
| `public_book` | clinic, counted from appointments (pre-existing) | 40 / hour |
| `public_booking_lookup` | reference | 12 / hour |
| `public_booking_lookup` | reference + caller | 6 / hour |
| `public_booking_lookup` | caller | 30 / hour |
| `public_cancel_booking` | reference | 6 / hour |
| `public_cancel_booking` | reference + caller | 3 / hour |
| `public_cancel_booking` | caller | 20 / hour |

**Why these.** The reference is 8 characters from a 28-character alphabet (≈3.8×10¹¹), so
guessing one is hopeless; the four digits are only 10⁴, which is the real attack. At 6/hour
per caller *and* 12/hour per reference, exhausting one booking's four digits takes ~833
hours, while a patient who mistypes twice sees nothing.

**What "caller" means, and its limit.** Two different keys carry the word, and they are
counted separately on purpose.

*Per device* is `p_client`, the token the browser generates and sends. It is a value the
caller chooses, and it is worth exactly what that costs — which is nothing. It exists so a
single browser that retries does not punish the clinic's whole waiting room.

*Per address* is `anon_caller_ip()` (schema 48), read from PostgREST's `request.headers` GUC:
`cf-connecting-ip` when the edge sets it, otherwise the **last** element of
`x-forwarded-for` — the hop a proxy appends and a caller cannot remove. Neither value is
stored; the key is a SHA-256 digest.

Schema 24 keyed these budgets on the *first* element of `x-forwarded-for` instead, and
`SECURITY-TESTS.md` §1 measured what that was worth on the live project: twenty-five calls
with the header held still were refused, twenty-five with it rotated one digit at a time
were all allowed. The header is passed through, not replaced, so the first element was the
caller's own string and those limits were per request. Schema 48 fixes the key; the limits
themselves did not change.

**The trade, stated plainly.** Everybody behind one network shares one address, so a busy
front desk on a shared connection can reach the per-address ceiling on the booking page.
That is why those ceilings are generous — 30 to 60 an hour — and why the clinic-wide
40-an-hour cap, counted from appointments rather than attempts, remains the real ceiling on
a diary. A limit that a caller can reset at will is not a limit; a limit that can cost a
patient a wait is. The second is what exists, and a genuine IP-level limit still belongs at
the edge (a Cloudflare rate-limiting rule on `/rest/v1/rpc/public_*`), which remains open.

**Bounded by construction.** `public.anon_rate_counters` holds at most 4096 rows per bucket
— one fixed ring, keyed by a hash of the caller, overwritten as windows expire. There is no
pruning job and no `delete` anywhere: a flood cannot grow the table, and two callers can
share a slot (a collision costs somebody a wait, never a wrong answer). RLS is enabled with
no policy and the table is revoked from `anon` and `authenticated`, so the counters cannot
be read or inflated through the API.

**What this does not cover.** `public_clinic_profile` and `public_booking_busy` are
read-only and stay unmetered — they return rosters and busy minutes, not bookings. If they
are ever abused, the edge rule covers them faster than a counter would.

## Who may archive a patient (schema 25)

Archiving is the one patient column that changes who can see a person: an archived patient
leaves the register, the queue and the diary pickers. Until schema 25 the rule lived only in
`src/lib/permissions.js` (`patient:archive`) and one `if` in `PatientDetail.jsx` — a client
control, not a boundary, on the account most likely to be shared.

`public.patients_guard()` is a `BEFORE INSERT OR UPDATE` trigger on `public.patients`, in the
same shape as `staff_guard()` and `invoice_guard()`:

| Action | Owner | Doctor | Front desk |
|---|---|---|---|
| edit contact details, notes, tags | ✓ | ✓ | ✓ |
| register a patient | ✓ | ✓ | ✓ |
| archive / restore | ✓ | ✓ | **refused** (`42501`) |
| register a patient who arrives already archived | ✓ | ✓ | **refused** |
| move a patient to another clinic | **refused** | **refused** | **refused** |

Refusals carry `errcode 42501` and a sentence the app can print. The offline outbox already
classifies `42501` as `conflict` (`src/lib/offline.js`), so a queued archive that the server
now refuses surfaces to a human and is retried up to `MAX_SYNC_ATTEMPTS` — it cannot wedge
the queue and it cannot be applied silently.

This is the first control in the project whose row-level security has been **executed** in
this repository's own harness: `scripts/qa/schema-pglite.mjs` signs in as each seat by
setting `request.jwt.claims` and `set role authenticated`, which is exactly what PostgREST
does, and asserts each row of the table above.

### Patients are a clinic-level record (why there is no branch scope here)

The audit suggested adding branch scope to `patients_update` at the same time. That was
considered and **deliberately not done**, for three reasons:

1. `patients_read` is clinic-wide by design — the register is one list per clinic, and a
   patient may be seen at more than one branch of the same clinic. Narrowing only the write
   would let a branch-scoped desk read a record it could not correct.
2. Branch isolation in this product is a *view* concept (schema 20–21 scope the day sheet,
   the diary and day close by branch), not an ownership concept for people. There is no
   `patients.branch_id` to scope on, and inventing one raises a product question this change
   should not answer silently: what happens to a patient who attends two branches?
3. Hiding a patient from the desk of the branch they are standing in is not a protection
   anybody asked for; it is a support incident.

If branch-private patients are wanted, the shape is: `patients.branch_id` filled by the same
`tag_branch()` trigger the other tables use, scoped `patients_read` **and** `patients_update`
together, and a rule for patients with visits at more than one branch. That is a product
decision, and it is recorded here so it is not rediscovered as an oversight.

## Who wrote this, and who looked (schema 26)

SEC-03 asked three questions an EMR has to be able to answer, and until schema 26 this one
could answer none of them: **who wrote this prescription**, **who changed the fee on this
invoice**, **who opened this chart**. Every table carried `created_at` / `updated_at` and
nothing else; attribution existed in three unrelated corners (`day_closes.closed_by`,
`reminders.sent_by`, `invites.invited_by`) and there was no audit table at all.

Three parts, one restraint.

**1. Every record says who wrote it.** `created_by` / `updated_by` on `patients`,
`appointments`, `consultations`, `invoices`, `staff` and `clinics`, filled by a `BEFORE`
trigger from `auth.uid()`. The columns are client-writable on paper and worthless in
practice: an `INSERT` only gets an author when the client sent none, an `UPDATE` copies
`created_by` back from the row that already exists, and `updated_by` is the caller —
`coalesce(auth.uid(), old.updated_by)` — not whatever the patch claimed. A background job
with no JWT keeps what it set; a person is always whoever is signed in.

**2. Every create, change and delete lands in `audit_events`.** An `AFTER` trigger on the
same six tables writes one row per real change: clinic, table, row id, action, actor, the
role they held in that clinic, and the diff. A no-op `UPDATE` writes nothing.

**3. The restraint: the log records which columns changed, not what they changed to.** Values
are copied only for a short whitelist (`audit_safe_value`) of status, money, identity and
date columns — `status`, `total_paise`, `paid_paise`, `role`, `archived`, `plan`, `seats`,
`scheduled_on`, and so on. Everything else, including every clinical column, is recorded by
name. A change to `allergies` reads `allergies`; a change to a fee reads
`total: ₹500.00 → ₹450.00`.

That last decision is deliberate and it is the one to argue about if this is ever revisited.
The obvious implementation — snapshot the whole row into the log — creates a *second copy of
the medical record* with the same sensitivity, the same access rules to build, and its own
retention problem, and then the audit table becomes the softer target: nobody has written a
policy for it, nobody has thought about what happens when a patient's data is deleted. The
whitelist keeps the answer to "who changed the fee / who voided the invoice / who archived
this patient" — the questions a dispute actually turns on — without cloning the chart.
A copy of the row is also not what the record needs: the record itself still holds the
current value, and the clinic's export (SEC-12) carries the history it chooses to carry.

### Append-only, twice

`audit_events` is the one table no seat may write:

- `revoke insert, update, delete … from anon, authenticated` and a single `select` policy
  gated on `is_clinic_owner(clinic_id)` — so no policy and no grant allows a write, and a
  seat that queries the table directly gets zero rows rather than an error;
- plus `audit_events_immutable()`, a `BEFORE UPDATE OR DELETE` trigger that raises `42501`
  `the audit log is append-only` for **whoever** asks, including a caller who bypasses
  row-level security. That second lock is the one that survives a future policy mistake,
  which is the usual way an audit log quietly becomes editable. The executed gate proves
  both locks (`scripts/qa/schema-pglite.mjs`).

Only the owner reads it, through `audit_trail(p_clinic, p_limit)` — a `security definer`
function that refuses anybody who is not an owner of *that* clinic (`42501`), clamps the
limit to 1–1000, and resolves the actor's name. Settings → **Activity log** renders it and
exports it as CSV.

### Chart opens

`log_chart_open(p_patient)` is the "who looked" half. The client names a patient; the server
decides everything else — it checks the caller holds owner, doctor or front desk *in that
patient's clinic*, then writes the `view` row with the seat it verified. A hand-written
request therefore cannot attribute an open to somebody else or file one against another
clinic; a caller with no standing gets a quiet `false`, not an error, because an id that is
not yours and an id that does not exist must be indistinguishable or the log becomes a probe
for which patients exist. `PatientDetail` fires it once per chart mount, fire-and-forget: a
failure to log never blocks a doctor from reading a chart, and lands in the fault ring
instead.

This is the cheap 80% the audit suggested — an explicit call from the one screen that opens a
chart, not a `SELECT` trigger. A trigger would need statement-level bookkeeping to avoid one
row per patient in a list response, and PostgREST gives a direct table read no reliable
"this was a chart open" signal anyway.

### Retention, and why this section is short

The log is kept for as long as the clinic's records are kept — the audit does not get its own
schedule, because "the record is retained but the evidence of who wrote it is not" is the
wrong answer. That makes the retention decision **SEC-12's** to make, and the requirement on
this schema is only that it be at least that long and exportable; both hold: rows are never
deleted by the app or by any migration (nothing in `schema.sql` deletes from
`audit_events`), `audit_events.clinic_id` cascades only if a clinic is destroyed outright, and
the owner can export the whole log at any time. A clinic-level retention and purge policy
(SEC-12) will need to decide whether the log outlives archived patients; the shape supports
either answer, because the log holds no clinical text to redact.

## Two-step verification, and who it is for (SEC-07)

The owner seat can read and export every record in the clinic and change every setting, and
until this release the only thing in front of it was a password. `src/lib/mfa-policy.mjs`
decides; `src/lib/mfa.mjs` talks to Supabase Auth; `src/components/MfaGate.jsx` is the wall.

**The gate is in the app shell, not on the sign-in form.** That is the whole design
decision. A second-factor check on the login page cannot see a page reload: Supabase hands
back an `aal1` session from storage, the router walks straight into the workspace, and the
code is never asked for. So the shell renders the gate whenever the account holds a verified
factor and this session is at `aal1` — which covers the password sign-in, the reload, and the
tab restored from the browser's session restore. Nothing behind it is reachable: the shell is
`inert` and `aria-hidden`, exactly as it is behind the idle lock.

Once a factor exists, **every write is at `aal2`** — including `clinic:settings`. That is
stricter than the audit asked for (it asked for a step-up before settings writes) and it is
the version that cannot be argued past: there is no window in which an owner is "signed in
enough" to read a chart but not enough to change the clinic. `needsStepUpFor()` still exists
for the narrower question — a capability-scoped step-up with a 15-minute grace — and is what
the settings card uses to describe the state, so the two cannot drift.

**Sign-in** asks for the code after the password when the account has a factor, because the
gate catches the session either way; **enrolment** is on Settings → My account, shows the
setup key as text as well as the `otpauth://` link (a QR rendered from a `data:` URI is
exactly what a strict CSP blocks), and enrols nothing until a code is proved. Removing the
last factor of an owner says what that means before it happens: *the password alone opens
every record in this clinic*.

**What is not claimed.** TOTP enrolment, the challenge and the assurance level are Supabase
Auth's; this build has no Supabase project to run them against, so they are pinned by unit
tests on the decisions and by a browser walk that proves the demo build is unaffected — not
by a real second factor. That is the one honest gap in this finding, and it stays open until
a scratch project exists. `docs/SUPABASE-SETUP.md` carries the four steps an operator takes
(enable TOTP, enrol as the owner, tell the other owners, and the lost-phone path).

## A seat is claimed by a confirmed address (SEC-08)

`accept_invite()` used to grant the seat to whoever was signed in with the invited address.
Whether that address had ever been proved was a hosted-project setting — *Confirm email* —
so the guarantee lived in a dashboard switch an operator could turn off, and an invite
addressed to `owner@clinic.in` could be claimed by someone who signed up with that address
and never opened the mail: the seat, the role and the clinic's data came with it.

Schema 27 puts the check in the function that grants the seat. `accept_invite()` now requires
`auth.users.email_confirmed_at` to be set for the calling account, inside the same
`security definer` function, before it inserts the `staff` row. That column is written by
GoTrue when the confirmation link is followed and cannot be written by a client.

**Why not the JWT claim the audit suggested.** Supabase's access token does **not** carry
`email_confirmed_at`, so a check on `auth.jwt() ->> 'email_confirmed_at'` would have failed
closed for every invitee — a migration that looks like a fix and breaks the only path it
protects. The authoritative row is read instead, and the JWT claim is honoured as well if a
future token carries it. "No such account" and "unconfirmed account" raise different
sentences, so a support call can tell them apart, and both are `42501` — `explainError()`
turns that into *"confirm your email address first"* with the hint that the invitation waits.

Proved by executing it: an unconfirmed address is refused and the invitation stays pending; a
confirmed address claims the seat with the role it was sent for; it cannot be claimed twice;
confirming the address *later* unlocks it; and a confirmed account with no invitation still
gets nothing (`scripts/qa/schema-pglite.mjs`, six checks).

## The platform's own metadata is not a seat's business (SEC-13)

`app_meta` and `schema_migrations` carried `for select to authenticated using (true)` — every
signed-in seat of every clinic could read the platform's whole migration history and the
`notes` column, which has nothing to do with their clinic and is exactly where the next
migration will put something it should not have. The app never needed the tables: it calls
`app_schema_version()`.

Schema 28 closes them: the select grant is revoked from `anon` and `authenticated`, **and** the
permissive policies are dropped, because a revoke is a grant-table fact while a `using (true)`
policy is a policy fact — leaving the policy behind means the next person who grants select
re-opens the hole without noticing. Row-level security stays on, so the default is denial.
`app_schema_version()` and `app_migrations()` became `security definer` with a pinned
`search_path`, which is the same shape every other privileged read in the file uses.

**The subtlety that a second run would have undone.** `app_schema_version()` is defined in §0,
and §0 runs on *every* application of the file. A `create or replace` there would have
re-installed an invoker-rights version over §28's definer one on the next upgrade, and the app
would have started failing with `permission denied for table app_meta` — the exact class of bug
this project's "apply the file twice" gate exists to catch. It caught it. Both functions are
definer from the first line now, and the comment says why, so the attribute is not mistaken for
a detail of the migration that happened to need it.

`app_migrations()` also lost its grant to `authenticated`: nothing in the client calls it (the
About tab shows the app version only, by product decision), and a support engineer reads the
registry from the SQL editor, where they are already the owner.

## Retention, consent and the breach runbook (SEC-12)

The paperwork is in **`docs/DPDP.md`**: who the fiduciary is (the clinic), the notice at
collection, what consent is recorded, the retention schedule, the five rights and how each is
actually served, the breach runbook with its 1-hour / 24-hour / 72-hour steps, the
sub-processors and the transfer to the Central subscription service.

Two things in it are worth stating here, because they are the parts a reader may assume are
handled by code:

- **Guardian consent is recorded, not verified.** Schema 28 adds `guardian_name`,
  `guardian_phone` and `guardian_relation` to `patients`, filled at the desk and shown on the
  chart. DPDP §9 asks for *verifiable* parental consent; an OTP to the guardian would be the
  way to get there, and it is a product decision about how a paediatric front desk works that
  has not been taken. `docs/DPDP.md` says so in those words rather than implying more.
- **Nothing purges automatically.** The retention periods are written down; the deletion is a
  human act by an owner, logged in `audit_events`. An automated purge that fires a day early
  destroys evidence, and one that fires a day late is a finding — so the number is policy, and
  the act is deliberate.

The notice itself is a page — `/#/privacy` (`src/pages/Privacy.jsx`) — reachable without an
account, linked from the sentence above *Confirm appointment* on the public booking page. It
states the purposes, that the `reason` field is health information, the retention periods, who
else sees the record (including the licence check), the rights and their 30-day turnaround, and
the position of a patient under 18.

## The supply chain is pinned and written down (SEC-14, SEC-15)

**SEC-14.** Every `uses:` in this repository's workflows is now a 40-character commit SHA with
the version in a comment. A tag is mutable — `actions/checkout@v4` is whatever `v4` points at
today — and one of them was worse than a tag: `denoland/setup-deno@v2` resolves to a *branch*,
so the build was running whatever had last been pushed to it. That one is pinned to the `v2.0.5`
release commit. `npm run check:contributing` now fails on any unpinned action or any SHA without
its version comment, so this cannot drift back.

**SEC-15.** `docs/DEPENDENCIES.md` claimed *"v1.2.1 · 59 packages (9 direct)"* while the tree
held 219 packages and 16 direct dependencies, four of which were not in its table. It is
**generated** now (`npm run deps:report`) and `check:contributing` fails when the committed copy
disagrees with `package.json`/`package-lock.json` — the counts and the rows, not just the file
existing. The "latest stable" column is gone on purpose: it needed the registry, so it was the
one column that could silently rot.

`sbom.cdx.json` is a **CycloneDX 1.5** document with one component per installed package —
resolved version, licence, integrity hash as hex — plus a digest of the component list, so the
committed artefact is provably the tree it describes. It is reproducible: the serial is derived
from the component list and the timestamp comes from `SOURCE_DATE_EPOCH` or the lockfile's
mtime, so regenerating it on the same tree produces the same bytes. `npm run sbom` rewrites it;
the gate fails if the digest and the list disagree.

## Hardening beyond the findings

- Outbox replay is idempotent (client id + `client_id` uniqueness check), so a retried create cannot duplicate a patient.
- Money and status fields are never merged automatically; one conflict holds back every locally changed money field so a human resolves a coherent financial state.
- `invoice_guard()` makes `void` terminal, so an offline edit cannot resurrect a cancelled bill.
- The client mirrors the database role matrix (`src/lib/permissions.js`), so UI refusals and RLS agree by construction — asserted in `tests/logic.test.mjs`.
- The service worker still never caches `/rest/v1/` or `/auth/v1/` responses (re-verified).

## The offline copy is encrypted at rest (SEC-05)

The cached clinic snapshot — names, phone numbers, allergies, notes — used to sit in
`localStorage` as readable JSON, which meant anybody who reached the machine could read a
clinic out of DevTools without a password. It is now ciphertext:

- **`AES-GCM-256`**, envelope `{savedAt, v:1, alg:'A256GCM', iv, ct}`. A fresh 12-byte IV on
  every write, and `additionalData` binds the authentication tag to **this account in this
  clinic**, so the same bytes do not open under another user id or another clinic id, and a
  flipped ciphertext byte reads as nothing at all.
- **The key is a `CryptoKey` with `extractable: false`**, held in IndexedDB
  (`myclinic-keys`), one per user id, made on first write. There is no code path that can
  read the raw key bytes — `crypto.subtle.exportKey('raw', …)` rejects.
- **Sign-out shreds the key before it deletes the bytes.** A tab that dies mid-clear leaves
  ciphertext nobody can open.
- A snapshot written before this change is still readable once and is replaced by ciphertext
  on the next write, so no support call needs "clear your browser data".
- Read happens at boot and is asynchronous (`readCache`); writing stays **synchronous**
  (`writeCache`) because it is called from React state updaters several times a second, and
  coalesces into a single chain that sign-out drains before clearing.

**What this protects:** the bytes at rest — a stolen laptop, a copied browser profile, a disk
image, a backup, another app reading `localStorage`.

**What it does not protect:** script running in this origin. The key has to be reachable
without a human present, so same-origin script can simply ask the browser to decrypt. The
control that keeps foreign script out of the origin is the **CSP (`script-src 'self'`)**; the
encryption is worth what that policy is worth, and the two belong together.

**The outbox is encrypted while the machine is unattended.** The queue of unsynced changes is
the one store that cannot be re-derived from the server, and it is written **synchronously** on
every save, because a save that waits for WebCrypto is a save a crash can lose. Both facts are
kept:

- While somebody is working, the queue is plaintext in `localStorage`, exactly as a synchronous
  save needs it to be.
- The moment the **idle lock** takes the screen — 10 minutes idle, 2 minutes hidden, or anyone
  pressing *Lock now* — `sealOfflineWork()` encrypts the queue and its unresolved conflicts with
  the same non-extractable key as the snapshot, and deletes the plaintext. Order is
  ciphertext-first, plaintext-second: a tab that dies mid-seal leaves a readable copy, never none.
- Unlocking, booting a session that was left locked, and opening the sign-out dialog all call
  `unsealOfflineWork()` first. A save that raced the seal is **merged**, not overwritten.
- A queue that cannot be decrypted — the key was shredded by a sign-out in another tab — keeps
  its ciphertext and is reported as unreadable. Unlike the snapshot it cannot be re-derived, so
  nothing invents an empty queue in its place.
- `pendingWork()` counts a sealed queue as work that exists (and as unreadable), so no sign-out
  path can discard a doctor's notes it never counted.

Residual risk, stated rather than implied: a device that is stolen **while somebody is working
and before the lock fires** has a plaintext queue, exactly as it has a plaintext screen. The
window is the lock clock, not a shift. And as above, this protects the bytes at rest, not against
script running in this origin.

## The licence check no longer sends the owner's address (SEC-16)

Central Auto-Sync used to post the owner's email address, the deployment origin and a device id to
a second Supabase project every thirty minutes, where the address sat in a table. The address was
only ever a **lookup key**, so the client now sends its digest instead:

`sha256("myclinic:central:email:v1␟" + trim(lower(address)))`

- One normalisation, defined in one place (`hashEmailInput()`), with the SQL equivalent written out
  in `docs/CENTRAL-EMAIL-HASH.md` and **executed against it** — which is how two divergences were
  found: PostgreSQL refuses `chr(0)` (so the separator is U+241F), and its one-argument `btrim()`
  strips spaces only where JavaScript's `trim()` also strips tabs and newlines. Two normalisations
  would turn a live licence into "not found".
- The request that carries the digest does **not** carry the address as well — not in the body, not
  in a header. `tests/central-email-hash.test.mjs` asserts both.
- A Central older than the migration answers `404 / PGRST202`; the client recognises that one code
  and retries once in the clear, so deploying this app cannot break a clinic whose Central lags.
  A real refusal, a plain 404 or a 5xx never spends the address on a retry.

**What it does not do.** A SHA-256 of an email is pseudonymisation, not anonymity: the space is
small enough to enumerate, so whoever holds the digest and a candidate list can still confirm a
match, and the origin already narrows it to one deployment. What it removes is the readable copy —
the dump, the backup, the support engineer's screen. A keyed digest (HMAC with a secret Central
holds) would close the rest and is not implemented. The Central project's half of this change is
written out in `docs/CENTRAL-EMAIL-HASH.md` and **is not applied** — that project is not this
repository.
