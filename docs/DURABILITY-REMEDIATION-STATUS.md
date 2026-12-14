# Durability remediation: safety stop, not production completion

This branch is an **interim mitigation**, not the requested finished system and not a release for real patient care or financial operations. It is intentionally not deployed.

## Current behavior

- Live writes through the queue-backed store path to **patient records**, appointments (including
  tokens), consultations, invoices (including payments), day closes, staff, branch creation and staff
  branch changes fail closed, online or offline. **Exception:** the single-row clinic *settings* update
  (`name`, fees, hours, branding, booking link, GST/UPI) is allowed live through `updateNow` only —
  refused offline, read-then-write with an `updated_at` version check, persisted from the server's
  response, and restricted to the clinic owner by RLS. No queue entry is ever created on that path. Patient records were the last gap: a row queued into a live workspace is a record the operator believes exists, and a patient code allocated on the client can collide. The UI warns that forms are not saved drafts. Existing records can still be viewed. Demo mode remains fictional and functional.
- Old queued changes to those tables (including day closes and staff) are retained and block the entire replay queue, to avoid applying older unsafe operations out of order. The operator must arrange a careful, authorized manual reconciliation; do not clear browser data or assume a change did or did not reach the server. Sign-out is blocked while any device queue or conflict is unresolved. No automated reconciliation or safe export has been supplied.
- Outbox persistence errors and corrupt queues no longer count as a successful enqueue. Live optimistic state changes occur after queue persistence. Conflicts from replay are saved before queue removal. Same-tab writes appended while replay runs are retained, and update coalescing is disabled on the store path. Sign-out refuses to erase queues and persisted conflicts, including those belonging to other accounts.
- These safeguards use browser localStorage, which is not a durable database, is not encrypted by this app and can be cleared, evicted, or modified. They are **not a cross-tab transactional lock**. Never use multiple tabs/devices to exercise these queues with real data. Browser crashes and the gap between a server commit and a lost response remain unresolved. No clinical or billing offline draft facility is included.
- Client guards do not constrain direct database clients, old deployed builds, public booking RPCs or other server-side writers. Public booking and existing RLS were not changed. These mitigations cannot enforce the policy on their own and must not be deployed as a production safety control.

## Required to complete the requested step

1. Design transaction-safe, branch- and role-authorized PostgreSQL RPCs for appointments/tokens, consultation with related appointment and invoice, invoices, and payments. Use an immutable payment ledger, enforce constraints, and decide atomic boundaries with clinic stakeholders.
2. Allocate patient, prescription, invoice and token numbers server-side, with clinic/branch, doctor/date and financial-year rules agreed and tested. Prevent collisions, invalid reuse and unapproved client-supplied numbers.
3. Implement stable idempotency keys and a status lookup/reconciliation flow for ambiguous network outcomes; no blind retries or false confirmations. Connect the UI only to confirmed results and keep unnumbered drafts separate if drafts are desired.
4. Cover every writer including public booking, old clients and privileged integrations with database-side authorization and constraints. Design migration of legacy queues, with explicit manual reconciliation and PHI-safe recovery; do not replay blindly.
5. Apply the migration to an isolated Supabase project. Test RLS, branch/role isolation, simultaneous requests, rollback, response loss, reconnects, multiple tabs and devices, and backup/restore with synthetic data. Obtain clinical and finance acceptance before rollout.

No scratch Supabase project or credentials were available for this iteration. Later follow-up used an isolated local PostgreSQL runtime with simplified Auth stubs; see the scratch-only prototype section below. Demo and local tests do not validate a real Supabase deployment, actual authentication, full concurrency or operational recovery.

## Consultations screen follow-up

The consultation screen now reports billing and follow-up errors, validates nested vital inputs, uses inclusive local-day date filters and opens the Follow-ups screen for its overdue-plus-upcoming count. “Write notes” replaces the misleading “Resume” action; unsaved consultation notes are not persisted as drafts.

In demo mode, a consultation or appointment association is used to find existing non-void invoices before billing; a standalone legacy visit or an unsupported/unknown appointment type requires manual billing review instead of a guessed invoice. This is a **demo safeguard**, not a database uniqueness guarantee. Legacy invoices without a reliable association cannot be identified automatically. (**Update, 1.66.1:** the server-side work landed in 1.50.0 as schema 32 — `save_consultation()` raises the draft invoice in the visit's own transaction, one invoice per appointment, numbered from `clinic_counters` — so the live block this paragraph describes was removed from the consultations list. The front desk still bills through `save_invoice()`; the visit path is the doctor's and the owner's.)

The vital input bounds implement the existing temperature, pulse and SpO₂ checks, with broad numeric sanity checks for other vitals. They are not validated clinical reference ranges and may prevent entry of a genuine critical value. A clinician must approve an age-appropriate validation and override policy before clinical use; the current screen is not suitable for patient care.

## Token queue follow-up

Queue and billing UI fixes in this branch apply to fictional demo workflows; the existing live safety stop above still applies. Reusing a token uses its recorded patient, doctor and visit type; ambiguous multiple tokens require manual review. Appointment-specific billing carries and validates the appointment and doctor, and avoids guessing fees or matching unrelated/ambiguous invoices. Historical and future queue attendance/issue actions are disabled. Counts follow the doctor filter, distinguish booked from checked-in, and unknown wait times are not estimated from scheduled times. Late-arrival updates reject a full note instead of truncating it. Priority is a staff-visible flag requiring manual action, not automatic triage or reordering.

The opaque public display exposes only called token numbers, not patient or doctor details. Since numbers are allocated per doctor, different people can have the same number; the display asks everyone to wait until staff personally call them and must not be used as independent authorization to enter. The display and live board are not reliably synchronized between devices. Timestamp-based wait metrics will remain unavailable unless reliable arrival and call timestamps are actually recorded; this change does not add that capture.

The issue form rechecks the local state at submission, and calling is serialized per doctor in one tab, but these are **not** cross-tab/device locks or server confirmation. Token allocation, same-patient uniqueness, capacity, invoice uniqueness and other workflow transitions require authorized, atomic and idempotent server transactions with safe numbering and reconciliation. The legacy token RPC and database indexes do not establish all those guarantees, and other server or public writers can bypass the client block. Do not use this branch for real care or billing or deploy it as a safety control.

Verification used Node 26: 795 automated tests, 28 security checks and 29 audit checks passed. Fictional Chromium queue, billing, consultation, appointment and patient workspace tests passed; synthetic print checks exercised Chromium/Firefox/WebKit token layouts and generated 24 invoice PDFs plus a token PDF and PNG. PDF content, bounds and token dimensions were checked; UPI QR decoding, physical printers and accessibility/screen-reader operation were not checked in this run. No isolated database, multi-device concurrency or production validation was performed.

## Appointments screen follow-up

In the fictional demo, appointment saves recheck the selected doctor's full working session, clinic/doctor closures and local interval conflicts, including duration changes. Closed days now propagate into the day and week boards. Attendance is limited to today's booked appointments; historical and completed records cannot be rescheduled through this workspace. Undo checks the current local status, working hours and overlap before restoring a cancelled or missed appointment. These are client-side checks, not transactional concurrency guarantees. The form now uses an actual selected doctor when no next-free slot exists, and no-show and conflict messages no longer misstate the action or patient.

**No-show policy in this branch:** a no-show keeps the interval reserved until staff explicitly select **Cancel & release** and confirm. The desk scheduler and fictional public-booking busy list now match the existing schema 21 partial index and public booking RPC, which exclude cancelled appointments but not no-shows. Undo of a cancellation is refused if another local appointment occupies the interval. This is a conservative compatibility choice, not a database migration or a redesign of no-show workflows; staff should review the policy before real deployment. The existing index prevents matching start times but does not itself enforce arbitrary duration overlaps, and separate writers can still race or bypass these client checks. Token-queue workflows and public/other server writers require the transactional redesign described above.

The fixes were exercised with fictional Chromium fixtures including closures, stale selections, overlap, undo, historic/completed records, no-show release, and a 390px layout, plus existing appointment, queue and consultation browser regressions. No scratch PostgreSQL/Supabase, live bookings, multi-device races, physical devices or clinical acceptance were tested. The live write stop is unchanged and this branch remains unsuitable for real care or billing.

## Follow-ups screen follow-up

New consultations now create a recall only if the clinician explicitly enters a follow-up date; existing recalls are not automatically modified or cleared. In the fictional demo, the recall Book action carries patient, treating doctor, follow-up type and the advised date (or today if overdue). A possible existing booked follow-up is flagged for manual review; it is not automatically treated as satisfying the recall. Reminder drafting respects WhatsApp opt-out and usable-number checks, removes unsupported doctor-availability claims, keeps copied/opened items actionable until staff mark them sent, and skips only the current day. The recall composer logs copies through the same demo path. Combined balances are no longer attributed to a single invoice. All queued drafts and qualifying lapsed patients can be reached; KPI labels match their selected window.

Follow-ups screen reminder actions, including copy, opening WhatsApp, sent and skip, are deliberately disabled in live mode until server-confirmed logging and cross-device deduplication exist; closing a follow-up remains blocked by the existing clinical-write safety stop. This is a screen/client restriction only: other messaging surfaces, old clients, public/server paths and privileged database clients are not blocked by it. No message delivery is verified by this app; "sent" is a staff assertion. No cross-device or transactional guarantee was added.

A proposed **schema 22** migration narrows financial (`balance`, `invoice`) reminder reads/inserts to owner/front desk and makes reminder kind and clinic immutable. The live client additionally filters those kinds from doctor reminder queries. The migration has **not** been run, applied or tested on PostgreSQL/Supabase; an older database retains its original broader policy until migration is safely reviewed and applied. Kind-based controls do not classify historical mislabelled bodies, protect cached data, enforce branch isolation or prevent a writer from putting sensitive content under a different kind. Review historical reminders, permissions, branch scope and migration compatibility with synthetic data in an isolated database before any rollout. The SQL regression suite has been updated but has not been executed here.

The fictional browser checks include opt-out, booking context, copy/open/sent/skip behavior, failed clipboard/popup, possible booked recalls, large queues and explicit versus blank clinical follow-up dates. They did not send WhatsApp messages or validate live authentication, server policies or synchronization. This branch remains a no-go for real care or billing.

## Patients screen follow-up

In the fictional demo, the patient chart no longer attaches an upcoming appointment to a new consultation without an explicit appointment selection. Same-day upcoming appointments are sorted by time. A chart shows an appointment invoice only when a unique consultation and invoice share the explicit appointment ID; otherwise billing requires review rather than a date-based claim that a visit is billed or unbilled. Existing standalone or ambiguous invoices cannot be reliably associated with a particular visit. This does not provide a consultation-to-invoice schema or server-side uniqueness guarantee.

The register hides archived patients by default, offers an archived view, and editing does not alter archive status. Restore requires an explicit confirmation and the owner/doctor UI capability. Active patient pickers omit archived records while historical links remain available. **The archive/restore role restriction is a client control only:** current patient update policies permit front-desk updates and do not establish column-level server enforcement. Do not treat this UI as a security boundary; a server-enforced role check and isolated database tests are still needed.

Front-desk completed-appointment dates are normalized for register display, sorting, filtering and export. Future-dated visits are excluded from prior-visit summaries, and future chart entries are flagged for verification. Approximate ages are checked as whole years from 0 to 130, including preserving age zero; clinician approval and server-side validation are still necessary. Dues controls and the exported dues column are omitted when invoices are not readable. CSV text beginning like a spreadsheet formula is prefixed to reduce formula-injection risk; this is not a guarantee for every spreadsheet importer or subsequent re-save.

These are client/demo improvements only. No live database, multi-device concurrency, real patient care, clinical acceptance, or production deployment was tested. The live finalization stop and the required server-side work above remain unchanged.


## Billing screen follow-up

Void invoices no longer offer a payment QR, collection action or WhatsApp invoice request, and void balances are excluded from the billing list totals. New invoices start unpaid; receiving money requires an explicit amount and method, and clinic credit cannot be recorded as a receipt. Invalid dates, quantities, money and overpayments are rejected. A clinician-selected doctor updates an untouched default fee, but an explicitly edited price is retained. Per the user's decision, bill-level discounts with GST are blocked for review; reviewed line discounts remain possible. The tax policy and rates still require an accountant's approval.

In the fictional demo only, each newly entered payment is recorded as a separate event on the local invoice record. The Billing and Day Close screens calculate tracked receipts by event date and method. Older cumulative payments are **not converted into invented events**: incomplete or inconsistent histories, and void invoices with prior payments, require reconciliation. Day-close finalization, copying and export are blocked when history is incomplete. Dashboard still uses invoice-issue-date aggregates and last-method approximations, labelled as unsuitable for reconciling collections. Reports has since been changed as described below.

Live day-close writes have been added to the existing client-side finalization stop, including older queued day-close operations; those queues must not be cleared or blindly replayed and require manual reconciliation. This may block the whole replay queue. The demo's embedded `payment_events` are not a database schema, durable immutable ledger, server transaction or idempotency mechanism. Live payment, invoice and day-close operations remain disabled, and other clients or server writers can bypass these client controls. A server-authorized, atomic payment ledger with reconciliation, safe numbering, refund/void accounting, branch isolation and coverage of all writers is still required. No database migration or legacy payment reconstruction was attempted.

Demo invoice numbers use the maximum of all local branch records in that fiscal year, but this is not an atomic cross-tab/device or server allocator. The fixes were checked with fictional browser data; no actual money, real messages, database, multi-device races, physical printing or production deployment were involved. This branch remains unsuitable for real care or billing.

### Day Close demo safeguards (feature branch)

- Closed demo sheets read their stored snapshot; invalid or incomplete snapshots do not silently use current totals. Legacy snapshots are marked unverified and cannot be copied or exported. Current billing checks are labeled separately from the snapshot.
- Billing checks retain the appointment and doctor for a new invoice. Unlinked or otherwise ambiguous invoices require human review; the check only sees records available in the current scope and does not prove absence of a duplicate at another branch or on another device.
- Invalid counted cash is blocked; blank remains an explicit uncounted close. Financial figures display paise, and CSV note text uses spreadsheet-formula escaping.
- New-patient counts are explicitly clinic-wide, not branch counts. Historical open-day figures are current-record reconstructions, not an as-of ledger; closing, copying, exporting and historical reopen are disabled until trustworthy historical accounting exists.
- Non-cash methods are labeled as recorded rather than settled. Reopening in demo retains the previous snapshot in local demo history, which is neither immutable nor a server audit trail.
- Live Day Close hides figures and blocks close, reopen, copy and export pending server-confirmed accounting. No server ledger, cross-device duplicate prevention, tamper-proof close history, database migration, or production deployment was implemented or validated by these demo changes.


### Reports screen safeguards (feature branch)

- Live financial figures and export are disabled pending server-confirmed accounting. Demo receipts use individually tracked payment dates and methods, including older invoices. Incomplete or inconsistent histories, invalid invoice records, duplicate event IDs and paid voids block demo financial figures and export rather than manufacturing totals.
- Doctor filtering is applied consistently to appointments, consultations and invoices. Doctors see their own clinical report in the client and no financial columns or exports. Only an owner may export demo payment events, with scope and demo status in the CSV and no patient identifiers. These are client controls; server RLS must still be independently verified, particularly for clinician-to-clinician record isolation.
- Current outstanding includes older invoices and is explicitly not an as-of balance. Billed category breakdown is withheld when bill-level discounts, missing lines or mismatches need manual review; no unapproved discount allocation is performed.
- New patient registration counts are labeled clinic-wide. Utilisation is an estimate based on assigned active doctors, configured sessions, closures and booking intervals. Appointment outcomes and front-desk footfall disclose their actual definitions.
- These safeguards do not provide a live payment ledger, authoritative historical invoice/void state, proof of bank settlement, server-enforced report authorization, or cross-device reconciliation. No live database, migration or production deployment was tested.

### Doctors & staff: demo corrections and live stop

The fictional demo restricts management controls and local store staff changes to an active owner; protects the owner from deactivation, removal or role changes; rejects invalid/blank fee values; applies seat limits when a seat is added, reactivated or moves category (not to ordinary same-category edits); and counts active seats. Demo-added doctors inherit valid split clinic sessions and the entered specialty and qualification; no invitation is sent. Owner branch badges state all-active-branch access and owner branch assignment controls are hidden. These checks are client/demo behavior, not a server authorization boundary or a cross-tab transactional seat cap.

In live mode the client blocks staff create/update/delete, staff-branch assignment, invitation creation/withdrawal and in-app invitation claims. Existing pending invitation links are not offered for copying; expired invitations are not reused or reissued. The sign-up/onboarding screens explain the pause. This is a **temporary interruption**, not a completed live invitation system or a fix for expired invitation reissue. Previously queued staff writes are retained and block replay of the entire outbox; do not clear browser data or blindly replay them. Arrange authorized manual reconciliation of what may have reached the server. Other clients, old deployments, direct database calls and RPCs are not stopped by these client changes.

Before enabling live staff operations, implement and test server-enforced active-owner and owner-protection rules, atomic seat and branch checks, invitation details and clinic-session defaults, expiration/withdrawal/reissue with a concurrency-safe uniqueness strategy, verified email/token claims, and server-confirmed responses with ambiguous-outcome recovery. Inspect the actual grants and caller authorization of `SECURITY DEFINER` branch helpers; restrict privileges and add explicit authorization as necessary. None of these database remedies or a possible exploit have been validated here. Test with a disposable Supabase project, real roles and concurrent synthetic requests before rollout. No schema migration, production deployment, database, multi-device concurrency or real invitation delivery was tested.

### Subscription screen: demo corrections and live safety stop

The expired-licence banner now links to the patient register's CSV export instead of promising a complete clinic export. This is a filtered register export, **not a complete backup**. The subscription summary labels catalogue prices as catalogue prices rather than payments. Annual pricing copy now states the 20% discount accurately; the application does not compute tax, proration, cancellation terms or settle subscriptions.

In the fictional demo, plan changes preserve the recorded subscription status and end date and check active doctor, front-desk and branch usage; billing fields are restored when the form reopens. Demo renewals require a new reference (a repeat of the immediately previous reference is refused) and are explicitly described as simulated. There is no complete history or durable deduplication of references. Used trials cannot be restarted in the demo. Grace remaining is derived from the seven-day boundary, expiry uses the actual timestamp and month additions clamp to the end of the destination month in UTC. The licence view refreshes periodically and the client write gate evaluates its expiry again at action time. These calculations are client behavior; time-zone policies, clock trust, and live server behavior still need verification.

Live local plan change, renewal and trial actions are blocked through the store and both Subscription and Settings UI entry points. Central licence checks remain available. No server-confirmed renewal, provider payment verification, refund/proration decision or idempotent payment event is implemented. Existing direct database/RPC callers and old clients bypass this client stop, and Central synchronization and privileges were not tested against a live service. The reviewed `license_state()` response does not return a non-central billing-period start; the UI leaves it blank rather than inventing one. This is not a database fix.

Before enabling live changes, inspect and test deployed role grants, RLS and SECURITY DEFINER privileges, restrict direct owner updates where appropriate, implement server-authorized and concurrency-safe plan/branch/seat transitions, add a reviewed payment confirmation and idempotency/reconciliation flow, and return authoritative dates and billing details. Decide tax, proration, plan-term semantics and partial versus full data-export policy with stakeholders. Apply and test any migration only in an isolated project with synthetic users and concurrent requests. No subscription database migration, scratch/live database, provider payment, real export, external Central service or production deployment was tested here; this branch remains unsuitable for real patient care or financial operations.

Verification for this iteration: Node 26 ran 842 automated tests, 28 security checks and 29 audit checks; the fictional Subscription Chromium script passed the documented demo cases and mobile width. An adjacent Doctors & staff browser rerun timed out after the invalid-fee check (a separate focused edit-dialog smoke passed); it was not a full regression pass. These checks do not establish live or server security.


## Scratch-only billing ledger prototype (follow-up)

Billing has no payment table: `paid_paise`, `method`, `payment_ref` and `paid_on` live on the mutable invoice row, so any writer can change them, a retried request can charge twice, and a bill-level discount with GST is refused only by the browser. `docs/BILLING-LEDGER-CONTRACT.md` records the proposed contract; `supabase/prototypes/scratch-billing-ledger.sql` and `scripts/qa/scratch-billing-ledger-test.sql` are a **scratch-only prototype** of it. Like the write-stop, they refuse to run outside a Unix-socket connection to a database named exactly `myclinic_lockdown_scratch`, at schema 22, with an explicit acknowledgement, and the script refuses a second install. They are not in `schema.sql`, have no release migration, and were not applied to Supabase, staging or production.

On isolated PostgreSQL 17.12 with stub Auth and fictional money, 18 assertions passed on a fresh database and again on a rebuilt one: an append-only ledger that refuses update and delete; idempotent recording keyed per clinic with a typed mismatch on reuse; `payment:overpaid`; `payment:method` for "credit"; deferred checks that refuse a ledger row the invoice does not reflect and a `paid_paise` change with no ledger row; `payment:void-reconciliation` for an invoice holding money; refusals for draft, void, future-dated and pre-invoice payments; `billing:discount-tax-review` for a bill discount combined with GST for **any** writer; cross-clinic refusal and an empty lookup. Two manual two-session checks on a 1000-paise invoice showed one 700 payment accepted and the concurrent 700 refused, and two concurrent 500 payments both recorded with the invoice reaching `paid` and the ledger summing to 1000.

This does not make billing safe. Existing invoices hold `paid_paise` with no events, so a real migration must reconcile legacy balances by hand rather than invent receipts; refunds, voids and write-offs are undecided; UPI/card settlement, chargebacks and gateway callbacks are outside its scope; day closes and reports still read `paid_paise`; and table owners or superusers can still change data. Hosted grants, real Auth, multi-device behaviour and production concurrency remain untested. See `docs/BILLING-LEDGER-CONTRACT.md` for the open decisions.

## Scratch-only server write-stop prototype (follow-up)

A **scratch-only, non-release prototype** is in `supabase/prototypes/scratch-write-stop.sql`. It is intentionally not included in `schema.sql`, and cannot run without a Unix-socket connection to a database named `myclinic_lockdown_scratch` and an explicit session acknowledgement. These checks reduce accidental execution but do not establish that a database is safe: operators must never use the test against a shared or real database. Nothing was applied to Supabase, staging or production.

It stops INSERT, UPDATE, DELETE and TRUNCATE on appointments, consultations, invoices, day closes, clinics and staff via always-enabled statement triggers. In the isolated PostgreSQL 17.12 test, it also stopped an owner-authorized payment update, a synthetic SECURITY DEFINER write, a service-role-like RLS bypass, and anonymous public booking and cancellation; the failed booking rolled back its intermediate new patient. Eight concurrent update attempts were refused. Public booking, cancellations, staff changes, onboarding and clinic settings would all be interrupted by such a stop. It is **not a deployable migration**, not an idempotent payment ledger, and does not authorize any real operation. Owners/superusers can disable triggers or change schema; unlisted tables, integrations and external systems remain outside its scope. Activating DDL waits for locks; work committed before activation is not reconciled. `ENABLE ALWAYS` may stop logical replication, so real activation would require a separate, reviewed runbook and testing.

Local PostgreSQL was run in a temporary, socket-only cluster with simplified `auth.uid()`/`auth.jwt()` stubs and fabricated `anon`, `authenticated` and `service_role` roles. The existing `schema.sql` and `schema-tests.sql` completed through `ALL SQL OK` before installing the prototype. Added fictional tests exercised the schema 22 kind-based reminder permissions for a doctor, desk, owner and another clinic. These tests do **not** establish actual Supabase grants, hosted Auth, RLS, schema deployment, payment-provider behavior, production concurrency or recovery. Schema 22 still does not solve legacy misclassified reminder bodies or branch isolation.

The preflight rejected a wrong database, a missing acknowledgement and a second installation; the base schema and existing SQL tests also passed when rerun on the separate unprotected local database.

### Legacy token issuance (`issue_token`)

A separate defect was reproduced before `issue_token` reaches its write: its `generate_series(time, time, interval)` call has no matching function on the tested standard PostgreSQL 17.12, so the RPC fails with `42883`. This is not presented as a production reproduction and the write-stop does not fix it.

**Do not repair that call in the branch.** `scripts/qa/scratch-token-diagnostic.sql` deliberately converts the two time arguments to local timestamps **inside a transaction that always rolls back**, purely to see what the rest of the legacy function does. With fictional fixtures on a fresh disposable database it recorded:

- a token issued at 09:15 on a date both the clinic and the doctor had listed as **closed**;
- that appointment **overlapping** an existing 09:00–10:00 booking (collision checks compare exact start times only, ignoring `duration_minutes`);
- fixed 15-minute candidate steps from `day_start` instead of the doctor's `slot_minutes` or the requested duration;
- an identical repeat call (a retry) creating a **second appointment and token** for the same patient/doctor/day — no idempotency key, no same-patient rule;
- a fallback to the current wall-clock time when no candidate slot was free;
- an active **front-desk** staff row accepted as the treating doctor;
- branch set only incidentally by the `appointments_tag_branch` trigger, and the advisory lock shared by no other writer.

The script itself asserts the original error, the temporary patch, the observations above, and that both the fixtures and the patched function definition are restored by `ROLLBACK`. It requires the exact database name `myclinic_lockdown_scratch`, a Unix-socket connection, schema 22, and a fresh database without the write-stop installed. It is diagnostic evidence from stubs, **not** a fix, migration or production verification.

The replacement has to be agreed before it is written: idempotency keys, duration/closed-day/session-aware availability, constraint-level (not function-only) uniqueness and interval exclusion, role and branch authorization, typed errors, audit of the acting staff member, and every writer including `public_book` taking the same lock or constraint. `docs/TOKEN-ISSUE-CONTRACT.md` records the proposed contract, the open clinical/front-desk decisions and the verification still outstanding. The staff-visible priority flag and the client write stop stay as they are; neither is a substitute.

A **scratch-only design prototype** of that contract now exists at `supabase/prototypes/scratch-token-contract.sql`, tested by `scripts/qa/scratch-token-contract-test.sql`. Both refuse to run outside a Unix-socket connection to a database named exactly `myclinic_lockdown_scratch`, at schema 22, with the write-stop absent and an explicit acknowledgement, and the prototype refuses a second install. On isolated PostgreSQL 17.12 with stub Auth and fictional fixtures, 17 assertions passed on a fresh database and again on a second fresh database: replay returns the recorded appointment; a reused key with a different duration is refused; a 30-minute visit makes the next start 09:30; a full day is `token:full`; closed dates, front-desk-as-doctor and cross-clinic callers are refused; a direct overlapping insert is stopped by the exclusion constraint rather than by the function; cancelling releases the interval; a retry still answers after the day is marked closed; and the status lookup leaks nothing to another clinic. A manual two-session check (both transactions sleeping 1 s before issuing a 30-minute token for the same doctor and day) produced tokens 1 and 2 at 09:00 and 09:30 with no overlap.

This prototype is **not** a migration, not in `schema.sql`, and was not applied to Supabase, staging or production. It shows the design is expressible and testable; it does not prove hosted grants, real Auth, time zones, multi-device behaviour, or that `public_book` and other writers behave sensibly when the constraint refuses them. Adding the exclusion constraint to a database with historical overlapping bookings would fail, and `btree_gist` availability in the hosted project is unverified. The legacy `issue_token` is deliberately left broken and unreferenced by the app's store path. The open decisions are listed in `docs/TOKEN-ISSUE-CONTRACT.md`.

To repeat locally, create a new disposable `myclinic_lockdown_scratch` database over a Unix socket, execute `scripts/qa/postgres-scratch-bootstrap.sql`, then `supabase/schema.sql`, then the existing `supabase/schema-tests.sql`, and finally `scripts/qa/scratch-write-stop-test.sql` with `ON_ERROR_STOP`. The final test commits fictional fixtures and installs a blocking stop: destroy the scratch database afterwards. Never point this process at a shared database, even one with the same name.

### Reproduction commands (disposable local cluster only)

Start a fresh local PostgreSQL cluster with TCP disabled and a private Unix socket; the scripts create global test roles and `auth` stubs, so the **entire cluster must be disposable**. The following assumes `PGSOCKET` points to that socket and `PGPORT` to its port, `psql`/`createdb` are from that cluster's PostgreSQL installation, and the current directory is the repository root. Check the socket and port carefully before running:

```sh
export PGHOST="$PGSOCKET" PGPORT
createdb myclinic_lockdown_scratch
psql -X -v ON_ERROR_STOP=1 -d myclinic_lockdown_scratch -f scripts/qa/postgres-scratch-bootstrap.sql
psql -X -v ON_ERROR_STOP=1 -d myclinic_lockdown_scratch -f supabase/schema.sql
psql -X -v ON_ERROR_STOP=1 -d myclinic_lockdown_scratch -f supabase/schema-tests.sql
# optional: legacy token diagnostic — rollback-only, needs a database with no write-stop installed
psql -X -v ON_ERROR_STOP=1 -d myclinic_lockdown_scratch -f scripts/qa/scratch-token-diagnostic.sql
# optional: scratch token contract prototype — fresh database, no write-stop installed
psql -X -v ON_ERROR_STOP=1 -d myclinic_lockdown_scratch \
  -v scratch_ack=I_UNDERSTAND_THIS_IS_A_DISPOSABLE_SCRATCH_DESIGN_PROTOTYPE \
  -f supabase/prototypes/scratch-token-contract.sql
psql -X -v ON_ERROR_STOP=1 -d myclinic_lockdown_scratch -f scripts/qa/scratch-token-contract-test.sql
# optional: scratch billing ledger prototype — fresh database, no write-stop installed
psql -X -v ON_ERROR_STOP=1 -d myclinic_lockdown_scratch \
  -v scratch_ack=I_UNDERSTAND_THIS_IS_A_DISPOSABLE_SCRATCH_DESIGN_PROTOTYPE \
  -f supabase/prototypes/scratch-billing-ledger.sql
psql -X -v ON_ERROR_STOP=1 -d myclinic_lockdown_scratch -f scripts/qa/scratch-billing-ledger-test.sql
psql -X -v ON_ERROR_STOP=1 -d myclinic_lockdown_scratch -f scripts/qa/scratch-write-stop-test.sql
# After inspecting results, drop only the verified disposable test database:
dropdb myclinic_lockdown_scratch
```

The focused SQL checks are repeatable with a newly created database. The eight independent concurrent update attempts and preflight checks were additional manual local checks, not part of the SQL script. The earlier Node 26 test/build verification is separate from the database test.
