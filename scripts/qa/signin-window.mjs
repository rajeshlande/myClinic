#!/usr/bin/env node
/**
 * What sign-in reads, measured against a three-year clinic in a real PostgreSQL.
 *
 *   node scripts/qa/signin-window.mjs
 *   PER_DAY=12 PATIENTS=2500 node scripts/qa/signin-window.mjs      # a large clinic
 *
 * WHY. Phase 5 (1.91.0) bounded the sign-in read to a ninety-day window. The claim that
 * makes the change worth having — 18.92 MB of JSON down to 2.89 MB, and 802 ms of reads
 * down to 152 ms — has to be reproducible by somebody who doubts it, on a clinic bigger
 * than the one it was measured on. PGlite is PostgreSQL compiled to WASM, so this runs
 * anywhere Node runs: no Supabase project, no credentials, no network.
 *
 * What it does: applies `supabase/schema.sql` from blank, seeds a clinic of
 * PATIENTS patients with PER_DAY consultations on every day but Sunday for three years,
 * with invoices at a realistic money mix (80% settled, 10% part-paid, 10% unpaid) and a
 * reminder for every third visit, then runs the ten reads `src/lib/store.jsx` makes at
 * sign-in — once unbounded, once through `historyFilter()` — and reports bytes, rows and
 * wall clock. It then measures the two on-demand reads a screen pays for: one patient's
 * whole record, and six months of a report.
 *
 * The numbers it printed for 1.91.0 are recorded in docs/PERFORMANCE.md.
 */
/**
 * A three-year clinic in PGlite, then the sign-in read measured by age bucket (Phase 5).
 * Synthetic data, real schema, real SQL — no network, no credentials.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const root = new URL('../../', import.meta.url);
const read = (rel) => readFileSync(fileURLToPath(new URL(rel, root)), 'utf8');
let PGlite; let pgcrypto;
try {
  ({ PGlite } = await import('@electric-sql/pglite'));
  ({ pgcrypto } = await import('@electric-sql/pglite/contrib/pgcrypto'));
} catch {
  console.log('signin-window: skipped — @electric-sql/pglite is not installed.');
  console.log('  npm i -D @electric-sql/pglite && node scripts/qa/signin-window.mjs');
  process.exit(0);
}

const db = new PGlite({ extensions: { pgcrypto } });
const q = async (sql, params) => (await db.query(sql, params)).rows;
const bootstrap = read('scripts/qa/postgres-scratch-bootstrap.sql').replace("current_database() <> 'myclinic_lockdown_scratch'", 'false');
await db.exec('create extension if not exists pgcrypto');
await db.exec(bootstrap);
await db.exec(read('supabase/schema.sql'));

const DAYS = 365 * 3;
const PER_DAY = Number(process.env.PER_DAY ?? 8);      // consultations per working day
const PATIENTS = Number(process.env.PATIENTS ?? 1200);
const PICKS = [30, 60, 90, 120, 183, 210, 365, DAYS];

// ---- clinic + staff
const [clinic] = await q(`insert into public.clinics (name) values ('Phase Five Clinic') returning id`);
const staff = [];
for (const [name, role] of [['Dr Mehta', 'owner'], ['Dr Rao', 'doctor'], ['Front Desk', 'frontdesk']]) {
  const [s] = await q(`insert into public.staff (clinic_id, full_name, role) values ($1,$2,$3) returning id`, [clinic.id, name, role]);
  staff.push(s.id);
}
const doctors = staff.slice(0, 2);

// ---- patients
const patientIds = [];
for (let i = 0; i < PATIENTS; i += 1) {
  const [p] = await q(`insert into public.patients (clinic_id, code, full_name, phone) values ($1,$2,$3,$4) returning id`,
    [clinic.id, `P${String(i + 1).padStart(5, '0')}`, `Patient ${i}`, `9${String(800000000 + i).slice(0, 9)}`]);
  patientIds.push(p.id);
}

// ---- three years of activity
const complaint = 'Fever with chills since three days, body ache, no vomiting, appetite reduced. '.repeat(2);
const examination = 'Temp 101.2F, pulse 96/min, BP 118/76, throat congested, chest clear, abdomen soft, no organomegaly. '.repeat(2);
const advice = 'Plenty of oral fluids, tepid sponging for fever above 100F, review in three days or earlier if breathing difficulty. '.repeat(2);
const rx = JSON.stringify([
  { name: 'Paracetamol 650 mg', dose: '1 tablet', freq: '1-1-1', days: 3, note: 'after food' },
  { name: 'Cetirizine 10 mg', dose: '1 tablet', freq: '0-0-1', days: 5, note: '' },
  { name: 'Amoxicillin 500 mg', dose: '1 capsule', freq: '1-1-1', days: 5, note: 'complete the course' },
]);
const vitals = JSON.stringify({ temp: '101.2', pulse: '96', bp: '118/76', spo2: '98', weight: '68' });

let n = 0;
for (let d = DAYS; d >= 0; d -= 1) {
  const date = new Date(Date.UTC(2026, 11, 19) - d * 86400000).toISOString().slice(0, 10);
  const dow = new Date(`${date}T00:00:00Z`).getUTCDay();
  if (dow === 0) continue;                       // closed on Sundays
  for (let k = 0; k < PER_DAY; k += 1) {
    n += 1;
    const patient = patientIds[n % patientIds.length];
    const doctor = doctors[n % doctors.length];
    const [a] = await q(`insert into public.appointments (clinic_id, patient_id, doctor_id, scheduled_on, scheduled_at, status)
      values ($1,$2,$3,$4,$5,$6) returning id`, [clinic.id, patient, doctor, date, `${String(9 + (k % 9)).padStart(2, '0')}:${String((k % 4) * 15).padStart(2, '0')}:00`, d === 0 ? 'booked' : 'completed']);
    const [c] = await q(`insert into public.consultations (clinic_id, patient_id, doctor_id, appointment_id, visited_on, vitals, complaint, examination, diagnoses, advice, prescription)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning id`,
      [clinic.id, patient, doctor, a.id, date, vitals, complaint, examination, ['Acute febrile illness', 'Viral pharyngitis'], advice, rx]);
    const total = 50000 + (n % 7) * 10000;
    const bucket = n % 10;
    const paid = bucket < 8 ? total : bucket === 8 ? Math.round(total / 2) : 0;   // 80% paid, 10% part, 10% unpaid
    await q(`insert into public.invoices (clinic_id, number, patient_id, doctor_id, appointment_id, issued_on, lines, subtotal_paise, total_paise, paid_paise, status, paid_on)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [clinic.id, `INV-${n}`, patient, doctor, a.id, date,
       JSON.stringify([{ label: 'Consultation', qty: 1, rate_paise: 50000 }, { label: 'Injection', qty: 1, rate_paise: 20000 }]),
       total, total, paid, paid === 0 ? 'unpaid' : paid === total ? 'paid' : 'partial', paid ? date : null]);
    if (k % 3 === 0) {
      await q(`insert into public.reminders (clinic_id, patient_id, draft_key, kind, status, body, logged_on)
        values ($1,$2,$3,$4,$5,$6,$7) on conflict do nothing`,
        [clinic.id, patient, `follow-up:${c.id}`, 'follow-up', n % 4 === 0 ? 'sent' : 'copied',
         'Your follow-up visit is due. Reply here to book a slot.', date]).catch(() => {});
    }
    if (d % 20 === 0 && k === 0) {
      await q(`insert into public.day_closes (clinic_id, closed_on, totals, closed_by) values ($1,$2,$3,$4)
        on conflict do nothing`, [clinic.id, date, JSON.stringify({ cash: 120000, upi: 340000 }), staff[2]]).catch(() => {});
    }
  }
}
const counts = {};
for (const t of ['patients', 'appointments', 'consultations', 'invoices', 'day_closes', 'reminders']) {
  counts[t] = (await q(`select count(*)::int c from public.${t}`))[0].c;
}
console.log('rows:', JSON.stringify(counts));

// ---- the sign-in read, as store.jsx makes it, with and without a window
const today = '2026-12-19';
const READS = [
  ['staff', 'select * from public.staff'],
  ['patients', 'select * from public.patients'],
  ['appointments', 'select * from public.appointments'],
  ['consultations', 'select * from public.consultations'],
  ['invoices', 'select * from public.invoices'],
  ['day_closes', 'select * from public.day_closes'],
  ['reminders', 'select * from public.reminders'],
];
const DATE_FIELD = { appointments: 'scheduled_on', consultations: 'visited_on', invoices: 'issued_on', day_closes: 'closed_on', reminders: 'logged_on' };
// Outstanding money and open appointments must not age out — the exemption the phase needs.
const EXEMPT = {
  invoices: `status in ('unpaid','partial','draft')`,
  appointments: `status in ('booked','checked-in','in-consult')`,
};

import { gzipSync } from 'node:zlib';
const bytes = (rows) => Buffer.byteLength(JSON.stringify(rows));
const gz = (rows) => gzipSync(Buffer.from(JSON.stringify(rows)), { level: 9 }).length;

const table = [];
for (const pick of PICKS) {
  let total = 0;
  const per = {};
  for (const [name, base] of READS) {
    const f = DATE_FIELD[name];
    let sql = base;
    if (f && pick < DAYS) {
      const cutoff = new Date(Date.parse(today) - pick * 86400000).toISOString().slice(0, 10);
      sql += ` where (${f} >= '${cutoff}'` + (EXEMPT[name] ? ` or ${EXEMPT[name]}` : '') + ')';
    }
    const rows = await q(sql);
    const b = bytes(rows);
    per[name] = { rows: rows.length, kb: Math.round(b / 1024), gz: Math.round(gz(rows) / 1024) };
    total += b;
  }
  table.push({ window: pick === DAYS ? 'everything' : `${pick}d`, mb: (total / 1048576).toFixed(2), per });
}
for (const t of table) {
  console.log(`\n== window ${t.window}: ${t.mb} MB`);
  console.log('   ' + Object.entries(t.per).map(([k, v]) => `${k} ${v.rows}r ${v.kb}KB(${v.gz} gz)`).join(' · '));
}

// ---- the second request: what a screen pays when it needs older history (DoD "honesty")
const timeIt = async (sql, runs = 3) => {
  const times = [];
  let n = 0;
  for (let i = 0; i < runs; i += 1) {
    const t0 = performance.now();
    const rows = await q(sql);
    times.push(performance.now() - t0);
    n = rows.length;
  }
  times.sort((a, b) => a - b);
  return { ms: Math.round(times[Math.floor(runs / 2)]), rows: n };
};
const cutoff90 = new Date(Date.parse(today) - 90 * 86400000).toISOString().slice(0, 10);
const allTables = READS.map(([, sql]) => sql);

const unbounded = [];
const windowed = [];
for (let i = 0; i < READS.length; i += 1) {
  const [table, base] = READS[i];
  const f = DATE_FIELD[table];
  unbounded.push(await timeIt(base));
  const sql = f
    ? `${base} where (${f} >= '${cutoff90}'` + (EXEMPT[table] ? ` or ${EXEMPT[table]}` : '') + ')'
    : base;
  windowed.push(await timeIt(sql));
}
const sum = (list, key) => list.reduce((a, b) => a + b[key], 0);
console.log(`\n== sign-in reads, wall clock in PGlite (sum of ${READS.length} reads, best of 3)`);
console.log(`   whole history: ${sum(unbounded, 'ms')} ms · ${sum(unbounded, 'rows')} rows`);
console.log(`   ninety days:   ${sum(windowed, 'ms')} ms · ${sum(windowed, 'rows')} rows`);

// one patient's whole record, three years of visits
const busy = (await q(`select patient_id from public.consultations group by patient_id order by count(*) desc limit 1`))[0].patient_id;
const rec = await q(`select * from public.consultations where patient_id = '${busy}'`);
const recBills = await q(`select * from public.invoices where patient_id = '${busy}'`);
const recTime = await timeIt(`select * from public.consultations where patient_id = '${busy}'`);
console.log(`\n== patient record (dedupe: one patient, ${rec.length} visits + ${recBills.length} bills)`);
console.log(`   ${recTime.ms} ms · ${Math.round((bytes(rec) + bytes(recBills)) / 1024)} KB`);

// a report over six months
const from6 = new Date(Date.parse(today) - 183 * 86400000).toISOString().slice(0, 10);
const rC = await q(`select * from public.consultations where visited_on >= '${from6}'`);
const rA = await q(`select * from public.appointments where scheduled_on >= '${from6}'`);
const rI = await q(`select * from public.invoices where issued_on >= '${from6}'`);
const rT = await timeIt(`select * from public.consultations where visited_on >= '${from6}'`);
console.log(`== report range, six months`);
console.log(`   ${rT.ms} ms · ${Math.round((bytes(rC) + bytes(rA) + bytes(rI)) / 1024)} KB · ${rC.length + rA.length + rI.length} rows`);
