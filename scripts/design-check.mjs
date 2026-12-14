#!/usr/bin/env node
/**
 * The design detector, run the same way on a laptop and in CI.
 *
 * `impeccable` is deliberately **not** a dependency of this project. Its engine is a ~28 MB platform binary that
 * arrives as an npm `optionalDependency`, and this repository's dependency gate (safe-list, SBOM, notices,
 * `docs/DEPENDENCIES.md`, `npm audit`) exists precisely to review anything like that before it lands. So it is
 * fetched by `npx` at the pinned version, run offline (`IMPECCABLE_OFFLINE=1`, `DO_NOT_TRACK=1`), and never added to
 * `package.json` — the version lives here, once, and both the workflow and the owner's terminal use this file.
 *
 * What it enforces, and what it does not:
 *
 *   findings        exit 1. A new `border-accent-on-rounded` or `side-tab` fails the build, which is how a gate
 *                   stops slop rather than describing it. Exit 2 from the detector means findings; exit 1 there means
 *                   a target could not be scanned, which also fails — a check that could not run is not a pass.
 *   waivers         `--unused-ignores` exit 1. A waiver that waives nothing will swallow the next real finding on the
 *                   next line, so it is a lie that accumulates. Same principle as `schema-pglite`: the gate is the
 *                   exit code, not the transcript.
 *
 * What it cannot see: this scans files with regexes. Rules that need a rendered page — contrast, tiny text, element
 * rules — only run against a URL, on a machine with a browser:
 *
 *   npx -y impeccable@4.13.14 detect http://localhost:5173 --viewport 1920x1080
 *
 * That is a manual pass, recorded in DESIGN.md §8, not a CI gate: there is no browser in the runner and a screenshot
 * of a page is not a reproducible artefact.
 *
 * Usage:
 *   node scripts/design-check.mjs                  # findings on src/, human output
 *   node scripts/design-check.mjs --unused-ignores # waivers that waive nothing
 *   node scripts/design-check.mjs --sarif out.sarif
 *   node scripts/design-check.mjs --json
 *   node scripts/design-check.mjs --target supabase/functions   # a different path
 */

import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { shellOptions } from './lib/platform.mjs';

/** The one place this version is written. Bump it deliberately, and read the rule diff. */
export const IMPECCABLE_VERSION = '4.13.14';

const PIN = `impeccable@${IMPECCABLE_VERSION}`;
const DEFAULT_TARGET = 'src/';

const argv = process.argv.slice(2);
const flag = (name) => {
  const index = argv.indexOf(name);
  return index === -1 ? (argv.find((a) => a.startsWith(`${name}=`)) ?? null) : (argv[index + 1] ?? true);
};

const target = typeof flag('--target') === 'string' ? flag('--target') : DEFAULT_TARGET;
const sarifPath = typeof flag('--sarif') === 'string' ? flag('--sarif') : null;
const wantJson = argv.includes('--json');
const wantUnused = argv.includes('--unused-ignores');

const asJson = wantJson || Boolean(sarifPath);
const detectArgs = ['detect', target];
if (sarifPath) detectArgs.push('--sarif');
else if (wantJson) detectArgs.push('--json');
if (wantUnused) detectArgs.push('--report-unused-ignores');

const run = spawnSync('npx', ['-y', PIN, ...detectArgs], {
  encoding: 'utf8',
  env: { ...process.env, IMPECCABLE_OFFLINE: '1', DO_NOT_TRACK: '1' },
  maxBuffer: 32 * 1024 * 1024,
  ...shellOptions(),
});

if (run.error) {
  console.error(`design-check: could not start the detector (${run.error.message}).`);
  console.error(`design-check: it is fetched by npx on first use, so this needs network once — nothing else in this repo does.`);
  process.exit(1);
}

const stdout = run.stdout ?? '';
const stderr = run.stderr ?? '';
if (sarifPath && stdout.trim()) {
  writeFileSync(sarifPath, stdout);
  console.log(`design-check: SARIF written to ${sarifPath}`);
}
if (asJson && !sarifPath) process.stdout.write(stdout);
else if (!asJson) {
  // The detector's own human output: findings, then the honesty note about what a regex scan cannot see.
  if (stdout.trim()) process.stdout.write(stdout);
}

// `--report-unused-ignores` reports in words; a stale waiver is a failure whether or not findings accompanied it.
const unused = /unused inline ignores? found/i.test(stdout) || /unused inline ignores? found/i.test(stderr);

if (run.status === 0 && !unused) {
  console.log('design-check: clean — no findings, no stale waivers.');
  process.exit(0);
}

if (unused) {
  console.error('design-check: a waiver waives nothing. Delete it, or it will swallow the next real finding.');
  if (process.env.GITHUB_ACTIONS) {
    console.error('::error::impeccable: an inline waiver names a rule it no longer suppresses (see DESIGN.md §8).');
  }
  process.exit(1);
}

if (run.status === 2) {
  // Counted from the JSON only when we asked for it; otherwise say what to do rather than guessing a number.
  console.error(`design-check: the detector found design problems in ${target}.`);
  console.error('design-check: fix them, or waive a deliberate one in the code — a single line, directly above the');
  console.error('design-check: declaration: /* impeccable-disable-next-line <rule>: <reason> */  (DESIGN.md §8).');
  if (process.env.GITHUB_ACTIONS) {
    console.error(`::error::impeccable: findings in ${target}. Run: node scripts/design-check.mjs`);
  }
  process.exit(1);
}

console.error(`design-check: the detector exited ${run.status} without a clean answer.`);
if (stderr.trim()) console.error(stderr.trim().split('\n').slice(-8).join('\n'));
console.error('design-check: a target that could not be scanned is not a pass.');
if (process.env.GITHUB_ACTIONS) console.error('::error::impeccable: the scan did not complete.');
process.exit(1);
