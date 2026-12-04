# Token issuance: proposed server contract (not implemented, not deployable)

This document is a **proposal and checklist for review**, not a migration, not a
fix for the current branch and not evidence that token issuance is safe. Nothing
here has been applied to Supabase, staging or production. The client-side live
write stop described in `DURABILITY-REMEDIATION-STATUS.md` stays in place: it
covers the app's store path only and cannot constrain direct RPC, old clients,
public booking or other server writers.

## Why the current RPC cannot simply be repaired

`public.issue_token(clinic, patient, doctor, visit_type, notes, priority)` in
`supabase/schema.sql` (schema 14 era, line ~1615) fails on standard PostgreSQL 17
before it writes: `generate_series(time, time, interval)` has no matching
function (`42883`). That defect hides several independent safety defects. A
**diagnostic-only** scratch script, `scripts/qa/scratch-token-diagnostic.sql`,
temporarily converts the two time arguments to local timestamps inside a rolled
back transaction and records what the rest of the legacy logic then does:

| Observation (fictional scratch fixtures) | Consequence |
| --- | --- |
| It issued a token at 09:15 on a date the clinic **and** the doctor had both listed as closed. | Closed dates/weekdays and clinic sessions are not consulted. |
| The issued 09:15–09:30 appointment **overlapped** an existing 09:00–10:00 booking. | Collision checking compares exact start times only, ignoring `duration_minutes`. |
| Candidate times were fixed 15-minute steps from `day_start`, not the doctor's `slot_minutes`, and not the requested duration. | Availability model is inconsistent with staff settings and with `public_book`. |
| Repeating the identical call (a retry after a lost response) created a **second appointment and a second token** for the same patient/doctor/day. | No idempotency key, no same-patient uniqueness, no dedupe. |
| When no candidate slot was free, the fallback used the current wall-clock time. | Can place a token outside clinic hours or in the past/future of the intended visit. |
| An active **front-desk** staff row was accepted as the treating doctor. | Role/`role = 'doctor'` authorization is missing. |
| Branch is filled only by the `appointments_tag_branch` insert trigger via `current_branch_id()`. | Branch scope is incidental, not an authorized input or a capacity boundary. |
| The advisory lock is taken on doctor/day by this function only. | Any other writer (public booking, another RPC, import) can race it; a lock is not a constraint. |
| Number is `max(token_no)+1` computed inside the function. | Gaps on rollback, no reuse policy, no financial-year/prefix rules, no safe retry semantics. |

Only the first row is a plain syntax defect. The rest are policy and transaction
decisions that need clinical and front-desk sign-off.

## Scratch-only prototype evidence

`supabase/prototypes/scratch-token-contract.sql` and
`scripts/qa/scratch-token-contract-test.sql` show that the contract below can be
expressed in PostgreSQL and that it refuses the hazards above. They are
**disposable design prototypes**: not in `schema.sql`, no release migration, not
applied to Supabase, staging or production, and the legacy function is untouched.
They install an exclusion constraint on `public.appointments`, a request table
and a `myclinic_scratch_issue_token()` function, and refuse to run unless the
connection is a Unix socket to a database named exactly
`myclinic_lockdown_scratch`, at schema 22, without the write-stop prototype, with
an explicit session acknowledgement. A fresh database is required: the script
refuses to install twice.

Results on isolated PostgreSQL 17.12 with stub Auth and fictional fixtures
(17 assertions, all passed, repeated on a fresh database):

| Legacy hazard | Prototype behaviour |
| --- | --- |
| Retry duplicates the token | Same key returns the recorded appointment; still one row, same number |
| No idempotency contract | Key required; same key with different duration → `token:idempotency-mismatch`; another clinic's key → `token:idempotency-conflict` |
| Fixed 15-minute grid | A 30-minute 09:00 visit makes the next start 09:30, not 09:15 |
| Fallback to current time | No fitting slot → `token:full` |
| Tokens on closed days | Clinic or doctor closed date → `token:closed` |
| Front desk as doctor | `token:doctor` |
| Numbering | Per doctor/day from 1 under an advisory lock, with the table constraint as the real guarantee |
| Only the function checks overlap | A direct overlapping insert (bypassing the function) is refused by the exclusion constraint |
| Cancelled interval permanently lost | Cancelling releases 09:00 and it is re-issued |
| No replay across a policy change | A retry returns its recorded token even after the day is marked closed |
| Cross-clinic leak | Another clinic's owner is refused; status lookup returns nothing for them |
| Ambiguous outcome | `myclinic_scratch_token_status(key)` returns the recorded token to clinic staff only |

A manual two-session check (both transactions sleeping 1 s before issuing a
30-minute token for the same doctor and day) produced tokens 1 and 2 at 09:00 and
09:30 with no overlap. That is serialisation inside one local cluster, not proof
for hosted Supabase, and it does not make other writers cooperate beyond the
constraint itself.

## Proposed contract (for review, to be implemented only after agreement)

The replacement should be a single `SECURITY DEFINER` function with an explicit,
narrow grant, `set search_path = public`, and caller authorization checked before
any read of patient data.

1. **Inputs**: clinic, doctor, patient, intended visit date, requested duration,
   visit type, optional priority flag, and a client-generated **idempotency key**
   (UUID stored per attempt). No client-supplied token number, no client-supplied
   start time that bypasses availability rules. Branch is resolved and returned,
   not silently defaulted.
2. **Authorization**: caller must be an active member of the clinic; issuing on
   behalf of a doctor requires that doctor's row to be active, `role = 'doctor'`
   (or an explicitly agreed front-desk-issued pathway that records *who acted*),
   and `can_access_branch(clinic, branch)`.
3. **Availability**: candidate starts derived from the doctor's `sessions`
   intersected with the clinic's `sessions`, `slot_minutes`, minus `closed_dates`,
   `closed_weekdays`, and minus **interval** overlap against non-cancelled
   appointments — not equal start times. Timezone is the clinic's, not the
   server's `current_time`.
4. **Atomicity**: one transaction allocates the token and inserts the appointment.
   The number is allocated under a lock or a constraint that **every** writer
   takes, and uniqueness is enforced by an exclusion/unique constraint rather
   than by trusting the function (possible shape:
   `exclude using gist (doctor_id with =, scheduled_on with =, tsrange(start, end) with &&)`
   plus `unique (doctor_id, scheduled_on, token_no)`). Whether tokens may be
   renumbered after cancellation needs an explicit decision.
5. **Idempotency**: same idempotency key returns the same appointment/token; a
   different key with the same patient/doctor/day is either rejected or returned
   as an existing token for manual review — never silently duplicated.
6. **Same-patient policy**: at most one live token per patient/doctor/day, with a
   defined behaviour for follow-up visits and for re-issue after a no-show.
7. **Failure semantics**: no fallback number, no "current time" placement. Errors
   are typed (`token:closed`, `token:full`, `token:duplicate`, `token:forbidden`)
   so the desk can act, and the UI must show server-confirmed values only.
8. **Priority**: keeps the deliverable flag for staff; the contract must not
   reorder the queue or grant entry on its own.
9. **Audit**: record actor, branch, idempotency key and resulting number; keep
   legacy rows addressable so historical tokens are not renumbered.

## Verification still required

- Isolated Supabase-shaped project with real roles and grants, not stubs.
- Concurrent synthetic requests (retry, lost response, two desks, same patient)
  proving constraint-level, not client-level, serialization.
- Rollback and response-loss recovery, plus legacy-queue reconciliation.
- Confirmation that `public_book` and every other writer take the same lock or
  constraint; otherwise the guarantee is partial by construction.
- Clinician and front-desk sign-off on sessions, durations, closed days, no-show
  and re-issue policy before any migration is written.

Do not enable the legacy function or a superficial `generate_series` fix in the
meantime. The staff-action flag and the client fail-closed guard remain as they
are; they are not a substitute for this contract.

## What the prototype deliberately does not settle

- **Every writer.** `public_book`, imports and any other RPC that inserts an
  appointment would now meet a raw constraint error instead of a typed refusal;
  each caller needs the same typed handling, or booking breaks loudly. That is a
  product decision, not a code detail.
- **Existing rows.** An exclusion constraint cannot be added to a database with
  overlapping historical bookings until those are reconciled; the prototype only
  runs on a fresh disposable database.
- **`btree_gist`.** Required for the constraint and available in the local
  cluster; availability and permissions in the hosted project are unverified.
- **Time.** The prototype compares against the server's `localtime`. Clinic and
  doctor time zones, and a visit issued for tomorrow versus today, need an agreed
  rule before this constrains real desks.
- **Branch scope.** The prototype only refuses a branch outside the caller's
  assignments. Whether a branch is a capacity boundary, and how a doctor with no
  assignment is treated, needs front-desk sign-off.
- **Re-issue, no-show and follow-up.** Cancelling frees the interval; how a
  no-show or a same-day follow-up gets a second token is still open.
- **Reconciliation.** A key lookup answers "what did my request produce?", but a
  lost response still needs staff-visible recovery, and nothing here is a payment
  or audit ledger.
