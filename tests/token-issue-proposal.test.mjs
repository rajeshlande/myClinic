import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

test('token diagnostic is scratch-gated, rollback-only and absent from the schema', async () => {
  const [sql, schema] = await Promise.all([
    read('scripts/qa/scratch-token-diagnostic.sql'),
    read('supabase/schema.sql'),
  ]);
  assert.match(sql, /current_database\(\) <> 'myclinic_lockdown_scratch'/);
  assert.match(sql, /inet_server_addr\(\) is not null/);
  assert.match(sql, /app_schema_version\(\) is distinct from 22/);
  assert.match(sql, /myclinic_scratch_write_stop/);
  assert.match(sql, /DIAGNOSTIC ONLY/);
  assert.match(sql, /DO NOT COPY THIS CHANGE INTO THE APP/);
  assert.match(sql, /ALL TOKEN DIAGNOSTIC CHECKS PASSED/);
  // The diagnostic must end in ROLLBACK, never COMMIT, and must prove restoration.
  assert.doesNotMatch(sql, /^\s*commit;/im);
  assert.match(sql, /rollback;/i);
  assert.match(sql, /legacy function was not restored/);
  // The schema must not gain the diagnostic timestamp rewrite or the proposal.
  assert.doesNotMatch(schema, /current_date \+ staff_row\.day_start/);
  assert.doesNotMatch(schema, /myclinic_token/);
});

test('token contract stays a proposal with the open decisions recorded', async () => {
  const doc = await read('docs/TOKEN-ISSUE-CONTRACT.md');
  assert.match(doc, /not implemented, not deployable/);
  for (const requirement of [
    'idempotency key',
    'slot_minutes',
    'closed_weekdays',
    'interval',
    'can_access_branch',
    'role = \'doctor\'',
    'staff-action flag',
  ]) assert.ok(doc.includes(requirement), requirement);
});

test('token contract prototype is scratch-gated and never part of the schema', async () => {
  const [prototype, schema] = await Promise.all([
    read('supabase/prototypes/scratch-token-contract.sql'),
    read('supabase/schema.sql'),
  ]);
  assert.match(prototype, /SCRATCH-ONLY DESIGN PROTOTYPE/);
  assert.match(prototype, /current_database\(\) <> 'myclinic_lockdown_scratch'/);
  assert.match(prototype, /inet_server_addr\(\) is not null/);
  assert.match(prototype, /app_schema_version\(\) is distinct from 22/);
  assert.match(prototype, /myclinic_scratch_write_stop/);
  assert.match(prototype, /prototype already installed/);
  assert.match(prototype, /I_UNDERSTAND_THIS_IS_A_DISPOSABLE_SCRATCH_DESIGN_PROTOTYPE/);
  // The guarantee has to live in a constraint, not in the function's own check.
  assert.match(prototype, /exclude using gist/);
  assert.match(prototype, /where \(status <> 'cancelled'\)/);
  assert.match(prototype, /revoke all on public\.myclinic_scratch_token_requests/);
  assert.match(prototype, /revoke all on function public\.myclinic_scratch_issue_token/);
  // The legacy RPC is neither redefined nor granted by the prototype.
  assert.doesNotMatch(prototype, /create or replace function public\.issue_token/);
  assert.doesNotMatch(schema, /myclinic_scratch/);
  assert.doesNotMatch(schema, /exclude using gist/);
});

test('token contract prototype test asserts refusals, not just the happy path', async () => {
  const sql = await read('scripts/qa/scratch-token-contract-test.sql');
  for (const evidence of [
    'token:duplicate',
    'token:idempotency-mismatch',
    'token:idempotency-required',
    'token:full',
    'token:closed',
    'token:doctor',
    'token:forbidden',
    'exclusion_violation',
    'legacy function body changed unexpectedly',
    'ALL SCRATCH TOKEN CONTRACT CHECKS PASSED',
  ]) assert.ok(sql.includes(evidence), evidence);
  assert.match(sql, /^rollback;$/m);
});

test('billing ledger prototype is scratch-gated and absent from the schema', async () => {
  const [prototype, schema] = await Promise.all([
    read('supabase/prototypes/scratch-billing-ledger.sql'),
    read('supabase/schema.sql'),
  ]);
  assert.match(prototype, /SCRATCH-ONLY DESIGN PROTOTYPE/);
  assert.match(prototype, /current_database\(\) <> 'myclinic_lockdown_scratch'/);
  assert.match(prototype, /inet_server_addr\(\) is not null/);
  assert.match(prototype, /app_schema_version\(\) is distinct from 22/);
  assert.match(prototype, /myclinic_scratch_write_stop/);
  assert.match(prototype, /prototype already installed/);
  assert.match(prototype, /I_UNDERSTAND_THIS_IS_A_DISPOSABLE_SCRATCH_DESIGN_PROTOTYPE/);
  // Append-only ledger, deferred consistency and the review rule are the point.
  assert.match(prototype, /payment:immutable/);
  assert.match(prototype, /deferrable initially deferred/);
  assert.match(prototype, /billing:discount-tax-review/);
  assert.match(prototype, /check \(method in \('cash','upi','card','insurance'\)\)/);
  assert.match(prototype, /revoke all on public\.myclinic_scratch_payments/);
  assert.doesNotMatch(schema, /myclinic_scratch/);
  assert.doesNotMatch(schema, /billing:discount-tax-review/);
});

test('billing ledger test covers refusals on both sides of the ledger', async () => {
  const sql = await read('scripts/qa/scratch-billing-ledger-test.sql');
  for (const evidence of [
    'payment:idempotency-mismatch',
    'payment:overpaid',
    'payment:method',
    'payment:immutable',
    'payment:ledger-mismatch',
    'payment:void-reconciliation',
    'payment:status-mismatch',
    'payment:future',
    'billing:discount-tax-review',
    'ALL SCRATCH BILLING LEDGER CHECKS PASSED',
  ]) assert.ok(sql.includes(evidence), evidence);
  assert.match(sql, /^rollback;$/m);
});
