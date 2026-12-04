# Billing: payment ledger and invoice finalisation (proposed, prototype only)

This is a **proposal and a scratch-only prototype**, not a migration, not a fix
for this branch and not evidence that billing is safe. Nothing here is applied to
Supabase, staging or production. The client write stop in
`DURABILITY-REMEDIATION-STATUS.md` stays in force; it does not constrain direct
database callers, old clients or other writers.

## What the deployed-intended schema cannot guarantee today

`public.invoices` carries `paid_paise`, `method`, `payment_ref` and `paid_on` on
the invoice row itself. There is no payment table. Consequences:

- Money is a **mutable number on a mutable row**. Any writer can set
  `paid_paise` to any value up to `total_paise`; nothing ties it to events, an
  actor, or the day it was received.
- There is **no idempotency key**, so a retried request after a lost response can
  take a second payment and record it twice.
- `paid_paise <= total_paise` is enforced, but overpayment across two concurrent
  writers is a read-then-write race, not a constraint.
- **Credit** is a `method` value, so "clinic credit" can be recorded as money
  received even though no money arrived.
- A **bill-level discount combined with GST** is refused by the browser
  (`src/lib/billing-safety.mjs`), not by the database, so imports, scripts and
  old clients can create that combination and leave the tax split ambiguous.
- Voiding an invoice that has money on it is guarded in the app by
  `voidRequiresReconciliation`, but the row-level rule is not a database rule.
- Reports and day closes read `paid_paise`; if it drifts from what was actually
  collected, the daily sheet and the collections report are wrong together and
  nothing detects it.

## Proposed contract (for review)

1. **Append-only ledger.** One row per receipt: clinic, invoice, amount,
   method, received date, reference, `recorded_by`, idempotency key. No UPDATE,
   no DELETE; corrections are compensating entries that require a reason.
2. **`method` excludes credit.** Credit, write-off and insurance pending are
   billing states, not receipts.
3. **Idempotent recording.** Caller-supplied key per clinic. A replay returns the
   recorded payment and the current invoice state; a reused key with different
   amounts is an error, never a silent second payment.
4. **Serialisation.** The invoice row is locked for the duration of the
   transaction, and `amount <= total - paid` is re-checked under that lock.
   Overpayment is a typed refusal.
5. **Derived invoice totals.** `paid_paise`, `status`, `paid_on`, `method` and
   `payment_ref` are derived from the ledger and checked before commit (deferred),
   so a writer that touches one side without the other is refused.
6. **Void needs reconciliation.** An invoice with money on it cannot be voided;
   refund/void handling is a separate, explicit workflow.
7. **Bill discount with GST blocked** at the database for manual review; staff
   use reviewed line-level discounts.
8. **Read-back by key** for ambiguous network outcomes, scoped to clinic staff.

## Scratch-only prototype evidence

`supabase/prototypes/scratch-billing-ledger.sql` with
`scripts/qa/scratch-billing-ledger-test.sql` implements the shape above and
refuses to run outside a Unix-socket connection to a database named exactly
`myclinic_lockdown_scratch`, at schema 22, with the write-stop absent, an explicit
acknowledgement, and no previous install. On isolated PostgreSQL 17.12 with stub
Auth and fictional money, all 18 assertions passed on a fresh database and again
on a rebuilt one:

| Hazard | Prototype behaviour |
| --- | --- |
| Retried request double-charges | Same key returns the recorded payment; one ledger row |
| Reused key, different amount | `payment:idempotency-mismatch` |
| Overpayment | `payment:overpaid` (also under concurrency, below) |
| "Credit" recorded as received | `payment:method` |
| Ledger edited or deleted | `payment:immutable` |
| Ledger row added without updating the invoice | `payment:ledger-mismatch` at commit |
| `paid_paise` changed without a ledger row | `payment:ledger-mismatch` at commit |
| Void with money on the invoice | `payment:void-reconciliation` |
| Payment on a draft or void invoice | `payment:draft` / `payment:void` |
| Money dated before the invoice or in the future | `payment:date-before-invoice` / `payment:future` |
| Bill discount with GST (any writer) | `billing:discount-tax-review` |
| Cross-clinic payment or lookup | `payment:forbidden`, empty lookup |
| Ambiguous outcome | `myclinic_scratch_payment_status(key)` for clinic staff only |

Manual two-session checks (both transactions sleeping 1 s first), on a 1000-paise
invoice:

- two simultaneous 700 payments → one recorded (700, partial), the other refused
  `payment:overpaid`, ledger holds exactly one row;
- two simultaneous 500 payments → both recorded, ledger sums to 1000, invoice
  becomes `paid` with no deferred-check failure.

That is row-lock serialisation inside one local cluster with stub Auth. It is not
proof for hosted Supabase, not a payment-provider reconciliation, and not
multi-device evidence.

## What the prototype deliberately leaves open

- **History.** Existing invoices have `paid_paise` with no events. A migration
  must not invent receipts: every non-zero legacy balance needs an explicit,
  reviewed reconciliation decision (and `docs/SECURITY.md` already records that
  legacy invoices lack encounter linkage). Until then the deferred check would
  fail on such rows.
- **Refunds, voids and write-offs.** Compensating entries, approval roles and
  effect on day closes and reports are undecided.
- **Provider reconciliation.** UPI/card settlement matching, chargebacks and
  gateway callbacks are out of scope here; a ledger row is not a settlement.
- **Day closes and reports.** They currently read `paid_paise`; whether they
  should read the ledger, and how a reopened day interacts with a late receipt,
  needs finance sign-off.
- **Immutability is not absolute.** The table owner and superuser can still
  change data; only grants, the trigger and the audit trail deter it. Logical
  replication and backups carry the rows elsewhere.
- **Concurrency beyond one cluster**, multi-device desks and real provider
  traffic are untested. Nothing here authorises live financial operations.
