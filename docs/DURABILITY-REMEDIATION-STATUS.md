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
