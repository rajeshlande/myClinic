import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

test('write-stop is an explicitly opted-in local scratch prototype, not a release migration', async () => {
  const [prototype, schema] = await Promise.all([read('supabase/prototypes/scratch-write-stop.sql'), read('supabase/schema.sql')]);
  assert.match(prototype, /current_database\(\) <> 'myclinic_lockdown_scratch'/);
  assert.match(prototype, /inet_server_addr\(\) is not null/);
  assert.match(prototype, /I_UNDERSTAND_THIS_IS_A_DESTRUCTIVE_SCRATCH_TEST/);
  assert.match(prototype, /app_schema_version\(\) is distinct from 22/);
  assert.match(prototype, /before insert or update or delete or truncate/);
  assert.match(prototype, /enable always trigger/);
  for (const table of ['appointments','consultations','invoices','day_closes','clinics','staff']) assert.ok(prototype.includes(`'${table}'`), table);
  assert.doesNotMatch(schema, /myclinic_scratch_write_stop/);
});

test('scratch SQL exercises role privacy, rollback and the no-write stop', async () => {
  const sql = await read('scripts/qa/scratch-write-stop-test.sql');
  for (const evidence of ['doctor cannot read, create or update financial reminders','front desk sees clinic reminders','other clinic cannot read reminders','service_role bypassrls','public booking and cancellation','intermediate patient rolled back','session_replication_role = replica','ALL SCRATCH WRITE-STOP CHECKS PASSED']) assert.ok(sql.includes(evidence), evidence);
});
