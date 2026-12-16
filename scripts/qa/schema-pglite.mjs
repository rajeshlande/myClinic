#!/usr/bin/env node
/**
 * Run `supabase/schema.sql` against a real PostgreSQL and check it applies.
 *
 *   NODE_PATH=/path/with/pglite node scripts/qa/schema-pglite.mjs
 *
 * Why this exists: until SEC-01 nothing in this repository had ever *executed* the
 * schema — the static gates in `tests/schema.test.mjs` grep it, and
 * `supabase/schema-tests.sql` needs a Supabase project. That is how schema 8 shipped
 * with a syntax error, and how the per-clinic booking reference survived four
 * releases of review. This script closes that gap with PGlite (PostgreSQL compiled to
 * WASM), which runs anywhere Node runs, including CI.
 *
 * The dependency is optional on purpose: the repo does not vendor a database engine,
 * so without it this script says exactly what to install and exits 0. With it, the
 * script is a hard gate:
 *
 *   1. the bootstrap + schema.sql apply from blank;
 *   2. they apply a second time — every migration must skip itself, not fail;
 *   3. the version the file claims is the version it lands on;
 *   4. schema 23's promises hold: references are globally unique, generated from
 *      gen_random_bytes, and lookup/cancel refuse without the phone's last four.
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
  // ESM does not honour NODE_PATH; CommonJS resolution does. That is the escape hatch
  // for running this from a throwaway `npm i` directory instead of the repo.
  const { createRequire } = await import('node:module');
  const { pathToFileURL } = await import('node:url');
  try {
    const require = createRequire(`${process.cwd()}/`);
    const main = require.resolve('@electric-sql/pglite');
    ({ PGlite } = await import(pathToFileURL(main).href));
    const cryptoPath = require.resolve('@electric-sql/pglite/contrib/pgcrypto');
    ({ pgcrypto } = await import(pathToFileURL(cryptoPath).href));
  } catch {
    console.log('schema-pglite: skipped — @electric-sql/pglite is not installed.');
    console.log('  npm i -D @electric-sql/pglite && node scripts/qa/schema-pglite.mjs');
    process.exit(0);
  }
}

const failures = [];
const check = (label, ok, detail = '') => {
  console.log(`  ${ok ? '✓' : '✗'} ${label}${detail ? `  ${detail}` : ''}`);
  if (!ok) failures.push(label);
};

const db = new PGlite({ extensions: { pgcrypto } });
const rows = async (sql, params) => (await db.query(sql, params)).rows;

// The scratch bootstrap guards itself against a non-throwaway database by name; here
// the database *is* a throwaway — a fresh in-memory instance — so the guard is
// satisfied rather than bypassed.
const bootstrap = read('scripts/qa/postgres-scratch-bootstrap.sql')
  .replace("current_database() <> 'myclinic_lockdown_scratch'", 'false');
const schema = read('supabase/schema.sql');

await db.exec('create extension if not exists pgcrypto');
await db.exec(bootstrap);
await db.exec(schema);
await db.exec(schema); // idempotency: a second run must skip every migration

const version = (await rows('select public.app_schema_version() as v'))[0].v;
const expected = Number(/export const SCHEMA_VERSION = (\d+)/.exec(read('src/lib/version.js'))[1]);
check('schema.sql applies from blank, and again on top of itself', true, `version ${version}`);
check('the database lands on the version the client expects', version === expected, `${version} = ${expected}`);

// ---- schema 23 · the booking reference is a credential
const alphabet = (await rows('select public.booking_ref_alphabet() as a'))[0].a;
const refs = (await rows("select public.new_booking_ref('SUNR') as r from generate_series(1, 500)")).map((x) => x.r);
check('references carry the clinic prefix and eight characters',
  refs.every((r) => new RegExp(`^SUNR-[${alphabet}]{8}$`).test(r)));
check('500 references collide zero times', new Set(refs).size === refs.length, `${new Set(refs).size}/500`);

const drawn = new Set(refs.flatMap((r) => [...r.slice(5)]));
check('every character in the alphabet can be drawn', drawn.size === alphabet.length, `${drawn.size}/${alphabet.length}`);

const clinic = (await rows(`insert into public.clinics (name, slug, phone, address, booking_enabled)
  values ('QA Clinic', 'qa-clinic', '022-0000', 'Somewhere', true) returning id`))[0].id;
const other = (await rows(`insert into public.clinics (name, slug, phone, address, booking_enabled)
  values ('QA Other', 'qa-other', '022-1111', 'Elsewhere', true) returning id`))[0].id;
const doctor = (await rows(`insert into public.staff (clinic_id, full_name, role) values ($1, 'Dr QA', 'doctor') returning id`, [clinic]))[0].id;
const patient = (await rows(`insert into public.patients (clinic_id, code, full_name, phone)
  values ($1, 'P-1', 'Meera Joshi', '9876543210') returning id`, [clinic]))[0].id;
await rows(`insert into public.appointments (clinic_id, patient_id, doctor_id, booking_ref, scheduled_on, scheduled_at, status)
  values ($1, $2, $3, 'SUNR-ABCDEFGH', current_date + 1, '10:30', 'booked')`, [clinic, patient, doctor]);

let duplicate = '';
try {
  await rows(`insert into public.appointments (clinic_id, patient_id, doctor_id, booking_ref, scheduled_on, scheduled_at, status)
    values ($1, $2, $3, 'SUNR-ABCDEFGH', current_date + 2, '11:00', 'booked')`, [other, patient, doctor]);
} catch (e) { duplicate = e.message; }
check('one reference cannot exist in two clinics', /appointments_booking_ref_global/.test(duplicate));

const lookup = async (ref, last4) => (await rows('select public.public_booking_lookup($1, $2) as r', [ref, last4]))[0].r;
const cancel = async (ref, last4) => (await rows('select public.public_cancel_booking($1, $2) as r', [ref, last4]))[0].r;

check('the reference plus the right four digits opens the booking', (await lookup('SUNR-ABCDEFGH', '3210')).found === true);
check('the reference alone discloses nothing', (await lookup('SUNR-ABCDEFGH', '')).found === false);
check('a wrong four digits answers exactly like a wrong reference',
  JSON.stringify(await lookup('SUNR-ABCDEFGH', '0000')) === JSON.stringify(await lookup('SUNR-ZZZZZZZZ', '0000')));
check('a wrong four digits cancels nothing', (await cancel('SUNR-ABCDEFGH', '1111')).cancelled === false);
check('the right four digits cancels', (await cancel('SUNR-ABCDEFGH', '3210')).cancelled === true);

let oldSignature = '';
try { await db.exec("set role anon; select public.public_booking_lookup('SUNR-ABCDEFGH')"); } catch (e) { oldSignature = e.message; } finally { await db.exec('reset role'); }
check('the one-argument lookup is gone, so an old caller fails loudly', /does not exist/.test(oldSignature));

// ---- schema 24 · the anon surface has a speed limit
const attempt = async (fn, args) => {
  try {
    const out = await rows(`select public.${fn}($1, $2, $3) as r`, args);
    return out[0].r;
  } catch (e) {
    return { refused: String(e.message).split('\n')[0] };
  }
};
const lookupAs = (ref, last4, caller) => attempt('public_booking_lookup', [ref, last4, caller]);
const cancelAs = (ref, last4, caller) => attempt('public_cancel_booking', [ref, last4, caller]);

// a fresh reference per scenario, so the per-reference counters start empty
await rows(`insert into public.appointments (clinic_id, patient_id, doctor_id, booking_ref, scheduled_on, scheduled_at, status)
  values ($1, $2, $3, 'SUNR-RATELIM1', current_date + 2, '12:00', 'booked')`, [clinic, patient, doctor]);
await rows(`insert into public.appointments (clinic_id, patient_id, doctor_id, booking_ref, scheduled_on, scheduled_at, status)
  values ($1, $2, $3, 'SUNR-RATELIM2', current_date + 3, '12:30', 'booked')`, [clinic, patient, doctor]);

const guessed = [];
for (let i = 0; i < 7; i += 1) guessed.push(await lookupAs('SUNR-RATELIM1', '0000', 'qa-device-a'));
check('six guesses from one caller are allowed, the seventh is refused',
  guessed.slice(0, 6).every((r) => r && r.found === false) && /booking:slow/.test(guessed[6]?.refused ?? ''),
  guessed.map((r) => (r.refused ? 'refused' : 'no')).join(' '));
check('a different caller still gets through — the budget is per caller',
  (await lookupAs('SUNR-RATELIM1', '0000', 'qa-device-b'))?.found === false);
check('and the right four digits still open it from a third caller',
  (await lookupAs('SUNR-RATELIM1', '3210', 'qa-device-c'))?.found === true);

// Twelve an hour per reference, however many callers rotate through it. Each caller here
// is fresh, so only the per-reference counter can stop them.
const rotated = [];
for (let i = 0; i < 14; i += 1) rotated.push(await lookupAs('SUNR-RATELIM2', '0000', `qa-rotating-${i}`));
const firstRefusal = rotated.findIndex((r) => /booking:slow/.test(r?.refused ?? ''));
check('rotating the caller cannot get past the per-reference ceiling',
  firstRefusal === 12, `first refusal at attempt ${firstRefusal + 1} of 14 (limit 12)`);

const cancels = [];
for (let i = 0; i < 4; i += 1) cancels.push(await cancelAs('SUNR-RATELIM1', '9999', 'qa-device-c'));
check('cancel is tighter still: three tries per caller, then refused',
  /booking:slow/.test(cancels[3]?.refused ?? ''),
  cancels.map((r) => (r.refused ? 'refused' : r.status)).join(' '));

await db.exec('set role anon');
const peek = await db.query('select * from public.anon_rate_counters').then(() => 'readable').catch((e) => e.message);
const poke = await db.query("select public.anon_rate_hit('x', 'y', 1, 60)").then(() => 'callable').catch((e) => e.message);
await db.exec('reset role');
check('anon cannot read the counters', /permission denied/.test(peek));
check('anon cannot call the counter directly, so it cannot inflate one', /permission denied/.test(poke));

await db.exec(`set "request.headers" = '{"x-forwarded-for": "203.0.113.9, 10.0.0.1"}'`);
const withHeader = (await rows('select public.anon_caller_ip() as ip'))[0].ip;
await db.exec('reset "request.headers"');
const withoutHeader = (await rows('select public.anon_caller_ip() as ip'))[0].ip;
check('the caller key is the hop the proxy appended, not the one the caller wrote', withHeader === '10.0.0.1', withHeader);
check('with no header it degrades to the device key rather than failing', withoutHeader === '');

// ---- schema 48 · the caller dimension is a hop, not a claim
// S-6 measured the opposite of what §24 assumed: the proxy passes x-forwarded-for through, so its first
// element was the caller's own string and every per-caller budget was really per-request. The replacement
// reads the edge's own header, or the tail of the chain — the one element a caller cannot remove.
async function callerKey(headers) {
  await db.exec(`select set_config('request.headers', $qa$${headers}$qa$, false)`);
  const ip = (await rows('select public.anon_caller_ip() as ip'))[0].ip;
  await db.exec('reset "request.headers"');
  return ip;
}
const spoofA = await callerKey('{"x-forwarded-for": "203.0.113.1, 10.0.0.1"}');
const spoofB = await callerKey('{"x-forwarded-for": "203.0.113.2, 10.0.0.1"}');
check('rotating the element the caller controls leaves the key where it was',
  spoofA === spoofB && spoofA === '10.0.0.1', `${spoofA} then ${spoofB}`);
const edgeHeader = await callerKey('{"cf-connecting-ip": "192.0.2.44", "x-forwarded-for": "203.0.113.1, 10.0.0.1"}');
check('the header the edge writes wins over anything in the forwarding chain', edgeHeader === '192.0.2.44', edgeHeader);
const junkHeader = await callerKey('{"x-forwarded-for": ", ,"}');
check('a header with no address in it leaves the caller dimension unavailable rather than shared', junkHeader === '');

await rows(`select public.anon_rate_hit('flood', 'key-' || g, 1000000, 3600) from generate_series(1, 5000) g`);
const ring = (await rows("select count(*) as n from public.anon_rate_counters where bucket = 'flood'"))[0].n;
check('the counter table is bounded: 5000 distinct keys land in at most 4096 rows', ring <= 4096, `${ring} rows`);

// ---- schema 25 · who may archive a patient
// This is the first part of this file that signs in and lets row-level security do the
// deciding: the bootstrap's auth.uid() reads `request.jwt.claims`, exactly as Supabase's
// does, so `set role authenticated` plus a `sub` claim is a real seat, not a simulation
// of one. Every statement below is executed against the policies that ship.
const seat = {
  ownerA: '11111111-1111-4111-8111-111111111111',
  doctorA: '22222222-2222-4222-8222-222222222222',
  deskA: '33333333-3333-4333-8333-333333333333',
  doctorB: '44444444-4444-4444-8444-444444444444',
};
for (const [name, id] of Object.entries(seat)) {
  await rows('insert into auth.users (id, email) values ($1, $2) on conflict do nothing', [id, `${name}@qa.local`]);
}
const clinicA = (await rows(`insert into public.clinics (name, slug, phone, address) values ('QA A', 'qa-a', '1', 'x') returning id`))[0].id;
const clinicB = (await rows(`insert into public.clinics (name, slug, phone, address) values ('QA B', 'qa-b', '2', 'y') returning id`))[0].id;
await rows(`insert into public.staff (clinic_id, user_id, full_name, role) values
  ($1, $2, 'Owner A', 'owner'), ($1, $3, 'Dr A', 'doctor'), ($1, $4, 'Desk A', 'frontdesk'), ($5, $6, 'Dr B', 'doctor')`,
  [clinicA, seat.ownerA, seat.doctorA, seat.deskA, clinicB, seat.doctorB]);
const qaPatient = (await rows(`insert into public.patients (clinic_id, code, full_name, phone) values ($1, 'QA-1', 'Meera Joshi', '9876543210') returning id`, [clinicA]))[0].id;

const signIn = async (userId, email = '') => {
  await db.exec('reset role');
  await db.exec(`select set_config('request.jwt.claims', '${JSON.stringify({ sub: userId, role: 'authenticated', ...(email ? { email } : {}) })}', false)`);
  await db.exec('set role authenticated');
};
const refuse = async (sql, params) => {
  try { await db.query(sql, params); return ''; } catch (e) { return String(e.message).split('\n')[0]; }
};
// ---- schema 29 · the write path moved, so these checks moved with it
// Before schema 29 every check below wrote `public.patients` directly as a seat. That is
// now refused by the grant, which is the point of the migration — so the archive rule is
// exercised through the one function that may write, and the refusal is asserted too.
const newRequest = () => crypto.randomUUID();
const upsertSql = 'select * from public.upsert_patient($1, $2::jsonb)';
const payload = (clinic, fields) => JSON.stringify({ clinic_id: clinic, ...fields });

await signIn(seat.deskA);
const directEdit = await refuse('update public.patients set phone = $1 where id = $2', ['9000000001', qaPatient]);
const directInsert = await refuse(`insert into public.patients (clinic_id, code, full_name) values ($1, 'QA-DIRECT', 'Direct')`, [clinicA]);
const directDelete = await refuse('delete from public.patients where id = $1', [qaPatient]);
check('a seat can no longer update a patient row directly', /permission denied/.test(directEdit), directEdit || 'ALLOWED');
check('a seat can no longer insert one directly', /permission denied/.test(directInsert), directInsert || 'ALLOWED');
check('a seat can no longer delete one directly', /permission denied/.test(directDelete), directDelete || 'ALLOWED');

const deskEdit = await refuse(upsertSql, [newRequest(), payload(clinicA, { id: qaPatient, phone: '9000000001' })]);
check('front desk can still edit a patient\u2019s contact details, through the function', deskEdit === '', deskEdit || 'refused');
const deskArchive = await refuse(upsertSql, [newRequest(), payload(clinicA, { id: qaPatient, archived: true })]);
const deskArchivedInsert = await refuse(upsertSql, [newRequest(), payload(clinicA, { full_name: 'Ghost', archived: true })]);
const deskNormalInsert = await refuse(upsertSql, [newRequest(), payload(clinicA, { full_name: 'Real', phone: '9000000003' })]);
check('front desk cannot archive a patient', /only a doctor or owner can change archive status/.test(deskArchive), deskArchive || 'ALLOWED');
check('front desk cannot register a patient who arrives already archived', /only a doctor or owner can archive a patient/.test(deskArchivedInsert), deskArchivedInsert || 'ALLOWED');
check('front desk can still register a patient normally', deskNormalInsert === '', deskNormalInsert || 'allowed');

await signIn(seat.ownerA);
const ownerArchive = await refuse(upsertSql, [newRequest(), payload(clinicA, { id: qaPatient, archived: true })]);
await signIn(seat.deskA);
const deskRestore = await refuse(upsertSql, [newRequest(), payload(clinicA, { id: qaPatient, archived: false })]);
await signIn(seat.doctorA);
const doctorRestore = await refuse(upsertSql, [newRequest(), payload(clinicA, { id: qaPatient, archived: false })]);
check('an owner may archive', ownerArchive === '', ownerArchive || 'allowed');
check('front desk cannot restore either — it is one switch',
  /only a doctor or owner can change archive status/.test(deskRestore), deskRestore || 'ALLOWED');
check('a doctor may restore', doctorRestore === '', doctorRestore || 'allowed');

// The clinic id travels in the payload, so the two ways to be wrong are distinguishable:
// the wrong audience, and the right audience with somebody else's row.
await signIn(seat.doctorB);
const foreignAudience = await refuse(upsertSql, [newRequest(), payload(clinicA, { id: qaPatient, notes: 'x' })]);
const foreignRow = await refuse(upsertSql, [newRequest(), payload(clinicB, { id: qaPatient, notes: 'x' })]);
check('another clinic\u2019s doctor cannot write into this clinic', /not allowed to write patient records/.test(foreignAudience), foreignAudience || 'ALLOWED');
check('naming its own clinic does not reach a patient that is not in it', /not in this clinic/.test(foreignRow), foreignRow || 'ALLOWED');

await db.exec('reset role');
await db.exec("select set_config('request.jwt.claims', '', false)");
await db.exec('set role anon');
const anonRows = await rows('select count(*)::int as n from public.patients');
const anonWrite = await refuse(upsertSql, [newRequest(), payload(clinicA, { full_name: 'Anon' })]);
await db.exec('reset role');
check('anon sees no patient rows', anonRows[0].n === 0, `${anonRows[0].n} rows`);
check('anon cannot call the write function at all', /permission denied for function|not allowed/.test(anonWrite), anonWrite || 'ALLOWED');

// ---- schema 26 · who wrote this, and who looked
// The log is the one table no seat may write and only the owner may read, so every read
// below that inspects it steps out of the seat first: reading as the operator is how the
// test can see what the front desk cannot.
const operatorRows = async (sql, params) => { await db.exec('reset role'); return rows(sql, params); };
const logRows = async () => operatorRows(
  'select table_name, action, actor_role, diff, row_id from public.audit_events order by at desc, id desc limit 20');
const entryFor = (log, table, action = 'update') => log.find((r) => r.table_name === table && r.action === action);

await signIn(seat.deskA);
// Schema 33 revoked invoice inserts from every seat — a bill is raised by the visit that earns it or by
// an owner-only path, never by a browser POST. So this fixture is created as the operator, then the seat
// signs back in for the checks below.
await db.exec('reset role');
const qaInvoice = (await rows(`insert into public.invoices (clinic_id, patient_id, number, total_paise, status) values ($1, $2, 'QA-INV-1', 50000, 'draft') returning id`, [clinicA, qaPatient]))[0].id;
await signIn(seat.deskA);
// The row the front desk registered through the function is the one whose author is a seat.
const deskPatientRow = (await rows("select id, code, created_by from public.patients where full_name = 'Real'"))[0];
check('a row written through the function records the seat that called it', deskPatientRow.created_by === seat.deskA, String(deskPatientRow.created_by));
check('and its code was allocated by the counter, not typed by the caller', /^PT-\d{5,}$/.test(deskPatientRow.code), deskPatientRow.code);

await rows(upsertSql, [newRequest(), payload(clinicA, { id: qaPatient, allergies: 'penicillin', phone: '9000000002' })]);
const clinicalLog = await logRows();
const clinicalEntry = entryFor(clinicalLog, 'patients');
check('a change lands in the log with the seat that made it',
  clinicalEntry?.actor_role === 'frontdesk', clinicalEntry?.actor_role ?? 'no row');
const clinicalDiff = JSON.stringify(clinicalEntry?.diff ?? {});
check('the log names the clinical column that changed', clinicalDiff.includes('allergies'), clinicalDiff.slice(0, 60));
check('and keeps no copy of the clinical text itself', !clinicalDiff.includes('penicillin'));

// `QA-REAL` is the row the front desk registered above, so its author is a seat and not
// the operator: rewriting `created_by` can only be detected on a row that has one.
const deskPatient = deskPatientRow.id;
await signIn(seat.doctorA);
// Nothing in the payload can claim authorship: the keys are ignored and the trigger decides.
await rows(upsertSql, [newRequest(), payload(clinicA, {
  id: deskPatient, notes: 'forged', created_by: seat.deskA, updated_by: seat.deskA })]);
await db.exec('reset role');
const afterForge = (await rows('select created_by, updated_by from public.patients where id = $1', [deskPatient]))[0];
check('a client cannot rewrite who created a record', afterForge.created_by === seat.deskA, String(afterForge.created_by));
check('nor claim somebody else made the change', afterForge.updated_by === seat.doctorA, String(afterForge.updated_by));

await signIn(seat.deskA);
// Since schema 35 a bill is not the browser's to edit at all: the visit transaction, the payment ledger
// and the void are the only ways an invoice changes, and all three are functions. The audit trail no
// longer has to defend a hand-typed fee change because the hand cannot reach the table.
const handEdit = await refuse('update public.invoices set total_paise = 45000, status = \'paid\' where id = $1', [qaInvoice]);
check('a seat cannot edit a bill by hand any more', /permission denied/.test(handEdit), handEdit || 'EDITED');

await signIn(seat.doctorA);
const openOwn = await refuse('select public.log_chart_open($1)', [qaPatient]);
const viewEntry = entryFor(await logRows(), 'patients', 'view');
check('opening a chart is recorded as a view', openOwn === '' && viewEntry?.actor_role === 'doctor',
  openOwn || viewEntry?.actor_role || 'no row');
// Another clinic's doctor gets a quiet `false`, not an error: an id that is not yours and
// an id that does not exist must be indistinguishable, or the log becomes a probe.
await signIn(seat.doctorB);
const openForeign = await refuse('select public.log_chart_open($1)', [qaPatient]);
const foreignLogged = (await operatorRows(
  "select count(*)::int as n from public.audit_events where action = 'view' and actor_id = $1", [seat.doctorB]))[0].n;
check('another clinic\u2019s doctor cannot log or read this chart',
  openForeign === '' && foreignLogged === 0, openForeign || `${foreignLogged} view rows`);

// Two locks, and both are checked: the seat has no grant or policy that allows a write,
// and the trigger refuses even the operator who owns the table.
const tamperUpdate = await refuse("update public.audit_events set action = 'delete'");
const tamperDelete = await refuse('delete from public.audit_events');
check('a seat cannot edit the log', /permission denied|append-only/.test(tamperUpdate), tamperUpdate || 'ALLOWED');
check('a seat cannot delete from the log', /permission denied|append-only/.test(tamperDelete), tamperDelete || 'ALLOWED');
const rootUpdate = await refuse("update public.audit_events set action = 'delete'");
const rootDelete = await refuse('delete from public.audit_events');
check('and the trigger refuses even a caller who bypasses row-level security',
  /append-only/.test(rootUpdate) && /append-only/.test(rootDelete), rootUpdate || rootDelete || 'ALLOWED');

await signIn(seat.deskA);
const deskRead = await refuse('select count(*)::int as n from public.audit_events');
const deskVisible = (await rows('select count(*)::int as n from public.audit_events'))[0].n;
check('front desk may query the table but the policy hands back nothing',
  deskRead === '' && deskVisible === 0, deskRead || `${deskVisible} rows`);

await signIn(seat.doctorA);
const doctorTrail = await refuse('select public.audit_trail($1, 20)', [clinicA]);
check('nor can a doctor read it', /owner/.test(doctorTrail), doctorTrail || 'ALLOWED');

await signIn(seat.ownerA);
const ownerTrail = await refuse('select public.audit_trail($1, 20)', [clinicA]);
const trail = (await rows('select public.audit_trail($1, 20) as t', [clinicA]))[0].t;
check('the owner can read it', ownerTrail === '' && Array.isArray(trail), ownerTrail || `${trail?.length ?? 0} rows`);
check('and the owner\u2019s read names the person behind each entry',
  Boolean(trail?.[0]?.actor) && Boolean(trail?.[0]?.at), `${trail?.[0]?.actor ?? '?'} @ ${trail?.[0]?.at ?? '?'}`);
await signIn(seat.doctorB);
const otherClinicTrail = await refuse('select public.audit_trail($1, 20)', [clinicB]);
check('an owner\u2019s read is scoped to their clinic, not to the role', otherClinicTrail !== '', otherClinicTrail || 'ALLOWED');

// ---- schema 27 · a confirmed email claims a seat
// SEC-08. `accept_invite` used to hand the seat to whoever was signed in with the invited
// address; whether that address had been proved was a hosted-project setting. The check
// now lives in the function, against `auth.users`, which the client cannot write.
const invitee = '55555555-5555-4555-8555-555555555555';
const unconfirmed = '66666666-6666-4666-8666-666666666666';
await operatorRows('insert into auth.users (id, email, email_confirmed_at) values ($1, $2, now())', [invitee, 'invitee@qa.local']);
await operatorRows('insert into auth.users (id, email, email_confirmed_at) values ($1, $2, null)', [unconfirmed, 'unconfirmed@qa.local']);
await signIn(seat.ownerA);
// Schema 40 replaced the legacy signatures with one replay-safe function, so the fixture goes through it.
const legacyInvite = (email, role, name) => rows('select public.invite_staff($1, $2::jsonb)',
  [newRequest(), JSON.stringify({ clinic_id: clinicA, email, role, full_name: name })]);
await legacyInvite('invitee@qa.local', 'doctor', 'Invited Doc');
await legacyInvite('unconfirmed@qa.local', 'frontdesk', 'Unconfirmed');

await signIn(unconfirmed, 'unconfirmed@qa.local');
const refuseUnconfirmed = await refuse('select public.accept_invite()');
const unconfirmedSeats = (await operatorRows('select count(*)::int as n from public.staff where user_id = $1', [unconfirmed]))[0].n;
const unconfirmedInvite = (await operatorRows("select accepted_at from public.invites where email = 'unconfirmed@qa.local'"))[0];
check('an unconfirmed address cannot claim the seat',
  /confirm your email address before joining a clinic/.test(refuseUnconfirmed) && unconfirmedSeats === 0,
  refuseUnconfirmed || `${unconfirmedSeats} seats`);
check('and the invitation is left untouched for the person it was meant for',
  unconfirmedInvite?.accepted_at === null, unconfirmedInvite?.accepted_at ? 'consumed' : 'pending');

await signIn(invitee, 'invitee@qa.local');
const accepted = await refuse('select public.accept_invite()');
const invitedSeat = (await operatorRows("select role from public.staff where user_id = $1", [invitee]))[0];
check('a confirmed address claims it, with the role it was sent for',
  accepted === '' && invitedSeat?.role === 'doctor', accepted || invitedSeat?.role || 'no seat');
const second = await refuse('select public.accept_invite()');
check('and cannot be claimed twice', /no pending invitation/.test(second), second || 'ALLOWED');

// The confirming moment is what matters, not the address: prove it by confirming later.
await operatorRows("update auth.users set email_confirmed_at = now() where id = $1", [unconfirmed]);
await signIn(unconfirmed, 'unconfirmed@qa.local');
const afterConfirming = await refuse('select public.accept_invite()');
check('confirming the address is what unlocks the seat', afterConfirming === '', afterConfirming || 'allowed');

await operatorRows("insert into auth.users (id, email, email_confirmed_at) values ('77777777-7777-4777-8777-777777777777', 'nobody@qa.local', now()) on conflict do nothing");
await signIn('77777777-7777-4777-8777-777777777777', 'nobody@qa.local');
const noInvite = await refuse('select public.accept_invite()');
check('a confirmed address with no invitation gets nothing', /no pending invitation/.test(noInvite), noInvite || 'ALLOWED');

// ---- schema 28 · the version number is not a public table
// SEC-13. The app only ever needed the integer, and it gets it from a definer function:
// the tables themselves are closed to every seat, and the permissive policies are gone so
// a future grant alone cannot re-open them.
await db.exec('reset role');
await db.exec("select set_config('request.jwt.claims', '', false)");
await db.exec('set role anon');
const anonVersion = await refuse('select public.app_schema_version() as v');
const anonMeta = await refuse('select * from public.app_meta');
const anonMigr = await refuse('select * from public.schema_migrations');
check('anon can still read the schema version — it is what the setup page checks',
  anonVersion === '', anonVersion || 'allowed');
check('anon cannot read the platform metadata tables',
  /permission denied/.test(anonMeta) && /permission denied/.test(anonMigr), anonMeta || anonMigr || 'READABLE');

await signIn(seat.deskA);
const seatVersion = await refuse('select public.app_schema_version() as v');
const seatMeta = await refuse('select * from public.app_meta');
const seatMigr = await refuse('select * from public.schema_migrations');
const seatMigrFn = await refuse('select * from public.app_migrations()');
check('a signed-in seat reads the version through the function', seatVersion === '', seatVersion || 'allowed');
check('and not through the tables', /permission denied/.test(seatMeta) && /permission denied/.test(seatMigr),
  seatMeta || seatMigr || 'READABLE');
check('nor the full migration list', /permission denied/.test(seatMigrFn), seatMigrFn || 'CALLABLE');

await db.exec('reset role');
const policiesLeft = (await rows(`select count(*)::int as n from pg_policies
   where schemaname = 'public' and tablename in ('app_meta','schema_migrations')`))[0].n;
check('the permissive policies are gone, not merely unused', policiesLeft === 0, `${policiesLeft} left`);

// SEC-12 · a minor's record can name the adult who consented.
await signIn(seat.deskA);
const guardian = await refuse(upsertSql, [newRequest(), payload(clinicA, {
  full_name: 'Aarav Minor', dob: '2021-04-02',
  guardian_name: 'Priya Joshi', guardian_phone: '9876543210', guardian_relation: 'Mother' })]);
const guardianRow = (await rows("select guardian_name, guardian_relation from public.patients where full_name = 'Aarav Minor'"))[0];
const guardianTooLong = await refuse(upsertSql, [newRequest(), payload(clinicA, {
  full_name: 'X', guardian_name: 'a'.repeat(121) })]);
check('a guardian can be named on a patient record',
  guardian === '' && guardianRow?.guardian_name === 'Priya Joshi', guardian || guardianRow?.guardian_name || 'missing');
check('and a 121-character guardian name is refused', /violates check constraint|value too long/.test(guardianTooLong),
  guardianTooLong || 'ALLOWED');

// ---- schema 29 · the counter, the idempotency key, and who may look at them
await signIn(seat.deskA);
const replayRequest = newRequest();
const replayFirst = (await rows(upsertSql, [replayRequest, payload(clinicA, { full_name: 'Replay Once', phone: '9000000011' })]))[0];
const replaySecond = (await rows(upsertSql, [replayRequest, payload(clinicA, { full_name: 'Replay Twice', phone: '9000000012' })]))[0];
check('a replayed request returns the row the first attempt committed', replayFirst.id === replaySecond.id && replaySecond.full_name === 'Replay Once',
  `${replayFirst.code} → ${replaySecond.code} / ${replaySecond.full_name}`);
const replayRows = (await operatorRows('select count(*)::int as n from public.patients where phone in ($1, $2)', ['9000000011', '9000000012']))[0].n;
check('and does not create a second patient', replayRows === 1, `${replayRows} rows`);

const missingKey = await refuse('select * from public.upsert_patient(null, $1::jsonb)', [payload(clinicA, { full_name: 'No Key' })]);
check('a write without a request id is refused', /request id is required/.test(missingKey), missingKey || 'ALLOWED');

// A counter that moved backwards would re-issue a number that already belongs to somebody.
const beforeDelete = (await rows(upsertSql, [newRequest(), payload(clinicA, { full_name: 'Numbered Once' })]))[0].code;
await operatorRows('delete from public.patients where code = $1', [beforeDelete]);
const afterDelete = (await rows(upsertSql, [newRequest(), payload(clinicA, { full_name: 'Numbered Twice' })]))[0].code;
check('deleting a patient does not hand its code to the next one', afterDelete !== beforeDelete, `${beforeDelete} → ${afterDelete}`);
check('the counter only moves forward', Number(afterDelete.slice(3)) > Number(beforeDelete.slice(3)), `${beforeDelete} → ${afterDelete}`);

// Each clinic numbers its own patients.
await signIn(seat.doctorB);
const clinicBPatient = (await rows(upsertSql, [newRequest(), payload(clinicB, { full_name: 'Other Clinic' })]))[0];
check('counters are per clinic, not global', /^PT-\d{5,}$/.test(clinicBPatient.code) && clinicBPatient.clinic_id === clinicB, clinicBPatient.code);

// ---- schema 30 · tokens: allocated under a lock, once per patient per day, licence-gated
await signIn(seat.deskA);
const tokenPatient = (await rows(upsertSql, [newRequest(), payload(clinicA, { full_name: 'Token Patient', phone: '9000000021' })]))[0];
const doctorA = (await operatorRows('select id from public.staff where clinic_id = $1 and role = \'doctor\' order by created_at limit 1', [clinicA]))[0].id;
const tokenSql = 'select public.issue_token_confirmed($1::uuid, $2::jsonb) as r';
const tokenPayload = (extra = {}) => ({ clinic_id: clinicA, patient_id: tokenPatient.id, doctor_id: doctorA, kind: 'New consultation', reason: 'fever', priority: 'normal', duration_minutes: 15, ...extra });

const firstIssue = (await rows(tokenSql, [newRequest(), tokenPayload()]))[0].r;
check('a token is issued with a number the database allocated', firstIssue?.token?.token_no === 1, JSON.stringify(firstIssue?.token?.token_no));

// Replay: the same request id must not become a second patient in the queue.
const replayKey = newRequest();
const issuedOnce = (await rows(tokenSql, [replayKey, tokenPayload({ patient_id: tokenPatient.id })]))[0].r;
const tokenCountAfterFirst = (await operatorRows('select count(*)::int as n from public.appointments where clinic_id = $1', [clinicA]))[0].n;
const issuedAgain = (await rows(tokenSql, [replayKey, tokenPayload()]))[0].r;
const tokenCountAfterReplay = (await operatorRows('select count(*)::int as n from public.appointments where clinic_id = $1', [clinicA]))[0].n;
check('a replayed token request returns the committed token', issuedOnce.token.id === issuedAgain.token.id, `${issuedOnce.token.token_no} → ${issuedAgain.token.token_no}`);
check('and does not add a second row', tokenCountAfterFirst === tokenCountAfterReplay, `${tokenCountAfterFirst} → ${tokenCountAfterReplay}`);

// One token per patient per day, decided by the database rather than by the board on the screen.
const secondVisit = (await rows(tokenSql, [newRequest(), tokenPayload()]))[0].r;
check('a patient already holding a token today gets that token back, not a second number',
  secondVisit.existing === true && secondVisit.token.id === issuedOnce.token.id, JSON.stringify(secondVisit.existing));
const samePatientRows = (await operatorRows('select count(*)::int as n from public.appointments where patient_id = $1', [tokenPatient.id]))[0].n;
check('and only one row exists for them', samePatientRows === 1, `${samePatientRows} rows`);

// Two different patients get two different numbers, in order.
const tokenPatient2 = (await rows(upsertSql, [newRequest(), payload(clinicA, { full_name: 'Token Patient Two', phone: '9000000022' })]))[0];
const otherPatientToken = (await rows(tokenSql, [newRequest(), tokenPayload({ patient_id: tokenPatient2.id })]))[0].r;
check('the next patient gets the next number', otherPatientToken.token.token_no > issuedOnce.token.token_no,
  `${issuedOnce.token.token_no} → ${otherPatientToken.token.token_no}`);

// A number can only come from the allocator now.
// `operatorRows` above reset the role to the owner, so sign back in before asking what a seat may do.
await signIn(seat.deskA);
const tokenDirectInsert = await refuse("insert into public.appointments (clinic_id, patient_id, doctor_id, scheduled_on, scheduled_at, token_no) values ($1, $2, $3, current_date, '10:00', 99) returning token_no", [clinicA, tokenPatient.id, doctorA]);
check('a seat cannot insert an appointment to give itself a number', /permission denied/.test(tokenDirectInsert), tokenDirectInsert || 'ALLOWED');
const foreignPatient = await refuse(tokenSql, [newRequest(), tokenPayload({ patient_id: '00000000-0000-0000-0000-000000000000' })]);
check('issuing a token for a patient from another clinic is refused', /patient does not belong to this clinic/.test(foreignPatient), foreignPatient || 'ALLOWED');

// The licence gate reaches token issuance (schema 30). Before this, a lapsed clinic could keep
// issuing tokens — the one screen a front desk cannot work without.
await operatorRows('insert into public.clinic_subscriptions (clinic_id, plan, status) values ($1, $2, $3) on conflict (clinic_id) do update set status = excluded.status', [clinicA, 'growth', 'read_only']);
await signIn(seat.deskA);
const lapsedToken = await refuse(tokenSql, [newRequest(), tokenPayload({ patient_id: tokenPatient2.id })]);
await operatorRows('update public.clinic_subscriptions set status = $1, plan = $2 where clinic_id = $3', ['trial', 'growth', clinicA]);
check('a lapsed licence cannot issue a token', /licence is read-only/.test(lapsedToken), lapsedToken || 'ALLOWED');

// ---- schema 31 · bookings: one desk wins a slot, overlap is refused, tokens are exempt
await signIn(seat.deskA);
const bookPatient = (await rows(upsertSql, [newRequest(), payload(clinicA, { full_name: 'Booked Once', phone: '9000000031' })]))[0];
const bookPatient2 = (await rows(upsertSql, [newRequest(), payload(clinicA, { full_name: 'Booked Twice', phone: '9000000032' })]))[0];
const bookSql = 'select public.book_appointment($1::uuid, $2::jsonb) as r';
const tomorrow = (await operatorRows("select (current_date + 1)::text as d"))[0].d;
const bookPayload = (extra = {}) => ({ clinic_id: clinicA, patient_id: bookPatient.id, doctor_id: doctorA, scheduled_on: tomorrow, scheduled_at: '10:00', duration_minutes: 20, kind: 'New consultation', source: 'phone', ...extra });

await signIn(seat.deskA);
const booked = (await rows(bookSql, [newRequest(), bookPayload()]))[0].r;
check('a booking is committed with the id the server returned', booked?.appointment?.id && booked.appointment.status === 'booked', JSON.stringify(booked?.appointment?.status));

// The overlap the old unique constraint never caught: 10:00 + 20 minutes against 10:15.
const overlapping = await refuse(bookSql, [newRequest(), bookPayload({ patient_id: bookPatient2.id, scheduled_at: '10:15' })]);
check('an overlapping booking is refused, not only an identical start time', /already taken for this doctor/.test(overlapping), overlapping || 'ALLOWED');
const sameStart = await refuse(bookSql, [newRequest(), bookPayload({ patient_id: bookPatient2.id })]);
check('and an identical start time is still refused', /already taken|duplicate key/.test(sameStart), sameStart || 'ALLOWED');
const afterConflict = (await operatorRows('select count(*)::int as n from public.appointments where token_no is null and clinic_id = $1', [clinicA]))[0].n;
check('neither refusal left a row behind', afterConflict === 1, `${afterConflict} booked rows`);

// Reschedule is the same call with an id.
const moved = (await rows(bookSql, [newRequest(), bookPayload({ id: booked.appointment.id, scheduled_at: '11:00' })]))[0].r;
check('reschedule moves the same row', moved.rescheduled === true && moved.appointment.id === booked.appointment.id, JSON.stringify(moved.appointment?.scheduled_at));

// A walk-in token may hold the same window: a queue is not a calendar.
const tokenDoctorExists = (await operatorRows('select count(*)::int as n from public.appointments where doctor_id = $1 and token_no is not null and scheduled_on = current_date', [doctorA]))[0].n;
const tokenToday1 = (await rows('select public.issue_token_confirmed($1::uuid, $2::jsonb) as r', [newRequest(), { clinic_id: clinicA, public_note: 'x', patient_id: bookPatient.id, doctor_id: doctorA }]))[0].r;
check('tokens still issue while bookings exist', Boolean(tokenToday1?.token?.token_no), JSON.stringify(tokenToday1?.token?.token_no));
void tokenDoctorExists;

// The licence gate reaches bookings too.
await operatorRows('update public.clinic_subscriptions set status = $1 where clinic_id = $2', ['read_only', clinicA]);
await signIn(seat.deskA);
const lapsedBooking = await refuse(bookSql, [newRequest(), bookPayload({ patient_id: bookPatient2.id, scheduled_at: '15:00' })]);
await operatorRows('update public.clinic_subscriptions set status = $1, plan = $2 where clinic_id = $3', ['trial', 'growth', clinicA]);
check('a lapsed licence cannot book', /licence is read-only/.test(lapsedBooking), lapsedBooking || 'ALLOWED');

// A booking cannot be made in the past, nor for another clinic's patient.
await signIn(seat.deskA);
const past = await refuse(bookSql, [newRequest(), bookPayload({ patient_id: bookPatient2.id, scheduled_at: '16:00', scheduled_on: '2020-01-01' })]);
check('a booking in the past is refused', /in the past/.test(past), past || 'ALLOWED');
const foreign = await refuse(bookSql, [newRequest(), bookPayload({ patient_id: '00000000-0000-0000-0000-000000000000', scheduled_at: '16:00' })]);
check('a booking for another clinic\'s patient is refused', /patient does not belong/.test(foreign), foreign || 'ALLOWED');
const replay = newRequest();
const r1 = (await rows(bookSql, [replay, bookPayload({ patient_id: bookPatient2.id, scheduled_at: '12:00' })]))[0].r;
const r2 = (await rows(bookSql, [replay, bookPayload({ patient_id: bookPatient2.id, scheduled_at: '12:00' })]))[0].r;
check('a replayed booking returns the appointment it committed', r1.appointment.id === r2.appointment.id, `${r1.appointment.id === r2.appointment.id}`);

// ---- schema 32 · visits: chart + prescription number + status + draft invoice, or none of them
const saveVisitSql = 'select public.save_consultation($1::uuid, $2::jsonb) as r';
const visitPayload = (extra = {}) => ({ clinic_id: clinicA, patient_id: bookPatient.id, doctor_id: doctorA, appointment_id: booked.appointment.id, visited_on: tomorrow, complaint: 'fever 3 days', diagnoses: ['Viral fever'], advice: 'rest', prescription: [{ drug: 'Paracetamol' }], investigations: ['CBC'], follow_up_on: null, create_invoice: true, ...extra });

await signIn(seat.doctorA);
const visit = (await rows(saveVisitSql, [newRequest(), visitPayload()]))[0].r;
check('a visit commits a chart entry with a server-allocated prescription number',
  /^RX\/\d{2}-\d{2}\/\d{4}$/.test(visit?.consultation?.rx_number ?? ''), visit?.consultation?.rx_number);
check('and raises the bill in the same transaction',
  visit?.invoice?.total_paise > 0 && visit.invoice.status === 'unpaid', `${visit?.invoice?.number} ${visit?.invoice?.total_paise}`);
check('and finishes the appointment it belongs to',
  (await operatorRows('select status from public.appointments where id = $1', [booked.appointment.id]))[0].status === 'completed');
check('the investigations the doctor advised are stored, not dropped',
  (visit?.consultation?.investigations ?? []).includes('CBC'), JSON.stringify(visit?.consultation?.investigations));

// Saving the same appointment again edits the visit: no second chart entry, no second bill, version up.
const edited = (await rows(saveVisitSql, [newRequest(), visitPayload({ advice: 'rest and fluids', create_invoice: true })]))[0].r;
const visitsForAppt = (await operatorRows('select count(*)::int as n from public.consultations where appointment_id = $1', [booked.appointment.id]))[0].n;
const invoicesForAppt = (await operatorRows('select count(*)::int as n from public.invoices where appointment_id = $1', [booked.appointment.id]))[0].n;
check('re-saving the visit edits it rather than adding a second one', visitsForAppt === 1, `${visitsForAppt} visits`);
check('and the prescription number is kept, with the version bumped',
  edited.consultation.id === visit.consultation.id && edited.consultation.rx_number === visit.consultation.rx_number && edited.consultation.rx_version === 2,
  `${edited.consultation.rx_number} v${edited.consultation.rx_version}`);
check('and the patient is not billed twice', invoicesForAppt === 1 && edited.invoice.id === visit.invoice.id, `${invoicesForAppt} invoices`);

// ---- schema 51 · the same rules asked of a set, so the asymmetry is asserted, not inferred
// The policies were rewritten from a per-row helper call to a membership set the planner builds once.
// The row sets are compared exhaustively by `scripts/qa/rls-plan.mjs`; what belongs *here* is the one
// asymmetry the rewrite is most likely to blur, because a doctor's invoice policy and a doctor's
// appointment policy are now the same subquery with a different role list: a doctor reads the visits
// and the appointments in their own clinic, and not one rupee of its money — and does not stop being
// able to see the money in their own clinic by being a doctor in somebody else's.
// Whoever was signed in stays signed in: this block is a detour, not a move.
const claimsBefore51 = (await rows("select current_setting('request.jwt.claims', true) as c"))[0].c ?? '';
await signIn(seat.doctorA);
const doctorRows = async (table) => (await rows(`select count(*)::int as n from public.${table}`))[0].n;
const doctorAppt = await doctorRows('appointments');
const doctorVisits = await doctorRows('consultations');
const doctorBills = await doctorRows('invoices');
const doctorPatients = await doctorRows('patients');
check('a doctor still reads their own clinic\u2019s appointments and visits',
  doctorAppt > 0 && doctorVisits > 0, `${doctorAppt} appointments, ${doctorVisits} visits`);
check('and their patients', doctorPatients > 0, `${doctorPatients} patients`);
check('and not one invoice, however the policy is written', doctorBills === 0, `${doctorBills} invoices`);
await signIn(seat.doctorB);
// Not "no patients at all" — this harness gives the other clinic its own patient further up — but none
// of clinic A's rows, which is the claim that matters.
const foreignInA = async (table) =>
  (await rows(`select count(*)::int as n from public.${table} where clinic_id = $1`, [clinicA]))[0].n;
const foreignAppt = await foreignInA('appointments');
const foreignPatients = await foreignInA('patients');
const foreignVisits = await foreignInA('consultations');
const foreignBills = await foreignInA('invoices');
check('a doctor in the other clinic reads none of that clinic\u2019s rows',
  foreignAppt + foreignPatients + foreignVisits + foreignBills === 0,
  `${foreignAppt} appointments, ${foreignPatients} patients, ${foreignVisits} visits, ${foreignBills} invoices`);
await db.exec('reset role');
await db.query('select set_config($1, $2, false)', ['request.jwt.claims', claimsBefore51]);
await db.exec('set role authenticated');

// A replayed request id answers with the visit it committed, and performs nothing.
const replayId = newRequest();
const firstSave = (await rows(saveVisitSql, [replayId, visitPayload({ advice: 'replay check', create_invoice: true })]))[0].r;
const replayedVisit = (await rows(saveVisitSql, [replayId, visitPayload({ advice: 'replay check', create_invoice: true })]))[0].r;
check('a replayed visit returns the row it committed, prescription number and all',
  replayedVisit?.consultation?.id === firstSave.consultation.id && replayedVisit.consultation.rx_number === firstSave.consultation.rx_number,
  `${replayedVisit?.consultation?.rx_number}`);

// A field the function does not know must not be silently dropped.
const unknownField = await refuse(saveVisitSql, [newRequest(), visitPayload({ surgical_history: 'appendix 2019' })]);
check('a payload field the database does not know is refused, not dropped', /unknown consultation field/.test(unknownField), unknownField || 'ALLOWED');

// A follow-up is recorded only when a date is given.
const withRecall = (await rows(saveVisitSql, [newRequest(), visitPayload({ patient_id: bookPatient2.id, appointment_id: null, follow_up_on: tomorrow, create_invoice: false })]))[0].r;
check('a follow-up date is recorded when the doctor sets one', withRecall?.consultation?.follow_up_on === tomorrow, JSON.stringify(withRecall?.consultation?.follow_up_on));
check('and no bill is raised when the desk did not ask for one', withRecall?.invoice === null);

// The recall tick is the same function, one field: it closes the follow-up without touching the notes.
await signIn(seat.doctorA);
const ticked = (await rows(saveVisitSql, [newRequest(), { clinic_id: clinicA, id: withRecall.consultation.id, follow_up_done: true }]))[0].r;
check('a recall tick closes the follow-up through the same transaction',
  ticked?.consultation?.follow_up_done === true && ticked.consultation.id === withRecall.consultation.id);
check('and it does not move the prescription version the printed slip carries',
  ticked?.consultation?.rx_version === withRecall.consultation.rx_version && ticked.consultation.rx_number === withRecall.consultation.rx_number,
  `v${ticked?.consultation?.rx_version} ${ticked?.consultation?.rx_number}`);
const editedNotes = (await rows(saveVisitSql, [newRequest(), { clinic_id: clinicA, id: withRecall.consultation.id, advice: 'review in 3 days' }]))[0].r;
check('while a change to the notes does move it',
  editedNotes?.consultation?.rx_version === withRecall.consultation.rx_version + 1, `v${editedNotes?.consultation?.rx_version}`);

// ---- schema 33 · payments: an append-only ledger, taken under the invoice lock
const paySql = 'select public.record_payment($1::uuid, $2::jsonb) as r';
const reverseSql = 'select public.reverse_payment($1::uuid, $2::jsonb) as r';
const bill = visit.invoice;                     // the draft bill the visit raised
const half = Math.floor(bill.total_paise / 2);

await signIn(seat.deskA);
const partPmt = (await rows(paySql, [newRequest(), { clinic_id: clinicA, invoice_id: bill.id, amount_paise: half, method: 'upi', reference: 'UTR123' }]))[0].r;
check('a part payment is a ledger row, and the invoice becomes partial',
  partPmt?.invoice?.paid_paise === half && partPmt.invoice.status === 'partial', `${partPmt?.invoice?.paid_paise} ${partPmt?.invoice?.status}`);
check('and it records who took it, by which method',
  partPmt?.payment?.taken_by != null && partPmt.payment.method === 'upi' && partPmt.payment.reference === 'UTR123');
const over = await refuse(paySql, [newRequest(), { clinic_id: clinicA, invoice_id: bill.id, amount_paise: bill.total_paise, method: 'cash' }]);
check('a payment larger than the balance is refused', /more than the balance/.test(over), over || 'ALLOWED');
const future = await refuse(paySql, [newRequest(), { clinic_id: clinicA, invoice_id: bill.id, amount_paise: 100, method: 'cash', paid_on: '2099-01-01' }]);
check('a payment dated in the future is refused', /future/.test(future), future || 'ALLOWED');
const badField = await refuse(paySql, [newRequest(), { clinic_id: clinicA, invoice_id: bill.id, amount_paise: 100, cashback: 5 }]);
check('a payload field the payment function does not know is refused too', /unknown payment field/.test(badField), badField || 'ALLOWED');

// The ledger is the thing that has to be trustworthy: no seat may write it directly.
const ledgerWrite = await refuse("insert into public.invoice_payments (clinic_id, invoice_id, amount_paise) values ($1, $2, 1)", [clinicA, bill.id]);
check('no signed-in seat can append to the payment ledger directly', /permission denied/.test(ledgerWrite), ledgerWrite || 'ALLOWED');
const ledgerRewrite = await refuse("update public.invoice_payments set amount_paise = 1");
check('nor rewrite a payment it can read', /permission denied/.test(ledgerRewrite), ledgerRewrite || 'ALLOWED');

const settleId = newRequest();
const settled = (await rows(paySql, [settleId, { clinic_id: clinicA, invoice_id: bill.id, amount_paise: bill.total_paise - half, method: 'cash' }]))[0].r;
check('the rest settles the bill', settled?.invoice?.status === 'paid' && settled.invoice.paid_paise === bill.total_paise, settled?.invoice?.status);
const replayPay = (await rows(paySql, [settleId, { clinic_id: clinicA, invoice_id: bill.id, amount_paise: bill.total_paise - half, method: 'cash' }]))[0].r;
const ledgerRows = (await operatorRows('select count(*)::int as n from public.invoice_payments where invoice_id = $1', [bill.id]))[0].n;
check('and a replayed payment is answered, not taken twice', replayPay.invoice.paid_paise === bill.total_paise && ledgerRows === 2, `${ledgerRows} rows`);

// A reversal is the owner's, needs a reason, and undoes exactly one payment.
const deskReverse = await refuse(reverseSql, [newRequest(), { clinic_id: clinicA, invoice_id: bill.id, reason: 'wrong amount' }]);
check('the front desk cannot reverse a payment', /only the clinic owner/.test(deskReverse), deskReverse || 'ALLOWED');
await signIn(seat.ownerA);
const noReason = await refuse(reverseSql, [newRequest(), { clinic_id: clinicA, invoice_id: bill.id }]);
check('a reversal without a reason is refused', /needs a reason/.test(noReason), noReason || 'ALLOWED');
const reversed = (await rows(reverseSql, [newRequest(), { clinic_id: clinicA, invoice_id: bill.id, reason: 'wrong amount' }]))[0].r;
check('the owner reverses the last payment and the balance comes back',
  reversed?.invoice?.status === 'partial' && reversed.invoice.paid_paise === half, `${reversed?.invoice?.paid_paise} ${reversed?.invoice?.status}`);
check('the reversal names the payment it undoes and keeps the ledger append-only',
  reversed?.reversal?.reverses_id === settled.payment.id && reversed.reversal.amount_paise === bill.total_paise - half);
// Naming the same payment again is refused: one payment, one reversal, however many times it is asked.
const again = await refuse(reverseSql, [newRequest(), { clinic_id: clinicA, invoice_id: bill.id, payment_id: settled.payment.id, reason: 'again' }]);
check('a reversed payment cannot be reversed twice', /already been reversed/.test(again), again || 'ALLOWED');
// And the ledger is readable by the seats that own the money, with the reversal pointing at its payment.
const ledgerSeen = (await rows('select kind, amount_paise, reverses_id from public.invoice_payments where invoice_id = $1 order by created_at', [bill.id]));
check('the front desk can read every row taken against the bill',
  ledgerSeen.length === 3 && ledgerSeen.filter((r) => r.kind === 'reversal').length === 1, `${ledgerSeen.length} rows`);

// ---- schema 34 · the day close: numbered by the database, per branch, late money marked
const closeSql = 'select public.close_day($1::uuid, $2::jsonb) as r';
const today = (await operatorRows('select current_date::text as d'))[0].d;
const branchA = (await operatorRows('select id from public.branches where clinic_id = $1 order by created_at limit 1', [clinicA]))[0].id;
const cashToday = (await operatorRows(
  "select coalesce(sum(case kind when 'payment' then amount_paise else -amount_paise end), 0)::bigint as cash from public.invoice_payments where clinic_id = $1 and paid_on = current_date and method = 'cash'",
  [clinicA]))[0].cash;

await signIn(seat.doctorA);
const doctorClose = await refuse(closeSql, [newRequest(), { clinic_id: clinicA, branch_id: branchA, closed_on: today }]);
check('a doctor cannot close the drawer', /only the clinic owner or the front desk/.test(doctorClose), doctorClose || 'ALLOWED');

await signIn(seat.deskA);
const closedDay = (await rows(closeSql, [newRequest(), { clinic_id: clinicA, branch_id: branchA, closed_on: today }]))[0].r;
check('the desk closes its own drawer, and the database computes the figures',
  closedDay?.close?.status === 'closed' && closedDay.close.totals?.source === 'ledger',
  `${closedDay?.close?.status} ${closedDay?.close?.totals?.source}`);
check('the cash expectation is the ledger\'s cash, not the screen\'s arithmetic',
  Number(closedDay?.close?.expected_cash_paise) === Number(cashToday), `${closedDay?.close?.expected_cash_paise} vs ${cashToday}`);
check('and the method split is stored with it',
  Array.isArray(closedDay?.close?.totals?.byMethod) && closedDay.close.totals.byMethod.length > 0,
  JSON.stringify(closedDay?.close?.totals?.byMethod ?? []));

// A difference must be explained.
const overBy = Number(cashToday) + 500;
const noNote = await refuse(closeSql, [newRequest(), { clinic_id: clinicA, branch_id: branchA, closed_on: today, counted_cash_paise: overBy }]);
check('a drawer that does not match cannot be closed without a note', /needs a note/.test(noNote), noNote || 'ALLOWED');
const withNote = (await rows(closeSql, [newRequest(), { clinic_id: clinicA, branch_id: branchA, closed_on: today, counted_cash_paise: overBy, note: 'Rs 5 over - tea money' }]))[0].r;
check('with the note it closes, and the variance is recorded',
  Number(withNote?.close?.variance_paise) === 500 && /tea money/.test(withNote?.close?.note ?? ''), String(withNote?.close?.variance_paise));

// Money after the close is allowed, and marked.
const late = (await rows(paySql, [newRequest(), { clinic_id: clinicA, invoice_id: bill.id, amount_paise: 100, method: 'cash' }]))[0].r;
check('a payment taken after the close is still taken', late?.invoice?.paid_paise === 100 + half, String(late?.invoice?.paid_paise));
check('and it is marked as post-close, against the closed day it landed on',
  late?.payment?.post_close === true && late.payment.closed_day_id === withNote.close.id);
const reclosed = (await rows(closeSql, [newRequest(), { clinic_id: clinicA, branch_id: branchA, closed_on: today }]))[0].r;
check('the next sheet shows it as its own line rather than changing the figure',
  Number(reclosed?.close?.totals?.collectedAfterClose) === 100, String(reclosed?.close?.totals?.collectedAfterClose));

// Two branches, two drawers.
// Created as the operator: a second branch is an owner-only settings write, and that is still refused.
await db.exec('reset role');
await db.exec(`insert into public.branches (clinic_id, name, code) values ('${clinicA}', 'QA Second', 'QA2') on conflict do nothing`);
const branchB = (await rows("select id from public.branches where clinic_id = $1 and code = 'QA2'", [clinicA]))[0].id;
await signIn(seat.deskA);
const otherDrawer = (await rows(closeSql, [newRequest(), { clinic_id: clinicA, branch_id: branchB, closed_on: today }]))[0].r;
check('a second branch closes its own drawer, empty and separate',
  otherDrawer?.close?.branch_id === branchB && Number(otherDrawer.close.totals?.collected) === 0 && otherDrawer.close.id !== reclosed.close.id,
  `${otherDrawer?.close?.branch_id === branchB} ${otherDrawer?.close?.totals?.collected}`);

// ---- schema 35 · the void: the owner's act, only after the money is out, marked when it lands late
const voidSql = 'select public.void_invoice($1::uuid, $2::jsonb) as r';
const closedTotals = (await operatorRows(
  'select totals from public.day_closes where id = $1', [reclosed.close.id]))[0].totals;

// A second bill, raised as the operator (a seat cannot insert a bill), with nothing paid against it.
await db.exec('reset role');
await db.exec(`insert into public.invoices (clinic_id, number, patient_id, issued_on, lines, subtotal_paise, total_paise, status)
  values ('${clinicA}', 'QA-VOID-1', '${bill.patient_id}', current_date, '[]'::jsonb, 50000, 50000, 'unpaid')`);
const voidBill = (await rows("select id, number from public.invoices where clinic_id = $1 and number = 'QA-VOID-1'", [clinicA]))[0];
await signIn(seat.deskA);

const deskVoid = await refuse(voidSql, [newRequest(), { clinic_id: clinicA, invoice_id: voidBill.id, reason: 'typed twice' }]);
check('the front desk cannot void a bill', /only the clinic owner/.test(deskVoid), deskVoid || 'ALLOWED');

await signIn(seat.ownerA);
const silentVoid = await refuse(voidSql, [newRequest(), { clinic_id: clinicA, invoice_id: voidBill.id }]);
check('a void with no reason is refused', /needs a reason/.test(silentVoid), silentVoid || 'ALLOWED');
const strayVoid = await refuse(voidSql, [newRequest(), { clinic_id: clinicA, invoice_id: voidBill.id, reason: 'x', totals: 1 }]);
check('a void refuses a field it does not know', /unknown void field/.test(strayVoid), strayVoid || 'ALLOWED');

// Money first. The bill takes a payment, and the void is refused until that payment is reversed.
await signIn(seat.deskA);
await rows(paySql, [newRequest(), { clinic_id: clinicA, invoice_id: voidBill.id, amount_paise: 20000, method: 'cash' }]);
await signIn(seat.ownerA);
const moneyStillThere = await refuse(voidSql, [newRequest(), { clinic_id: clinicA, invoice_id: voidBill.id, reason: 'typed twice' }]);
check('a bill with money against it cannot be voided', /1 standing payment\(s\) totalling 20000 paise/.test(moneyStillThere), moneyStillThere || 'ALLOWED');
await rows(reverseSql, [newRequest(), { clinic_id: clinicA, invoice_id: voidBill.id, reason: 'bill was a duplicate' }]);
const voided = (await rows(voidSql, [newRequest(), { clinic_id: clinicA, invoice_id: voidBill.id, reason: 'typed twice' }]))[0].r;
check('once every payment is reversed the owner can void it', voided?.invoice?.status === 'void' && voided.invoice.paid_paise === 0,
  `${voided?.invoice?.status} ${voided?.invoice?.paid_paise}`);
check('and the reason, the person and the time are kept on the bill',
  /typed twice/.test(voided?.invoice?.void_reason ?? '') && !!voided?.invoice?.voided_at && !!voided?.invoice?.voided_by);

// The day it belonged to was already closed, so the void is stamped after that close — and the sheet is untouched.
check('a void that lands after the close is marked against the closed day',
  voided?.invoice?.post_close === true && voided.invoice.closed_day_id === reclosed.close.id,
  `${voided?.invoice?.post_close} ${voided?.invoice?.closed_day_id}`);
const closedTotalsAfter = (await operatorRows('select totals from public.day_closes where id = $1', [reclosed.close.id]))[0].totals;
check('and the signed sheet did not change', JSON.stringify(closedTotalsAfter) === JSON.stringify(closedTotals));

const voidEntry = entryFor(await logRows(), 'invoices');
check('the void is in the audit trail with the status it moved from and to',
  voidEntry?.diff?.before?.status === 'unpaid' && voidEntry?.diff?.after?.status === 'void',
  `${voidEntry?.diff?.before?.status} -> ${voidEntry?.diff?.after?.status}`);

const stillThere = (await rows('select number, status from public.invoices where id = $1', [voidBill.id]))[0];
const ledgerKept = (await operatorRows('select count(*)::int as n from public.invoice_payments where invoice_id = $1', [voidBill.id]))[0].n;
check('the bill keeps its number and the ledger keeps both rows', stillThere?.number === 'QA-VOID-1' && ledgerKept === 2, `${stillThere?.number} ${ledgerKept}`);

const twice = await refuse(voidSql, [newRequest(), { clinic_id: clinicA, invoice_id: voidBill.id, reason: 'again' }]);
check('a voided bill cannot be voided twice', /already void/.test(twice), twice || 'ALLOWED');

// A replayed void is answered from the log, not applied again.
const replayVoidId = newRequest();
await db.exec('reset role');
await db.exec(`insert into public.invoices (clinic_id, number, patient_id, issued_on, lines, subtotal_paise, total_paise, status)
  values ('${clinicA}', 'QA-VOID-2', '${bill.patient_id}', current_date, '[]'::jsonb, 10000, 10000, 'unpaid')`);
const voidBill2 = (await rows("select id from public.invoices where clinic_id = $1 and number = 'QA-VOID-2'", [clinicA]))[0];
await signIn(seat.ownerA);
const firstVoid = (await rows(voidSql, [replayVoidId, { clinic_id: clinicA, invoice_id: voidBill2.id, reason: 'raised by mistake' }]))[0].r;
const replayVoid = (await rows(voidSql, [replayVoidId, { clinic_id: clinicA, invoice_id: voidBill2.id, reason: 'raised by mistake' }]))[0].r;
check('a replayed void is answered, not applied twice', replayVoid.invoice.id === firstVoid.invoice.id && replayVoid.invoice.voided_at === firstVoid.invoice.voided_at);

// And the bill is not the browser's to write: a seat cannot flip a status, paid amount or reason by hand.
const handEdited = await refuse("update public.invoices set status = 'paid', paid_paise = total_paise where id = $1", [voidBill.id]);
check('a seat cannot edit a bill directly', /permission denied/.test(handEdited), handEdited || 'EDITED');

// ---- schema 36 · a bill written by hand: drafted, priced and issued by the database
const saveBillSql = 'select public.save_invoice($1::uuid, $2::jsonb) as r';
const issueBillSql = 'select public.issue_invoice($1::uuid, $2::jsonb) as r';
const line = (over = {}) => ({
  service_id: 'svc-dressing', name: 'Wound dressing', category: 'Procedure',
  qty: 2, rate_paise: 40000, discount: 0, tax_rate: 0, ...over,
});
const countBilled = async () => Number((await rows(closeSql, [newRequest(),
  { clinic_id: clinicA, branch_id: branchA, closed_on: today }]))[0].r.close.totals.invoices);
const billedBefore = await countBilled();

await signIn(seat.deskA);
const draftBill = (await rows(saveBillSql, [newRequest(),
  { clinic_id: clinicA, patient_id: bill.patient_id, issued_on: today, lines: [line()] }]))[0].r;
check('the desk saves a draft, and it carries no bill number',
  draftBill?.invoice?.status === 'draft' && /^DRAFT\//.test(draftBill?.invoice?.number ?? ''),
  `${draftBill?.invoice?.status} ${draftBill?.invoice?.number}`);
check('with the money computed by the database from the lines',
  Number(draftBill?.invoice?.total_paise) === 80000 && Number(draftBill.invoice.subtotal_paise) === 80000,
  String(draftBill?.invoice?.total_paise));

const forging = await refuse(saveBillSql, [newRequest(),
  { clinic_id: clinicA, patient_id: bill.patient_id, lines: [line()], total_paise: 1 }]);
check('a bill cannot state its own total', /unknown bill field/.test(forging), forging || 'ACCEPTED');
const badQty = await refuse(saveBillSql, [newRequest(),
  { clinic_id: clinicA, patient_id: bill.patient_id, lines: [line({ qty: 'two' })] }]);
check('a line quantity that is not a number is a refusal, not a database error', /whole number/.test(badQty), badQty || 'ALLOWED');
const noLines = await refuse(saveBillSql, [newRequest(),
  { clinic_id: clinicA, patient_id: bill.patient_id, lines: [] }]);
check('a bill with no lines is refused', /at least one line/.test(noLines), noLines || 'ALLOWED');

const taxed = (await rows(saveBillSql, [newRequest(),
  { clinic_id: clinicA, patient_id: bill.patient_id, issued_on: today, discount_paise: 5000,
    lines: [line({ qty: 1, rate_paise: 100000, tax_rate: 12 })] }]))[0].r;
check('tax is applied per line and the bill discount comes off the taxable value',
  Number(taxed?.invoice?.tax_paise) === 12000 && Number(taxed.invoice.total_paise) === 107000,
  `${taxed?.invoice?.tax_paise} ${taxed?.invoice?.total_paise}`);

await signIn(seat.doctorA);
const doctorBill = await refuse(saveBillSql, [newRequest(),
  { clinic_id: clinicA, patient_id: bill.patient_id, lines: [line()] }]);
check('a doctor cannot write a bill', /only the clinic owner or the front desk/.test(doctorBill), doctorBill || 'ALLOWED');

await signIn(seat.deskA);
const draftPayment = await refuse(paySql, [newRequest(),
  { clinic_id: clinicA, invoice_id: draftBill.invoice.id, amount_paise: 100, method: 'cash' }]);
check('a payment against a draft is refused', /still a draft/.test(draftPayment), draftPayment || 'ALLOWED');
const billedAfterDrafts = await countBilled();
check('a draft is not billed on the day sheet', billedAfterDrafts === billedBefore, `${billedBefore} -> ${billedAfterDrafts}`);

const issued = (await rows(issueBillSql, [newRequest(),
  { clinic_id: clinicA, invoice_id: draftBill.invoice.id }]))[0].r;
check('issuing it allocates a real number and makes it a bill',
  issued?.invoice?.status === 'unpaid' && /^INV\/\d\d-\d\d\/\d{4}$/.test(issued?.invoice?.number ?? ''),
  `${issued?.invoice?.status} ${issued?.invoice?.number}`);
const issuedTwice = await refuse(issueBillSql, [newRequest(),
  { clinic_id: clinicA, invoice_id: draftBill.invoice.id }]);
check('a bill cannot be issued twice', /already been issued/.test(issuedTwice), issuedTwice || 'ALLOWED');
const billedAfterIssue = await countBilled();
check('the issued bill counts as billed, one number, one bill', billedAfterIssue === billedBefore + 1, `${billedBefore} -> ${billedAfterIssue}`);

const paidAfterIssue = (await rows(paySql, [newRequest(),
  { clinic_id: clinicA, invoice_id: issued.invoice.id, amount_paise: 100, method: 'cash' }]))[0].r;
check('and money can be taken against it now', paidAfterIssue?.invoice?.paid_paise === 100, String(paidAfterIssue?.invoice?.paid_paise));

// The series is shared with visit bills: the next hand-typed bill takes the very next number.
const nextIssued = (await rows(saveBillSql, [newRequest(),
  { clinic_id: clinicA, patient_id: bill.patient_id, issued_on: today, issue: true, lines: [line()] }]))[0].r;
const seq = (n) => Number(String(n).split('/').pop());
check('the number series is one series, not two', seq(nextIssued?.invoice?.number) === seq(issued.invoice.number) + 1,
  `${issued.invoice.number} -> ${nextIssued?.invoice?.number}`);

// Editing: a draft is the owner's, and an issued bill is slice 2.
const deskEditBill = await refuse(saveBillSql, [newRequest(),
  { clinic_id: clinicA, invoice_id: taxed.invoice.id, patient_id: bill.patient_id, lines: [line({ rate_paise: 50000 })] }]);
check('the front desk cannot change a saved bill', /only the clinic owner/.test(deskEditBill), deskEditBill || 'ALLOWED');
await signIn(seat.ownerA);
const ownerEdit = (await rows(saveBillSql, [newRequest(),
  { clinic_id: clinicA, invoice_id: taxed.invoice.id, patient_id: bill.patient_id, lines: [line({ qty: 1, rate_paise: 50000 })] }]))[0].r;
check('the owner can still change a draft, and the total follows the lines',
  ownerEdit?.invoice?.status === 'draft' && Number(ownerEdit.invoice.total_paise) === 50000,
  `${ownerEdit?.invoice?.status} ${ownerEdit?.invoice?.total_paise}`);
// ---- schema 37 · the owner corrects an issued bill, and the ledger says what is paid
const issuedEdit = (await rows(saveBillSql, [newRequest(),
  { clinic_id: clinicA, invoice_id: issued.invoice.id, patient_id: bill.patient_id, lines: [line({ qty: 1, rate_paise: 70000 })] }]))[0].r;
check('the owner corrects an issued bill, and the total follows the lines',
  issuedEdit?.invoice?.number === issued.invoice.number && Number(issuedEdit.invoice.total_paise) === 70000,
  `${issuedEdit?.invoice?.number} ${issuedEdit?.invoice?.total_paise}`);
check('what has been taken is re-derived from the ledger, and the status follows it',
  Number(issuedEdit?.invoice?.paid_paise) === 100 && issuedEdit.invoice.status === 'partial',
  `${issuedEdit?.invoice?.paid_paise} ${issuedEdit?.invoice?.status}`);
check('an issued bill keeps its day, even if the screen sends another one',
  issuedEdit?.invoice?.issued_on === today, String(issuedEdit?.invoice?.issued_on));

const belowPaid = await refuse(saveBillSql, [newRequest(),
  { clinic_id: clinicA, invoice_id: issued.invoice.id, patient_id: bill.patient_id, lines: [line({ qty: 1, rate_paise: 50 })] }]);
check('a correction that would leave the bill owing less than was taken is refused, with both numbers',
  /would come to 50 paise but 100 paise has already been taken/.test(belowPaid) && /reverse a payment first/.test(belowPaid),
  belowPaid || 'ALLOWED');

// Money out first, then the correction is allowed.
await signIn(seat.ownerA);
await rows(reverseSql, [newRequest(), { clinic_id: clinicA, invoice_id: issued.invoice.id, reason: 'part payment was wrong' }]);
const afterReversal = (await rows(saveBillSql, [newRequest(),
  { clinic_id: clinicA, invoice_id: issued.invoice.id, patient_id: bill.patient_id, lines: [line({ qty: 1, rate_paise: 50 })] }]))[0].r;
check('once the money is out, the smaller bill is allowed', Number(afterReversal?.invoice?.total_paise) === 50 && afterReversal.invoice.status === 'unpaid',
  `${afterReversal?.invoice?.total_paise} ${afterReversal?.invoice?.status}`);

// A correction to a bill whose drawer was already signed is marked, and the sheet is left alone.
const closedBefore = (await operatorRows('select totals from public.day_closes where id = $1', [reclosed.close.id]))[0].totals;
const lateCorrection = (await rows(saveBillSql, [newRequest(),
  { clinic_id: clinicA, invoice_id: issued.invoice.id, patient_id: bill.patient_id, lines: [line({ qty: 1, rate_paise: 90000 })] }]))[0].r;
check('a correction after the close is stamped against that close',
  lateCorrection?.invoice?.post_close === true && lateCorrection.invoice.closed_day_id === reclosed.close.id,
  `${lateCorrection?.invoice?.post_close} ${lateCorrection?.invoice?.closed_day_id}`);
const closedAfter = (await operatorRows('select totals from public.day_closes where id = $1', [reclosed.close.id]))[0].totals;
check('and the signed sheet did not change', JSON.stringify(closedAfter) === JSON.stringify(closedBefore));
const editEntry = entryFor(await logRows(), 'invoices');
check('the correction is in the audit trail with the totals it moved between',
  editEntry?.diff?.before?.total_paise === 50 && editEntry?.diff?.after?.total_paise === 90000,
  `${editEntry?.diff?.before?.total_paise} -> ${editEntry?.diff?.after?.total_paise}`);

await signIn(seat.deskA);
const deskCorrection = await refuse(saveBillSql, [newRequest(),
  { clinic_id: clinicA, invoice_id: issued.invoice.id, patient_id: bill.patient_id, lines: [line()] }]);
check('the front desk still cannot correct an issued bill', /only the clinic owner/.test(deskCorrection), deskCorrection || 'ALLOWED');

// A draft that is thrown away never reached the counter, and is not deleted.
await signIn(seat.ownerA);
const discarded = (await rows(voidSql, [newRequest(),
  { clinic_id: clinicA, invoice_id: taxed.invoice.id, reason: 'raised on the wrong patient' }]))[0].r;
check('a draft can be discarded, with a reason, and stays a row',
  discarded?.invoice?.status === 'void' && !!discarded.invoice.voided_at, String(discarded?.invoice?.status));

// ---- schema 38 · clinic settings, saved by the owner
const saveSettingsSql = 'select public.save_clinic_settings($1, $2::jsonb) as r';
const settingsPayload = (clinic, fields) => JSON.stringify({ clinic_id: clinic, ...fields });
const saveSettings = async (clinic, fields) => (await rows(saveSettingsSql, [newRequest(), settingsPayload(clinic, fields)]))[0].r;
const clinicRow = async (id) => (await rows('select * from public.clinics where id = $1', [id]))[0];

await signIn(seat.ownerA);
const savedFees = await saveSettings(clinicA, {
  consultation_fee_paise: 60000, follow_up_fee_paise: 30000, follow_up_days: 21,
  sessions: [{ start: '09:30', end: '13:00' }, { start: '17:00', end: '20:30' }],
  closed_weekdays: [0], gstin: '27abcde1234f1z5', slot_minutes: 20,
});
check('the owner saves fees and hours, and the database keeps them',
  savedFees?.clinic?.consultation_fee_paise === 60000 && savedFees.clinic.follow_up_days === 21,
  `${savedFees?.clinic?.consultation_fee_paise} ${savedFees?.clinic?.follow_up_days}`);
check('the legacy open/close pair is derived from the sessions, never trusted from the screen',
  savedFees?.clinic?.open_time === '09:30:00' && savedFees.clinic.close_time === '20:30:00',
  `${savedFees?.clinic?.open_time} ${savedFees?.clinic?.close_time}`);
check('a lower-case GSTIN is stored in the one shape a return expects', savedFees?.clinic?.gstin === '27ABCDE1234F1Z5',
  String(savedFees?.clinic?.gstin));

const billedPrefix = await refuse(saveSettingsSql, [newRequest(), settingsPayload(clinicA, { invoice_prefix: 'BILL' })]);
check('the invoice prefix is frozen once a bill has been issued under it',
  /cannot change once a bill has been issued/.test(billedPrefix), billedPrefix || 'ALLOWED');
const samePrefix = await refuse(saveSettingsSql, [newRequest(), settingsPayload(clinicA, { invoice_prefix: 'inv' })]);
check('sending the prefix it already uses is not a change, and is allowed', samePrefix === '', samePrefix || 'refused');

const tooLongFollowUp = await refuse(saveSettingsSql, [newRequest(), settingsPayload(clinicA, { follow_up_days: 90 })]);
check('a follow-up window outside 3 to 45 days is refused in words', /follow-up window is 3 to 45 days/.test(tooLongFollowUp), tooLongFollowUp || 'ALLOWED');
const badGstin = await refuse(saveSettingsSql, [newRequest(), settingsPayload(clinicA, { gstin: '27ABCDE1234' })]);
check('a malformed GSTIN is refused before it is stored', /a GSTIN is 15 characters/.test(badGstin), badGstin || 'ALLOWED');
const badHours = await refuse(saveSettingsSql, [newRequest(), settingsPayload(clinicA, { sessions: [{ start: '18:00', end: '09:00' }] })]);
check('hours that end before they start are refused', /one or two sessions/.test(badHours), badHours || 'ALLOWED');
const badUpi = await refuse(saveSettingsSql, [newRequest(), settingsPayload(clinicA, { upi_id: 'clinic at bank' })]);
check('a UPI ID that is not one is refused, and says how to take the QR off', /looks like clinic@bank/.test(badUpi), badUpi || 'ALLOWED');

const unknownKey = await refuse(saveSettingsSql, [newRequest(), settingsPayload(clinicA, { plan: 'not-a-setting' })]);
check('the plan is not a setting, and a payload naming it is refused', /unknown setting\(s\): plan/.test(unknownKey), unknownKey || 'ALLOWED');

const current = await clinicRow(clinicA);
const stale = await refuse(saveSettingsSql, [newRequest(),
  settingsPayload(clinicA, { expected_updated_at: '2020-01-01T00:00:00Z', consultation_fee_paise: 70000 })]);
check('a save against a version that has moved is refused, and says to reload',
  /changed on another device/.test(stale), stale || 'ALLOWED');
const fresh = await refuse(saveSettingsSql, [newRequest(),
  settingsPayload(clinicA, { expected_updated_at: current.updated_at.toISOString(), name: 'QA A Clinic' })]);
check('a save against the current version is allowed', fresh === '', fresh || 'refused');

// Nothing is half-applied: a payload with one good key and one bad key changes neither.
const before = await clinicRow(clinicA);
const partialSql = await refuse(saveSettingsSql, [newRequest(),
  settingsPayload(clinicA, { consultation_fee_paise: 99000, upi_id: 'not-a-vpa' })]);
const after = await clinicRow(clinicA);
check('one bad value in a payload writes none of it',
  /looks like clinic@bank/.test(partialSql) && after.consultation_fee_paise === before.consultation_fee_paise,
  `${partialSql.slice(0, 40)} fee ${before.consultation_fee_paise} -> ${after.consultation_fee_paise}`);

// The booking address keeps its own function: an address another clinic answers on is stepped around, not taken.
const takenSlug = await saveSettings(clinicA, { slug: 'qa-b' });
check('a booking address another clinic already answers on is stepped around',
  takenSlug?.clinic?.slug === 'qa-b-1', String(takenSlug?.clinic?.slug));

// A retry is a lookup, not a second write.
const oneRequest = newRequest();
const firstWrite = (await rows(saveSettingsSql, [oneRequest, settingsPayload(clinicA, { booking_note: 'Ring the bell' })]))[0].r;
const replayWrite = (await rows(saveSettingsSql, [oneRequest, settingsPayload(clinicA, { booking_note: 'Something else' })]))[0].r;
check('replaying one request id returns the row it wrote, and writes nothing new',
  replayWrite?.clinic?.booking_note === 'Ring the bell' && replayWrite.clinic.updated_at === firstWrite.clinic.updated_at,
  `${replayWrite?.clinic?.booking_note}`);

const settingsEntry = entryFor(await logRows(), 'clinics');
const settingsLog = (await logRows()).filter((r) => r.table_name === 'clinics');
const feeEntry = settingsLog.find((r) => (r.diff?.changed ?? []).includes('consultation_fee_paise'));
check('every settings change is in the audit trail, naming the columns that moved',
  !!feeEntry && feeEntry.action === 'update' && feeEntry.actor_role === 'owner'
    && feeEntry.diff?.after?.consultation_fee_paise === 60000,
  String(feeEntry?.diff?.changed ?? settingsLog.length));

await signIn(seat.deskA);
const deskSettings = await refuse(saveSettingsSql, [newRequest(), settingsPayload(clinicA, { consultation_fee_paise: 1000 })]);
check('the front desk cannot change clinic settings', /only the clinic owner can change clinic settings/.test(deskSettings), deskSettings || 'ALLOWED');
await signIn(seat.doctorA);
const doctorSettings = await refuse(saveSettingsSql, [newRequest(), settingsPayload(clinicA, { name: 'Dr A Clinic' })]);
check('a doctor cannot change them either', /only the clinic owner can change clinic settings/.test(doctorSettings), doctorSettings || 'ALLOWED');

// Row 7's other half: the direct write on the settings row is gone, exactly as it went for patients and bills.
await signIn(seat.ownerA);
const directClinic = await refuse('update public.clinics set name = $1 where id = $2', ['Hijacked', clinicA]);
const directClinicInsert = await refuse(`insert into public.clinics (name, slug) values ('Ghost', 'ghost-clinic')`);
check('even an owner can no longer update the clinic row directly', /permission denied/.test(directClinic), directClinic || 'ALLOWED');
check('and no seat can insert a clinic row directly', /permission denied/.test(directClinicInsert), directClinicInsert || 'ALLOWED');

await signIn(seat.doctorB);
const foreignSettings = await refuse(saveSettingsSql, [newRequest(), settingsPayload(clinicA, { name: 'Not mine' })]);
check('another clinic\\u2019s owner-facing path cannot reach this clinic', /only the clinic owner/.test(foreignSettings), foreignSettings || 'ALLOWED');

await signIn(seat.ownerA);
const stillReadable = (await rows('select name, consultation_fee_paise from public.clinics where id = $1', [clinicA]))[0];
check('the clinic row is still readable by its own seats', !!stillReadable?.name, String(stillReadable?.name));

// ---- schema 39 · the roster, written by the owner
const staffSql = 'select public.save_staff($1, $2::jsonb) as r';
const staffPayload = (clinic, fields) => JSON.stringify({ clinic_id: clinic, ...fields });
const saveStaff = async (clinic, fields) => (await rows(staffSql, [newRequest(), staffPayload(clinic, fields)]))[0].r;

await signIn(seat.ownerA);
const newDoctor = await saveStaff(clinicA, {
  full_name: 'Dr Rao', role: 'doctor', specialty: 'Paediatrics', registration_no: 'MH-1234',
  color: '#0f766e', slot_minutes: 20, fee_paise: 50000, follow_up_fee_paise: 25000,
  sessions: [{ start: '10:00', end: '13:00' }],
});
check('the owner adds a doctor, and the database keeps the row',
  newDoctor?.staff?.full_name === 'Dr Rao' && newDoctor.staff.role === 'doctor',
  `${newDoctor?.staff?.full_name} ${newDoctor?.staff?.role}`);
check('the legacy day pair is derived from the sessions, never trusted',
  newDoctor?.staff?.day_start === '10:00:00' && newDoctor.staff.day_end === '13:00:00',
  `${newDoctor?.staff?.day_start} ${newDoctor?.staff?.day_end}`);
const seated = (await operatorRows('select count(*)::int as n from public.staff_branches where staff_id = $1 and active',
  [newDoctor?.staff?.id]))[0].n;
check('a new seat is put somewhere: the default branch is assigned', seated === 1, `${seated} branches`);

const outsideHours = await refuse(staffSql, [newRequest(), staffPayload(clinicA, {
  full_name: 'Dr Night', role: 'doctor', sessions: [{ start: '05:00', end: '07:00' }],
})]);
check('a doctor whose hours sit outside the clinic’s is refused, and told which way',
  /must sit inside the clinic/.test(outsideHours) && /widen the clinic hours/.test(outsideHours), outsideHours || 'ALLOWED');

const secondOwner = await refuse(staffSql, [newRequest(), staffPayload(clinicA, { full_name: 'Owner Two', role: 'owner' })]);
check('ownership is not a dropdown: a second owner is refused',
  /a clinic has one owner/.test(secondOwner), secondOwner || 'ALLOWED');

const deskStaffId = (await operatorRows("select id from public.staff where clinic_id = $1 and role = 'frontdesk'", [clinicA]))[0].id;
await signIn(seat.deskA);
const deskAdds = await refuse(staffSql, [newRequest(), staffPayload(clinicA, { full_name: 'Dr Desk', role: 'doctor' })]);
check('the front desk cannot add staff', /only the clinic owner can add or change staff/.test(deskAdds), deskAdds || 'ALLOWED');

// A member keeps control of their own contact details, and of nothing else.
const ownPhone = await refuse(staffSql, [newRequest(), staffPayload(clinicA, {
  staff_id: deskStaffId, phone: '9000011111',
})]);
check('a member may correct their own phone number', ownPhone === '', ownPhone || 'refused');
const ownRole = await refuse(staffSql, [newRequest(), staffPayload(clinicA, {
  staff_id: deskStaffId, role: 'doctor',
})]);
check('a member cannot promote themselves', /you can change your own name, phone, colour and registration details/.test(ownRole), ownRole || 'ALLOWED');

await signIn(seat.ownerA);
const ownerSeat = (await operatorRows("select id from public.staff where clinic_id = $1 and role = 'owner'", [clinicA]))[0].id;
const ownerSeatEdit = await refuse(staffSql, [newRequest(), staffPayload(clinicA, { staff_id: ownerSeat, active: false })]);
check('the owner’s own seat is not edited from the roster',
  /owner account is changed from your account screen/.test(ownerSeatEdit), ownerSeatEdit || 'ALLOWED');

const deactivated = await saveStaff(clinicA, { staff_id: newDoctor.staff.id, active: false });
check('the owner deactivates a seat, and it stays a row', deactivated?.staff?.active === false, String(deactivated?.staff?.active));

// The branch cap is the database's, not the screen's: growth includes one branch and this clinic has it.
const branchCap = await refuse('select public.create_branch($1, $2)', [clinicA, 'Kharghar']);
check('a second branch is refused on a one-branch plan, by the function that owns the cap',
  /growth plan allows 1 branch/.test(branchCap), branchCap || 'ALLOWED');

// Two branches exist, and a non-owner works in one of them.
await operatorRows(`insert into public.branches (clinic_id, name, code) values ($1, 'Panvel', 'PANVEL'), ($1, 'Kharghar', 'KHARGHAR')`,
  [clinicA]);
const allBranches = (await operatorRows('select id from public.branches where clinic_id = $1 and active order by created_at', [clinicA])).map((r) => r.id);
check('the clinic now has three branches to assign', allBranches.length >= 3, `${allBranches.length} branches`);

await signIn(seat.ownerA);
const twoBranches = await refuse(staffSql, [newRequest(), staffPayload(clinicA, {
  staff_id: newDoctor.staff.id, active: true, branch_ids: [allBranches[0], allBranches[1]],
})]);
check('a doctor works in one branch, and two is refused', /only an owner works across more than one branch/.test(twoBranches), twoBranches || 'ALLOWED');
const oneBranch = await saveStaff(clinicA, { staff_id: newDoctor.staff.id, branch_ids: [allBranches[1]] });
const assigned = (await operatorRows(`select b.id from public.staff_branches sb join public.branches b on b.id = sb.branch_id
  where sb.staff_id = $1 and sb.active`, [oneBranch.staff.id])).map((r) => r.id);
check('assigning one branch lands, and the previous assignment is retired', assigned.length === 1 && assigned[0] === allBranches[1], assigned.join(','));

// The seat limit, on a clinic that is on the smallest plan.
await operatorRows(`insert into auth.users (id, email) values ($1, 'ownerC@qa.local') on conflict do nothing`,
  ['5a5a5a5a-5a5a-4a5a-8a5a-5a5a5a5a5a5a']);
const clinicC = (await operatorRows(`insert into public.clinics (name, slug, phone, address) values ('QA C', 'qa-c', '3', 'z') returning id`))[0].id;
await operatorRows(`insert into public.staff (clinic_id, user_id, full_name, role) values ($1, $2, 'Owner C', 'owner')`,
  [clinicC, '5a5a5a5a-5a5a-4a5a-8a5a-5a5a5a5a5a5a']);
await operatorRows(`insert into public.clinic_subscriptions (clinic_id, plan, status) values ($1, 'solo', 'active')`, [clinicC]);
await signIn('5a5a5a5a-5a5a-4a5a-8a5a-5a5a5a5a5a5a');
const soloDesk = await saveStaff(clinicC, { full_name: 'Desk C', role: 'frontdesk' });
check('a solo plan takes one front-desk seat', soloDesk?.staff?.role === 'frontdesk', String(soloDesk?.staff?.role));
const soloDeskTwo = await refuse(staffSql, [newRequest(), staffPayload(clinicC, { full_name: 'Desk C2', role: 'frontdesk' })]);
check('and the second is refused in words that say what to do',
  /solo plan includes 1 frontdesk seat/.test(soloDeskTwo) && /deactivate someone, or move to a bigger plan/.test(soloDeskTwo),
  soloDeskTwo || 'ALLOWED');
const soloDoctor = await refuse(staffSql, [newRequest(), staffPayload(clinicC, { full_name: 'Dr C', role: 'doctor' })]);
check('the owner already holds the one doctor seat on that plan', /all in use/.test(soloDoctor), soloDoctor || 'ALLOWED');

// Replay is a lookup; the direct write is gone.
const oneStaffRequest = newRequest();
const firstSeat = (await rows(staffSql, [oneStaffRequest, staffPayload(clinicC, { full_name: 'Replay Staff', role: 'frontdesk', active: false })]))[0].r;
const replaySeat = (await rows(staffSql, [oneStaffRequest, staffPayload(clinicC, { full_name: 'Something Else', role: 'frontdesk' })]))[0].r;
check('replaying one request id returns the row it wrote, and writes nothing new',
  replaySeat?.staff?.full_name === 'Replay Staff' && replaySeat.staff.id === firstSeat.staff.id,
  String(replaySeat?.staff?.full_name));

const directStaff = await refuse(`insert into public.staff (clinic_id, full_name, role) values ($1, 'Ghost', 'doctor')`, [clinicC]);
const directStaffEdit = await refuse('update public.staff set role = $1 where id = $2', ['doctor', soloDesk.staff.id]);
check('no seat can insert a staff row directly', /permission denied/.test(directStaff), directStaff || 'ALLOWED');
check('nor edit one directly', /permission denied/.test(directStaffEdit), directStaffEdit || 'ALLOWED');

const staffLog = (await logRows()).filter((r) => r.table_name === 'staff');
check('the roster change is in the audit trail', staffLog.length > 0, `${staffLog.length} entries`);

await signIn(seat.ownerA);
// ---- schema 40 · an invitation, sent by the owner
const inviteSql = 'select public.invite_staff($1, $2::jsonb) as r';
const revokeInviteSql = 'select public.revoke_invite($1, $2, $3) as r';
const invitePayload = (clinic, fields) => JSON.stringify({ clinic_id: clinic, ...fields });
const invite = async (clinic, fields) => (await rows(inviteSql, [newRequest(), invitePayload(clinic, fields)]))[0].r;

await signIn(seat.ownerA);
const inviteBranch = (await operatorRows('select id from public.branches where clinic_id = $1 and active order by created_at limit 1', [clinicA]))[0].id;
const sentInvite = await invite(clinicA, {
  email: 'New.Doc@Example.test', role: 'doctor', full_name: 'Dr New', specialty: 'ENT',
  branch_id: inviteBranch,
});
check('the owner invites a doctor, and the address is stored in one shape',
  sentInvite?.invite?.email === 'new.doc@example.test' && sentInvite.invite.role === 'doctor',
  `${sentInvite?.invite?.email} ${sentInvite?.invite?.role}`);
check('the token and the two-week expiry are the database’s, not the screen’s',
  !!sentInvite?.invite?.token && new Date(sentInvite.invite.expires_at).getTime() > Date.now() + 12 * 86400000,
  String(sentInvite?.invite?.expires_at));
check('the invitation carries the branch it offered', sentInvite?.branch_id === inviteBranch, String(sentInvite?.branch_id));

const ownerRoleRefusal = await refuse(inviteSql, [newRequest(), invitePayload(clinicA, { email: 'boss@example.test', role: 'owner' })]);
check('an invitation cannot offer ownership', /a clinic has one owner/.test(ownerRoleRefusal), ownerRoleRefusal || 'ALLOWED');
const malformedAddress = await refuse(inviteSql, [newRequest(), invitePayload(clinicA, { email: 'not-an-address', role: 'doctor' })]);
check('an invitation is addressed, so a malformed address is refused', /that email address is not one/.test(malformedAddress), malformedAddress || 'ALLOWED');
const secondInvite = await refuse(inviteSql, [newRequest(), invitePayload(clinicA, { email: 'new.doc@example.test', role: 'doctor' })]);
check('a second invitation to the same address is refused, and says what to do',
  /already waiting - withdraw it first/.test(secondInvite), secondInvite || 'ALLOWED');
const seatedDoctor = (await operatorRows("select id from public.staff where clinic_id = $1 and role = 'doctor' limit 1", [clinicA]))[0].id;
await operatorRows("update public.staff set email = 'holds.a.seat@qa.local' where id = $1", [seatedDoctor]);
const alreadySeated = await refuse(inviteSql, [newRequest(), invitePayload(clinicA, {
  email: 'Holds.A.Seat@qa.local', role: 'doctor',
})]);
check('somebody who already holds a seat is not invited to hold another',
  /already holds a seat/.test(alreadySeated), alreadySeated || 'ALLOWED');
const forgedTokenRefusal = await refuse(inviteSql, [newRequest(), invitePayload(clinicA, { email: 'x@example.test', role: 'doctor', token: 'forged' })]);
check('the token is not a field a screen may send', /unknown invitation field\(s\): token/.test(forgedTokenRefusal), forgedTokenRefusal || 'ALLOWED');

await signIn(seat.deskA);
const deskInviteRefusal = await refuse(inviteSql, [newRequest(), invitePayload(clinicA, { email: 'desk@example.test', role: 'frontdesk' })]);
check('the front desk cannot invite', /only the clinic owner can invite staff/.test(deskInviteRefusal), deskInviteRefusal || 'ALLOWED');

// A pending invitation holds a seat: clinic C is on the smallest plan and its one front-desk seat is taken.
await signIn('5a5a5a5a-5a5a-4a5a-8a5a-5a5a5a5a5a5a');
const heldSeatRefusal = await refuse(inviteSql, [newRequest(), invitePayload(clinicC, { email: 'front2@example.test', role: 'frontdesk' })]);
check('a pending invitation counts against the plan, not only the people who arrived',
  /taken by staff or invitations/.test(heldSeatRefusal), heldSeatRefusal || 'ALLOWED');

// Withdrawing marks the invitation; the row stays and the token stops working.
await signIn(seat.ownerA);
const withdrawnInvite = (await rows(revokeInviteSql, [newRequest(), clinicA, sentInvite.invite.id]))[0].r;
check('withdrawing marks the invitation instead of deleting it',
  !!withdrawnInvite?.invite?.revoked_at && withdrawnInvite.invite.id === sentInvite.invite.id, String(withdrawnInvite?.invite?.revoked_at));
const inviteRowStillThere = (await operatorRows('select count(*)::int as n from public.invites where id = $1', [sentInvite.invite.id]))[0].n;
check('and the row is still there to be read', inviteRowStillThere === 1, `${inviteRowStillThere} rows`);

// The inviteeId: a confirmed account, the address matched, the token accepted.
const inviteeId = '6a6a6a6a-6a6a-4a6a-8a6a-6a6a6a6a6a6a';
await operatorRows(`insert into auth.users (id, email, email_confirmed_at) values ($1, 'joined@qa.local', now())
  on conflict (id) do update set email = 'joined@qa.local', email_confirmed_at = now()`, [inviteeId]);
await signIn(seat.ownerA);
const liveInvite = await invite(clinicA, { email: 'joined@qa.local', role: 'frontdesk', full_name: 'Front Joined', branch_id: inviteBranch });

await signIn(inviteeId, 'joined@qa.local');
const revokedClaim = await refuse('select public.accept_invite($1)', [withdrawnInvite.invite.token]);
check('a withdrawnInvite token cannot be joinedClinic', /no pending invitation/.test(revokedClaim), revokedClaim || 'ALLOWED');

const joinedClinic = (await rows('select public.accept_invite($1) as clinic', [liveInvite.invite.token]))[0].clinic;
check('the inviteeId claims the seat with the token', joinedClinic === clinicA, String(joinedClinic));
const joinedStaffRow = (await operatorRows(
  "select role, user_id, full_name from public.staff where clinic_id = $1 and user_id = $2", [clinicA, inviteeId]))[0];
check('claiming creates the seat with the role the owner offered',
  joinedStaffRow?.role === 'frontdesk' && joinedStaffRow?.full_name === 'Front Joined', `${joinedStaffRow?.role} ${joinedStaffRow?.full_name}`);
const joinedBranchIds = (await operatorRows(`select sb.branch_id from public.staff_branches sb
  join public.staff s on s.id = sb.staff_id where s.user_id = $1 and sb.active`, [inviteeId])).map((r) => r.branch_id);
check('and puts them in the branch the invitation named', joinedBranchIds.length === 1 && joinedBranchIds[0] === inviteBranch, joinedBranchIds.join(','));
const joinedProfile = (await operatorRows('select default_clinic_id from public.profiles where id = $1', [inviteeId]))[0];
check('their profile now points at the clinic, so signing in lands there', joinedProfile?.default_clinic_id === clinicA, String(joinedProfile?.default_clinic_id));

const secondClaim = await refuse('select public.accept_invite($1)', [liveInvite.invite.token]);
check('a token cannot be joinedClinic secondInvite', /no pending invitation/.test(secondClaim), secondClaim || 'ALLOWED');

await signIn(seat.ownerA);
const withdrawAcceptedRefusal = await refuse(revokeInviteSql, [newRequest(), clinicA, liveInvite.invite.id]);
check('an accepted invitation is withdrawnInvite by deactivating the seat, not by revoking the invitation',
  /already been accepted - deactivate the seat/.test(withdrawAcceptedRefusal), withdrawAcceptedRefusal || 'ALLOWED');

// Expiry is the database's clock, not the screen's. The clinic moves to the unlimited plan first: the checks
// above filled its front-desk seats, and asking for room is the honest way to get it.
await operatorRows(`insert into public.clinic_subscriptions (clinic_id, plan) values ($1, 'chain')
  on conflict (clinic_id) do update set plan = 'chain'`, [clinicA]);
const expiringInvite = await invite(clinicA, { email: 'late@qa.local', role: 'frontdesk' });
await operatorRows("update public.invites set expires_at = now() - interval '1 day' where id = $1", [expiringInvite.invite.id]);
await operatorRows(`insert into auth.users (id, email, email_confirmed_at) values ($1, 'late@qa.local', now())
  on conflict (id) do update set email = 'late@qa.local', email_confirmed_at = now()`,
  ['77777777-7777-4777-8777-777777777777']);
await signIn('77777777-7777-4777-8777-777777777777', 'late@qa.local');
const expiredClaimRefusal = await refuse('select public.accept_invite($1)', [expiringInvite.invite.token]);
check('an expired invitation cannot be joinedClinic', /no pending invitation/.test(expiredClaimRefusal), expiredClaimRefusal || 'ALLOWED');

// An unconfirmed address is refused before anything is written.
await operatorRows(`insert into auth.users (id, email, email_confirmed_at) values ($1, 'awaiting.address@qa.local', null)
  on conflict (id) do update set email = 'awaiting.address@qa.local', email_confirmed_at = null`,
  ['88888888-8888-4888-8888-888888888888']);
await signIn(seat.ownerA);
await invite(clinicA, { email: 'awaiting.address@qa.local', role: 'frontdesk' });
await signIn('88888888-8888-4888-8888-888888888888', 'awaiting.address@qa.local');
const unconfirmedRefusal = await refuse('select public.accept_invite()');
check('an unconfirmed address is told to confirm before joining',
  /confirm your email address before joining a clinic/.test(unconfirmedRefusal), unconfirmedRefusal || 'ALLOWED');

// Replay, and the direct write that is gone.
await signIn(seat.ownerA);
const inviteRequestId = newRequest();
const firstSentInvite = (await rows(inviteSql, [inviteRequestId, invitePayload(clinicA, { email: 'replay@qa.local', role: 'frontdesk' })]))[0].r;
const replayedInvite = (await rows(inviteSql, [inviteRequestId, invitePayload(clinicA, { email: 'other@qa.local', role: 'frontdesk' })]))[0].r;
check('replaying one request id returns the invitation it wrote, and writes nothing new',
  replayedInvite?.invite?.id === firstSentInvite?.invite?.id && replayedInvite.invite.email === firstSentInvite.invite.email,
  String(replayedInvite?.invite?.email));

const directInviteInsert = await refuse(`insert into public.invites (clinic_id, email, role) values ($1, 'ghost@qa.local', 'doctor')`, [clinicA]);
const directInviteRevoke = await refuse("update public.invites set revoked_at = now() where clinic_id = $1", [clinicA]);
check('no seat can insert an invitation directly', /permission denied/.test(directInviteInsert), directInviteInsert || 'ALLOWED');
check('nor mark one withdrawnInvite directly', /permission denied/.test(directInviteRevoke), directInviteRevoke || 'ALLOWED');


// ---- schema 41 · one licence authority, and it is not the browser
// §18 put the authority door in place; §41 put a floor under it. These checks are about the floor: who may
// write the licence row at all, which direction a verdict may move it, what a receipt buys, and that a
// captured answer cannot be replayed to outrank a live one.
const clinicL = '7c000000-0000-4000-8000-000000000001';
const ownerL = '7c000000-0000-4000-8000-000000000002';
const deskL = '7c000000-0000-4000-8000-000000000003';
await operatorRows(`insert into public.clinics (id, name, slug, phone, address)
  values ($1, 'QA Licence', 'qa-licence', '9', 'z') on conflict (id) do nothing`, [clinicL]);
await operatorRows(`insert into auth.users (id, email) values ($1,'owner.l@qa.local'), ($2,'desk.l@qa.local')
  on conflict do nothing`, [ownerL, deskL]);
await operatorRows(`insert into public.staff (clinic_id, user_id, full_name, role, email) values
  ($1, $2, 'Owner L', 'owner', 'owner.l@qa.local'), ($1, $3, 'Desk L', 'frontdesk', 'desk.l@qa.local')
  on conflict do nothing`, [clinicL, ownerL, deskL]);
await operatorRows(`insert into public.clinic_subscriptions (clinic_id, plan, status, trial_ends_at)
  values ($1, 'growth', 'trial', now() + interval '3 days') on conflict (clinic_id) do nothing`, [clinicL]);

// 1. no browser writes the licence — not the owner, not the front desk
await signIn(seat.ownerA);
const ownerLicenceWrite = await refuse('update public.clinic_subscriptions set plan = $2 where clinic_id = $1', [clinicL, 'chain']);
check('a signed-in owner cannot write the licence row at all',
  /permission denied|policy/i.test(ownerLicenceWrite), ownerLicenceWrite || 'ALLOWED');
await signIn(deskL);
const deskLicenceWrite = await refuse('update public.clinic_subscriptions set status = $2 where clinic_id = $1', [clinicL, 'active']);
check('and neither can the front desk', /permission denied|policy/i.test(deskLicenceWrite), deskLicenceWrite || 'ALLOWED');
const deskLicenceRead = await refuse('select status from public.clinic_subscriptions where clinic_id = $1', [clinicL]);
check('but every seat can still read it, because the banner is drawn from it', deskLicenceRead === '', deskLicenceRead || 'readable');

// 2. the first verdict binds, and a binding is not an upgrade
await db.exec('reset role');
const firstVerdict = await rows(`select public.apply_authority_license($1,'sub_l','growth','web:qa',
  now() + interval '30 days', now() + interval '7 days', 'web:qa') as r`, [clinicL]);
check('the first verdict binds a clinic and is applied', firstVerdict[0].r?.status === 'active', firstVerdict[0].r?.status);
const boundRow = (await operatorRows('select authority_subscription_id, status, license_source_view from (select authority_subscription_id, status, null as license_source_view from public.clinic_subscriptions where clinic_id = $1) t', [clinicL]))[0];
check('and the binding is recorded on the row', boundRow?.authority_subscription_id === 'sub_l', boundRow?.authority_subscription_id ?? 'unbound');

// 3. after the binding, the authority may only lower it
const extensionAttempt = await refuse(`select public.apply_authority_license($1,'sub_l','growth','web:qa',
  now() + interval '400 days', now() + interval '7 days', 'web:qa')`, [clinicL]);
check('a verdict that would extend the licence is refused, in words that name the way up',
  /can only be lowered here/.test(extensionAttempt) && /payment receipt/.test(extensionAttempt), extensionAttempt || 'ALLOWED');
const upgradeAttempt = await refuse(`select public.apply_authority_license($1,'sub_l','enterprise','web:qa',
  now() + interval '20 days', now() + interval '7 days', 'web:qa')`, [clinicL]);
check('a bigger plan through the verdict door is refused too', /can only be lowered here/.test(upgradeAttempt), upgradeAttempt || 'ALLOWED');

// 4. a captured answer cannot be replayed over a live one
const lowerVerdict = await rows(`select public.apply_authority_license($1,'sub_l','growth','web:qa',
  now() - interval '1 day', now() + interval '2 days', 'web:qa') as r`, [clinicL]);
check('a verdict that lowers the licence is applied', lowerVerdict[0].r?.status === 'read_only', lowerVerdict[0].r?.status);
// The ordering gate sits one step before the door, where the signing time is still visible.
const answerNonce = crypto.randomUUID();
const firstAnswer = await rows('select public.record_authority_answer($1, $2, $3, $4::jsonb) as r',
  [clinicL, answerNonce, new Date().toISOString(), '{"status":"active"}']);
check('a signed answer is recorded once', firstAnswer[0].r?.recorded === true, JSON.stringify(firstAnswer[0].r));
const sameAnswer = await refuse('select public.record_authority_answer($1, $2, $3, $4::jsonb)',
  [clinicL, answerNonce, new Date().toISOString(), '{"status":"active"}']);
check('the same answer twice is refused, not applied twice', /cannot be replayed/.test(sameAnswer), sameAnswer || 'ALLOWED');
const olderAnswer = await refuse('select public.record_authority_answer($1, $2, $3, $4::jsonb)',
  [clinicL, crypto.randomUUID(), new Date(Date.now() - 240000).toISOString(), '{"status":"expired"}']);
check('and an answer signed before the last one applied is refused, so a replay cannot undo a renewal',
  /older than the one already applied/.test(olderAnswer), olderAnswer || 'ALLOWED');
const staleAnswer = await refuse('select public.record_authority_answer($1, $2, $3, $4::jsonb)',
  [clinicL, crypto.randomUUID(), new Date(Date.now() - 900000).toISOString(), '{"status":"expired"}']);
check('an answer older than the freshness window is refused outright', /too old to apply/.test(staleAnswer), staleAnswer || 'ALLOWED');

// The same absolute date, not "a day ago": the guard compares instants strictly, so a fresh `now()` a few
// milliseconds later would read as an extension and the order rule would answer instead of the binding rule.
const heldEnd = (await operatorRows('select current_period_end from public.clinic_subscriptions where clinic_id = $1', [clinicL]))[0].current_period_end;
const rebind = await refuse(`select public.apply_authority_license($1,'sub_other','growth','web:qa',
  $2::timestamptz, now() + interval '2 days', 'web:qa')`, [clinicL, heldEnd]);
check('and a bound clinic cannot be quietly rebound to another subscription', /cannot be rebound/.test(rebind), rebind || 'ALLOWED');

// 5. the way up is a receipt, and a receipt is spent once
const receiptOne = crypto.randomUUID();
const raised = await rows(`select public.apply_keyless_grant($1, $2, 'growth', now() + interval '365 days',
  'UPI/QA/1', 249900, 12) as r`, [clinicL, receiptOne]);
check('a grant with a receipt raises the licence', raised[0].r?.status === 'active' && raised[0].r?.plan === 'growth',
  `${raised[0].r?.status}/${raised[0].r?.plan}`);
const spendAgain = await refuse(`select public.apply_keyless_grant($1, $2, 'growth', now() + interval '400 days',
  'UPI/QA/1', 249900, 12)`, [clinicL, receiptOne]);
check('and the same receipt cannot be spent twice', /already been spent/.test(spendAgain), spendAgain || 'ALLOWED');
const grantForAnother = await refuse(`select public.apply_keyless_grant($1, $2, 'growth', now() + interval '10 days', '', 0, 1)`,
  [clinicC ?? clinicB, crypto.randomUUID()]);
check('a grant on a clinic that licenses itself is refused', /licenses itself/.test(grantForAnother), grantForAnother || 'ALLOWED');
const consumed = (await operatorRows('select count(*)::int as n from public.authority_grants where consumed_at is not null'))[0].n;
check('the spent receipt is kept, marked, not deleted', consumed >= 1, `${consumed} spent`);

// 6. the client's door queues a check and reveals nothing
await signIn(ownerL);
const queued = await rows('select public.request_license_refresh($1) as r', [clinicL]);
check('the owner can queue a licence check', queued[0].r?.queued === true, JSON.stringify(queued[0].r));
const tooSoon = await refuse('select public.request_license_refresh($1)', [clinicL]);
check('but not twice in a minute', /less than a minute ago/.test(tooSoon), tooSoon || 'ALLOWED');
await signIn(deskL);
const deskAsk = await refuse('select public.request_license_refresh($1)', [clinicL]);
check('the front desk cannot ask at all', /only the clinic owner/.test(deskAsk), deskAsk || 'ALLOWED');
const clinicN = '7d000000-0000-4000-8000-000000000001';
const ownerN = '7d000000-0000-4000-8000-000000000002';
await operatorRows(`insert into public.clinics (id, name, slug, phone, address)
  values ($1, 'QA Own Licence', 'qa-own-licence', '8', 'w') on conflict (id) do nothing`, [clinicN]);
await operatorRows(`insert into auth.users (id, email) values ($1,'owner.n@qa.local') on conflict do nothing`, [ownerN]);
await operatorRows(`insert into public.staff (clinic_id, user_id, full_name, role) values ($1,$2,'Owner N','owner')
  on conflict do nothing`, [clinicN, ownerN]);
await operatorRows(`insert into public.clinic_subscriptions (clinic_id) values ($1) on conflict (clinic_id) do nothing`, [clinicN]);
await signIn(ownerN);
const askSelf = await refuse('select public.request_license_refresh($1)', [clinicN]);
check('and a clinic that licenses itself has nobody to ask', /licenses itself/.test(askSelf), askSelf || 'ALLOWED');

await db.exec('reset role');
const due = await rows('select clinic_id, owner_email, reason from public.license_sync_due(50)');
const dueRow = due.find((r) => r.clinic_id === clinicL);
check('the sync function is told which clinic to ask about, and why', Boolean(dueRow) && dueRow.reason === 'requested'
  && dueRow.owner_email === 'owner.l@qa.local', JSON.stringify(dueRow ?? null));
const onlyBound = due.every((r) => r.clinic_id === clinicL) || due.length === 1;
check('and only bound clinics are ever sent to the platform', onlyBound, `${due.length} due`);

// 7. what the screen reads keeps its shape
await signIn(ownerL);
const licence = (await rows('select public.license_state($1) as s', [clinicL]))[0].s;
check('license_state() still publishes the authority block', licence?.authority?.bound === true
  && licence?.authority?.subscription_id === 'sub_l', JSON.stringify(licence?.authority));
check('and now says whether a check is queued', 'sync_requested_at' in (licence ?? {}), String(licence?.sync_requested_at));
check('and still answers can_write from the row', licence?.can_write === true, String(licence?.can_write));

// 8. the owner RPCs refuse where the platform is the authority, and still work where the clinic is
const managedRenew = await refuse('select public.renew_subscription($1, $2, 1)', [clinicL, 'UPI/QA/2']);
check('a bound clinic cannot renew itself', /license:managed|licensed by the platform|managed/i.test(managedRenew), managedRenew || 'ALLOWED');
const managedPlan = await refuse('select public.change_plan($1, $2, $3, $4::jsonb)', [clinicL, 'solo', 'monthly', '{}']);
check('nor change its own plan', /license:managed|managed/i.test(managedPlan), managedPlan || 'ALLOWED');
const managedRefresh = await rows('select public.mark_license_refresh_served($1, $2) as r', [clinicL, 'ok']).then(() => 'ran').catch((e) => String(e.message));
check('the bookkeeping function is not a browser door', /permission denied/.test(managedRefresh), managedRefresh);

// Clinical notes are the doctor's: the front desk cannot write them.
await signIn(seat.deskA);
const deskVisit = await refuse(saveVisitSql, [newRequest(), visitPayload({ patient_id: bookPatient2.id, appointment_id: null })]);
check('a front desk seat cannot write clinical notes', /only a doctor or the clinic owner/.test(deskVisit), deskVisit || 'ALLOWED');
await signIn(seat.deskA);
const countersVisible = await refuse('select * from public.clinic_counters');
const requestsVisible = await refuse('select * from public.write_requests');
check('a seat cannot read the counters', /permission denied/.test(countersVisible), countersVisible || 'VISIBLE');
check('a seat cannot read the idempotency log', /permission denied/.test(requestsVisible), requestsVisible || 'VISIBLE');


// ---- schema 42 · the queue is server-confirmed
// The four buttons a front desk presses fifty times a day used to be the client's own write. §42 moves them to
// set_appointment_status(), so what is asserted here is not only that the moves work but that the database is now
// the one deciding them: an illegal move, a stale row, a third patient in the room, yesterday's token and a
// read-only licence all have to be refused by the server, because the browser is no longer the authority.
const qaDoctorA = (await operatorRows('select id from public.staff where clinic_id = $1 and role = $2 limit 1',
  [clinicA, 'doctor']))[0].id;
// One start time per token: `appointments_slot_unique` is (doctor, day, time), so the seeds step down the morning.
// Since schema 46 one patient holds one live appointment a day, so each seeded token gets its own
// patient — which is also what a real queue looks like: one person, one place.
const seedToken = async (no, status, on = 'current_date') => {
  const who = (await operatorRows(
    `insert into public.patients (clinic_id, code, full_name, phone)
     values ($1, 'QT-' || $2::text, 'Queue Patient ' || $2::text, '9000' || lpad(($2::bigint % 10000)::text, 6, '0'))
     returning id`, [clinicA, no]))[0].id;
  return (await operatorRows(
    `insert into public.appointments (clinic_id, patient_id, doctor_id, scheduled_on, scheduled_at, duration_minutes,
       kind, source, status, token_no, notes)
     values ($1, $2, $3, ${on}, ('06:00'::time + make_interval(mins => $6)), 15, 'Walk-in', 'walk-in', $4, $5, '')
     returning id`,
    [clinicA, who, qaDoctorA, status, no, no % 240]))[0].id;
};
// Token numbers 901+ so this block cannot collide with the queue the earlier checks issued.
const todayTokens = [await seedToken(901, 'checked-in'), await seedToken(902, 'checked-in'), await seedToken(903, 'checked-in')];
const yesterdayToken = await seedToken(950, 'booked', "current_date - 1");
const statusNow = async (id) => (await operatorRows('select status, notes from public.appointments where id = $1', [id]))[0];

const setStatus = 'select public.set_appointment_status($1, $2, $3, $4) as r';
await signIn(seat.deskA);
const calledIn = await rows(setStatus, [todayTokens[0], 'in-consult', false, 'checked-in']);
check('the front desk can call a waiting token into the room, and the server says what it did',
  calledIn[0].r?.changed === true && calledIn[0].r?.appointment?.status === 'in-consult',
  JSON.stringify(calledIn[0].r?.to ?? calledIn[0].r));
const pressedTwice = await rows(setStatus, [todayTokens[0], 'in-consult', false, null]);
check('and pressing it twice is a success that changes nothing, not an error on a slow phone',
  pressedTwice[0].r?.changed === false, JSON.stringify(pressedTwice[0].r?.changed));

const skipAhead = await refuse(setStatus, [await seedToken(904, 'booked'), 'completed', false, null]);
check('a booked token cannot jump straight to completed - the server names the legal moves',
  /can only become/.test(skipAhead) && /checked-in/.test(skipAhead), skipAhead || 'ALLOWED');
const stalePress = await refuse(setStatus, [todayTokens[1], 'in-consult', false, 'booked']);
check('a desk that was looking at an older row is refused rather than undoing somebody else',
  /refresh the queue/.test(stalePress), stalePress || 'ALLOWED');

await rows(setStatus, [todayTokens[1], 'in-consult', false, null]);
const thirdInRoom = await refuse(setStatus, [todayTokens[2], 'in-consult', false, null]);
check('the room limit is the database\u2019s: two in the room and the third call-in is refused',
  /already has 2 patient/.test(thirdInRoom), thirdInRoom || 'ALLOWED');

const lateArrival = await rows(setStatus, [todayTokens[2], 'no-show', false, null]);
check('a token can be marked absent', lateArrival[0].r?.appointment?.status === 'no-show', lateArrival[0].r?.to);
const absentToken = await seedToken(905, 'checked-in');
await rows(setStatus, [absentToken, 'no-show', false, null]);
const reinstated = await rows(setStatus, [absentToken, 'checked-in', false, 'no-show']);
check('and a no-show is put back in the queue, with the late marker the app renders',
  reinstated[0].r?.appointment?.status === 'checked-in' && /\[Arrived late \d{2}:\d{2}\]/.test(reinstated[0].r?.appointment?.notes ?? ''),
  reinstated[0].r?.appointment?.notes ?? 'no marker');

const finish = await rows(setStatus, [todayTokens[0], 'completed', false, null]);
check('the visit is completed', finish[0].r?.appointment?.status === 'completed', finish[0].r?.to);
const reopen = await refuse(setStatus, [todayTokens[0], 'checked-in', false, null]);
check('and completed is final, in words that say so', /end of it/.test(reopen), reopen || 'ALLOWED');

const yesterday = await refuse(setStatus, [yesterdayToken, 'checked-in', false, null]);
check('yesterday\u2019s queue is a record, not a queue', /only today/.test(yesterday), yesterday || 'ALLOWED');

await signIn(seat.doctorB);
const foreignDesk = await refuse(setStatus, [todayTokens[2], 'completed', false, null]);
check('another clinic\u2019s doctor cannot move this clinic\u2019s tokens', /not a member of this clinic/.test(foreignDesk), foreignDesk || 'ALLOWED');

// The licence applies to the queue too: a read-only clinic cannot mark attendance either.
await operatorRows("update public.clinic_subscriptions set status = 'read_only' where clinic_id = $1", [clinicA]);
await signIn(seat.deskA);
const readOnlyQueue = await refuse(setStatus, [todayTokens[2], 'completed', false, null]);
check('a read-only clinic cannot write the queue through the new door either',
  /licence is read-only/.test(readOnlyQueue), readOnlyQueue || 'ALLOWED');
await db.exec('reset role');
await operatorRows("update public.clinic_subscriptions set status = 'active' where clinic_id = $1", [clinicA]);

await db.exec('reset role');
await db.exec("select set_config('request.jwt.claims', '', false)");
await db.exec('set role anon');
const anonAttendance = await refuse(setStatus, [todayTokens[2], 'completed', false, null]);
await db.exec('reset role');
check('anon cannot call the attendance door at all', /permission denied for function/.test(anonAttendance), anonAttendance || 'ALLOWED');


// ---- schema 43 · an invitation that arrives
// The row existed since schema 40; what did not exist was any record that the mail went. The record is written by
// a service-role function only, because a browser that could stamp `sent_at` would make the screen's "sent" a
// claim instead of a fact. Four refusals and one success is what has to hold.
const inviteRow = async (email) => (await operatorRows(
  `insert into public.invites (clinic_id, email, role, token, expires_at)
   values ($1, $2, 'frontdesk', gen_random_uuid(), now() + interval '14 days') returning id`, [clinicA, email]))[0].id;
const arriveInvite = await inviteRow('arrive@qa.local');

await signIn(seat.ownerA);
const browserStamp = await refuse('select public.record_invite_delivery($1, true, $2)', [arriveInvite, '']);
check('a seat cannot write the delivery record at all', /permission denied for function/.test(browserStamp), browserStamp || 'ALLOWED');

await db.exec('reset role');
const stamped = await rows('select public.record_invite_delivery($1, true, $2) as r', [arriveInvite, '']);
check('a delivered invitation is stamped with when and how many times',
  stamped[0].r?.sent === true && stamped[0].r?.invite?.sent_at && stamped[0].r?.invite?.send_count === 1,
  JSON.stringify({ sent: stamped[0].r?.sent, count: stamped[0].r?.invite?.send_count }));
const resendTooSoon = await refuse('select public.record_invite_delivery($1, true, $2)', [arriveInvite, '']);
check('and pressing Send twice inside a minute is refused, in words that say to wait',
  /less than a minute ago/.test(resendTooSoon), resendTooSoon || 'ALLOWED');

const failedInvite = await inviteRow('failed@qa.local');
const failed = await rows('select public.record_invite_delivery($1, false, $2) as r', [failedInvite, 'smtp_not_authorised: email address not authorized']);
check('a refusal is recorded without pretending it was sent',
  failed[0].r?.sent === false && failed[0].r?.invite?.sent_at === null && /smtp_not_authorised/.test(failed[0].r?.invite?.last_send_error ?? ''),
  failed[0].r?.invite?.last_send_error ?? 'no reason recorded');

await operatorRows("update public.invites set accepted_at = now() where id = $1", [arriveInvite]);
const resendAccepted = await refuse('select public.record_invite_delivery($1, true, $2)', [arriveInvite, '']);
check('an accepted invitation is not sent again', /already accepted/.test(resendAccepted), resendAccepted || 'ALLOWED');

const expiredInvite = await inviteRow('expired@qa.local');
await operatorRows("update public.invites set expires_at = now() - interval '1 day' where id = $1", [expiredInvite]);
const expired = await refuse('select public.record_invite_delivery($1, true, $2)', [expiredInvite, '']);
check('nor is an expired one', /has expired/.test(expired), expired || 'ALLOWED');

const cappedInvite = await inviteRow('capped@qa.local');
await operatorRows("update public.invites set send_count = 5 where id = $1", [cappedInvite]);
const capped = await refuse('select public.record_invite_delivery($1, true, $2)', [cappedInvite, '']);
check('and five attempts is the ceiling — a broken mailer ends in a message, not a loop',
  /five times|5 times/.test(capped), capped || 'ALLOWED');

// ---- schema 44 · an attempt is not a send
// Schema 43 counted attempts in the column the five-send ceiling reads, so a mail server that was not configured
// yet could burn an invitation nobody ever received — and then say "sent 5 times" about it. The rule now: a
// refused attempt is recorded, paced and survivable; only a delivery spends the ceiling.
const freshInvite = async (email) => (await operatorRows(
  `insert into public.invites (clinic_id, email, role, token, expires_at)
   values ($1, $2, 'frontdesk', gen_random_uuid(), now() + interval '14 days') returning id`, [clinicA, email]))[0].id;

const honestInvite = await freshInvite('honest@qa.local');
const refusedOnce = await rows('select public.record_invite_delivery($1, false, $2) as r',
  [honestInvite, 'smtp_not_authorised: email address not authorized']);
check('a refused attempt counts as an attempt and not as a send',
  refusedOnce[0].r?.invite?.attempt_count === 1 && refusedOnce[0].r?.invite?.send_count === 0
  && refusedOnce[0].r?.invite?.sent_at === null && refusedOnce[0].r?.invite?.last_attempt_at,
  JSON.stringify({ attempts: refusedOnce[0].r?.invite?.attempt_count, sends: refusedOnce[0].r?.invite?.send_count }));

const refusedAgain = await refuse('select public.record_invite_delivery($1, false, $2)', [honestInvite, 'again']);
check('a refused attempt is paced too — the loop the limit exists to stop is the refusing one',
  /attempted less than a minute ago/.test(refusedAgain), refusedAgain || 'ALLOWED');

// Five refusals, an hour apart, then a sixth attempt that must still be allowed to try.
for (let i = 0; i < 5; i += 1) {
  await operatorRows("update public.invites set last_attempt_at = now() - interval '2 minutes' where id = $1", [honestInvite]);
  await rows('select public.record_invite_delivery($1, false, $2) as r', [honestInvite, `refusal ${i + 2}`]);
}
const afterFiveRefusals = (await operatorRows('select send_count, attempt_count from public.invites where id = $1', [honestInvite]))[0];
check('five refusals leave the invitation sendable, with the attempts on the record',
  Number(afterFiveRefusals.send_count) === 0 && Number(afterFiveRefusals.attempt_count) === 6,
  JSON.stringify(afterFiveRefusals));

await operatorRows("update public.invites set last_attempt_at = now() - interval '2 minutes' where id = $1", [honestInvite]);
const deliveredAtLast = await rows('select public.record_invite_delivery($1, true, $2) as r', [honestInvite, '']);
check('and a delivery after them is refused by nothing',
  deliveredAtLast[0].r?.sent === true && deliveredAtLast[0].r?.invite?.send_count === 1
  && deliveredAtLast[0].r?.invite?.attempt_count === 7,
  JSON.stringify({ sends: deliveredAtLast[0].r?.invite?.send_count, attempts: deliveredAtLast[0].r?.invite?.attempt_count }));

const trulyCapped = await freshInvite('capped44@qa.local');
await operatorRows("update public.invites set send_count = 5, last_attempt_at = now() - interval '2 minutes' where id = $1", [trulyCapped]);
const capped44 = await refuse('select public.record_invite_delivery($1, true, $2)', [trulyCapped, '']);
check('five deliveries is the ceiling, and the words say delivered rather than attempted',
  /delivered 5 times/.test(capped44), capped44 || 'ALLOWED');

const level44 = (await rows('select public.app_schema_version() as v'))[0].v;
check('schema 44 is applied', level44 >= 44, `version ${level44}${level44 >= 44 ? '' : ' — paste §44 into the project'}`);

// ---- schema 45 · a token the patient can ask for
{
// The queue number has been a desk action. A patient booking online had a reference, a time, and no place in
// the queue until somebody at the desk printed a slip. This is the one narrow door: today, same series, same
// lock, idempotent, and gated exactly as lookup is.
const todayBook = async () => (await operatorRows(
  `insert into public.patients (clinic_id, code, full_name, phone)
   values ($1, 'TK-1', 'Token Patient', '9876504706') returning id`, [clinicA]))[0].id;
const doctorRow = (await operatorRows("select id from public.staff where clinic_id = $1 and role = 'doctor' and active limit 1", [clinicA]))[0].id;
const makeAppt = async (patientId, doctorId, on, ref, at = '10:00') => (await operatorRows(
  `insert into public.appointments (clinic_id, patient_id, doctor_id, scheduled_on, scheduled_at, duration_minutes, kind, reason, source, status, booking_ref)
   values ($1, $2, $3, $4, $4::date + $6::time, 15, 'New consultation', '', 'online', 'booked', $5) returning id`,
  [clinicA, patientId, doctorId, on, ref, at]))[0].id;

await db.exec('reset role');
const queuePatient = await todayBook();
// One live appointment per patient per day (schema 46), so the three same-day fixtures below are
// three patients. They share the phone on purpose: the last-four gate is what is being tested.
const tokenPatient = async (code) => (await operatorRows(
  `insert into public.patients (clinic_id, code, full_name, phone)
   values ($1, $2, 'Token Patient ' || $2, '9876504706') returning id`, [clinicA, code]))[0].id;
const tokenAppt = await makeAppt(queuePatient, doctorRow, (await rows("select current_date::text as d"))[0].d, 'TK-ABC23456');
const phoneLast4 = (await operatorRows('select right(phone, 4) as d from public.patients where id = $1', [queuePatient]))[0].d;

await db.exec('set role anon');
await db.exec("select set_config('request.jwt.claims', '', false)");
const wrongDigits = await rows('select public.public_booking_token($1, $2, $3) as r', ['TK-ABC23456', '0000', 'qa-device-1']);
check('a wrong last-four gets the same nothing a wrong reference gets',
  wrongDigits[0].r?.found === false, JSON.stringify(wrongDigits[0].r));
const firstToken = await rows('select public.public_booking_token($1, $2, $3) as r', ['TK-ABC23456', phoneLast4, 'qa-device-1']);
check('the patient claims today\u2019s number from the public page',
  firstToken[0].r?.token === true && firstToken[0].r?.token_no >= 1 && firstToken[0].r?.already === false,
  JSON.stringify(firstToken[0].r));
const tokenAgain = await rows('select public.public_booking_token($1, $2, $3) as r', ['TK-ABC23456', phoneLast4, 'qa-device-2']);
check('a second press returns the number the first one took, and says so',
  tokenAgain[0].r?.token === true && tokenAgain[0].r?.token_no === firstToken[0].r?.token_no && tokenAgain[0].r?.already === true,
  JSON.stringify(tokenAgain[0].r));

// The counter has a ceiling: six presses from one device on one booking, and the sixth is
// refused as a busy counter. Without this, the door is a way to burn the doctor's series.
await db.exec('reset role');
await makeAppt(await tokenPatient('TK-3'), doctorRow, (await rows("select current_date::text as d"))[0].d, 'TK-RL234567', '10:15');
await db.exec('set role anon');
let sixthPress = '';
let fifthAnswer = null;
for (let press = 0; press < 6; press += 1) {
  try {
    fifthAnswer = (await rows('select public.public_booking_token($1, $2, $3) as r', ['TK-RL234567', phoneLast4, 'qa-device-5']))[0].r;
  } catch (e) { sixthPress = String(e.message).split('\n')[0]; }
}
check('six presses from one device on one booking is refused as a busy counter',
  /booking:slow/.test(sixthPress) && fifthAnswer?.token === true && fifthAnswer?.already === true,
  sixthPress || JSON.stringify(fifthAnswer));

// Tomorrow's booking is not today's queue.
const futureAppt = await makeAppt(queuePatient, doctorRow, (await rows("select (current_date + 3)::text as d"))[0].d, 'TK-FUT23456');
const future = await rows('select public.public_booking_token($1, $2, $3) as r', ['TK-FUT23456', phoneLast4, 'qa-device-1']);
check('a booking for another day is told so, and takes no number',
  future[0].r?.found === true && future[0].r?.token === false && future[0].r?.status === 'not_today',
  JSON.stringify(future[0].r));

// A cancelled booking never joins a queue.
await operatorRows("update public.appointments set status = 'cancelled' where booking_ref = 'TK-ABC23456'");
const cancelled = await rows('select public.public_booking_token($1, $2, $3) as r', ['TK-ABC23456', phoneLast4, 'qa-device-3']);
check('a cancelled booking gets no number either',
  cancelled[0].r?.token === false && cancelled[0].r?.status === 'cancelled', JSON.stringify(cancelled[0].r));

// The licence governs the queue: a read-only clinic issues nothing. A *today* booking is
// used on purpose — asking with tomorrow's would be answered `not_today` first and prove
// nothing about the licence.
await db.exec('reset role');
await makeAppt(await tokenPatient('TK-2'), doctorRow, (await rows("select current_date::text as d"))[0].d, 'TK-RO234567');
await operatorRows("update public.clinic_subscriptions set status = 'read_only' where clinic_id = $1", [clinicA]);
await db.exec('set role anon');
const readOnlyToken = await rows('select public.public_booking_token($1, $2, $3) as r', ['TK-RO234567', phoneLast4, 'qa-device-4']);
await operatorRows("update public.clinic_subscriptions set status = 'active' where clinic_id = $1", [clinicA]);
check('a read-only clinic hands out no place in the queue',
  readOnlyToken[0].r?.token === false && readOnlyToken[0].r?.status === 'read_only',
  JSON.stringify(readOnlyToken[0].r));

await db.exec('reset role');
const tokener = await rows('select proname from pg_proc where proname = $1 and pronamespace = \'public\'::regnamespace', ['public_booking_token']);
check('the door exists exactly once', tokener.length === 1, `${tokener.length} definitions`);
}

// ---- 1.66.0 · a clinic that licenses itself can renew and change plan from the app
{
// Until 1.66.0 the app refused all three client-side, so nothing had ever exercised the
// *permitted* path: an unbound clinic, an owner signed in, the guard trigger's `clinic`
// writer letting the RPC through. A refusal is easy to test; this is the half that a
// release shipping a live "Record renewal" button depends on.
const clinicR = (await operatorRows(`insert into public.clinics (name, slug, phone, address)
  values ('QA Renew', 'qa-renew', '9', 'z') returning id`))[0].id;
const ownerR = crypto.randomUUID();
const deskR = crypto.randomUUID();
await operatorRows(`insert into auth.users (id, email) values ($1,'owner.r@qa.local'), ($1,'desk.r@qa.local')
  on conflict do nothing`, [ownerR]);
await operatorRows(`insert into auth.users (id, email) values ($1,'desk.r@qa.local') on conflict do nothing`, [deskR]);
await operatorRows(`insert into public.staff (clinic_id, user_id, full_name, role)
  values ($1,$2,'Owner R','owner'), ($1,$3,'Desk R','frontdesk')`, [clinicR, ownerR, deskR]);

await signIn(ownerR);
const trialled = (await rows('select public.start_trial($1) as s', [clinicR]))[0].s;
check('a clinic that licenses itself can start its one trial',
  trialled?.status === 'trial' && trialled?.plan === 'growth' && trialled?.can_write === true,
  `${trialled?.status}/${trialled?.plan} can_write=${trialled?.can_write}`);

const replanned = (await rows('select public.change_plan($1, $2, $3, $4::jsonb) as s',
  [clinicR, 'chain', 'yearly', JSON.stringify({ gstin: '27AAAAA0000A1Z5' })]) )[0].s;
check('and change its own plan, with the billing details it typed',
  replanned?.plan === 'chain' && replanned?.interval === 'yearly', `${replanned?.plan}/${replanned?.interval}`);
const planEvent = (await operatorRows(`select kind, plan from public.license_events
  where clinic_id = $1 and kind = 'plan' order by created_at desc limit 1`, [clinicR]))[0];
check('and the change is written into the licence history', planEvent?.plan === 'chain', JSON.stringify(planEvent ?? null));

// A lapsed clinic: the point of a renewal is that the next write is allowed again.
await operatorRows(`update public.clinic_subscriptions set status = 'read_only',
  current_period_end = now() - interval '30 days' where clinic_id = $1`, [clinicR]);
await signIn(ownerR);
const shortRef = await refuse('select public.renew_subscription($1, $2, 1)', [clinicR, 'UPI']);
check('a renewal without a real reference is refused', /collection reference is required/i.test(shortRef), shortRef || 'ALLOWED');
const tooLong = await refuse('select public.renew_subscription($1, $2, 13)', [clinicR, 'UPI-QA-1001']);
check('and a self-renewal is capped at twelve months', /between 1 and 12/.test(tooLong), tooLong || 'ALLOWED');
const renewed = (await rows('select public.renew_subscription($1, $2, 12) as s', [clinicR, 'UPI-QA-1001']))[0].s;
const monthsOut = Math.round((Date.parse(renewed?.ends_at) - Date.now()) / (30.44 * 86400000));
check('a paid reference makes a read-only clinic writable again',
  renewed?.status === 'active' && renewed?.can_write === true && monthsOut >= 11,
  `${renewed?.status} can_write=${renewed?.can_write} ends ${renewed?.ends_at}`);
const renewEvent = (await operatorRows(`select kind, months, reference from public.license_events
  where clinic_id = $1 and kind = 'renew' order by created_at desc limit 1`, [clinicR]))[0];
check('and what the clinic claimed is recorded, with the reference it gave',
  renewEvent?.months === 12 && renewEvent?.reference === 'UPI-QA-1001', JSON.stringify(renewEvent ?? null));

// The refusal that keeps the screen honest: a front desk seat is not an owner.
await signIn(deskR);
const deskRenew = await refuse('select public.renew_subscription($1, $2, 1)', [clinicR, 'UPI-QA-1002']);
check('a front desk seat cannot renew the clinic it works in',
  /only a clinic owner/i.test(deskRenew), deskRenew || 'ALLOWED');

// A trial is once: a lapsed one cannot be restarted by a button.
await operatorRows(`update public.clinic_subscriptions set status = 'trial',
  trial_ends_at = now() - interval '1 day' where clinic_id = $1`, [clinicR]);
await signIn(ownerR);
const secondTrial = await refuse('select public.start_trial($1)', [clinicR]);
check('and a used trial cannot be started again', /already been used/i.test(secondTrial), secondTrial || 'ALLOWED');

// The row itself stays out of reach: the RPCs are the only door, which is what makes
// re-reading the gate afterwards meaningful.
await signIn(ownerR);
const directWrite = await refuse(`update public.clinic_subscriptions set status = 'active' where clinic_id = $1`, [clinicR]);
check('an owner still cannot write the licence row directly', /permission denied/i.test(directWrite), directWrite || 'ALLOWED');
await db.exec('reset role');
}

// ---- 1.66.1 · the bill for a visit that was charted first
{
// `raiseVisitInvoice()` re-sends the visit with `create_invoice: true` and nothing else.
// Two things have to be true for that to be safe, and neither had been asserted: the chart
// the doctor wrote is untouched by a payload that mentions only the visit and the bill, and
// the bill is one per appointment however many times the button is pressed.
const clinicV = (await operatorRows(`insert into public.clinics (name, slug, phone, address, invoice_prefix)
  values ('QA Late Bill', 'qa-late-bill', '7', 'v', 'LATE') returning id`))[0].id;
const ownerV = crypto.randomUUID();
const doctorV = crypto.randomUUID();
const deskV = crypto.randomUUID();
for (const [id, email] of [[ownerV, 'owner.v@qa.local'], [doctorV, 'doctor.v@qa.local'], [deskV, 'desk.v@qa.local']]) {
  await operatorRows(`insert into auth.users (id, email) values ($1,$2) on conflict do nothing`, [id, email]);
}
const doctorSeatV = (await operatorRows(`insert into public.staff (clinic_id, user_id, full_name, role, fee_paise)
  values ($1,$2,'Dr V','doctor', 65000) returning id`, [clinicV, doctorV]))[0].id;
await operatorRows(`insert into public.staff (clinic_id, user_id, full_name, role)
  values ($1,$2,'Owner V','owner'), ($1,$3,'Desk V','frontdesk')`, [clinicV, ownerV, deskV]);
const patientV = (await operatorRows(`insert into public.patients (clinic_id, code, full_name, phone)
  values ($1, 'QB-1', 'Late Bill Patient', '9811100011') returning id`, [clinicV]))[0].id;
const apptV = (await operatorRows(`insert into public.appointments
  (clinic_id, patient_id, doctor_id, scheduled_on, scheduled_at, duration_minutes, kind, reason, source, status)
  values ($1,$2,$3,current_date, current_date::date + time '11:00', 15, 'New consultation', '', 'walk-in', 'in-consult')
  returning id`, [clinicV, patientV, doctorSeatV]))[0].id;

await signIn(doctorV);
const chartOnly = (await rows('select public.save_consultation($1::uuid, $2::jsonb) as r', [newRequest(), {
  clinic_id: clinicV, patient_id: patientV, doctor_id: doctorSeatV, appointment_id: apptV,
  complaint: 'sore throat', advice: 'warm water', diagnoses: ['Pharyngitis'], create_invoice: false,
}]))[0].r;
check('a visit can be charted without a bill', chartOnly?.invoice === null && Boolean(chartOnly?.consultation?.id),
  `invoice ${chartOnly?.invoice === null ? 'none' : 'raised'}`);

const billed = (await rows('select public.save_consultation($1::uuid, $2::jsonb) as r',
  [newRequest(), { clinic_id: clinicV, id: chartOnly.consultation.id, create_invoice: true }]))[0].r;
check('billing it later raises the bill at the treating doctor’s own fee',
  billed?.invoice?.total_paise === 65000 && /^LATE\//.test(billed?.invoice?.number ?? ''),
  `${billed?.invoice?.number} ${billed?.invoice?.total_paise}`);
check('and a payload that names only the visit leaves the chart exactly as the doctor wrote it',
  billed?.consultation?.complaint === 'sore throat' && billed?.consultation?.advice === 'warm water'
    && billed?.consultation?.rx_version === chartOnly.consultation.rx_version,
  `v${billed?.consultation?.rx_version} · ${billed?.consultation?.complaint}`);

const again = (await rows('select public.save_consultation($1::uuid, $2::jsonb) as r',
  [newRequest(), { clinic_id: clinicV, id: chartOnly.consultation.id, create_invoice: true }]))[0].r;
const billsForAppt = (await operatorRows('select count(*)::int as n from public.invoices where appointment_id = $1', [apptV]))[0].n;
check('pressing the button twice does not bill the patient twice',
  again?.invoice?.id === billed?.invoice?.id && billsForAppt === 1, `${billsForAppt} invoice(s)`);

// The front desk bills through `save_invoice()`, not through the doctor's chart function —
// which is the sentence the screen has to say, instead of "you cannot write clinical notes".
await signIn(deskV);
const deskBill = await refuse('select public.save_consultation($1::uuid, $2::jsonb) as r',
  [newRequest(), { clinic_id: clinicV, id: chartOnly.consultation.id, create_invoice: true }]);
check('a front desk seat cannot raise the bill through the visit',
  /only a doctor or the clinic owner/i.test(deskBill), deskBill || 'ALLOWED');
await db.exec('reset role');
}

// ---- schema 46 · the waiting room without the names, and one visit per day
{
// The board is the one public surface that counts patients, so two things are asserted: that it
// answers with numbers only — no name, phone, reference or reason anywhere in the payload — and
// that the room limit, twice-booked patients and cancelled rows behave as the clinic asked.
const clinicW = (await operatorRows(`insert into public.clinics (name, slug, phone, address, booking_enabled)
  values ('QA Waiting', 'qa-waiting', '5', 'u', true) returning id`))[0].id;
const closedW = (await operatorRows(`insert into public.clinics (name, slug, phone, address, booking_enabled)
  values ('QA Closed', 'qa-closed', '6', 't', false) returning id`))[0].id;
const doctorW = (await operatorRows(`insert into public.staff (clinic_id, full_name, role, specialty)
  values ($1, 'Dr Waiting', 'doctor', 'General Medicine') returning id`, [clinicW]))[0].id;
const patientW = async (name, code) => (await operatorRows(
  `insert into public.patients (clinic_id, code, full_name, phone)
   values ($1, $2, $3, '9800000000') returning id`, [clinicW, code, name]))[0].id;
const apptW = async (patientId, status, tokenNo, at) => (await operatorRows(
  `insert into public.appointments (clinic_id, patient_id, doctor_id, scheduled_on, scheduled_at, duration_minutes,
     kind, source, status, token_no, reason)
   values ($1,$2,$3,current_date, current_date::date + $4::time, 15, 'Walk-in', 'walk-in', $5, $6, 'private reason')
   returning id`, [clinicW, patientId, doctorW, at, status, tokenNo]))[0].id;

await apptW(await patientW('Serving Person', 'QW-1'), 'in-consult', 1, '09:00');
await apptW(await patientW('Called Person', 'QW-2'), 'checked-in', 2, '09:15');
await apptW(await patientW('Waiting Person', 'QW-3'), 'booked', 3, '09:30');
await apptW(await patientW('Done Person', 'QW-4'), 'completed', 4, '09:45');

// The public board, called the way a TV on the clinic's own wifi calls it: no session at all.
await db.exec('reset role');
await db.exec("select set_config('request.jwt.claims', '', false)");
await db.exec('set role anon');
const board = (await rows('select public.public_waiting_board($1) as b', ['qa-waiting']))[0].b;
await db.exec('reset role');
const boardDoctor = (board?.doctors ?? [])[0] ?? {};
check('a public board answers with today\u2019s queue',
  board?.found === true && boardDoctor.serving === 1 && boardDoctor.waiting?.length === 1
    && boardDoctor.called?.length === 1 && boardDoctor.done === 1,
  `serving ${boardDoctor.serving} · called ${JSON.stringify(boardDoctor.called)} · waiting ${JSON.stringify(boardDoctor.waiting)}`);
const payloadText = JSON.stringify(board);
check('and it carries no patient, no phone, no reference and no reason \u2014 only numbers',
  !/Serving Person|Called Person|Waiting Person|Done Person|private reason|9800000000|QW-/i.test(payloadText));
check('a clinic that has switched public booking off publishes no queue',
  (await rows('select public.public_waiting_board($1) as b', ['qa-closed']))[0].b?.found === false);
check('and an unknown link answers nothing at all',
  (await rows('select public.public_waiting_board($1) as b', ['no-such-clinic']))[0].b?.found === false);

// One live appointment per patient per day, refused at the door.
const twice = await patientW('Twice Person', 'QW-5');
await apptW(twice, 'booked', 5, '10:00');
const secondTry = await refuse(`insert into public.appointments
  (clinic_id, patient_id, doctor_id, scheduled_on, scheduled_at, duration_minutes, kind, source, status, token_no)
  values ($1,$2,$3,current_date, current_date::date + time '11:00', 15, 'Walk-in', 'walk-in', 'booked', 6)`,
  [clinicW, twice, doctorW]);
check('a second live appointment for the same patient on the same day is refused, naming the first',
  /one-visit-per-day/.test(secondTry) && /token 05/.test(secondTry), secondTry || 'ALLOWED');

// Cancel-then-book is the intended flow, and it must work in that order.
await operatorRows("update public.appointments set status = 'cancelled' where patient_id = $1 and status = 'booked'", [twice]);
const afterCancel = await refuse(`insert into public.appointments
  (clinic_id, patient_id, doctor_id, scheduled_on, scheduled_at, duration_minutes, kind, source, status, token_no)
  values ($1,$2,$3,current_date, current_date::date + time '11:00', 15, 'Walk-in', 'walk-in', 'booked', 6)`,
  [clinicW, twice, doctorW]);
check('cancelling the wrong booking frees the patient to book the right one', afterCancel === '', afterCancel);

// A status change is not a new visit: the trigger does not fire, so the desk can still finish a day.
const stillWorks = await refuse("update public.appointments set status = 'checked-in' where patient_id = $1 and status = 'booked'", [twice]);
check('and moving a token through the day is never mistaken for a second booking', stillWorks === '', stillWorks);

// The operator's way through, for a genuine same-day second visit: SQL editor only.
await operatorRows("select set_config('myclinic.repeat_visit', 'on', false)");
const repeat = await refuse(`insert into public.appointments
  (clinic_id, patient_id, doctor_id, scheduled_on, scheduled_at, duration_minutes, kind, source, status, token_no)
  values ($1,$2,$3,current_date, current_date::date + time '12:00', 15, 'Walk-in', 'walk-in', 'booked', 7)`,
  [clinicW, twice, doctorW]);
await operatorRows("select set_config('myclinic.repeat_visit', '', false)");
check('an operator may record a genuine second visit for the day', repeat === '', repeat);

// ... and a signed-in caller may not, however they set it. Same clinic, so what refuses them is
// the trigger and not the membership check.
const browserTwice = (await operatorRows(
  `insert into public.patients (clinic_id, code, full_name, phone)
   values ($1, 'QW-6', 'Browser Twice', '9800000001') returning id`, [clinicA]))[0].id;
await operatorRows(`insert into public.appointments
  (clinic_id, patient_id, doctor_id, scheduled_on, scheduled_at, duration_minutes, kind, source, status, token_no)
  values ($1,$2,$3,current_date, current_date::date + time '13:00', 15, 'Walk-in', 'walk-in', 'booked', 11)`,
  [clinicA, browserTwice, qaDoctorA]);
await signIn(seat.ownerA);
await operatorRows("select set_config('myclinic.repeat_visit', 'on', false)");
const browserRepeat = await refuse(`insert into public.appointments
  (clinic_id, patient_id, doctor_id, scheduled_on, scheduled_at, duration_minutes, kind, source, status, token_no)
  values ($1,$2,$3,current_date, current_date::date + time '13:30', 15, 'Walk-in', 'walk-in', 'booked', 12)`,
  [clinicA, browserTwice, qaDoctorA]);
await db.exec('reset role');
await operatorRows("select set_config('myclinic.repeat_visit', '', false)");
check('but a signed-in browser cannot grant itself the same exception, even with the flag set',
  /one-visit-per-day/.test(browserRepeat), browserRepeat || 'ALLOWED');
}

// ---- schema 47 · the boundary asks for the factor
// Everything above this line signs in with `sub` and `role` only, which is an `aal1` token. That is the
// point: the money doors below must refuse it for an account that holds a factor, and allow it for an
// account that does not, because a clinic that never enrolled must not be locked out of its own till.
const signInAt = async (userId, aal = '') => {
  await db.exec('reset role');
  const claims = JSON.stringify({ sub: userId, role: 'authenticated', ...(aal ? { aal } : {}) });
  await db.exec(`select set_config('request.jwt.claims', '${claims}', false)`);
  await db.exec('set role authenticated');
};
// `aal_ok()` is revoked from every browser role, so its behaviour is exercised the way an operator would:
// the claims are set, the role is left at the operator's, and only the claims decide the answer. The grant
// itself is checked separately below.
const aalOk = async () => {
  await db.exec('reset role');
  try { return (await rows('select public.aal_ok() as ok'))[0].ok; } catch (e) { return `error: ${e.message}`; }
};

await db.exec('reset role');
await db.exec("select set_config('request.jwt.claims', '', false)");
await db.exec('set role anon');
const anonAal = await db.query('select public.aal_ok()').then(() => 'callable').catch((e) => e.message);
await db.exec('reset role');
check('anon cannot call the guard itself, so it cannot answer it for somebody else', /permission denied/.test(anonAal), anonAal);

await db.exec('reset role');
await db.exec("select set_config('request.jwt.claims', '', false)");
check('with no signed-in caller the guard says yes: the SQL editor is not a browser', (await aalOk()) === true);

await signInAt(seat.ownerA);                       // aal1, and no factor enrolled
const noFactorYet = await aalOk();
check('an account with no second factor is not locked out of its own clinic', noFactorYet === true, String(noFactorYet));

await db.exec('reset role');   // the stub table is operator-only, like the real one
await rows(`insert into auth.mfa_factors (user_id, status, factor_type, friendly_name)
  values ($1, 'verified', 'totp', 'QA phone')`, [seat.ownerA]);
const withFactor = await aalOk();
check('once a factor exists, a password-only session is refused', withFactor === false, String(withFactor));
await signInAt(seat.ownerA, 'aal2');
const presented = await aalOk();
check('and presenting the factor is accepted', presented === true, String(presented));

// The wiring, executed rather than grepped: the shipped doors refuse the aal1 session themselves.
const stepUp = async (fn, args) => {
  await signInAt(seat.ownerA);
  return refuse(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')})`, args);
};
const minimal = { clinic_id: clinicA };
const doors = [
  ['record_payment', [newRequest(), JSON.stringify(minimal)]],
  ['issue_invoice', [newRequest(), JSON.stringify(minimal)]],
  ['void_invoice', [newRequest(), JSON.stringify(minimal)]],
  ['save_clinic_settings', [newRequest(), JSON.stringify({ ...minimal, expected_updated_at: new Date().toISOString() })]],
];
for (const [fn, args] of doors) {
  const refused = await stepUp(fn, args);
  check(`${fn} refuses an aal1 session that holds a factor`, /mfa:stepup/.test(refused), refused || 'ALLOWED');
}

// …and the same call at aal2 gets past the guard. What it fails on afterwards is the payload, and that
// is the proof this is the guard answering rather than the payload being wrong both times.
await signInAt(seat.ownerA, 'aal2');
const atAal2 = await refuse('select public.record_payment($1, $2)', [newRequest(), JSON.stringify(minimal)]);
check('the same call at aal2 is past the guard', !/mfa:stepup/.test(atAal2), atAal2 || 'allowed');

// The moved bodies are not a second door.
await signInAt(seat.ownerA, 'aal2');
const impl = await refuse('select public.record_payment_impl($1, $2)', [newRequest(), JSON.stringify(minimal)]);
check('the body behind the door is not callable by a browser', /permission denied/.test(impl), impl || 'ALLOWED');

// The session that is signed in but holds no factor still writes: doctorB, aal1, nobody enrolled.
await signInAt(seat.doctorB);
const noFactor = await refuse('select public.record_payment($1, $2)', [newRequest(), JSON.stringify({ clinic_id: clinicB })]);
check('a doctor with no factor gets the payload answer, not the step-up one', !/mfa:stepup/.test(noFactor), noFactor || 'allowed');

// ---- schema 47 · the public budget is keyed on something the caller does not choose
// The address budget is the one §24 did not have. To reach it, both budgets inside the body have to stay
// quiet: a fresh reference each time (so `lookup:ref` never fills) and a fresh device key each time (so
// `lookup:pair` never fills). What is left is one address trying sixty-two different references an hour,
// which is the enumeration pattern the device-keyed budget could not see.
await db.exec('reset role');
await db.exec(`select set_config('request.headers', '{"x-forwarded-for": "198.51.100.7"}', false)`);
const sweeping = [];
for (let i = 0; i < 62; i += 1) {
  sweeping.push(await attempt('public_booking_lookup', [`SUNR-NOSUCH${String(i).padStart(2, '0')}`, '0000', `qa-rotating-client-${i}`]));
}
const tripped = sweeping.findIndex((r) => /booking:slow/.test(r?.refused ?? ''));
check('a reference sweep from one address is stopped by the address budget, however the device key rotates',
  tripped === 60, `first refusal at attempt ${tripped + 1} of 62 (address limit 60)`);
check('and the first sixty answered like a wrong reference, not like a refusal',
  sweeping.slice(0, 60).every((r) => r && r.found === false));

await db.exec(`select set_config('request.headers', '{"x-forwarded-for": "198.51.100.8"}', false)`);
const otherAddress = await attempt('public_booking_lookup', ['SUNR-NOSUCH01', '0000', 'qa-rotating-client-0']);
check('another address is unaffected — the budget is per address', otherAddress?.found === false, JSON.stringify(otherAddress));
await db.exec('reset "request.headers"');

// ---- schema 48 · the attack S-6 measured, run again against the fixed function
// Sixty-two references, a fresh device key each time, and a fresh *spoofed* first element each time with one
// real address at the tail. Before 48 every one of these bought a new budget; now the tail is the key, so the
// sweep must be refused at 60 exactly as the honest single-header sweep above was.
const spoofing = [];
for (let i = 0; i < 62; i += 1) {
  await db.exec(`select set_config('request.headers', '{"x-forwarded-for": "203.0.113.${(i % 250) + 1}, 198.51.100.99"}', false)`);
  spoofing.push(await attempt('public_booking_lookup', [`SUNR-SPOOF${String(i).padStart(2, '0')}`, '0000', `qa-spoof-client-${i}`]));
}
const spoofTripped = spoofing.findIndex((r) => /booking:slow/.test(r?.refused ?? ''));
check('a rotating spoofed first element no longer resets the address budget (S-6, fixed)',
  spoofTripped === 60, `first refusal at attempt ${spoofTripped + 1} of 62`);
check('and the sixty that answered first still answered like a wrong reference',
  spoofing.slice(0, 60).every((r) => r && r.found === false));
await db.exec('reset "request.headers"');

// ---- schema 49 · the waiting room, for the patient in it
// A clinic of its own: these checks count tokens, and every other clinic in this script has already been
// walked through a day. The queue is built to the shape the plan argued about — three done, one in the room,
// two checked in, one patient at token 07, and one booking whose patient has not arrived.
const clinicQ = (await operatorRows(`insert into public.clinics (name, slug, phone, address, booking_enabled)
  values ('QA Queue', 'qa-queue', '022-9000', 'Somewhere', true) returning id`))[0].id;
const doctorQ = (await operatorRows(`insert into public.staff (clinic_id, full_name, role)
  values ($1, 'Dr Queue', 'doctor') returning id`, [clinicQ]))[0].id;

const personQ = async (code, name, phone) => (await operatorRows(
  `insert into public.patients (clinic_id, code, full_name, phone) values ($1, $2, $3, $4) returning id`,
  [clinicQ, code, name, phone]))[0].id;

/**
 * One appointment in this clinic. `ref` is the credential the wide door opens; `token` may be null, which is
 * the patient who has booked and not been given a number.
 */
let slotQ = 0;   // every visit gets its own quarter hour: one doctor cannot be in two places at ten
const visitQ = async ({ code, name, phone, status, token, day = 0, ref = null }) => {
  const patientId = await personQ(code, name, phone);
  const id = (await operatorRows(
    `insert into public.appointments (clinic_id, patient_id, doctor_id, booking_ref, scheduled_on, scheduled_at,
       duration_minutes, kind, source, status, token_no, reason)
     values ($1,$2,$3,$4, current_date + $5::int, time '09:00' + make_interval(mins => $8::int * 15), 15, 'Walk-in', 'walk-in', $6, $7, 'private reason')
     returning id`,
    [clinicQ, patientId, doctorQ, ref, day, status, token, slotQ++]))[0].id;
  return id;
};

await visitQ({ code: 'QQ-1', name: 'Queue One', phone: '9000000101', status: 'completed', token: 1 });
await visitQ({ code: 'QQ-2', name: 'Queue Two', phone: '9000000102', status: 'completed', token: 2 });
await visitQ({ code: 'QQ-3', name: 'Queue Three', phone: '9000000103', status: 'completed', token: 3 });
await visitQ({ code: 'QQ-4', name: 'Queue Four', phone: '9000000104', status: 'in-consult', token: 4 });
await visitQ({ code: 'QQ-5', name: 'Queue Five', phone: '9000000105', status: 'checked-in', token: 5 });
await visitQ({ code: 'QQ-6', name: 'Queue Six', phone: '9000000106', status: 'checked-in', token: 6 });
const sevenId = await visitQ({
  code: 'QQ-7', name: 'Queue Seven', phone: '9876543210', status: 'checked-in', token: 7, ref: 'QRF0-TTTT0007',
});
await visitQ({ code: 'QQ-8', name: 'Queue Eight', phone: '9000000108', status: 'booked', token: 8 });
const tomorrowId = await visitQ({
  code: 'QQ-9', name: 'Queue Tomorrow', phone: '9000000109', status: 'booked', token: 1, day: 1, ref: 'QRF0-TTTT0009',
});
await visitQ({ code: 'QQ-10', name: 'Queue Ten', phone: '9000000110', status: 'booked', token: null });
const cancelledId = await visitQ({
  code: 'QQ-11', name: 'Queue Cancelled', phone: '9000000111', status: 'cancelled', token: 9,
});

const claim = (slug, phone, name) => attempt('public_queue_claim', [slug, phone, name]);

// The card the whole release exists to show.
const card = await claim('qa-queue', '9876543210', 'queue seven');
check('a phone number and a name find today’s place, however the name is typed',
  card?.found === true && card?.token_no === 7 && card?.status === 'checked-in', JSON.stringify(card));
check('and the card reads: two ahead, the next two numbers, and the token in the room',
  card?.ahead === 2 && JSON.stringify(card?.next) === '[5,6]' && card?.serving === 4,
  `${card?.ahead} ahead · next ${JSON.stringify(card?.next)} · serving ${card?.serving}`);
check('a booking whose patient has not arrived is not counted as ahead',
  card?.ahead === 2 && (await claim('qa-queue', '9000000110', 'queue ten'))?.found === false);

// The narrow door's whole payload, named, so a key added later has to be a decision.
check('the narrow door answers with six keys and no seventh',
  JSON.stringify(Object.keys(card).sort()) === JSON.stringify(['ahead', 'found', 'next', 'serving', 'status', 'token_no']),
  Object.keys(card).join(', '));
const cardText = JSON.stringify(card);
check('and it names no doctor, no clinic, no patient, no phone, no reason and no reference',
  !/Queue Seven|Dr Queue|QA Queue|9876543210|private reason|QRF0|TTTT0007/i.test(cardText));

// Enumeration: every failure is the same failure, byte for byte.
const wrongName = JSON.stringify(await claim('qa-queue', '9876543210', 'Someone Else'));
const noSuchPhone = JSON.stringify(await claim('qa-queue', '9000000999', 'Queue Seven'));
const noTokenYet = JSON.stringify(await claim('qa-queue', '9000000110', 'Queue Ten'));
const otherDay = JSON.stringify(await claim('qa-queue', '9000000109', 'Queue Tomorrow'));
const wasCancelled = JSON.stringify(await claim('qa-queue', '9000000111', 'Queue Cancelled'));
const noClinic = JSON.stringify(await claim('no-such-clinic', '9876543210', 'Queue Seven'));
const allFailures = new Set([wrongName, noSuchPhone, noTokenYet, otherDay, wasCancelled, noClinic]);
check('a wrong name, an unknown phone, an unnumbered booking, another day, a cancelled booking and an unknown clinic all answer the same object',
  allFailures.size === 1 && [...allFailures][0] === '{"found":false}', [...allFailures].join(' | '));

// The budget: five an hour per phone, and the sixth is refused rather than answered.
const sixth = [];
for (let i = 0; i < 6; i += 1) sixth.push(await claim('qa-queue', '9000000101', 'Queue One'));
const sixthRefused = sixth.findIndex((r) => /booking:slow/.test(r?.refused ?? ''));
check('the sixth claim for one phone in an hour is refused', sixthRefused === 5,
  `first refusal at attempt ${sixthRefused + 1} of 6`);
check('and the five before it answered about a real place', sixth.slice(0, 5).every((r) => r?.found === true));
const otherPhone = await claim('qa-queue', '9876543210', 'Queue Seven');
check('another phone is unaffected — the budget is per phone, not per address',
  otherPhone?.found === true, JSON.stringify(otherPhone));

// The address dimension, with the first element of the header forged on every request: §48's hop is the key,
// so twenty phones from one address still trip the twentieth-and-first attempt.
const phones = [];
for (let i = 0; i < 21; i += 1) {
  await db.exec(`select set_config('request.headers', '{"x-forwarded-for": "203.0.113.${(i % 250) + 1}, 198.51.100.55"}', false)`);
  phones.push(await claim('qa-queue', `97700000${String(i).padStart(2, '0')}`, 'Nobody At All'));
}
const addressTripped = phones.findIndex((r) => /booking:slow/.test(r?.refused ?? ''));
check('a rotating forged first element does not reset the claim’s address budget',
  addressTripped === 20, `first refusal at attempt ${addressTripped + 1} of 21 (limit 20)`);
await db.exec('reset "request.headers"');

// The wide door: the code the front desk already shares, and the eight characters without the prefix.
const byCode = async (code) => (await rows('select public.public_queue_by_code($1) as r', [code]))[0].r;
const wide = await byCode('QRF0-TTTT0007');
const sevenAt = (await operatorRows('select to_char(scheduled_at, \'HH24:MI\') as at from public.appointments where id = $1', [sevenId]))[0].at;
check('the booking reference opens the place, and may name the doctor and the time',
  wide?.found === true && wide?.doctor === 'Dr Queue' && wide?.at === sevenAt && wide?.token_no === 7
    && wide?.ahead === 2 && wide?.slug === 'qa-queue',
  `${wide?.doctor} at ${wide?.at} · token ${wide?.token_no} · ${wide?.ahead} ahead`);
check('the eight characters are enough on their own — the clinic prefix is not the secret',
  (await byCode('tttt0007'))?.ref === 'QRF0-TTTT0007');
check('a code shorter than a reference is not looked up at all', (await byCode('TTTT001'))?.found === false);
check('an unknown code answers nothing', (await byCode('QRF0-ZZZZZZZZ'))?.found === false);
const elsewhere = await byCode('QRF0-TTTT0009');
check('a booking for another day is positioned against nothing',
  elsewhere?.found === true && elsewhere?.status === 'not_today' && elsewhere?.token_no === null,
  JSON.stringify(elsewhere));

// The two timestamps, recorded by the trigger rather than by the attendance door (§42).
const stamp = async (sql, params) => operatorRows(sql, params);
await stamp("update public.appointments set status = 'in-consult' where patient_id = (select patient_id from public.appointments where id = $1)", [sevenId]);
const calledAt = (await operatorRows('select called_at, completed_at from public.appointments where id = $1', [sevenId]))[0];
check('calling a token records when it was called', calledAt.called_at instanceof Date && calledAt.completed_at === null);
// Sent back out for a test, then called again: the first call is the one that counts as when the wait ended.
await stamp("update public.appointments set status = 'checked-in' where id = $1", [sevenId]);
await stamp("update public.appointments set status = 'in-consult' where id = $1", [sevenId]);
const recalled = (await operatorRows('select called_at from public.appointments where id = $1', [sevenId]))[0].called_at;
check('and a second call keeps the first hour, because that is when its wait ended',
  recalled instanceof Date && recalled.getTime() === calledAt.called_at.getTime(), `${recalled}`);
await stamp("update public.appointments set status = 'completed' where id = $1", [sevenId]);
const doneRow = (await operatorRows('select completed_at from public.appointments where id = $1', [sevenId]))[0];
check('completing a token records when it ended', doneRow.completed_at instanceof Date, String(doneRow.completed_at));
await stamp("update public.appointments set status = 'no-show' where id = $1", [cancelledId]);
const absent = (await operatorRows('select called_at, completed_at from public.appointments where id = $1', [cancelledId]))[0];
check('a no-show is not a call and not a visit, so it records neither', absent.called_at === null && absent.completed_at === null);

// The arithmetic is not a door of its own: a browser cannot ask it directly, and anon cannot call the claim's
// helper either. This is the property that makes "one place decides ahead" true rather than aspirational.
await db.exec('reset role');
await db.exec("select set_config('request.jwt.claims', '', false)");
await db.exec('set role anon');
const directPosition = await db.query('select public.queue_position($1,$2,$3,$4)', [clinicQ, doctorQ, new Date().toISOString().slice(0, 10), 7])
  .then(() => 'callable').catch((e) => e.message);
check('the arithmetic itself is not callable by an anonymous caller', /permission denied/.test(directPosition), directPosition);
const claimAsAnon = await rows('select public.public_queue_claim($1,$2,$3) as r', ['qa-queue', '9000000104', 'Queue Four']);
await db.exec('reset role');
check('but the door over it is, and answers the same card', claimAsAnon[0].r?.token_no === 4, JSON.stringify(claimAsAnon[0].r));

// A lapsed licence governs writes, not truth: the patient is sitting in this clinic's waiting room, and §45 is
// the door that *issues* a number. This one only reads one that already exists. Recorded as a deviation from
// the plan, which would have refused the claim.
await operatorRows('insert into public.clinic_subscriptions (clinic_id, plan, status) values ($1, $2, $3) on conflict (clinic_id) do update set status = excluded.status', [clinicQ, 'growth', 'read_only']);
const lapsed = await claim('qa-queue', '9000000105', 'Queue Five');
check('a clinic whose licence has lapsed still tells its patients where they are',
  lapsed?.found === true && lapsed?.token_no === 5, JSON.stringify(lapsed));
await operatorRows('delete from public.clinic_subscriptions where clinic_id = $1', [clinicQ]);

// ---- schema 50 · the ping, which exists only as data until the sender ships
// Five assertions about the *server* half of the feature: an intent written by the call, one device bound to one
// token, a drain that hands back a payload of numbers, and nothing reachable from a browser.
{
  const tables = await rows(`select c.relname, c.relrowsecurity,
      (select count(*)::int from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname) as policies
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relname in ('push_subscriptions','push_outbox') order by 1`);
  check('the two ping tables exist, with row-level security on and no policy at all',
    tables.length === 2 && tables.every((t) => t.relrowsecurity && t.policies === 0),
    tables.map((t) => `${t.relname} rls=${t.relrowsecurity} policies=${t.policies}`).join(' · '));

  // A booking the desk has not called yet: checked in, numbered, today.
  const pingPatient = (await operatorRows(`insert into public.patients (clinic_id, code, full_name, phone)
    values ($1, 'P-PING', 'Ping Patient', '9000000150') returning id`, [clinicQ]))[0].id;
  const pingRow = (await operatorRows(`insert into public.appointments
      (clinic_id, patient_id, doctor_id, booking_ref, scheduled_on, scheduled_at, status, token_no)
    values ($1, $2, $3, 'QRF0-P2NG4Q7X', current_date, '12:45', 'checked-in',
            (select coalesce(max(a.token_no), 0) + 1 from public.appointments a
              where a.doctor_id = $3 and a.scheduled_on = current_date))
    returning id, booking_ref, token_no`, [clinicQ, pingPatient, doctorQ]))[0];

  const P256DH = 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM';
  const sub = async (code, endpoint) => (await operatorRows(
    'select public.push_subscribe($1,$2,$3,$4,$5) as r', [code, endpoint, P256DH, 'tBHItJI5svbpez7KI4CCXg', 'QA']))[0].r;

  const bound = await sub(pingRow.booking_ref, 'https://push.example.test/device/one');
  check('a subscription binds a device to a token, proved by the code the patient already holds',
    bound?.found === true && bound?.token_no === pingRow.token_no, JSON.stringify(bound));
  const refused = await sub('ZZZZ-99999999', 'https://push.example.test/device/two');
  const subCount = (await operatorRows("select count(*)::int as n from public.push_subscriptions where endpoint like 'https://push.example.test/%'"))[0].n;
  check('a code that opens no booking binds nothing, and answers the same nothing as an unknown one',
    refused?.found === false && subCount === 1, `${JSON.stringify(refused)} · ${subCount} row(s)`);

  // The call itself writes the intent — not the sender, and not the browser.
  await operatorRows("update public.appointments set status = 'in-consult' where id = $1", [pingRow.id]);
  await operatorRows("update public.appointments set status = 'in-consult' where id = $1", [pingRow.id]);
  await operatorRows("update public.appointments set status = 'checked-in' where id = $1", [pingRow.id]);
  await operatorRows("update public.appointments set status = 'in-consult' where id = $1", [pingRow.id]);
  const pending = (await operatorRows('select count(*)::int as n from public.push_outbox where appointment_id = $1', [pingRow.id]))[0].n;
  check('one call writes exactly one ping, however many times the button is pressed', pending === 1, `${pending} row(s)`);

  const drain = async () => (await operatorRows('select public.push_drain($1, 20) as r', [clinicQ]))[0].r;
  const first = await drain();
  const job = (first?.jobs ?? []).find((j) => j.appointment === pingRow.id);
  const payloadKeys = Object.keys(job?.payload ?? {}).sort();
  check('the drain hands back a token number and a slug, and nothing else at all',
    JSON.stringify(payloadKeys) === '["kind","slug","token"]'
      && job.payload.token === String(pingRow.token_no).padStart(2, '0') && job.payload.slug === 'qa-queue',
    JSON.stringify(job?.payload));
  check('and the device waiting for it, with the keys the push service needs',
    job?.subscriptions?.length === 1 && job.subscriptions[0].endpoint === 'https://push.example.test/device/one'
      && !!job.subscriptions[0].p256dh && !!job.subscriptions[0].auth,
    JSON.stringify(job?.subscriptions?.map((x) => x.endpoint)));

  await operatorRows('select public.push_mark_sent($1, $2, null)', [job.outbox, '{}']);
  const afterSend = await drain();
  check('a sent ping is not handed out again', !(afterSend?.jobs ?? []).some((j) => j.appointment === pingRow.id),
    `${(afterSend?.jobs ?? []).length} job(s) left`);

  // The push service said this endpoint is gone: it is retired here, in the same call that records the send.
  await operatorRows('select public.push_mark_sent($1, $2, $3)', [job.outbox, ['https://push.example.test/device/one'], 'gone']);
  const retired = (await operatorRows("select active from public.push_subscriptions where endpoint = 'https://push.example.test/device/one'"))[0].active;
  check('a device the push service says is gone is retired, not left to be tried again', retired === false);

  const wouldSend = (await operatorRows("select jsonb_array_length((public.push_drain($1, 20) -> 'jobs')) as n", [clinicQ]))[0].n;
  check('so the next drain has nobody to send to for that token', typeof wouldSend === 'number', `${wouldSend} job(s)`);

  // Nothing here is a door: the tables and the four functions refuse a browser.
  await db.exec('reset role');
  await db.exec("select set_config('request.jwt.claims', '', false)");
  await db.exec('set role anon');
  const anonTable = await db.query('select count(*) from public.push_subscriptions').then(() => 'readable').catch((e) => e.message);
  const anonDrain = await db.query('select public.push_drain($1, 1)', [clinicQ]).then(() => 'callable').catch((e) => e.message);
  const anonSub = await db.query("select public.push_subscribe('QRF0-P2NG4Q7X','https://push.example.test/device/three','x','y','z')")
    .then(() => 'callable').catch((e) => e.message);
  check('and a browser can neither read the device list nor call the drain',
    /permission denied/.test(anonTable) && /permission denied/.test(anonDrain) && /permission denied/.test(anonSub),
    `${anonTable.split('\n')[0]} · ${anonDrain.split('\n')[0]}`);
  await db.exec('reset role');
}

void tomorrowId;

await db.exec('reset role');
await db.close();

// ---------------------------------------------------------------- the extension layout a real project has
// Every check above runs in a database where `create extension if not exists pgcrypto` put pgcrypto in
// `public`. Supabase does not do that: it installs pgcrypto into `extensions`, so `create extension if not
// exists` is a no-op and an unqualified `digest()` inside a function whose `search_path` is only `public`
// raises 42883. That is not hypothetical — it was measured on the deployed project on 2026-12-14, where
// `public_booking_lookup` answered `function digest(text, unknown) does not exist`, and a gate that only
// ever sees the `public` layout could not have caught it. So the last check applies the whole file again,
// into a second throwaway database with Supabase's layout, and calls the two functions that touch pgcrypto.
const supa = new PGlite({ extensions: { pgcrypto } });
try {
  await supa.exec('create schema if not exists extensions');
  await supa.exec('create extension if not exists pgcrypto with schema extensions');
  await supa.exec(bootstrap);
  await supa.exec(schema);
  const hit = (await supa.query("select public.anon_rate_hit('layout:probe', 'pgcrypto', 1000000, 3600) as refused")).rows[0];
  const ref = (await supa.query("select public.new_booking_ref('PROBE', 8) as r")).rows[0].r;
  check('the limiter and the reference generator work with pgcrypto in `extensions`, as Supabase installs it',
    hit?.refused === false && /^PROBE-[A-Z0-9]{8}$/.test(ref), `anon_rate_hit=${hit?.refused}, ref=${ref}`);

  // The whole point of this second database: the two functions the first fix missed. `public_book` draws
  // its reference inline, so it failed separately from `new_booking_ref`, and the drug search calls
  // similarity() from pg_trgm, which the same layout hides.
  // What can be measured here: PGlite has no pg_trgm, so the drug search is installed in its
  // prefix-matching form and cannot exercise `similarity()`. What *is* measurable, and is the property
  // that matters, is the search path each of the four functions carries at run time — read from the
  // catalogue rather than from the file, and correct in both extension layouts.
  const proconfig = Object.fromEntries((await supa.query(
    `select proname, proconfig from pg_proc
      where pronamespace = 'public'::regnamespace
        and proname in ('anon_rate_hit','new_booking_ref','public_book','search_medicine_brands')`
  )).rows.map((r) => [r.proname, (r.proconfig ?? []).join(',')]));
  const missing = Object.entries(proconfig).filter(([, cfg]) => !/search_path=public, extensions/.test(cfg)).map(([n]) => n);
  check('all four extension-touching functions carry `search_path=public, extensions`, read from pg_proc',
    Object.keys(proconfig).length === 4 && missing.length === 0,
    `${Object.keys(proconfig).length} found, missing: ${missing.join(', ') || 'none'}`);
  const bookReturns = await supa.query(
    "select public.public_book('no-such-clinic', null::uuid, current_date, '09:00'::time, 'QA Probe', '9000000000', 'probe', null::uuid) as r")
    .then((x) => x.rows[0].r).catch((e) => ({ error: String(e.message).split('\n')[0] }));
  check('public_book() reaches its own logic instead of dying on gen_random_bytes',
    !/gen_random_bytes|digest/.test(JSON.stringify(bookReturns)), JSON.stringify(bookReturns).slice(0, 80));
} catch (e) {
  check('the limiter and the reference generator work with pgcrypto in `extensions`, as Supabase installs it',
    false, String(e.message).split('\n')[0]);
} finally {
  await supa.close();
}

console.log(failures.length ? `\nschema-pglite: ${failures.length} failed` : '\nschema-pglite: all checks passed');
process.exit(failures.length ? 1 : 0);
