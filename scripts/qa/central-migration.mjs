#!/usr/bin/env node
/**
 * Prove the Central migration (SEC-16) against **the real Central schema**, and — with
 * `--against-project` — against the live endpoint afterwards.
 *
 *   node scripts/qa/central-migration.mjs                     # the vendored schema, in WASM
 *   node scripts/qa/central-migration.mjs --against-project   # the live RPC over HTTPS
 *
 * The schema under test is not a model. `supabase/central/vendor/` holds
 * `myClinicLicenseAuthority-schema-v4.sql`, byte-for-byte as published at
 * `rajeshlande/myClinicLicenseAuthority@da36c7b`, and this script applies it whole to a fresh
 * in-memory PostgreSQL (PGlite), then applies the migration on top of it, then asserts.
 *
 * The single most important assertion here is not about hashes: it is that the 570-line
 * `sync_clinic_subscription` that Central ships is **unchanged** — compared by `md5(prosrc)`
 * before and after the migration. The migration renames it and puts a resolver in front; if it
 * ever starts editing that function instead, this check fails.
 *
 * The second is the one that keeps licensed clinics working: after the migration, a request
 * carrying the address and a request carrying its digest must return the same plan, tier and
 * expiry, and every refusal path — dual routing, URL-only, paused, expired, seat limit, unknown,
 * rate limit — must answer exactly as it did before.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const root = new URL('../../', import.meta.url);
const read = (rel) => readFileSync(fileURLToPath(new URL(rel, root)), 'utf8');

const againstProject = process.argv.includes('--against-project');

/* ------------------------------------------------------------------ the shared assertions */

const failures = [];
const checks = { n: 0 };
const check = (label, ok, detail = '') => {
  checks.n += 1;
  console.log(`  ${ok ? '✓' : '✗'} ${label}${detail ? `  ${detail}` : ''}`);
  if (!ok) failures.push(label);
};

/**
 * The digest the **platform's own migration** defines, recomputed here from its published prefix.
 *
 * It used to be imported from `src/lib/central-sync.mjs`, because the browser computed this digest and the two had to
 * agree to the character. Since 1.60.0 the browser has no such code — the address never leaves the device — so this
 * harness now checks the migration against its own contract, which is what `verify-applied.sql` pins on the project.
 */
const CENTRAL_EMAIL_HASH_PREFIX = 'myclinic:central:email:v1' + String.fromCharCode(9247);
const hashEmailInput = (raw) => String(raw ?? '')
  .replace(/^[ \t\r\n\f\v]+|[ \t\r\n\f\v]+$/g, '')
  .toLowerCase();

/** The digest the migration's backfill writes. */
const digestOf = (raw) => createHash('sha256')
  .update(Buffer.from(CENTRAL_EMAIL_HASH_PREFIX + hashEmailInput(raw), 'utf8'))
  .digest('hex');

/** The fields a licence answer is made of, compared the way a clinic experiences them. */
const comparable = (answer) => {
  const a = answer ?? {};
  return JSON.stringify([
    a.allowed, a.status, a.code, a.tier, a.plan,
    a.doctors ?? null, a.frontdesk ?? null, a.branches ?? null, a.max_machines ?? null,
    a.expires_at ?? null, a.match_mode ?? null,
  ]);
};
/**
 * `grace_until` is `least(expires_at, now() + 7 days)` — it is derived from the clock, so two
 * calls a millisecond apart produce two different strings. Compared with a minute of tolerance:
 * the question is "same answer", not "same microsecond".
 */
const graceClose = (a, b) => {
  const left = Date.parse(a?.grace_until ?? '');
  const right = Date.parse(b?.grace_until ?? '');
  if (Number.isNaN(left) || Number.isNaN(right)) return a?.grace_until === b?.grace_until;
  return Math.abs(left - right) <= 60_000;
};
const sameAnswer = (a, b) => comparable(a) === comparable(b) && graceClose(a, b);

/* -------------------------------------------------------------------- local mode (real SQL) */

async function local() {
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
      // A skip is honest for a laptop that just wants `npm test` to say something. It is not honest
      // for the release gate: `npm run verify` passing while the migration was never executed is the
      // exact shape of "green build, unproven claim". --strict makes the absence a failure.
      const strict = process.argv.includes('--strict');
      console.log(`central-migration: ${strict ? 'NOT RUN' : 'skipped'} — @electric-sql/pglite is not installed.`);
      console.log('  npm i --no-save @electric-sql/pglite && node scripts/qa/central-migration.mjs');
      if (strict) {
        console.log('central-migration: --strict was passed, so this is a failure, not a skip.');
        process.exit(1);
      }
      process.exit(0);
    }
  }

  const db = new PGlite({ extensions: { pgcrypto } });
  const rows = async (sql, params) => (await db.query(sql, params)).rows;
  const one = async (sql, params) => (await rows(sql, params))[0];

  /** Call the RPC the way PostgREST does: named arguments, over the jsonb answer. */
  const call = async (args) => {
    const keys = Object.keys(args);
    const named = keys.map((k, i) => `${k} => $${i + 1}`).join(', ');
    const [row] = await rows(`select public.sync_clinic_subscription(${named}) as a`, keys.map((k) => args[k]));
    return row.a;
  };
  /** The same, as the `anon` role — the only surface a clinic's browser has. */
  const callAsAnon = async (args) => {
    const keys = Object.keys(args);
    const named = keys.map((k, i) => `${k} => $${i + 1}`).join(', ');
    await db.exec('set role anon');
    try {
      const [row] = await rows(`select public.sync_clinic_subscription(${named}) as a`, keys.map((k) => args[k]));
      return row.a;
    } finally {
      await db.exec('reset role');
    }
  };
  const applyFailing = async (sql) => {
    try {
      await db.exec(sql);
      return '';
    } catch (err) {
      try { await db.exec('rollback'); } catch { /* no transaction open */ }
      return err.message;
    }
  };

  const schema = read('supabase/central/vendor/myClinicLicenseAuthority-schema-v4.sql');
  const migration = read('supabase/central/2026-12-02-owner-email-hash.sql');
  const rollback = read('supabase/central/2026-12-02-owner-email-hash.rollback.sql');

  // PGlite is bare PostgreSQL: the Supabase roles and auth functions the schema names must exist
  // before it can apply. This is the whole of the scaffolding — no part of Central is stubbed.
  await db.exec(`do $$
    begin
      if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
      if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
    end $$;`);
  await db.exec(`create schema if not exists auth;
    create or replace function auth.jwt() returns jsonb language sql stable as $f$
      select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb);
    $f$;`);

  await db.exec(schema);
  check('the real Central schema (v4, @da36c7b) applies from blank',
    (await one('select public.app_schema_version() as v')).v === 4, 'schema 4');

  // ---- seed subscriptions in the three routing shapes Central supports, each with a licence
  const seed = async (email, origin, { lockFirst = false, status = 'active', licenceActive = true, tier = 'standard', maxMachines = 3, expires = '300 days' } = {}) => {
    const row = await one(
      `insert into public.subscriptions (customer_email, allowed_origin, lock_first_origin, status, tier, max_machines, expires_at)
       values ($1, $2, $3, $4, $5, $6, now() + interval '${expires}')
       returning id, customer_email`,
      [email, origin, lockFirst, status, tier, maxMachines]);
    await rows('insert into public.licenses (subscription_id, is_active) values ($1, $2)', [row.id, licenceActive]);
    return row.id;
  };

  // Central's own `subscriptions_customer_email_valid` constraint gives the stored address a clean
  // shape — it refuses padding and control characters — so the rows below are mixed-case, not
  // messy. The whitespace question still matters for the *incoming* value, and is tested directly
  // against `owner_email_hash()` further down.
  const dual = await seed('Owner@Clinic.Example', 'https://clinic.example.github.io');
  const mixed = await seed('Second@Clinic.Example', 'https://second.example.github.io');
  const emailOnly = await seed('emailonly@clinic.example', null, { lockFirst: true });
  const urlOnly = await seed(null, 'https://urlonly.example.github.io');
  // `SUBSCRIPTION_PAUSED` comes from the licence being deactivated; a `suspended` subscription is
  // the separate `SUBSCRIPTION_INACTIVE` path. Both are exercised.
  const deactivated = await seed('paused@clinic.example', 'https://paused.example.github.io', { licenceActive: false });
  const suspended = await seed('suspended@clinic.example', 'https://suspended.example.github.io', { status: 'suspended' });
  const lapsed = await seed('lapsed@clinic.example', 'https://lapsed.example.github.io', { expires: '-2 days' });
  // Seats: a *local* origin fingerprints per device id, so two devices really are two seats. A
  // cloud origin fingerprints `web:<origin>`, which is identical for every device on that clinic —
  // Central's defence against a curl caller exhausting seats.
  const crowded = await seed('crowded@clinic.example', 'http://localhost:5199', { maxMachines: 1 });
  check('seven subscriptions seeded across dual, email-only and URL-only routing', Boolean(dual && urlOnly && emailOnly), '3 shapes');

  // ---- the answers before the migration, from the function as Central ships it today
  const before = {
    dual: await call({ p_email: 'owner@clinic.example', p_origin: 'https://clinic.example.github.io', p_device_id: 'device-1' }),
    dualWrongOrigin: await call({ p_email: 'owner@clinic.example', p_origin: 'https://other.example.github.io', p_device_id: 'device-1' }),
    emailOnly: await call({ p_email: 'emailonly@clinic.example', p_origin: 'https://anything.example.github.io', p_device_id: 'device-2' }),
    urlOnly: await call({ p_email: '', p_origin: 'https://urlonly.example.github.io', p_device_id: 'device-3' }),
    paused: await call({ p_email: 'paused@clinic.example', p_origin: 'https://paused.example.github.io', p_device_id: 'device-4' }),
    suspended: await call({ p_email: 'suspended@clinic.example', p_origin: 'https://suspended.example.github.io', p_device_id: 'device-5a' }),
    lapsed: await call({ p_email: 'lapsed@clinic.example', p_origin: 'https://lapsed.example.github.io', p_device_id: 'device-5' }),
    seat: await call({ p_email: 'crowded@clinic.example', p_origin: 'http://localhost:5199', p_device_id: 'device-6a' }),
    seatSecond: await call({ p_email: 'crowded@clinic.example', p_origin: 'http://localhost:5199', p_device_id: 'device-6b' }),
    unknown: await call({ p_email: 'nobody@clinic.example', p_origin: 'https://clinic.example.github.io', p_device_id: 'device-7' }),
    probe: await call({ p_email: '', p_origin: '', p_device_id: 'healthcheck' }),
    missing: await call({ p_email: '', p_origin: '', p_device_id: 'device-8' }),
  };
  check('the shipped RPC answers before the migration',
    before.dual.allowed === true && before.unknown.code === 'SUBSCRIPTION_NOT_FOUND',
    `${before.dual.tier}/${before.dual.plan}`);
  check('and its three routing shapes all resolve',
    before.emailOnly.allowed === true && before.urlOnly.allowed === true,
    `${before.emailOnly.match_mode} + ${before.urlOnly.match_mode}`);

  // The function's source, to prove later that the migration never touched it.
  const legacySrcBefore = (await one(`select md5(prosrc) as h from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'sync_clinic_subscription'`)).h;

  // ---- the read-only pre-flight an operator runs *before* applying it
  const preflight = async () => rows(read('supabase/central/preflight.sql'));
  const pre = await preflight();
  check('preflight.sql runs before the migration, and says this database is safe to migrate',
    pre.length >= 8 && pre.every((r) => r.pass === true),
    `${pre.filter((r) => r.pass === true).length}/${pre.length} rows`);

  // ---- the migration, applied twice
  await db.exec(migration);
  const second = await applyFailing(migration);
  check('the migration applies to the real schema', true,
    `${(migration.match(/^\s*(?:alter|update|create|drop|revoke|grant|do)\b/gm) ?? []).length} statements`);
  check('and applies a second time, changing nothing', second === '', second || 'idempotent');

  // ---- the function Central ships is untouched
  const legacyName = await one(`select p.proname, md5(p.prosrc) as h, p.pronargs
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = 'sync_clinic_subscription_legacy'`);
  check('the original 570-line function still exists, with a byte-identical body',
    legacyName?.proname === 'sync_clinic_subscription_legacy' && legacyName.h === legacySrcBefore,
    `${legacyName?.proname} · md5 ${String(legacyName?.h).slice(0, 12)}…`);
  check('exactly one public function answers to the old name',
    (await one(`select count(*)::int as n from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                 where n.nspname = 'public' and p.proname = 'sync_clinic_subscription'`)).n === 1);

  // ---- the two halves agree, byte for byte
  const stored = await rows('select id, customer_email, customer_email_hash from public.subscriptions order by created_at');
  const byId = new Map(stored.map((r) => [r.id, r]));
  const wrong = [dual, mixed].filter((id) => byId.get(id)?.customer_email_hash !== digestOf(byId.get(id).customer_email));
  check('the backfilled digest equals the digest the browser computes',
    wrong.length === 0, `${[...byId.values()].filter((r) => r.customer_email_hash).length} addresses, mixed case included`);
  const spellings = [' Owner@Clinic.Example ', '\tOWNER@Clinic.Example\n', 'owner@clinic.example', '  owner@clinic.example\r\n'];
  check('four spellings of one address are one digest in the browser',
    new Set(spellings.map((raw) => digestOf(raw))).size === 1);
  const sqlDigests = await rows(
    `select public.owner_email_hash(x) as h from unnest($1::text[]) as x`, [spellings]);
  check('and the SQL function, executed, agrees byte for byte with the browser',
    sqlDigests.every((r) => r.h === digestOf('owner@clinic.example')), `${String(sqlDigests[0]?.h).slice(0, 12)}…`);
  check('a URL-only subscription has no digest, and needs none',
    byId.get(urlOnly)?.customer_email_hash === null);
  // The constraint is why storage is clean — and it is still the constraint after the migration.
  const padded = await applyFailing(`insert into public.subscriptions (customer_email, expires_at)
    values ('  padded@clinic.example  ', now() + interval '30 days')`);
  check('Central still refuses a padded address at write time', /subscriptions_customer_email_valid/.test(padded),
    padded.split('\n')[0] || 'ACCEPTED');

  // ---- new rows stay correct without anyone remembering
  await rows(`update public.subscriptions set customer_email = 'Renamed@Clinic.Example'
               where id = $1`, [dual]);
  const renamed = await one('select customer_email_hash from public.subscriptions where id = $1', [dual]);
  check('changing an address re-derives the digest, because a trigger owns it',
    renamed.customer_email_hash === digestOf('Renamed@Clinic.Example'), 'trigger fired on update');
  await rows(`update public.subscriptions set customer_email = 'owner@clinic.example' where id = $1`, [dual]);

  const fresh = await one(`insert into public.subscriptions (customer_email, allowed_origin, expires_at)
      values ('newclinic@clinic.example', 'https://new.example.github.io', now() + interval '90 days')
      returning customer_email_hash`);
  check('a subscription created after the migration is born with a digest',
    fresh.customer_email_hash === digestOf('newclinic@clinic.example'), 'trigger fired on insert');
  await rows(`delete from public.subscriptions where customer_email = 'newclinic@clinic.example'`);

  // ---- the new client and the old client get the same answer
  const after = {
    byHash: await call({ p_email_hash: digestOf('owner@clinic.example'), p_origin: 'https://clinic.example.github.io', p_device_id: 'device-1' }),
    byEmail: await call({ p_email: 'owner@clinic.example', p_origin: 'https://clinic.example.github.io', p_device_id: 'device-1' }),
    mixedHash: await call({ p_email_hash: digestOf('Second@Clinic.Example'), p_origin: 'https://second.example.github.io', p_device_id: 'device-9' }),
    emailOnlyHash: await call({ p_email_hash: digestOf('emailonly@clinic.example'), p_origin: 'https://anything.example.github.io', p_device_id: 'device-2' }),
    urlOnlyHash: await call({ p_email_hash: digestOf(''), p_origin: 'https://urlonly.example.github.io', p_device_id: 'device-3' }),
    pausedHash: await call({ p_email_hash: digestOf('paused@clinic.example'), p_origin: 'https://paused.example.github.io', p_device_id: 'device-4' }),
    suspendedHash: await call({ p_email_hash: digestOf('suspended@clinic.example'), p_origin: 'https://suspended.example.github.io', p_device_id: 'device-5a' }),
    lapsedHash: await call({ p_email_hash: digestOf('lapsed@clinic.example'), p_origin: 'https://lapsed.example.github.io', p_device_id: 'device-5' }),
    seatSecondHash: await call({ p_email_hash: digestOf('crowded@clinic.example'), p_origin: 'http://localhost:5199', p_device_id: 'device-6b' }),
    unknownHash: await call({ p_email_hash: digestOf('nobody@clinic.example'), p_origin: 'https://clinic.example.github.io', p_device_id: 'device-7' }),
    probe: await call({ p_email: '', p_origin: '', p_device_id: 'healthcheck' }),
    missing: await call({ p_email: '', p_origin: '', p_device_id: 'device-8' }),
    wrongOriginHash: await call({ p_email_hash: digestOf('owner@clinic.example'), p_origin: 'https://other.example.github.io', p_device_id: 'device-1' }),
  };

  check('the digest finds the same subscription the address did',
    after.byHash.allowed === true && after.byHash.tier === before.dual.tier && after.byHash.plan === before.dual.plan,
    `${after.byHash.tier}/${after.byHash.plan}`);
  check('with the same expiry, a grace window derived the same way, and the same seat cap',
    String(after.byHash.expires_at) === String(before.dual.expires_at)
    && graceClose(after.byHash, before.dual)
    && after.byHash.max_machines === before.dual.max_machines,
    `${after.byHash.max_machines} machine(s)`);
  check('an old client is untouched: same answer, byte for byte apart from the clock',
    sameAnswer(after.byEmail, before.dual));
  check('a new client and an old client get the same answer apart from the clock',
    sameAnswer(after.byHash, after.byEmail));
  check('a mixed-case stored address is reachable through a lowercased digest',
    after.mixedHash.allowed === true, after.mixedHash.code);
  check('email-only routing still resolves, through the digest',
    after.emailOnlyHash.allowed === true && after.emailOnlyHash.match_mode === before.emailOnly.match_mode,
    after.emailOnlyHash.match_mode);
  check('URL-only routing still resolves when no address is sent at all',
    after.urlOnlyHash.allowed === true && after.urlOnlyHash.match_mode === 'url', after.urlOnlyHash.code);
  check('a wrong origin still fails the dual pin — the digest is not a skeleton key',
    sameAnswer(after.wrongOriginHash, before.dualWrongOrigin), after.wrongOriginHash.code);
  check('a deactivated licence still reads as paused', after.pausedHash.code === 'SUBSCRIPTION_PAUSED', after.pausedHash.code);
  check('a suspended subscription still reads as inactive',
    after.suspendedHash.code === 'SUBSCRIPTION_INACTIVE', after.suspendedHash.code);
  check('an expired subscription still reads as expired', after.lapsedHash.code === 'SUBSCRIPTION_EXPIRED', after.lapsedHash.code);
  check('the first machine on a local-origin clinic takes its seat', before.seat.allowed === true, before.seat.code);
  check('and a second machine over the seat cap is still refused, through the digest',
    after.seatSecondHash.code === 'SEAT_LIMIT_REACHED', after.seatSecondHash.code);
  check('an unknown digest gets the same answer an unknown address did',
    sameAnswer(after.unknownHash, before.unknown), before.unknown.code);
  check('a caller sending neither identity gets the same answer as before',
    sameAnswer(after.missing, before.missing), before.missing.code);
  check('the health probe still answers',
    after.probe.ok === true && after.probe.sync_ready === true && after.probe.schema_version === 4);

  // ---- one address on two subscriptions (different origins). This is a live shape in the
  //      operator's estate, not a hypothetical: the resolver prefers the row pinned to the origin
  //      the deployment claims, so each deployment must keep the licence it had.
  await seed('shared@clinic.example', 'https://shared-a.example.github.io', { tier: 'solo', maxMachines: 2 });
  await seed('shared@clinic.example', 'https://shared-b.example.github.io', { tier: 'enterprise', maxMachines: 5 });
  const sharedA = await call({ p_email_hash: digestOf('shared@clinic.example'), p_origin: 'https://shared-a.example.github.io', p_device_id: 'device-s1' });
  const sharedB = await call({ p_email_hash: digestOf('shared@clinic.example'), p_origin: 'https://shared-b.example.github.io', p_device_id: 'device-s2' });
  check('one address on two subscriptions: each origin gets its own licence',
    sharedA.tier === 'solo' && sharedB.tier === 'enterprise',
    `${sharedA.tier} vs ${sharedB.tier}`);
  check('and their seat caps stay separate too',
    sharedA.max_machines === 2 && sharedB.max_machines === 5,
    `${sharedA.max_machines} vs ${sharedB.max_machines}`);

  // ---- the refusal audit still records evidence
  const audit = await one(`select count(*)::int as n, count(claimed_email_hash)::int as hashed
      from public.sync_attempts where code = 'SUBSCRIPTION_NOT_FOUND'`);
  check('refusals are still written to the audit table after the migration',
    audit.n > 0 && audit.hashed > 0, `${audit.n} rows, ${audit.hashed} carrying a digest`);

  // ---- the public surface is one function, and it is the resolver
  const acl = await one(`select p.proname, p.pronargs, p.pronargdefaults, p.proacl::text as acl, p.prosecdef, p.proconfig
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = 'sync_clinic_subscription'`);
  check('the resolver takes four arguments, all defaulted', acl?.pronargs === 4 && acl?.pronargdefaults === 4,
    `${acl?.pronargs}/${acl?.pronargdefaults}`);
  check('it is a definer function with a pinned search_path',
    acl?.prosecdef === true && /search_path=public, extensions/.test(String(acl?.proconfig)), String(acl?.proconfig));
  check('anon may execute the resolver and not the function behind it',
    /anon=X/.test(String(acl?.acl)) && !/(^|,)=X\//.test(String(acl?.acl)));
  const legacyAcl = await one(`select proacl::text as acl from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = 'sync_clinic_subscription_legacy'`);
  check('and the legacy function is not reachable by anon under any name',
    !/anon=X/.test(String(legacyAcl?.acl)), String(legacyAcl?.acl));

  // ---- what a clinic's browser can actually do, as `anon`
  const anonAnswer = await callAsAnon({ p_email_hash: digestOf('owner@clinic.example'), p_origin: 'https://clinic.example.github.io', p_device_id: 'device-1' });
  check('a call as the anon role works end to end', anonAnswer.allowed === true, anonAnswer.code);
  const anonTable = await applyFailing('set role anon; select count(*) from public.subscriptions');
  check('and anon still cannot read the subscriptions table itself', /permission denied/.test(anonTable));

  // ---- the guards
  await rows(`update public.subscriptions set customer_email_hash = repeat('f', 64) where id = $1`, [deactivated]);
  const repaired = await applyFailing(migration);
  const repairedHash = await one('select customer_email_hash from public.subscriptions where id = $1', [deactivated]);
  check('a digest that disagrees with its address is repaired by the backfill, not carried forward',
    repaired === '' && repairedHash.customer_email_hash === digestOf('paused@clinic.example'), 're-derived');

  // Two rows the digest cannot tell apart: the same address in two spellings, same origin.
  await rows(`insert into public.subscriptions (customer_email, allowed_origin, expires_at)
              values ('PAUSED@Clinic.Example', 'https://paused.example.github.io', now() + interval '30 days')`);
  const preDup = await preflight();
  const dupRow = preDup.find((r) => /duplicate guard/.test(r.check_name));
  check('and preflight names the duplicate before the migration refuses it',
    dupRow?.pass === false && Number(dupRow?.actual) === 1, `flagged ${dupRow?.actual}`);
  const dupes = await applyFailing(migration);
  check('two rows the digest cannot tell apart stop the migration',
    /appear twice/.test(dupes), dupes.split('\n')[0] || 'PICKED ONE SILENTLY');
  await rows(`delete from public.subscriptions where customer_email = 'PAUSED@Clinic.Example'`);

  // ---- the file the operator pastes into the SQL Editor after applying it
  const verifyRows = await rows(read('supabase/central/verify-applied.sql'));
  check('verify-applied.sql runs, and every row of it passes',
    verifyRows.length >= 10 && verifyRows.every((r) => r.pass === true),
    `${verifyRows.filter((r) => r.pass === true).length}/${verifyRows.length} rows`);

  // ---- the thing Central's own README invites: re-running `supabase/schema.sql` "whole, any
  //      time". That file re-creates the three-argument function, which would leave two functions
  //      under one name — a 300 for every old client. The migration has to survive being followed
  //      by it, because the operator will do that the next time the authority ships a release.
  await db.exec(schema);
  const afterReload = await one(`select count(*)::int as n from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = 'sync_clinic_subscription'`);
  check('re-running Central\'s own schema.sql re-creates the three-argument function', afterReload.n === 2, `${afterReload.n} functions under one name`);
  const reloadMigrate = await applyFailing(migration);
  const fixed = await one(`select count(*)::int as n from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = 'sync_clinic_subscription'`);
  const afterReloadCall = await call({ p_email: 'owner@clinic.example', p_origin: 'https://clinic.example.github.io', p_device_id: 'device-1' });
  const afterReloadHash = await call({ p_email_hash: digestOf('owner@clinic.example'), p_origin: 'https://clinic.example.github.io', p_device_id: 'device-1' });
  check('and re-running the migration removes the duplicate, not the resolver',
    reloadMigrate === '' && fixed.n === 1, reloadMigrate.split('\n')[0] || `${fixed.n} function`);
  check('so an old client and a new client both still resolve after a schema reload',
    afterReloadCall.allowed === true && afterReloadHash.allowed === true,
    `${afterReloadCall.code} / ${afterReloadHash.code}`);

  // ---- the rollback
  await db.exec(rollback);
  const rolled = await call({ p_email: 'owner@clinic.example', p_origin: 'https://clinic.example.github.io', p_device_id: 'device-1' });
  const restored = await one(`select md5(prosrc) as h, pronargs from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = 'sync_clinic_subscription'`);
  // Against a Central that was never migrated, PostgREST answers 404/PGRST202 because no function
  // takes `p_email_hash` — that is the signal the client falls back on. In SQL the same thing is
  // `function does not exist`, and it is what the rollback must restore.
  const hashAfterRollback = await applyFailing(
    `select public.sync_clinic_subscription(p_email_hash => '${digestOf('owner@clinic.example')}', p_origin => 'https://clinic.example.github.io', p_device_id => 'device-1')`);
  check('the rollback restores the original three-argument function, byte for byte',
    restored?.pronargs === 3 && restored.h === legacySrcBefore && rolled.allowed === true,
    `${restored?.pronargs} arguments`);
  check('and a digest-shaped call then fails resolution, which is the PGRST202 a client falls back on',
    /does not exist/.test(hashAfterRollback), hashAfterRollback.split('\n')[0]);
  check('while the digests it no longer needs are kept',
    (await one('select count(*)::int as n from public.subscriptions where customer_email_hash is not null')).n >= 6);

  await db.close();
}

/* ------------------------------------------------------------ live mode (real PostgREST) */

async function project() {
  const env = (k) => String(process.env[k] ?? '').trim();
  const url = env('CENTRAL_URL').replace(/\/+$/, '');
  const key = env('CENTRAL_ANON_KEY');
  const email = env('OWNER_EMAIL') || env('CENTRAL_OWNER_EMAIL');
  const origin = env('OWNER_ORIGIN') || env('CENTRAL_OWNER_ORIGIN');

  if (!url || !key || !email || !origin) {
    console.log('central-migration --against-project: needs CENTRAL_URL, CENTRAL_ANON_KEY, OWNER_EMAIL, OWNER_ORIGIN.');
    console.log('  The address and origin are the pair a live subscription is pinned to — nothing is printed.');
    process.exit(2);
  }
  console.log(`  against ${new URL(url).host} — no key or address is echoed`);

  const rpc = async (body) => {
    const res = await fetch(`${url}/rest/v1/rpc/sync_clinic_subscription`, {
      method: 'POST',
      headers: { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
    });
    let json = null;
    try { json = await res.json(); } catch { /* a 4xx from a gateway may not be JSON */ }
    return { status: res.status, json };
  };

  const byHash = await rpc({ p_email_hash: digestOf(email), p_origin: origin, p_device_id: 'qa-central-probe' });
  check('the endpoint answers the digest call without PGRST202',
    !(byHash.status === 404 && /PGRST202/.test(JSON.stringify(byHash.json))),
    `${byHash.status} ${byHash.json?.code ?? '(no code)'}`);

  const byEmail = await rpc({ p_email: email, p_origin: origin, p_device_id: 'qa-central-probe' });
  check('the old address-shaped call still resolves — the deploy order is free',
    byEmail.status === 200, `${byEmail.status} ${byEmail.json?.code ?? ''}`);
  check('both identities name the same clinic, tier and expiry',
    sameAnswer(byHash.json, byEmail.json), `${byHash.json?.tier ?? '?'} / ${byHash.json?.code ?? '?'}`);

  const unknown = await rpc({ p_email_hash: digestOf(`qa-unknown-${Date.now()}@clinic.example`), p_origin: origin, p_device_id: 'qa-central-probe' });
  check('an unknown digest gets SUBSCRIPTION_NOT_FOUND, like an unknown address',
    unknown.json?.code === 'SUBSCRIPTION_NOT_FOUND', String(unknown.json?.code ?? unknown.status));

  const probe = await rpc({ p_email: '', p_origin: '', p_device_id: 'healthcheck' });
  check('the health probe still answers', probe.json?.ok === true, String(probe.json?.code ?? probe.status));

  check('the address is not readable from the RPC answer',
    !JSON.stringify(byHash.json ?? {}).includes(email), 'no address in the payload');
}

/* --------------------------------------------------------------------------------- main */

try {
  console.log(`central-migration: ${againstProject ? 'live project' : 'the real Central schema, in WASM'}`);
  await (againstProject ? project() : local());
} catch (err) {
  failures.push(`threw: ${err.message}`);
  console.log(`  ✗ threw: ${err.message}`);
}
console.log(failures.length
  ? `\ncentral-migration: ${failures.length} failed of ${checks.n}`
  : `\ncentral-migration: ${checks.n}/${checks.n} checks passed`);
process.exit(failures.length ? 1 : 0);
