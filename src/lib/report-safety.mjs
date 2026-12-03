/** Reporting helpers. Payment events below are demo-only, not a server ledger. */
import { paymentCoverage, voidRequiresReconciliation } from './billing-safety.mjs';
import { localISO, monthLabel, recentMonths, validISO } from './dates.mjs';
import { availableSlots } from './schedule.mjs';
import { PAYMENT_METHODS } from './constants.mjs';
import { can } from './permissions.js';

/** The live view cannot present a client-side financial report as final. */
export function reportAccess({ role, mode, complete, paymentCount = 0 }) {
  const finance = can(role, 'clinic:reports:money') && mode === 'demo' && complete === true;
  return { finance, exportAllowed: finance && can(role, 'clinic:export') && paymentCount > 0 };
}

export function reportPayments(invoices = [], month, count = 6) {
  const active = invoices.filter((invoice) => invoice.status !== 'void');
  const coverage = active.map((invoice) => ({ invoice, ...paymentCoverage(invoice) }));
  const ids = new Set();
  const recordsValid = active.every((invoice) => typeof invoice.id === 'string' && invoice.id && validISO(invoice.issued_on)
    && Number.isSafeInteger(invoice.total_paise) && invoice.total_paise >= 0
    && Number.isSafeInteger(invoice.paid_paise) && invoice.paid_paise <= invoice.total_paise
    && !ids.has(invoice.id) && (ids.add(invoice.id), true));
  const eventIds = new Set();
  const eventIdsUnique = coverage.every(({ events }) => events.every((event) => event && typeof event.id === 'string' && !eventIds.has(event.id) && (eventIds.add(event.id), true)));
  const complete = recordsValid && eventIdsUnique && coverage.every((entry) => entry.complete) && !invoices.some(voidRequiresReconciliation);
  // Incomplete history cannot yield a final-looking zero or partial report.
  if (!complete) return { complete: false, events: [], daily: [], methods: [], series: [] };
  const events = coverage.flatMap(({ invoice, events: rows }) => rows.map((event) => ({ ...event, invoice_id: invoice.id, doctor_id: invoice.doctor_id })));
  const selected = events.filter((e) => e.paid_on.startsWith(month));
  const dates = new Map();
  for (const event of selected) {
    const row = dates.get(event.paid_on) ?? { date: event.paid_on, amount: 0, count: 0, invoiceIds: new Set() };
    row.amount += event.amount_paise; row.count += 1; row.invoiceIds.add(event.invoice_id); dates.set(event.paid_on, row);
  }
  const daily = [...dates.values()].sort((a, b) => a.date.localeCompare(b.date)).map((r) => ({ date: r.date, amount: r.amount, count: r.count, invoiceCount: r.invoiceIds.size }));
  const methods = PAYMENT_METHODS.filter((m) => m.id !== 'credit').map((m) => ({ ...m, amount: selected.filter((e) => e.method === m.id).reduce((n, e) => n + e.amount_paise, 0) })).filter((m) => m.amount > 0);
  const series = recentMonths(month, count).map((m) => ({ month: m, label: monthLabel(m, true).split(' ')[0], collected: events.filter((e) => e.paid_on.startsWith(m)).reduce((sum, e) => sum + e.amount_paise, 0), billed: active.filter((i) => String(i.issued_on || '').startsWith(m)).reduce((sum, i) => sum + Number(i.total_paise || 0), 0) }));
  return { complete: true, events: selected, daily, methods, series, total: selected.reduce((sum, e) => sum + e.amount_paise, 0) };
}

/** Do not guess how a bill-level discount, missing lines, or mismatch allocates. */
export function reportCategories(invoices = [], month) {
  const current = invoices.filter((i) => i.status !== 'void' && String(i.issued_on || '').startsWith(month));
  const buckets = new Map();
  for (const invoice of current) {
    if (Number(invoice.discount_paise || 0) !== 0 || !Array.isArray(invoice.lines) || !invoice.lines.length) return { complete: false, rows: [] };
    let invoiceTotal = 0;
    for (const line of invoice.lines) {
      const value = line.total ?? line.total_paise;
      if (!line.category || !Number.isSafeInteger(value) || value < 0) return { complete: false, rows: [] };
      invoiceTotal += value;
      buckets.set(line.category, (buckets.get(line.category) ?? 0) + value);
    }
    if (invoiceTotal !== Number(invoice.total_paise)) return { complete: false, rows: [] };
  }
  return { complete: true, rows: [...buckets].map(([category, amount]) => ({ category, amount })).sort((a, b) => b.amount - a.amount) };
}

/** Estimate occupied configured slots, using the same sessions and closure rules as booking. */
export function reportUtilisation({ doctors = [], appointments = [], date, clinic }) {
  let capacity = 0, occupied = 0;
  for (const doctor of doctors.filter((d) => d.active !== false)) {
    const duration = Math.max(5, Number(doctor.slot_minutes) || Number(clinic?.slot_minutes) || 15);
    const slots = availableSlots({ appointments, doctor, iso: date, duration, step: duration, clinic });
    capacity += slots.length;
    occupied += slots.filter((slot) => !slot.free).length;
  }
  return { capacity, occupied, ratio: capacity ? occupied / capacity : null };
}

export function reportOutcomes(appointments = [], month) {
  const rows = appointments.filter((a) => String(a.scheduled_on || '').startsWith(month));
  const count = (...statuses) => rows.filter((a) => statuses.includes(a.status)).length;
  return { total: rows.length, completed: count('completed'), pending: count('booked'), inProgress: count('checked-in', 'in-consult'), noShow: count('no-show'), cancelled: count('cancelled'), other: rows.filter((a) => !['completed', 'booked', 'checked-in', 'in-consult', 'no-show', 'cancelled'].includes(a.status)).length };
}

export function clinicRegistrations(patients = [], month) {
  return patients.filter((p) => { const d = new Date(p.created_at); return p.created_at && !Number.isNaN(d.getTime()) && localISO(d).startsWith(month); }).length;
}
