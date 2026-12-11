# Server-confirmed writes — the path out of the safety stop

**Status:** the rollout is **complete** — schema **42** implements steps 1–8 of the table below: `patients` via
`upsert_patient()`, tokens via `issue_token_confirmed()`, bookings via `book_appointment()`, visits via
`save_consultation()`, payments via `record_payment()` / `reverse_payment()`, the day close via `close_day()` —
plus `void_invoice()` and `save_invoice()` / `issue_invoice()`, the two billing shapes that are not a payment,
including the owner's correction of an issued bill; **clinics** since schema 38 (`save_clinic_settings()`),
**staff and branches** since schema 39 (`save_staff()`, `create_branch()`, `set_staff_branches()`), and
**invitations** since schema 40 (`invite_staff()`, `revoke_invite()`, `accept_invite()`), and **the queue's own
attendance** since schema 42 (`set_appointment_status()` — arrived, called in, completed, no-show). Each is exercised
against a real PostgreSQL in `scripts/qa/schema-pglite.mjs`, and each screen was repointed in the same commit
that shipped its RPC. `insert/update/delete` is revoked on every one of those tables, so the functions are not
one way in — they are the only way in. The yellow safety strip retired in 1.55.1 with the last refusal it
named; the queue guard and the SQL `revoke` are what was holding, and both are still asserted — the queue's four
buttons were the last write still going through the guard, and schema 42 gave them a door.

The stop was lifted **one table at a time**, never in one commit — that is the whole point of the table below,
and there is no row left unticked. The queue guard in `src/lib/offline.js` (`GUARDED_FINAL_TABLES`) and the
SQL `revoke` statements stay where they are: they are what makes a bypass impossible, not what makes it
inconvenient.

## The problem, stated precisely

Every write in this app is optimistic: the row goes into the local cache, the operation goes into a
localStorage outbox, and the UI moves on. The sync engine replays the outbox and resolves conflicts
per field. That is a reasonable design for notes and settings. It cannot deliver three things a clinic
needs before a screen may say "saved":

1. **Atomicity.** A consultation is *one* clinical act that touches three rows — the consultation, the
   appointment's status, the invoice — plus an optional follow-up recall. The outbox replays them as
   separate HTTP requests. A crash, a closed tab or a failed third request leaves a consultation with
   no invoice and an appointment still marked "waiting". No amount of client-side care fixes this;
   only a transaction does.
2. **Numbering.** Patient codes, invoice numbers and token numbers are allocated on the client. Two
   desks issuing tokens for the same doctor at 10:04 can produce the same number. A number must come
   from a single serialised authority, inside the same transaction that creates the row it names.
3. **Confirmation.** "Queued" and "committed" look identical in the UI. A lost response is
   indistinguishable from a lost operation, so the operator cannot know whether the money was taken.

## The shape of the fix

One RPC per clinical act. The client sends the whole act, the database performs it in one transaction,
allocates the numbers and returns the committed rows. The UI shows nothing until that response arrives.

```
  browser                       Postgres (one transaction)
  ───────                       ──────────────────────────
  save_consultation(p)   ──▶    check session → staff → clinic → branch → role
                                lock appointment row (FOR UPDATE)
                                allocate invoice_no from sequence
                                insert consultation, invoice, recall
                                update appointment.status
                                write audit_trail rows
                                commit                       ──▶  { consultation, invoice, recall }
  ◀── render committed rows, or show the error and keep the form filled
```

The outbox stays — but only for the tables that remain optimistic (reminders). Guarded tables get no
outbox entry at all: there is nothing to replay, because nothing was applied before the server said so.

## Enforcement, not etiquette

Client-side guards cannot bind an old deployed build, a script, or the public booking page. So schema
29 must also **revoke the direct write grant** on every guarded table:

```sql
revoke insert, update, delete on public.invoices from authenticated;
-- only the RPC (security definer, itself checking auth.uid()) may write it
```

That single line is what makes the safety stop a property of the database instead of a property of the
build the clinic happens to be running. `service_role` keeps its access for admin work and is never
shipped to a browser (`src/lib/supabase.js` already refuses to boot with such a key).

## Numbering

| number | scope | format | authority |
|---|---|---|---|
| patient code | clinic | `P-000123` | `clinic_counters('patient')` |
| invoice no | clinic + financial year (Apr–Mar, IST) | `INV/26-27/000123` | `clinic_counters('invoice', fy)` |
| token no | clinic + branch + doctor + IST day | integer | `clinic_counters('token', branch, doctor, day)` |

One table, one locked row per counter, incremented inside the writing transaction:

```sql
create table public.clinic_counters (
  clinic_id uuid not null, kind text not null, scope text not null default '',
  next_value bigint not null default 1,
  primary key (clinic_id, kind, scope)
);
```

Existing rows keep the numbers they already have. Gaps are fine; **duplicates are not**, and the
migration must detect them before it claims success (see acceptance 6).

## Idempotency

Every RPC takes `p_request_id uuid`, generated by the client and stored with the result:

```sql
create table public.write_requests (
  clinic_id uuid not null, request_id uuid not null,
  rpc text not null, result jsonb, created_at timestamptz not null default now(),
  primary key (clinic_id, request_id)
);
```

Replay returns the stored `result` instead of performing the act twice. A lost response becomes a
lookup: `public.write_status(p_request_id)` returns `pending | committed | absent`, so the desk can ask
"did that payment go through?" and get an answer that is not a guess.

## The RPC inventory (schema 29)

| RPC | replaces | notes |
|---|---|---|
| `upsert_patient(p_request_id, p_patient)` | `patients` | allocates the patient code on first insert |
| `book_appointment(p_request_id, p_appt)` | `appointments` | doctor session, closure and overlap checks inside the transaction; issues the token when the appointment is today |
| `issue_token(p_request_id, p_appointment)` | token callback | serialised per doctor per day |
| `save_consultation(p_request_id, p_consultation)` | consultations (+ invoices) | **one** transaction: consultation + appointment status + draft invoice + follow-up date; both numbers from `clinic_counters`; an unknown payload field is refused |
| `record_payment(p_request_id, p_payment)` | invoices | **done in 1.51.0** — append-only `invoice_payments` row under the invoice's row lock; `paid_paise` becomes the ledger's cached total |
| `reverse_payment(p_request_id, p_reversal)` | invoices | **done in 1.51.0** — owner-only, needs a reason, names the payment it undoes, and undoes it exactly once |
| `void_invoice(p_request_id, p_void)` | invoices | **done in 1.53.0** — owner only, a reason every time, refused while any payment stands (reverse each one first), keeps the bill and its number, and stamps `post_close` when the day was already closed |
| `close_day(p_request_id, p_close)` | day_closes | **done in 1.52.0** — per branch, per day, recomputed from the ledger under an advisory lock; late money marked, variance needs a note |
| `save_staff(p_request_id, p_staff)` / `set_staff_branches` | staff | seat limits and role changes authorised server-side |
| `save_clinic_settings(p_request_id, p_patch)` | clinics | branding/booking/branch changes, owner-only |

## Rollout — one table at a time

Each row is a separate, deployable step. The guard entry for that table is removed **in the same
commit** that repoints the UI at its RPC, and never before its tests pass.

The rows were taken out of order: **step 5 before step 4**. A visit is what the clinic does all day,
and `save_consultation()` raises the draft invoice itself, so the screen needed a *transaction*, not a
payment ledger. All eight rows have since landed, the last being the queue's attendance (schema 42), so the banner
that used to name what was still refused has nothing left to name and retired in 1.55.1.

| # | table | what must be proven first | stop lifted when |
|---|---|---|---|
| 1 | `patients` | code allocation under concurrent inserts, plus duplicate-code detection on legacy rows | **done in 1.47.1** — `upsert_patient` + counters + idempotency, grants revoked, the screen repointed, PGlite-verified |
| 2 | `appointments` / tokens | two desks issuing tokens for one doctor at the same instant never collide | **done in 1.48.0** — `issue_token_confirmed` + counters + idempotency + one-per-patient-per-day + the licence gate |
| 3 | `appointments` / bookings | two desks booking one doctor at 10:00 never both win — and **overlap**, not only equal start times | **done in 1.49.0** — `book_appointment` create+reschedule, per-doctor advisory lock, overlap refused (`23P01`), walk-in tokens exempt, idempotent, licence-gated; `appointments.insert` revoked. The optional exclusion constraint is at the end of this file |
| 4 | `invoices` / payments | lost response → `write_status` says committed, no second payment | **done in 1.51.0** — `record_payment` / `reverse_payment`: append-only ledger under the invoice lock, part payments, owner-only reversal with a reason, no write grant on the ledger, `invoices.insert` revoked. **Void done in 1.53.0** — `void_invoice`: owner only, a reason, refused while money stands, never a delete |
| 5 | `consultations` | one transaction covers consultation + status + invoice + follow-up, or none of them | **done in 1.50.0** — `save_consultation` writes the chart entry, its prescription number, the appointment status and (at the desk's request) the draft invoice in one transaction; `rx_number` and the invoice number come from `clinic_counters` under a row lock; edits keep the number and bump `rx_version`; a follow-up is stored only when dated; a recall tick is the same call with the visit id and one field (and does not bump the version); an unknown payload field is refused. Steps 4 and 6 are unchanged by this |
| 6 | `day_closes` | recomputed totals equal the ledger, under a concurrent payment | **done in 1.52.0** — `close_day` reads the ledger, not the screen: `totals.source = 'ledger'`, one drawer per branch, one close per (clinic, branch, day) under an advisory lock, late money marked `post_close`, a variance refused without a note |
| 7 | `staff` / `clinics` / `invites` | seat limits, role escalation and the invitation refused server-side | **done in 1.56.0–1.58.0** — `save_clinic_settings` (38), `save_staff` / `create_branch` / `set_staff_branches` (39), `invite_staff` / `revoke_invite` / `accept_invite` (40); a pending invitation counts against the plan, a withdrawn one is marked and its token stops working, and direct writes to all three tables are revoked |
| 8 | `appointments` / attendance | two desks pressing *called in* for one doctor never both win, and a third patient cannot enter a two-seat room | **done in 1.61.0** — `set_appointment_status()` (42): the row locked `for update`, the same per-doctor/day advisory lock `book_appointment()` takes, a state machine (`completed`/`cancelled` final, a no-show reinstatable), `p_expected` so a stale board is refused instead of overwriting, idempotent when the state is unchanged, `queue_room_limit()` read from the database, the licence still enforced, and the `[Arrived late HH:MM]` marker written where `token-policy.mjs` reads it |

## Acceptance — the tests that decide whether the stop may be lifted

Run against an **isolated** Supabase project (never the clinic's), with synthetic data:

1. Two sessions record a payment on one invoice at the same instant: exactly one ledger row survives
   per idempotency key, and the second gets the committed result rather than a second charge.
2. The response to a successful `save_consultation` is discarded (`kill` the client mid-flight): the
   transaction is either committed once or absent, never half.
3. Replaying a completed `p_request_id` performs nothing and returns the original rows.
4. A doctor with no branch access is rejected; a front-desk user cannot change a fee; a non-owner
   cannot change branding.
5. An old build writing directly to `invoices` is refused by the grant — the safety stop holds
   against a client that predates it.
6. The legacy migration reports zero duplicate invoice/token numbers, and every existing row keeps its
   number.
7. `audit_trail()` shows who wrote each row, from the RPC, with the request id for support.

### What `schema-pglite.mjs` proves today (steps 1, 2, 3, 5)

Against a real PostgreSQL engine with the shipped `supabase/schema.sql`, as signed-in seats rather than as
`postgres`: the patient code, the token number and both visit numbers are allocated by the server; a
replayed `p_request_id` returns the committed row and performs nothing; two bookings of one doctor's
10:00 leave exactly one row (and the walk-in queue still works); a visit commits its chart entry, its
prescription number, `status = 'completed'` and its draft invoice **together**, and re-saving the same
appointment edits the visit, keeps the prescription number, bumps `rx_version` and does not bill twice; a
payload field the function does not know about is **refused, not dropped**; a recall tick closes a
follow-up without moving the version the printed slip carries, while a change to the notes does move it;
a front-desk seat is refused the clinical write; and no seat can read `clinic_counters` or
`write_requests`.

And for payments (schema 33): a part payment appends one ledger row and leaves the bill `partial`; a
payment larger than the balance, one dated in the future, one with an unknown field, and one against a
void invoice are each refused inside the transaction; **no seat can append to the ledger or rewrite a
payment**, yet the front desk can read every row taken against a bill; a replayed request id is answered
without taking the money twice; only the owner may reverse, a reversal without a reason is refused, the
reversal names the payment it undoes, and the same payment cannot be reversed twice.

And for the day close (schema 34): the desk closes its own drawer and the database computes the figures
(`source: 'ledger'`), the cash expectation is the ledger's cash rather than the screen's, the method split
is stored, a drawer that does not match is refused until it carries a note, money taken after the close is
accepted and marked `post_close` against the closed day, the next sheet shows it as its own line instead
of changing the signed figure, a second branch closes its own empty drawer separately, a doctor is refused
the close, and `day_closes` cannot be written by any seat.

And for the void (schema 35): a front-desk seat is refused and told to ask the owner; a void with no reason
is refused, as is one carrying a field the function does not know; a bill with a payment standing against it
is refused with the count and the amount, and only becomes voidable after every payment has been reversed
one by one; the void then keeps the reason, the person and the time; a bill from a drawer already closed is
marked `post_close` against that close **and the stored sheet is byte-identical afterwards**; the bill keeps
its number with both ledger rows; a second void, and a replayed one, change nothing; and no seat can update
an invoice by hand any more — the visit transaction, the ledger and the void are the only ways a bill
changes.

What it cannot prove, and the reason the banner still exists: a live click-through on the clinic's own
deployment, a response lost mid-flight (the transaction is either committed or absent, but somebody has
to watch it happen), and concurrency between two real browsers rather than two SQL sessions.

## What this design still will not give you

- **Offline clinical writes.** Confirm-first means no network, no save. If the clinic needs offline
  consultation capture, that is a separate design (numbered locally, reconciled later) and it must not
  reuse this path.
- **Multi-device realtime.** Two devices will see each other's changes only after a refresh until a
  realtime subscription exists.
- **Clinical validation.** The vital-sign bounds in the consultation screen are sanity checks, not
  reference ranges, and that is untouched by any of the above.

## Effort, honestly

Schema 29 plus tests is the bulk of it — call it four to six working sessions for the SQL and the same
again for the UI swaps and their browser tests, with review at the end of each table. It is not a
weekend, and it is the only route from "do not use this build for patient care" to the opposite.

## The exclusion constraint (schema 31, applied by hand)

`book_appointment()` refuses an overlap inside the transaction. A constraint refuses it from **any**
writer, including the SQL editor, and survives every future code path. It is a data operation, so it is
not created by the paste — run these two statements as the project owner, in this order:

```sql
create extension if not exists btree_gist;

alter table public.appointments
  add constraint appointments_no_double_booking
  exclude using gist (
    doctor_id with =,
    tsrange(scheduled_on + scheduled_at,
            scheduled_on + scheduled_at + make_interval(mins => duration_minutes),
            '[)') with &&
  ) where (status <> 'cancelled' and token_no is null);
```

`make_interval(mins => duration_minutes)` and not `(duration_minutes || ' minutes')::interval`: the `||`
form goes through `anytextcat(anynonarray, text)`, which PostgreSQL marks **STABLE**, and an index
expression must be **IMMUTABLE** — it fails with `42P17: functions in index expression must be marked
IMMUTABLE`. Inside a plpgsql function body the same expression is fine, which is why schema 31's
`book_appointment()` can keep it and this statement cannot. `'[)'` makes the upper bound exclusive, so
10:00–10:20 and 10:20–10:40 are back-to-back and legal.

Three things to know before running it:

- **`btree_gist` is required.** Without it PostgreSQL answers `42704: data type uuid has no default
  operator class for access method "gist"` — the extension, not the constraint, is missing.
- **`branch_id` is deliberately absent.** A doctor cannot be in two places at once, and the column is
  nullable — a NULL never conflicts in an exclusion constraint, so including it would silently weaken
  the rule.
- **`token_no is null` is the whole point.** A queue legitimately holds several patients in the same
  window; without that clause the constraint would refuse the front desk's busiest screen and start
  failing token issuance.

Check the existing data first — walk-in rows are exempt, so this is about booked slots only:

```sql
select a.id, b.id, a.doctor_id, a.scheduled_on, a.scheduled_at, b.scheduled_at
  from public.appointments a
  join public.appointments b
    on b.doctor_id = a.doctor_id and b.scheduled_on = a.scheduled_on and b.id > a.id
   and coalesce(b.status,'') <> 'cancelled' and b.token_no is null
 where coalesce(a.status,'') <> 'cancelled' and a.token_no is null
   and a.scheduled_at < (b.scheduled_at + (b.duration_minutes || ' minutes')::interval)
   and b.scheduled_at < (a.scheduled_at + (a.duration_minutes || ' minutes')::interval);
```
