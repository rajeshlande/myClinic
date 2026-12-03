# Durability remediation: safety stop, not production completion

This branch is an **interim mitigation**, not the requested finished system and not a release for real patient care or financial operations. It is intentionally not deployed.

## Current behavior

- Live writes through the store to appointments (including tokens), consultations and invoices (including payments) fail closed, online or offline. The UI warns that forms are not saved drafts. Existing records can still be viewed. Demo mode remains fictional and functional.
- Old queued changes to those tables are retained and block the entire replay queue, to avoid applying older unsafe operations out of order. The operator must arrange a careful, authorized manual reconciliation; do not clear browser data or assume a change did or did not reach the server. Sign-out is blocked while any device queue or conflict is unresolved. No automated reconciliation or safe export has been supplied.
- Outbox persistence errors and corrupt queues no longer count as a successful enqueue. Live optimistic state changes occur after queue persistence. Conflicts from replay are saved before queue removal. Same-tab writes appended while replay runs are retained, and update coalescing is disabled on the store path. Sign-out refuses to erase queues and persisted conflicts, including those belonging to other accounts.
- These safeguards use browser localStorage, which is not a durable database, is not encrypted by this app and can be cleared, evicted, or modified. They are **not a cross-tab transactional lock**. Never use multiple tabs/devices to exercise these queues with real data. Browser crashes and the gap between a server commit and a lost response remain unresolved. No clinical or billing offline draft facility is included.
- Client guards do not constrain direct database clients, old deployed builds, public booking RPCs or other server-side writers. Public booking and existing RLS were not changed. These mitigations cannot enforce the policy on their own and must not be deployed as a production safety control.

## Required to complete the requested step

1. Design transaction-safe, branch- and role-authorized PostgreSQL RPCs for appointments/tokens, consultation with related appointment and invoice, invoices, and payments. Use an immutable payment ledger, enforce constraints, and decide atomic boundaries with clinic stakeholders.
2. Allocate patient, prescription, invoice and token numbers server-side, with clinic/branch, doctor/date and financial-year rules agreed and tested. Prevent collisions, invalid reuse and unapproved client-supplied numbers.
3. Implement stable idempotency keys and a status lookup/reconciliation flow for ambiguous network outcomes; no blind retries or false confirmations. Connect the UI only to confirmed results and keep unnumbered drafts separate if drafts are desired.
4. Cover every writer including public booking, old clients and privileged integrations with database-side authorization and constraints. Design migration of legacy queues, with explicit manual reconciliation and PHI-safe recovery; do not replay blindly.
5. Apply the migration to an isolated Supabase project. Test RLS, branch/role isolation, simultaneous requests, rollback, response loss, reconnects, multiple tabs and devices, and backup/restore with synthetic data. Obtain clinical and finance acceptance before rollout.

No scratch Supabase project, credentials or database runtime were available for this iteration. Local tests and the demo build do not validate live database behavior, security, concurrency or operational recovery.

## Consultations screen follow-up

The consultation screen now reports billing and follow-up errors, validates nested vital inputs, uses inclusive local-day date filters and opens the Follow-ups screen for its overdue-plus-upcoming count. “Write notes” replaces the misleading “Resume” action; unsaved consultation notes are not persisted as drafts.

In demo mode, a consultation or appointment association is used to find existing non-void invoices before billing; a standalone legacy visit or an unsupported/unknown appointment type requires manual billing review instead of a guessed invoice. This is a **demo safeguard**, not a database uniqueness guarantee. Legacy invoices without a reliable association cannot be identified automatically. Live billing remains blocked and requires the server-side work above.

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
