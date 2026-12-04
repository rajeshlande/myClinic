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
