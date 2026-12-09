import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  dayClosePayload, describeDayCloseWriteError, readDayCloseResponse,
} from '../src/lib/dayclose-write.mjs';

const source = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('a close payload is the drawer and nothing the database can compute', () => {
  const payload = dayClosePayload({
    clinicId: 'c1', branchId: 'b1', closedOn: '2026-12-09', countedCashPaise: 25050, note: '  tea money  ',
    totals: { collected: 999999 }, expected_cash_paise: 5, variance_paise: 7,
  });
  // The three fields a browser could use to sign a drawer it never counted.
  assert.equal('totals' in payload, false);
  assert.equal('expected_cash_paise' in payload, false);
  assert.equal('variance_paise' in payload, false);
  assert.equal(payload.counted_cash_paise, 25050);
  assert.equal(payload.branch_id, 'b1');
  assert.equal(payload.note, 'tea money');
});

test('an uncounted drawer is not an empty one', () => {
  // null means "nobody counted", which a close accepts. Zero claims the drawer is empty.
  assert.equal('counted_cash_paise' in dayClosePayload({ clinicId: 'c1', closedOn: '2026-12-09' }), false);
  assert.equal(dayClosePayload({ clinicId: 'c1', closedOn: '2026-12-09', countedCashPaise: 0 }).counted_cash_paise, 0);
});

test('a variance refusal asks for the reason, and says nothing was closed', () => {
  assert.match(describeDayCloseWriteError({ message: 'the drawer is short - a cash difference needs a note' }), /write what you think happened/);
  assert.match(describeDayCloseWriteError({ message: 'the drawer is over - a cash difference needs a note' }), /Nothing was closed/);
  assert.match(describeDayCloseWriteError({ message: 'the drawer is short - a cash difference needs a note' }), /The drawer is short/);
  assert.match(describeDayCloseWriteError({ code: 'PGRST202', message: 'Could not find the function' }), /schema 34[\s\S]*nothing was closed/);
  assert.match(describeDayCloseWriteError({ message: 'only the clinic owner or the front desk can close a day' }), /Nothing was closed/);
  assert.match(describeDayCloseWriteError({ message: 'that branch is not in this clinic' }), /Reload and pick the branch/);
  assert.match(describeDayCloseWriteError({ message: 'a day cannot be closed before it has happened' }), /Nothing was closed/);
  assert.match(describeDayCloseWriteError({}), /Nothing was closed/);
});

test('the answer is the closed row the database computed', () => {
  const read = readDayCloseResponse({ close: { id: 'd1', closed_on: '2026-12-09', totals: { source: 'ledger', collected: 25000 } } });
  assert.equal(read.row.id, 'd1');
  assert.equal(read.source, 'ledger');
  assert.throws(() => readDayCloseResponse({ close: { totals: {} } }), /without the closed day/);
  assert.throws(() => readDayCloseResponse(null), /without the closed day/);
});

test('the day sheet closes through the RPC in a live workspace', () => {
  const page = source('src/pages/DayClose.jsx');
  const live = page.slice(page.indexOf("if (store.mode === 'live')"), page.indexOf('if (!money.complete)'));
  assert.match(live, /store\.closeDay\(\{/);
  assert.doesNotMatch(live, /store\.create\('day_closes'/);
  assert.doesNotMatch(live, /store\.update\('day_closes'/);
  // The demo branch keeps computing its own sheet.
  assert.match(page.slice(page.indexOf('if (!money.complete)')), /store\.(create|update)\('day_closes'/);
});

test('schema 34 closes per branch, from the ledger, under a lock, and marks late money', () => {
  const sql = source('supabase/schema.sql');
  const start = sql.indexOf('§34 · SERVER-CONFIRMED DAY CLOSE');
  assert.ok(start > 0);
  const block = sql.slice(start);
  assert.match(block, /create unique index if not exists day_closes_one_per_branch_day/);
  assert.match(block, /pg_advisory_xact_lock/, 'two people pressing Close cannot write two versions of one drawer');
  assert.match(block, /invoice_payments/, 'the figures come from the ledger');
  assert.match(block, /post_close = true/, 'late money is marked, not folded in');
  assert.match(block, /cash difference needs a note/);
  assert.match(block, /revoke insert, update, delete on public\.day_closes from anon, authenticated/);
  assert.doesNotMatch(block, /delete from public\.day_closes/);
});
