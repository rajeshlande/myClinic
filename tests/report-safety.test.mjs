import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reportPayments, reportCategories, reportOutcomes, reportUtilisation, clinicRegistrations, reportAccess } from '../src/lib/report-safety.mjs';

const month = '2026-12';
const inv = (over = {}) => ({ id: 'invoice-a', status: 'partial', issued_on: '2026-11-10', total_paise: 10000, paid_paise: 3000, doctor_id: 'd1', payment_events: [{ id: 'e1', paid_on: '2026-12-01', amount_paise: 1000, method: 'cash' }, { id: 'e2', paid_on: '2026-12-03', amount_paise: 2000, method: 'upi' }], ...over });

test('receipts use payment date and method, including payments on older invoices', () => {
  const unpaid = inv({ id: 'unpaid', issued_on: '2026-12-01', paid_paise: 0, status: 'unpaid', payment_events: [] });
  const report = reportPayments([inv(), unpaid], month);
  assert.equal(report.complete, true); assert.equal(report.total, 3000);
  assert.deepEqual(report.daily.map((d) => [d.date, d.amount, d.count, d.invoiceCount]), [['2026-12-01', 1000, 1, 1], ['2026-12-03', 2000, 1, 1]]);
  assert.deepEqual(report.methods.map((r) => [r.id, r.amount]), [['cash', 1000], ['upi', 2000]]);
  assert.equal(report.series.at(-1).collected, 3000); assert.equal(report.series.at(-1).billed, 10000);
});

test('missing, inconsistent, overpaid, duplicate or paid void history cannot produce financial figures', () => {
  const cases = [inv({ payment_events: [] }), inv({ total_paise: 1000 }), inv({ issued_on: 'wrong' }), inv({ payment_events: [{ id: 'bad', paid_on: '2026-12-01', amount_paise: 3000, method: 'credit' }] }), { ...inv(), status: 'void' }, inv({ id: '' })];
  for (const row of cases) { const result = reportPayments([row], month); assert.equal(result.complete, false); assert.deepEqual(result.daily, []); }
  assert.equal(reportPayments([inv(), inv({ id: 'second' })], month).complete, false, 'event IDs cannot be duplicated across invoices');
  assert.equal(reportPayments([inv({ status: 'void', paid_paise: 0, payment_events: [] })], month).complete, true);
});

test('category totals require matching complete lines and do not allocate bill discounts', () => {
  const row = inv({ issued_on: '2026-12-01', total_paise: 10000, discount_paise: 0, lines: [{ category: 'Lab', total: 4000 }, { category: 'Consultation', total: 6000 }] });
  assert.deepEqual(reportCategories([row], month).rows.map((r) => [r.category, r.amount]), [['Consultation', 6000], ['Lab', 4000]]);
  assert.equal(reportCategories([{ ...row, discount_paise: 1000 }], month).complete, false);
  assert.equal(reportCategories([{ ...row, lines: [{ category: 'Lab', total: 9000 }] }], month).complete, false);
  assert.equal(reportCategories([{ ...row, lines: [] }], month).complete, false);
});

test('utilisation counts configured sessions, slot lengths, overlapping bookings and closures', () => {
  const doctor = { id: 'd1', active: true, slot_minutes: 30, day_start: '09:00', day_end: '11:00', closed_weekdays: [], closed_dates: [] };
  const appt = { doctor_id: 'd1', scheduled_on: '2026-12-03', scheduled_at: '09:15', duration_minutes: 30, status: 'checked-in' };
  assert.deepEqual(reportUtilisation({ doctors: [doctor], appointments: [appt], date: '2026-12-03' }), { capacity: 4, occupied: 2, ratio: 0.5 });
  assert.equal(reportUtilisation({ doctors: [{ ...doctor, closed_dates: ['2026-12-03'] }], appointments: [appt], date: '2026-12-03' }).ratio, null);
  assert.equal(reportUtilisation({ doctors: [{ ...doctor, active: false }], appointments: [], date: '2026-12-03' }).capacity, 0);
  assert.equal(reportUtilisation({ doctors: [doctor], appointments: [{ ...appt, status: 'no-show' }], date: '2026-12-03' }).occupied, 2);
});

test('outcomes separate checked-in from pending and preserve other statuses', () => {
  const rows = ['booked', 'checked-in', 'in-consult', 'completed', 'no-show', 'cancelled', 'unknown'].map((status) => ({ status, scheduled_on: '2026-12-02' }));
  assert.deepEqual(reportOutcomes(rows, month), { total: 7, completed: 1, pending: 1, inProgress: 2, noShow: 1, cancelled: 1, other: 1 });
});

test('clinic registrations use the device local month', () => {
  const old = process.env.TZ;
  try { process.env.TZ = 'Asia/Kolkata'; assert.equal(clinicRegistrations([{ created_at: '2026-11-30T19:00:00Z' }], month), 1); }
  finally { if (old === undefined) delete process.env.TZ; else process.env.TZ = old; }
});


test('only the owner can export complete demo reports; live and doctor money are blocked', () => {
  const args = { mode: 'demo', complete: true, paymentCount: 1 };
  assert.deepEqual(reportAccess({ ...args, role: 'owner' }), { finance: true, exportAllowed: true });
  assert.deepEqual(reportAccess({ ...args, role: 'frontdesk' }), { finance: true, exportAllowed: false });
  assert.deepEqual(reportAccess({ ...args, role: 'doctor' }), { finance: false, exportAllowed: false });
  assert.deepEqual(reportAccess({ ...args, role: 'owner', mode: 'live' }), { finance: false, exportAllowed: false });
  assert.deepEqual(reportAccess({ ...args, role: 'owner', complete: false }), { finance: false, exportAllowed: false });
  assert.deepEqual(reportAccess({ ...args, role: 'owner', paymentCount: 0 }), { finance: true, exportAllowed: false });
});
