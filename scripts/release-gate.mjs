#!/usr/bin/env node
/**
 * The release gate.
 *
 * Six releases were verified with a checklist that lived in a person's head, and it had drifted: `npm run
 * verify` covers tests, build, pages, contributing and the two QA rehearsals, while `doctor`, `test:security`,
 * `design:check`, `notices:check` and `schema-pglite` were run by hand, sometimes. Worse, the whole 1.64.2 →
 * 1.75.0 series was run on Node 20 while `package.json` asks for Node >=22.22.0 — and `doctor`, the one script
 * written to say so, was never run. On the runtime the project actually asks for, everything passed; that was
 * luck, not process.
 *
 * So the list lives here, in the order that makes a failure readable (cheap and structural first, slow and
 * database-shaped last), and `tests/release-gate.test.mjs` fails if a script in package.json that looks like a
 * gate is neither in this list nor in that test's named exceptions.
 *
 *   node scripts/release-gate.mjs            run every gate, stop at the first failure
 *   node scripts/release-gate.mjs --list     print the gates without running them
 *   node scripts/release-gate.mjs --only test,design
 */

import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

/** name, command, args, and why it is a gate. */
export const GATES = [
  ['doctor', 'npm', ['run', 'doctor'], 'the runtime and the checkout are what package.json asks for'],
  ['tests', 'npm', ['test'], 'the suite: 1,552 assertions about behaviour, not markup'],
  ['security', 'npm', ['run', 'test:security'], 'RLS, policies and the client-facing security rules'],
  ['build', 'npm', ['run', 'build'], 'the app builds from any base path'],
  ['pages', 'npm', ['run', 'check:pages'], 'the built artefact is deployable: CSP, no leaked secrets'],
  ['contributing', 'npm', ['run', 'check:contributing'], 'the repository rules: notices, versions, docs'],
  ['design', 'npm', ['run', 'design:waivers'], 'the design detector, and no stale waivers'],
  ['notices', 'npm', ['run', 'notices:check'], 'THIRD-PARTY-NOTICES.txt matches the lockfile'],
  ['fonts', 'npm', ['run', 'fonts:check'], 'the font subsets are the ones the stylesheet names, and ₹ is in them'],
  ['schema', 'node', ['scripts/qa/schema-pglite.mjs'], 'the schema applies to a project at 45 and answers 46'],
  ['central', 'npm', ['run', 'qa:central', '--', '--strict'], 'the licence migration, both directions'],
  ['paste', 'npm', ['run', 'qa:paste'], 'the SQL the owner pastes is still additive'],
  ['rls', 'npm', ['run', 'qa:rls'], 'the rewritten policies admit exactly the rows the old ones did, and cost a set instead of a call per row'],
];
// `rls` closes the list because it is the slowest thing here: it seeds two clinics with thousands of rows,
// reads every table as four seats, applies the migration and reads them all again — 15 s at the default seed
// and ~90 s at the scale seed. `paste` runs before it because a paste that does not apply is not worth timing.

export const NOT_GATES = {
  dev: 'a dev server',
  preview: 'a preview server',
  'build:pages': 'an alias of build',
  verify: 'an alias: "npm run verify" runs this same list, so the two cannot disagree',
  'audit:deps': 'needs the network and a live registry',
  'audit:security': 'needs the network and a live registry',
  'deps:report': 'writes a report, asserts nothing',
  'deploy:function': 'needs a project token and a deployed project',
  'qa:live': 'needs a live Supabase project',
  'qa:vitals': 'needs Playwright and a browser — optional by design, like PGlite; the shapes it checks are '
    + 'asserted in tests/vitals.test.mjs, and docs/PERFORMANCE.md records what it printed for 1.92.1',
  'qa:store': 'needs Playwright and a browser — optional, like qa:vitals. The build-side half of its claim '
    + '(a store chunk exists and index.html does not preload it) is asserted in tests/route-splitting.test.mjs',
  'qa:hero': 'needs Playwright and a browser — optional, like qa:vitals. It measures paint order on the '
    + 'built page (the shell paints the headline with the app blocked, React then replaces it); what it would '
    + 'assert about the source is asserted in tests/landing-hero-shell.test.mjs, and the throttled before/after '
    + 'is in docs/PERFORMANCE.md as Lighthouse numbers',
  'boardui:add': 'a scaffolding command',
  'boardui:init': 'a scaffolding command',
  sbom: 'writes the SBOM; tests/privacy.test.mjs already proves it is reproducible from the tree',
  notices: 'writes the notices; notices:check is the gate',
  'design:check': 'the same detector without --unused-ignores; the waivers run is the stricter of the two',
};

export function main(argv = process.argv.slice(2)) {
  const args = argv;
  const listOnly = args.includes('--list');
  const onlyIndex = args.indexOf('--only');
  const only = onlyIndex === -1 ? null : (args[onlyIndex + 1] ?? '').split(',').map((s) => s.trim()).filter(Boolean);

  if (listOnly) {
    for (const [name, command, argv, why] of GATES) {
      console.log(`${name.padEnd(14)} ${command} ${argv.join(' ')}\n${' '.repeat(15)}${why}`);
    }
    return process.exit(0);
  }

  const chosen = only ? GATES.filter(([name]) => only.includes(name)) : GATES;
  if (!chosen.length) {
    console.error(`release-gate: no gate matches --only ${only.join(',')}`);
    return process.exit(1);
  }

  const started = Date.now();
  const results = [];
  for (const [name, command, argv, why] of chosen) {
    process.stdout.write(`\n▸ ${name} — ${why}\n`);
    const at = Date.now();
    const run = spawnSync(command, argv, { stdio: 'inherit', shell: process.platform === 'win32' });
    const took = ((Date.now() - at) / 1000).toFixed(1);
    if (run.status !== 0) {
      results.push({ name, ok: false, took });
      console.error(`\n✖ ${name} failed after ${took}s — stopped here, because the gates after it assume it passed.`);
      console.error(`  Re-run it alone: ${command} ${argv.join(' ')}`);
      break;
    }
    results.push({ name, ok: true, took });
    console.log(`✔ ${name} (${took}s)`);
  }

  const failed = results.filter((r) => !r.ok);
  const total = ((Date.now() - started) / 1000).toFixed(1);
  console.log('\n' + '─'.repeat(64));
  for (const r of results) console.log(`${r.ok ? '✔' : '✖'} ${r.name.padEnd(14)} ${r.took}s`);
  console.log(`${failed.length ? '✖' : '✔'} ${results.length - failed.length}/${chosen.length} gates in ${total}s`);
  return process.exit(failed.length ? 1 : 0);
}

// Importable: tests read GATES without spawning eleven gates.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
