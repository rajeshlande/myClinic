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
 * 3. Exactly eight functions are executable by `anon`, and they are the eight patient-facing doors.
 *    A ninth arriving quietly is the defect this test names.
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

test('exactly the eight patient-facing doors are executable by anon', () => {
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
    'public_waiting_board',
  ], 'the anonymous surface changed');
});
