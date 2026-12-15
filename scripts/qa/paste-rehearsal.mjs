#!/usr/bin/env node
/**
 * Does the newest migration apply to the database the owner actually has?
 *
 *   NODE_PATH=/path/with/pglite node scripts/qa/paste-rehearsal.mjs
 *
 * `schema-pglite.mjs` proves the schema applies *from blank*. That is not the path a
 * release takes: a live project is already at some level, and the owner pastes only the
 * new block into the SQL editor. Until 1.65.0 that paste was rehearsed by hand, once, in
 * a throwaway script — and a block that only works on a blank database, or that assumes a
 * level between the owner's and this one, would be discovered by the owner.
 *
 * So this gate splits `supabase/schema.sql` at its level markers, applies everything up to
 * the second-to-last block (a project at level N-1), then applies the last block alone —
 * exactly what gets pasted — and asks:
 *
 *   1. the prefix lands on the level before the last block;
 *   2. the last block lands on its own level, and on the version the client expects;
 *   3. the ledger records that level under this release's app version;
 *   4. the block ends in `commit;`, so a paste in the SQL editor actually commits;
 *   5. pasting it twice is a no-op — an owner who is unsure will paste twice.
 *
 * The dependency is optional, like the other harness: without PGlite this says what to
 * install and exits 0.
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
  // ESM does not honour NODE_PATH; CommonJS resolution does. Same escape hatch as
  // schema-pglite.mjs, so CI and a throwaway `npm i` directory both work.
  const { createRequire } = await import('node:module');
  const { pathToFileURL } = await import('node:url');
  try {
    const require = createRequire(`${process.cwd()}/`);
    ({ PGlite } = await import(pathToFileURL(require.resolve('@electric-sql/pglite')).href));
    ({ pgcrypto } = await import(pathToFileURL(require.resolve('@electric-sql/pglite/contrib/pgcrypto')).href));
  } catch {
    console.log('paste-rehearsal: skipped — @electric-sql/pglite is not installed.');
    console.log('  npm i -D @electric-sql/pglite && node scripts/qa/paste-rehearsal.mjs');
    process.exit(0);
  }
}

const failures = [];
const check = (label, ok, detail = '') => {
  console.log(`  ${ok ? '✓' : '✗'} ${label}${detail ? `  ${detail}` : ''}`);
  if (!ok) failures.push(label);
};

/* ------------------------------------------------------------ the two halves */

const schema = read('supabase/schema.sql');
const marks = [...schema.matchAll(/^-- §(\d+) · /gm)].map((m) => ({ level: Number(m[1]), at: m.index }));
if (marks.length < 2) {
  console.log('paste-rehearsal: schema.sql has no level markers to split on — nothing to rehearse.');
  console.log('paste-rehearsal: skipped.');
  process.exit(0);
}
const previous = marks.at(-2);
const newest = marks.at(-1);

/** The separator line that introduces a block, cut back to the start of its line. */
const blockStart = (at) => {
  const separator = schema.lastIndexOf('-- =====', at);
  const from = separator < 0 ? at : separator;
  return schema.lastIndexOf('\n', from) + 1;
};
const cut = blockStart(newest.at);
const before = schema.slice(0, cut);
const block = schema.slice(cut);

const SCHEMA_VERSION = Number(/export const SCHEMA_VERSION = (\d+)/.exec(read('src/lib/version.js'))[1]);
const APP_VERSION = /export const APP_VERSION = '([^']+)'/.exec(read('src/lib/version.js'))[1];

/* ------------------------------------------------------------------- checks */

const db = new PGlite({ extensions: { pgcrypto } });
const rows = async (sql, params) => (await db.query(sql, params)).rows;

// The scratch bootstrap guards itself by database name; here the database *is* a
// throwaway in-memory instance, so the guard is satisfied rather than bypassed.
await db.exec('create extension if not exists pgcrypto');
await db.exec(read('scripts/qa/postgres-scratch-bootstrap.sql')
  .replace("current_database() <> 'myclinic_lockdown_scratch'", 'false'));
await db.exec(before);

const atPrefix = (await rows('select public.app_schema_version() as v'))[0].v;
check(`a project pasted up to §${previous.level} says so`, atPrefix === previous.level, `version ${atPrefix}`);

await db.exec(block);
const afterPaste = (await rows('select public.app_schema_version() as v'))[0].v;
check(`pasting §${newest.level} alone lands the project on ${newest.level}`,
  afterPaste === newest.level, `version ${afterPaste}`);
check('and on the version this client expects', afterPaste === SCHEMA_VERSION, `${afterPaste} = ${SCHEMA_VERSION}`);

// The row records the release that *introduced* the level, not the release running this
// gate — a patch on top of a migration release must not fail because the number it wrote
// last time is now older. So: a released version, and never newer than this build.
const semver = (v) => String(v).split('.').map(Number);
const notNewer = (v) => {
  const [a, b] = [semver(v), semver(APP_VERSION)];
  if (a.length !== 3 || a.some(Number.isNaN)) return false;
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) return a[i] < b[i];
  }
  return true;
};
const ledger = await rows('select name, app_version from public.schema_migrations where version = $1', [newest.level]);
check(`the ledger records level ${newest.level}, under a release no newer than this build`,
  ledger.length === 1 && notNewer(ledger[0]?.app_version),
  ledger[0] ? `${ledger[0].name} · ${ledger[0].app_version} (this build ${APP_VERSION})` : 'no row');

const trimmed = block.trimEnd();
check('the block ends in a commit, so a paste in the SQL editor actually commits',
  /commit;\s*$/.test(trimmed), trimmed.slice(-24).replace(/\s+/g, ' '));

let twice = '';
try { await db.exec(block); } catch (e) { twice = String(e.message).split('\n')[0]; }
const stillThere = (await rows('select public.app_schema_version() as v'))[0].v;
check('pasting it a second time skips itself and changes nothing',
  twice === '' && stillThere === newest.level, twice || `version ${stillThere}`);

/* ------------------------------------------- a paste lands on the shape the file describes */

// The file opens with the current shape of a blank project, and every migration block below it
// skips itself on a project that has already applied it. So a whole-file paste runs the header and
// not the drops — and 1.85.0's paste put back ten policies and a legacy invite_staff overload that
// §31–§40 had removed on purpose. The file now ends with an unconditional guard; these four checks
// are what proves it, on a project that was at an older level rather than on a blank one. (They live
// here rather than in schema-pglite because that script already holds two databases and this box
// has 1.9 GB.)
const legacy = (await rows(`select count(*)::int as n from pg_proc p
  where p.pronamespace = 'public'::regnamespace and p.proname = 'invite_staff'
    and pg_get_function_identity_arguments(p.oid) in ('p_clinic uuid, p_email text, p_role text, p_name text',
                                                     'p_clinic uuid, p_email text, p_role text, p_name text, p_branch uuid')`))[0].n;
check('the legacy invite_staff overloads §40 dropped do not come back with a paste', legacy === 0, `${legacy} found`);

const restated = await rows(`select policyname from pg_policies where schemaname = 'public' and policyname in
  ('patients_write','patients_update','patients_delete','staff_insert','staff_update','staff_self_update',
   'staff_delete','clinics_owner_write','invites_owner_write','invites_owner_delete') order by 1`);
check('and neither do the ten policies §31–§40 dropped', restated.length === 0,
  restated.map((r) => r.policyname).join(', ') || 'none');

// Why that was never an access hole, and why it must stay that way: no table privilege came back.
const writesLeft = await rows(`select table_name, string_agg(privilege_type, ',' order by privilege_type) as p
  from information_schema.role_table_grants
  where table_schema = 'public' and grantee in ('anon', 'authenticated')
    and table_name in ('patients','staff','clinics','invites')
    and privilege_type in ('INSERT','UPDATE','DELETE')
  group by table_name`);
check('a browser still cannot write a patient, a staff row, a clinic or an invite',
  writesLeft.length === 0, writesLeft.map((w) => `${w.table_name}:${w.p}`).join(' ') || 'no write grants');

/* ------------------------------------------------------- what "pasted" means */

// The block has to be the *whole* of that level. A level that also needed a line added to
// an earlier block would work here (the prefix already contains it) and fail on the
// owner's project, so the newest block must contain its own ledger row and version stamp.
check(`§${newest.level} writes its own ledger row rather than relying on an earlier block`,
  new RegExp(`insert into public\\.schema_migrations`).test(block) && new RegExp(`schema_version = ${newest.level}`).test(block));
check('the block is additive — no table or column is dropped, nothing is bare-deleted',
  !/\bdrop\s+(table|column)\b/i.test(block) && !/^\s*delete\s+from\b/im.test(block));

console.log(failures.length
  ? `\npaste-rehearsal: ${failures.length} failed`
  : `\npaste-rehearsal: §${newest.level} applies to a project at ${previous.level}`);
process.exit(failures.length ? 1 : 0);
