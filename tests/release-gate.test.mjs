import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { GATES, NOT_GATES } from '../scripts/release-gate.mjs';

/**
 * 1.76.0 — the gate that lists the gates.
 *
 * The 1.64.2 → 1.75.0 series was verified with a subset of the repository's own checks, on a runtime
 * package.json forbids (Node 20), and `doctor` — the script written to say exactly that — was never run.
 * The list now lives in scripts/release-gate.mjs and `npm run release:gate` runs it. These tests keep the
 * list complete: a new check that nobody adds to the gate is the same blind spot, one release later.
 */

const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
const source = readFileSync('scripts/release-gate.mjs', 'utf8');

const gateNames = GATES.map((g) => g[0]);
const gateScripts = new Set();
for (const [, command, argv] of GATES) {
  if (command !== 'npm') continue;
  if (argv[0] === 'run') gateScripts.add(argv[1]);
  else gateScripts.add(argv[0]);
}

/** A package.json script that is a check of the repository rather than a tool for working in it. */
const looksLikeGate = (name) =>
  /^(test|build)$/.test(name) ||
  /^(check:|qa:|audit:|release:)/.test(name) ||
  /^(doctor|design|notices|sbom|verify|deps)/.test(name);

test('every gate is named, spelled as a command, and justified', () => {
  assert.ok(GATES.length >= 10, `expected at least 10 gates, found ${GATES.length}`);
  assert.equal(new Set(gateNames).size, gateNames.length, 'gate names must be unique');
  for (const [name, command, argv, why] of GATES) {
    assert.match(name, /^[a-z][a-z0-9-]*$/, `gate name "${name}" should be lowercase`);
    assert.ok(['npm', 'node'].includes(command), `${name}: command should be npm or node`);
    assert.ok(Array.isArray(argv) && argv.length > 0, `${name}: needs arguments`);
    assert.equal(typeof why, 'string');
    assert.ok(why.length > 20, `${name}: say what the gate proves, not just its name`);
    if (command === 'node') {
      assert.ok(existsSync(argv[0]), `${name}: ${argv[0]} does not exist`);
    } else {
      const script = argv[0] === 'run' ? argv[1] : argv[0];
      assert.ok(pkg.scripts[script], `${name}: package.json has no script "${script}"`);
    }
  }
});

test('no package.json check is missing from the gate without being named here', () => {
  const missing = Object.keys(pkg.scripts)
    .filter(looksLikeGate)
    .filter((name) => name !== 'release:gate')
    .filter((name) => !gateScripts.has(name) && !(name in NOT_GATES));
  assert.deepEqual(missing, [], `these scripts look like gates but are neither in GATES nor in NOT_GATES: ${missing.join(', ')}`);
});

test('every named exception is a real script, with a reason', () => {
  for (const [name, why] of Object.entries(NOT_GATES)) {
    assert.ok(pkg.scripts[name], `NOT_GATES names "${name}", which package.json does not have — drop the stale exception`);
    assert.ok(why.length > 10, `${name}: an exception needs a reason`);
    assert.ok(!gateScripts.has(name), `${name} is both a gate and an exception`);
  }
});

test('the gate opens with the cheapest question and closes with the slowest', () => {
  assert.equal(GATES[0][0], 'doctor', 'the runtime and the checkout are checked before anything that depends on them');
  assert.equal(GATES.at(-1)[0], 'rls', 'the RLS equivalence harness is the last, slowest gate: two seeded clinics, four seats, every table read twice');
  assert.ok(gateNames.indexOf('paste') < gateNames.indexOf('rls'), 'a paste that does not apply is not worth timing');
  const order = gateNames;
  assert.ok(order.indexOf('build') < order.indexOf('pages'), 'pages inspects the build, so it runs after it');
  assert.ok(order.indexOf('tests') < order.indexOf('central'), 'the suite runs before the database rehearsals');
});

test('release:gate is the documented way in, and --list does not run anything', () => {
  assert.equal(pkg.scripts['release:gate'], 'node scripts/release-gate.mjs');
  const listed = spawnSync(process.execPath, ['scripts/release-gate.mjs', '--list'], { encoding: 'utf8' });
  assert.equal(listed.status, 0);
  for (const name of gateNames) assert.ok(listed.stdout.includes(name), `--list should name ${name}`);
  // --list must not print a result line for any gate.
  assert.ok(!/✔ \w+ \(\d/.test(listed.stdout), '--list ran something');
});

test('the script can be imported without running the gates', () => {
  // This file imported it at the top: if GATES were still executed on import, `npm test` would have spawned
  // `npm run build` before reaching line 1.
  assert.ok(source.includes('pathToFileURL'), 'the runner is guarded by an import.meta.url check');
  assert.match(source, /import\.meta\.url === pathToFileURL\(process\.argv\[1\]\)\.href/);
});
