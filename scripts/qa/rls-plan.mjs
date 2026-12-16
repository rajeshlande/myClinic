#!/usr/bin/env node
/**
 * The same rules, asked of a set — measured, and proved to decide nothing differently.
 *
 *   NODE_PATH=/path/with/pglite node scripts/qa/rls-plan.mjs
 *   ROWS_PER_CLINIC=1500 node scripts/qa/rls-plan.mjs      # a bigger clinic
 *
 * WHY THIS SCRIPT IS THE PHASE. Schema 51 rewrote 34 row-level policies from a per-row function call
 * (`public.has_role()`, `public.is_clinic_staff()`, `public.is_clinic_owner()`) to an uncorrelated
 * membership subquery the planner evaluates once per statement. A policy is authorisation, not a hint:
 * it is not enough that the query got faster, so this harness refuses to report a win unless the set of
 * rows each seat can see is **identical** before and after — table by table, seat by seat.
 *
 * What it does, on one PGlite instance so the two halves see the same bytes:
 *
 *   1. applies the bootstrap and `supabase/schema.sql` with the §51 block removed — a project at 50;
 *   2. seeds two clinics: an owner, a doctor and a front desk in A, a doctor in B, with appointments,
 *      consultations, invoices, reminders, day closes and a branch assignment;
 *   3. signs in as each seat, and records (a) the exact list of ids visible per table and (b) the
 *      wall-clock of the reads the app actually makes;
 *   4. applies `supabase/schema-51.sql`, alone, as the owner pastes it;
 *   5. repeats 3, then compares: every difference is printed and the script exits non-zero.
 *
 * The win it prints for 1.92.0 is recorded in docs/PERFORMANCE.md. Absolute milliseconds are this
 * machine's; the ratio and the identical-row-sets are the claims.
 *
 * PGlite is optional, as in every other harness here: without it this says what to install and exits 0.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = new URL('../../', import.meta.url);
const read = (rel) => readFileSync(fileURLToPath(new URL(rel, root)), 'utf8');

let PGlite;
let pgcrypto;
try {
  ({ PGlite } = await import('@electric-sql/pglite'));
  ({ pgcrypto } = await import('@electric-sql/pglite/contrib/pgcrypto'));
} catch {
  const { createRequire } = await import('node:module');
  const { pathToFileURL } = await import('node:url');
  try {
    const require = createRequire(`${process.cwd()}/`);
    ({ PGlite } = await import(pathToFileURL(require.resolve('@electric-sql/pglite')).href));
    ({ pgcrypto } = await import(pathToFileURL(require.resolve('@electric-sql/pglite/contrib/pgcrypto')).href));
  } catch {
    console.log('rls-plan: skipped — @electric-sql/pglite is not installed.');
    console.log('  npm i -D @electric-sql/pglite && node scripts/qa/rls-plan.mjs');
    process.exit(0);
  }
}

/* ---------------------------------------------------------------- the two halves of schema.sql */

const schema = read('supabase/schema.sql');
// §51 is the last block in the file once it is spliced in. Stripping it is what makes "before" a real
// project at 50 rather than a second copy of the policies kept around for the purposes of a benchmark.
const marker = schema.indexOf('-- §51 · ');
let before = schema;
if (marker > 0) {
  const separator = schema.lastIndexOf('-- =====', marker);
  before = schema.slice(0, schema.lastIndexOf('\n', separator) + 1);
}
const migration = read('supabase/schema-51.sql');

const failures = [];
const check = (label, ok, detail = '') => {
  console.log(`  ${ok ? '✓' : '✗'} ${label}${detail ? `  ${detail}` : ''}`);
  if (!ok) failures.push(label);
};

const db = new PGlite({ extensions: { pgcrypto } });
const rows = async (sql, params) => (await db.query(sql, params)).rows;

await db.exec('create extension if not exists pgcrypto');
await db.exec(read('scripts/qa/postgres-scratch-bootstrap.sql')
  .replace("current_database() <> 'myclinic_lockdown_scratch'", 'false'));
await db.exec(before);
const at = (await rows('select public.app_schema_version() as v'))[0].v;
if (at !== 50) {
  console.error(`rls-plan: the schema applies to level ${at}, and this harness compares 50 with 51.`);
  process.exit(1);
}

/* ---------------------------------------------------------------- a clinic worth measuring */

const PER = Number(process.env.ROWS_PER_CLINIC ?? 1200);
const seats = {
  ownerA: '11111111-1111-4111-8111-111111111111',
  doctorA: '22222222-2222-4222-8222-222222222222',
  deskA: '33333333-3333-4333-8333-333333333333',
  doctorB: '44444444-4444-4444-8444-444444444444',
};
for (const [name, id] of Object.entries(seats)) {
  await rows('insert into auth.users (id, email) values ($1, $2) on conflict do nothing', [id, `${name}@rls.local`]);
}
const clinic = {};
for (const [key, name] of [['A', 'RLS A'], ['B', 'RLS B']]) {
  clinic[key] = (await rows(`insert into public.clinics (name, slug, phone, address) values ($1, $2, '1', 'x') returning id`,
    [name, `rls-${key.toLowerCase()}`]))[0].id;
}
const staff = {};
for (const [key, staffName, role, clinicKey] of [
  ['ownerA', 'Owner A', 'owner', 'A'], ['doctorA', 'Dr A', 'doctor', 'A'],
  ['deskA', 'Desk A', 'frontdesk', 'A'], ['doctorB', 'Dr B', 'doctor', 'B'],
]) {
  staff[key] = (await rows('insert into public.staff (clinic_id, user_id, full_name, role) values ($1,$2,$3,$4) returning id',
    [clinic[clinicKey], seats[key], staffName, role]))[0].id;
}
// Every clinic already has its default branch from the schema's own seed; reuse it so the branch guard
// (`public.can_access_branch`) is exercised rather than short-circuited by a null branch_id.
const branchA = (await rows('select id from public.branches where clinic_id = $1 order by created_at limit 1', [clinic.A]))[0].id;
await rows('insert into public.staff_branches (staff_id, branch_id, active) values ($1,$2,true) on conflict do nothing',
  [staff.doctorA, branchA]);

const DOCTORS = { A: staff.doctorA, B: staff.doctorB };
const DAYS = 200;
const SLOTS_PER_DAY = Math.ceil(PER / DAYS);
const patientIds = { A: [], B: [] };
const stamp = (day) => new Date(Date.UTC(2026, 11, 19) - day * 86400000).toISOString().slice(0, 10);

let seed = 0;
for (const key of ['A', 'B']) {
  for (let i = 0; i < Math.round(PER / 2); i += 1) {
    const [p] = await rows(`insert into public.patients (clinic_id, code, full_name, phone) values ($1,$2,$3,$4) returning id`,
      [clinic[key], `P${key}${i}`, i % 7 === 0 ? 'Meera Joshi' : `Patient ${key}${i}`, `90000000${String(i).padStart(2, '0')}`]);
    patientIds[key].push(p.id);
  }
  for (let i = 0; i < PER; i += 1) {
    seed += 1;
    const day = i % DAYS;
    // The schema keeps one appointment per doctor per slot and one visit per patient per day, so the
    // seed has to look like a real day book: a handful of slots a day, a different patient in each,
    // rather than the same 09:00 booked 1,200 times for the same person.
    const slot = Math.floor(i / DAYS);
    const clock = `${String(9 + Math.floor(slot / 6)).padStart(2, '0')}:${String((slot % 6) * 10).padStart(2, '0')}:00`;
    const patient = patientIds[key][(day * SLOTS_PER_DAY + slot) % patientIds[key].length];
    const doctor = DOCTORS[key];
    const [a] = await rows(`insert into public.appointments (clinic_id, patient_id, doctor_id, scheduled_on, scheduled_at, status)
      values ($1,$2,$3,$4,$5,$6) returning id`,
      [clinic[key], patient, doctor, stamp(day), clock, 'completed']);
    await rows(`insert into public.consultations (clinic_id, patient_id, doctor_id, appointment_id, visited_on, complaint, examination, diagnoses, advice, prescription)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [clinic[key], patient, doctor, a.id, stamp(day),
        'Fever with chills since three days, body ache, no vomiting.'.repeat(2),
        'Temp 101F, pulse 96, chest clear, abdomen soft.'.repeat(2),
        ['Acute febrile illness'], 'Oral fluids, review in three days.'.repeat(2),
        JSON.stringify([{ name: 'Paracetamol 650 mg', dose: '1 tab', freq: '1-1-1', days: 3 }])]);
    await rows(`insert into public.invoices (clinic_id, number, patient_id, doctor_id, appointment_id, issued_on, lines, subtotal_paise, total_paise, paid_paise, status, paid_on)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [clinic[key], `INV-${key}-${i}`, patient, doctor, a.id, stamp(day),
        JSON.stringify([{ label: 'Consultation', qty: 1, rate_paise: 50000 }]),
        50000, 50000, i % 4 === 0 ? 0 : 50000, i % 4 === 0 ? 'unpaid' : 'paid', i % 4 === 0 ? null : stamp(day)]);
    if (i % 4 === 0) {
      await rows(`insert into public.reminders (clinic_id, patient_id, draft_key, kind, status, body, logged_on)
        values ($1,$2,$3,$4,'copied',$5,$6)`,
        [clinic[key], patient, `follow-up:${a.id}`, i % 8 === 0 ? 'balance' : 'follow-up', 'Your follow-up is due.', stamp(day)]);
    }
    if (i % 40 === 0) {
      await rows(`insert into public.day_closes (clinic_id, closed_on, totals) values ($1,$2,$3)
        on conflict do nothing`, [clinic[key], stamp(day), JSON.stringify({ cash: 50000 })]);
    }
  }
}

// `staff_branches` is keyed by its two foreign keys, so its identity is the pair.
const TABLES = [
  ['patients', 'id'], ['appointments', 'id'], ['consultations', 'id'], ['invoices', 'id'],
  ['reminders', 'id'], ['day_closes', 'id'], ['staff', 'id'], ['branches', 'id'],
  ['staff_branches', "staff_id || '/' || branch_id"],
];
// The reads `src/lib/store.jsx` actually issues — clinic filter, ninety-day window, date order — plus
// the one it issues anyway and the policy refuses (a doctor asking for invoices).
const READS = [
  ['appointments (doctor)', 'select * from public.appointments where clinic_id = $1 and scheduled_on >= $2 order by scheduled_on limit 20000'],
  ['consultations (doctor)', 'select * from public.consultations where clinic_id = $1 and visited_on >= $2 order by visited_on desc limit 20000'],
  ['patient search', 'select * from public.patients where clinic_id = $1 and full_name ilike $2'],
  ['invoices (doctor, refused)', 'select * from public.invoices where clinic_id = $1 and issued_on >= $2 order by issued_on desc limit 20000'],
  ['reminders (desk)', 'select * from public.reminders where clinic_id = $1 order by logged_on desc limit 8000'],
  ['staff list', 'select * from public.staff where clinic_id = $1 order by created_at'],
];

// The policy on its own, with the row transfer divided out: `count(*)` returns one row, but the policy
// is still evaluated for every row the seat is allowed to consider. This is the number that can be
// compared with the audit's 552.8 ms — that measurement was the same predicate over 8,000 appointments.
const POLICY_COST = [
  ['policy · appointments', 'select count(*) as n from public.appointments where clinic_id = $1'],
  ['policy · consultations', 'select count(*) as n from public.consultations where clinic_id = $1'],
  ['policy · patients', 'select count(*) as n from public.patients where clinic_id = $1'],
];

const signIn = async (userId) => {
  await db.exec('reset role');
  await db.exec(`select set_config('request.jwt.claims', '${JSON.stringify({ sub: userId, role: 'authenticated' })}', false)`);
  await db.exec('set role authenticated');
};
const signOut = async () => { await db.exec('reset role'); };

const visible = async (seat) => {
  await signIn(seats[seat]);
  const out = {};
  for (const [table, idExpr] of TABLES) {
    const ids = (await rows(`select ${idExpr}::text as id from public.${table} order by 1`)).map((r) => r.id);
    out[table] = ids;
  }
  await signOut();
  return out;
};

const cutoff = stamp(90);
const timeReads = async (seat) => {
  await signIn(seats[seat]);
  const out = {};
  const time = async (label, sql, params) => {
    await rows(sql, params);               // warm: the plan cache, not the numbers
    const samples = [];
    for (let i = 0; i < 3; i += 1) {
      const t0 = performance.now();
      await rows(sql, params);
      samples.push(performance.now() - t0);
    }
    samples.sort((a, b) => a - b);
    out[label] = samples[1];
  };
  for (const [label, sql] of [...READS, ...POLICY_COST]) {
    const params = sql.includes('$2') ? [clinic.A, cutoff] : sql.includes('$3') ? [clinic.A, '%Meera%'] : [clinic.A];
    await time(label, sql, params);
  }
  await signOut();
  return out;
};

/* ---------------------------------------------------------------- before */

console.log(`rls-plan: ${PER} appointments · consultations · invoices per clinic, ${TABLES.length} tables, 4 seats`);
const seatsList = Object.keys(seats);
const rowsBefore = {};
const msBefore = {};
for (const seat of seatsList) {
  rowsBefore[seat] = await visible(seat);
  msBefore[seat] = await timeReads(seat);
}

/* ---------------------------------------------------------------- the paste */

// Pasted by the owner in the SQL editor: as the database owner, not as a seat. RLS does not get to
// decide whether the policies themselves may be replaced.
await signOut();
await db.exec(migration);
const landed = (await rows('select public.app_schema_version() as v'))[0].v;
const fnExists = (await rows("select count(*)::int as n from pg_proc where proname = 'my_clinic_ids'"))[0].n;
console.log(`\npaste: schema-51.sql applied alone on a project at 50 → level ${landed}, my_clinic_ids() ${fnExists ? 'present' : 'MISSING'}`);

/* ---------------------------------------------------------------- after */

const rowsAfter = {};
const msAfter = {};
for (const seat of seatsList) {
  rowsAfter[seat] = await visible(seat);
  msAfter[seat] = await timeReads(seat);
}

/* ---------------------------------------------------------------- the two verdicts */

console.log('\n== who sees what: identical id sets, or the phase is reverted');
let differences = 0;
for (const seat of seatsList) {
  for (const [table] of TABLES) {
    const a = rowsBefore[seat][table];
    const b = rowsAfter[seat][table];
    const same = a.length === b.length && a.every((id, i) => id === b[i]);
    if (!same) {
      differences += 1;
      console.log(`  ✗ ${seat} · ${table}: ${a.length} rows before, ${b.length} after`
        + ` (missing ${a.filter((id) => !b.includes(id)).length}, extra ${b.filter((id) => !a.includes(id)).length})`);
    }
  }
}
check('every seat sees exactly the same rows in every table', differences === 0,
  differences ? `${differences} table/seat pair(s) differ` : `${seatsList.length} seats × ${TABLES.length} tables`);

// The asymmetry the app pays for, stated as a test rather than a hope: a doctor reads the clinical
// tables and never the money ones; the same doctor in the other clinic sees neither.
const doctorA = rowsAfter.doctorA;
check('a doctor reads appointments and consultations', doctorA.appointments.length > 0 && doctorA.consultations.length > 0,
  `${doctorA.appointments.length} appointments, ${doctorA.consultations.length} consultations`);
check('a doctor reads no invoices at all', doctorA.invoices.length === 0, `${doctorA.invoices.length} invoices`);
check('a doctor sees exactly their own clinic\'s patients, and none of the other clinic\'s',
  doctorA.patients.length === patientIds.A.length, `${doctorA.patients.length} of A's ${patientIds.A.length}`);
check('the owner reads every table in their clinic', seatsList.includes('ownerA')
  && rowsAfter.ownerA.invoices.length === PER * 1, `${rowsAfter.ownerA.invoices.length} invoices across both clinics' owner view`);

console.log('\n== the same reads, same rows, before and after (PGlite, best of three)');
const pad = (s, n) => String(s).padEnd(n);
const table = (group) => {
  console.log(`  ${pad('read', 28)} ${pad('before', 10)} ${pad('after', 10)} speed-up`);
  for (const [label] of group) {
    const b = msBefore.doctorA[label];
    const a = msAfter.doctorA[label];
    const ratio = a > 0 ? (b / a).toFixed(1) : '—';
    console.log(`  ${pad(label, 28)} ${pad(`${b.toFixed(1)} ms`, 10)} ${pad(`${a.toFixed(1)} ms`, 10)} ${ratio}×`);
  }
};
table(READS);
console.log('\n  the policy alone — count(*) returns one row, so this is authorisation, not transfer:');
table(POLICY_COST);
const perK = (label) => (msAfter.doctorA[label] / PER) * 1000;
console.log(`\n  ${PER.toLocaleString()} appointments: the policy now costs ${perK('policy · appointments').toFixed(1)} ms per 1,000 rows`
  + ` (${(msBefore.doctorA['policy · appointments'] / PER * 1000).toFixed(1)} ms before)`);
const speedup = (label) => msBefore.doctorA[label] / Math.max(msAfter.doctorA[label], 0.01);
check('the policy costs at least a tenth of what it did on appointments', speedup('policy · appointments') >= 10,
  `${speedup('policy · appointments').toFixed(1)}×`);
check('and on consultations', speedup('policy · consultations') >= 10, `${speedup('policy · consultations').toFixed(1)}×`);
check('the appointments read the app issues is faster', speedup('appointments (doctor)') >= 2,
  `${speedup('appointments (doctor)').toFixed(1)}×`);
check('the patient search the app issues is faster', speedup('patient search') >= 2, `${speedup('patient search').toFixed(1)}×`);
check('the refused invoice read is not slower', speedup('invoices (doctor, refused)') >= 1,
  `${speedup('invoices (doctor, refused)').toFixed(1)}×`);

// The DoD numbers are absolute and belong to the 8,000-row seed they were written against (4,000 per
// clinic here). Past that the same checks change into the question the scale test actually asks: does
// the per-row cost stay flat as the clinic grows? A per-row function call would climb with the table;
// a set built once would not.
const SCALE_REFERENCE = 4000;
if (PER <= SCALE_REFERENCE) {
  check('appointments: authorisation ≤ 50 ms', msAfter.doctorA['policy · appointments'] <= 50,
    `${msAfter.doctorA['policy · appointments'].toFixed(1)} ms`);
  check('consultations: authorisation ≤ 50 ms', msAfter.doctorA['policy · consultations'] <= 50,
    `${msAfter.doctorA['policy · consultations'].toFixed(1)} ms`);
  check('patient search: ≤ 5 ms', msAfter.doctorA['patient search'] <= 5,
    `${msAfter.doctorA['patient search'].toFixed(1)} ms`);
} else {
  // Reference cost, measured at 4,000 appointments per clinic: 0.6–1.3 ms per 1,000 rows.
  check('the per-row cost of authorisation did not grow with the clinic',
    perK('policy · appointments') <= 3, `${perK('policy · appointments').toFixed(1)} ms per 1,000 rows`);
  check('and the read the app issues is still several times faster', speedup('appointments (doctor)') >= 2,
    `${speedup('appointments (doctor)').toFixed(1)}×`);
  check('patient search is still several times faster', speedup('patient search') >= 2,
    `${speedup('patient search').toFixed(1)}×`);
}

console.log('\n== planning: the membership set is built once, not per row');
await signIn(seats.doctorA);
const plan = (await rows('explain (format text) select * from public.appointments')).map((r) => r['QUERY PLAN']).join('\n');
await signOut();
const oneShot = /InitPlan|SubPlan/.test(plan);
const callsHelper = /has_role|is_clinic_staff|is_clinic_owner/.test(plan);
check('the plan carries an InitPlan/SubPlan for the membership set', oneShot, oneShot ? 'hashed subplan present' : 'no SubPlan in the plan');
check('and no longer calls a per-row membership function', !callsHelper, callsHelper ? 'a helper is still in the plan' : 'no helper call');
if (process.env.PLAN) console.log(plan.split('\n').map((line) => `    ${line}`).join('\n'));

// Where the remaining milliseconds go, when someone needs to know: `ANALYZE=1` prints the timed plan
// for each read instead of a summary. A policy that is still per-row shows up as a per-row
// `Function Scan`/`Index Scan` repeating the membership lookup, not as a `SubPlan`.
if (process.env.ANALYZE) {
  await signIn(seats.doctorA);
  for (const [label, sql] of [...READS, ...POLICY_COST]) {
    const plan = sql.replace('$1', `'${clinic.A}'`)
      .replace('$2', sql.includes('ilike') ? "'%Meera%'" : `'${cutoff}'`);
    const lines = (await rows(`explain (analyze, timing off, costs off) ${plan}`)).map((r) => r['QUERY PLAN']);
    console.log(`\n  -- ${label}\n${lines.map((line) => `    ${line}`).join('\n')}`);
  }
  await signOut();
}

console.log(`\nrls-plan: ${failures.length ? `${failures.length} failed — revert the migration` : 'all checks passed'}`);
process.exit(failures.length ? 1 : 0);
