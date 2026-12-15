import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

/*
 * The database's own surface, measured from the file rather than from a list.
 *
 * These three tests exist because the audit that produced them counted call sites and drew a
 * conclusion, twice, and was wrong both times: S-3 and S-4 claimed the public surface was open when
 * schema.sql had closed it since schema 24, and the count was the whole of the evidence. A count is
 * evidence only when it is of the file as it is now, so each test below re-derives its facts from
 * `supabase/schema.sql` and fails if the file has fewer things to say than it used to.
 *
 * 1. Every `security definer` function pins its `search_path`. S-13 was one function missing that pin
 *    and a patient's booking page answering 42883; the class is what matters, not the instance.
 * 2. Every table enables row-level security. The one policy that says `using (true)` is
 *    `medicines_read`, which is the shared drug catalogue and has no clinic in it.
 * 3. Exactly ten functions are executable by `anon`, and they are the ten patient-facing doors.
 *    A ninth arriving quietly is the defect this test names — which is why the two that arrived in
 *    schema 49 had to be written down here with their reasons.
 * 4. The caller key is the hop the proxy appended, not the element the caller wrote. S-6 measured the
 *    opposite and the measurement is the reason this test exists: the first element of `x-forwarded-for`
 *    is a string the caller chooses, so a limit keyed on it is a limit per request.
 */

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SQL = readFileSync(join(ROOT, 'supabase/schema.sql'), 'utf8');

/** Every `create or replace function public.x(...)` with its header (the text before the body). */
function functionHeaders() {
  const out = [];
  const start = /create\s+or\s+replace\s+function\s+(public\.[a-z0-9_]+)\s*\(/gi;
  let m;
  while ((m = start.exec(SQL)) !== null) {
    const rest = SQL.slice(m.index, m.index + 4000);
    const bodyStart = rest.search(/\bas\s+\$/i);
    const header = bodyStart === -1 ? rest.slice(0, 400) : rest.slice(0, bodyStart);
    out.push({ name: m[1].replace(/^public\./i, ''), header });
  }
  return out;
}

/** Names re-pointed by an `alter function ... set search_path`, which is how a live project is fixed. */
function alteredSearchPaths() {
  return new Set(
    [...SQL.matchAll(/alter\s+function\s+public\.([a-z0-9_]+)\s*\([^)]*\)\s+set\s+search_path/gi)]
      .map((m) => m[1]),
  );
}

test('every security definer function pins search_path, in its header or by a later alter', () => {
  const altered = alteredSearchPaths();
  const definers = functionHeaders().filter(({ header }) => /security\s+definer/i.test(header));
  assert.ok(definers.length >= 120, `expected the whole surface, found ${definers.length} definer functions`);

  const unpinned = definers
    .filter(({ name, header }) => !/search_path/i.test(header) && !altered.has(name))
    .map(({ name }) => name);
  assert.deepEqual(unpinned, [], 'a security definer function without a pinned search_path can resolve an extension it cannot see (S-13)');
});

test('every table enables row-level security', () => {
  const tables = new Set(
    [...SQL.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?public\.([a-z0-9_]+)/gi)].map((m) => m[1].toLowerCase()),
  );
  assert.ok(tables.size >= 20, `expected the schema's tables, found ${tables.size}`);

  const enabled = new Set(
    [...SQL.matchAll(/alter\s+table\s+(?:only\s+)?public\.([a-z0-9_]+)\s+enable\s+row\s+level\s+security/gi)]
      .map((m) => m[1].toLowerCase()),
  );
  const unprotected = [...tables].filter((t) => !enabled.has(t));
  assert.deepEqual(unprotected, [], 'a table without row-level security is readable by every signed-in clinic');
});

test('exactly the ten patient-facing doors are executable by anon', () => {
  const granted = new Set(
    [...SQL.matchAll(/grant\s+execute\s+on\s+function\s+public\.([a-z0-9_]+)\s*\([^)]*\)\s*to\s+[^;]*\banon\b/gi)]
      .map((m) => m[1]),
  );

  // Named one by one, in the order the public booking page meets them. Adding a name here is a
  // decision to expose a function to a caller who has not signed in; that is the point of the list.
  assert.deepEqual([...granted].sort(), [
    'app_schema_version',
    'public_book',
    'public_booking_busy',
    'public_booking_lookup',
    'public_booking_token',
    'public_cancel_booking',
    'public_clinic_profile',
    'public_queue_by_code',
    'public_queue_claim',
    'public_waiting_board',
  ], 'the anonymous surface changed');
});

test('the file ends by taking back what its own header put there', () => {
  // The header is the current shape of a blank project, and every migration block below it skips
  // itself on a project that has already applied it. So a whole-file paste runs the header and not
  // the drops — and 1.85.0's paste put back ten policies and a legacy invite_staff overload that
  // §31–§40 had removed on purpose. The guard is unconditional on purpose: a guarded drop only runs
  // on the one paste that crosses its own level, and the header runs on all of them.
  const tail = SQL.slice(Math.max(...[...SQL.matchAll(/end \$migration\d+\$;/g)].map((m) => m.index)));
  const commits = tail.lastIndexOf('commit;');
  assert.ok(commits > 0, 'the file still ends in a commit');

  const before = tail.slice(0, commits);
  assert.doesNotMatch(before, /^\s*(do \$migration|begin\b)/m, 'the guard is outside every block, not guarded itself');

  for (const policy of ['patients_write', 'patients_update', 'patients_delete', 'staff_insert',
    'staff_update', 'staff_self_update', 'staff_delete', 'clinics_owner_write',
    'invites_owner_write', 'invites_owner_delete']) {
    assert.match(before, new RegExp(`drop policy if exists ${policy} on public\\.`),
      `${policy} is taken back after the header restates it`);
  }
  assert.match(before, /drop function if exists public\.invite_staff\(uuid, text, text, text\)/,
    'and so is the four-argument invite_staff §40 called a door');

  // The reason the file may restate those policies at all: no table privilege came back with them.
  assert.doesNotMatch(SQL, /grant\s+(insert|update|delete)[^;]*on public\.(patients|staff|clinics|invites)\s+to/i,
    'the file grants no write on those tables to anybody, so a restated policy decides nothing');
});

test('the caller key is the hop the edge appended, never the first element of the header', () => {
  // The live definition: `create or replace` means the last one wins, so that is the one that runs when a
  // project pastes the file. The first definition (§24) is kept as the record of what 1.46 shipped.
  const heads = [...SQL.matchAll(/create\s+or\s+replace\s+function\s+public\.anon_caller_ip\s*\(\s*\)/gi)]
    .map((m) => m.index);
  assert.ok(heads.length >= 2, `expected the 24 definition and the 48 replacement, found ${heads.length}`);
  const live = SQL.slice(heads.at(-1), heads.at(-1) + 3000);

  assert.match(live, /cf-connecting-ip/, 'the header the edge writes is the first choice, not an alternative');
  assert.match(live, /order\s+by\s+[a-z_.]+\s+desc/i, 'the tail of the chain is the hop the proxy appended');
  assert.match(live, /returns\s+text/i, 'the signature the six public doors call is unchanged');
  assert.doesNotMatch(live, /split_part/i, 'the first element of the header is the caller\'s own string (S-6)');

  // And the class, not just the instance: nothing after the fix may read the first element of the header.
  const fixedAt = SQL.indexOf('§48 · THE CALLER DIMENSION');
  assert.ok(fixedAt > 0, 'the §48 block is where the fix lives');
  const after = SQL.slice(fixedAt);
  assert.doesNotMatch(after, /split_part\s*\([\s\S]{0,160}x-forwarded-for/i,
    'a migration after the fix reads the first hop again — that is S-6 returning under a new name');
});
