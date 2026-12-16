import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/*
 * The sign-in fan-out (1.89.0).
 *
 * WHY. `store.jsx` loads a clinic by firing ten reads in parallel on sign-in. One of them is the invoice
 * table, and `invoices_read` (supabase/schema.sql) lets only the owner and the front desk read it — so
 * for a doctor the request came back empty after the database had evaluated the policy **once per row**:
 * 6,000 evaluations across a three-year clinic, measured as 48 ms in PGlite and as a large share of the
 * sign-in cost in PERFORMANCE-AUDIT-2026-12-15.md §3.3. The read is now skipped for a role that cannot
 * use it, the way `reminders` already was.
 *
 * The danger in a change like this is positional: the ten results are unpacked by index (`results[4]` is
 * invoices, `results[8]` is branches). Replacing an element with a shorter array would have silently
 * moved every row one slot and put invoices in `day_closes`. These tests hold the two properties that
 * make the skip safe — the slot count and the index ceiling — and hold the role list to the policy that
 * justifies it, so the day the policy changes the fan-out has to change with it.
 */

const store = readFileSync('src/lib/store.jsx', 'utf8');
const schema = readFileSync('supabase/schema.sql', 'utf8');

/** The parallel read block, from the role gate to the closing `]);`. */
function fanOut() {
  const start = store.indexOf('const readsMoney');
  assert.ok(start > 0, 'store.jsx no longer has a `readsMoney` gate — did the fan-out change shape?');
  const end = store.indexOf(']);', start);
  assert.ok(end > start, 'the fan-out block is unterminated');
  return store.slice(start, end);
}

test('the invoice read is skipped by role, not filtered after the fact', () => {
  const block = fanOut();
  assert.match(block, /const readsMoney = mine\.role === 'owner' \|\| mine\.role === 'frontdesk';/,
    'the gate names the two roles the policy admits');
  assert.match(block,
    /readsMoney\s*\n\s*\? supabase\.from\('invoices'\)\.select\('\*'\)[\s\S]*?\n\s*: Promise\.resolve\(\{ data: \[\], error: null \}\),/,
    'a role that cannot read invoices resolves to an empty result instead of making the request');
});

test('the role list is the policy, so a widened policy cannot leave the gate behind', () => {
  // The last `invoices_read` definition wins: later migration blocks redefine the same policy.
  const defs = [...schema.matchAll(
    /create policy invoices_read on public\.invoices for select to authenticated\s*\n?\s*using \(public\.has_role\(clinic_id, array\[([^\]]+)\]\)/g,
  )].map((m) => m[1]);
  assert.ok(defs.length >= 1, 'schema.sql no longer defines invoices_read — the gate has nothing to cite');
  const policyRoles = [...defs.at(-1).matchAll(/'([a-z]+)'/g)].map((m) => m[1]).sort();

  const gate = /const readsMoney = ([^;]+);/.exec(store)[1];
  const gatedRoles = [...gate.matchAll(/'([a-z]+)'/g)].map((m) => m[1]).sort();

  assert.deepEqual(gatedRoles, policyRoles,
    `the gate reads ${gatedRoles.join('+')} but invoices_read admits ${policyRoles.join('+')}`);
});

test('the skipped read still occupies its slot, so no index moves', () => {
  const block = fanOut();
  // Ten slots, eleven `from(` calls: the reminders slot is a ternary with one query per role, which is
  // the shape the invoice gate copied. A twelfth call would be an eleventh slot nobody unpacked.
  const reads = block.match(/supabase\.from\(/g) ?? [];
  assert.equal(reads.length, 11, `the fan-out holds ${reads.length} queries; ten slots means eleven calls`);

  // Every `results[N]` the store unpacks must exist, and invoices must still be 4.
  const used = [...store.matchAll(/results\[(\d+)\]/g)].map((m) => Number(m[1]));
  assert.ok(used.length > 0, 'nothing unpacks the results any more — this test has gone stale');
  assert.ok(Math.max(...used) < 10, `results[${Math.max(...used)}] is past the end of a 10-read fan-out`);
  assert.match(store, /invoices: results\[4\]\.data \?\? \[\],/,
    'invoices must still arrive from slot 4 — the empty result is a placeholder, not a shorter array');
});

test('a placeholder result cannot be mistaken for a failed read', () => {
  // `const failure = results.find((r) => r.error)` throws on the first element with an error, and the
  // placeholder must not be one: `{ data: [], error: null }` is falsy for `error`, so the fan-out
  // continues with an empty invoice list exactly as a filtered request would have returned.
  assert.match(store, /const failure = results\.find\(\(r\) => r\.error\);/,
    'the failure scan changed shape — re-check that the placeholder is falsy for `error`');
  assert.match(fanOut(), /Promise\.resolve\(\{ data: \[\], error: null \}\)/,
    'the placeholder must carry `error: null`, not `undefined` or a sentinel the scan would catch');
});

test('the doctor reminder filter is the shape this change copied', () => {
  // The precedent cited in the comment: reminders are already read differently per role.
  assert.match(fanOut(), /mine\.role === 'doctor'\s*\n\s*\? supabase\.from\('reminders'\)[\s\S]*?\.neq\('kind', 'invoice'\)/,
    'the doctor reminder filter is gone — either it moved or the comment in store.jsx is now wrong');
});
