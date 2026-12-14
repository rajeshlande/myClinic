import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

/*
 * The design gate's own rules.
 *
 * `.github/workflows/design.yml` runs a third-party detector over `src/`. Three things about it must stay true, or
 * the gate quietly stops being one:
 *
 *   1. **One pin.** The detector's version is written in exactly one place — `scripts/design-check.mjs`. If the
 *      workflow carried its own `impeccable@x.y.z`, the two would drift and the CI run would stop describing what
 *      anyone sees locally.
 *   2. **Pinned actions.** Every `uses:` is a 40-hex commit with its version in a comment. `check-contributing.mjs`
 *      enforces that across the workflows; this repeats it for the one action the design gate adds, so the file is
 *      right even when only this test is run.
 *   3. **The gate is the exit code, not the transcript.** The verdict step must fail the job when the scan failed or
 *      found something, and the SARIF upload must not be allowed to fail it (a repository with code scanning off must
 *      not go red for a reason unrelated to the design).
 */

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const read = (p) => readFileSync(join(root, p), 'utf8');
const workflow = read('.github/workflows/design.yml');
const script = read('scripts/design-check.mjs');

test('the detector version is written once, and the workflow defers to the script', () => {
  const pinned = /impeccable@(\d+\.\d+\.\d+)/g;
  const scriptVersions = [...script.matchAll(pinned)].map((m) => m[1]);
  assert.deepEqual([...new Set(scriptVersions)], ['4.13.14'], 'one version, and it is the one that was reviewed');

  assert.doesNotMatch(workflow, /impeccable@\d/, 'the workflow must not carry a second version literal');
  assert.match(workflow, /node scripts\/design-check\.mjs --sarif/, 'it runs the script');
  assert.match(workflow, /node scripts\/design-check\.mjs --unused-ignores/, 'and the stale-waiver check');

  // The same pin must be the only one in the tree: no package.json entry, no second copy in docs to rot.
  const offenders = [];
  for (const dir of ['src', 'scripts', '.github']) {
    const walk = (d) => {
      for (const entry of readdirSync(d)) {
        const full = join(d, entry);
        if (statSync(full).isDirectory()) { walk(full); continue; }
        if (!/\.(mjs|js|jsx|yml|yaml|json)$/.test(entry)) continue;
        const body = readFileSync(full, 'utf8');
        if (relative(root, full) === 'scripts/design-check.mjs') continue;
        if (/impeccable@\d+\.\d+\.\d+/.test(body)) offenders.push(relative(root, full));
      }
    };
    walk(join(root, dir));
  }
  assert.deepEqual(offenders, [], 'a second hardcoded detector version');
  assert.doesNotMatch(read('package.json'), /"impeccable"/, 'the detector is not a dependency');
});

test('every action in the design workflow is pinned to a commit, with its version in a comment', () => {
  const uses = [...workflow.matchAll(/uses:\s*(\S+)/g)].map((m) => m[1]);
  assert.ok(uses.length >= 3, 'checkout, setup-node and upload-sarif');
  for (const ref of uses) {
    const [, name, sha] = /^([^@]+)@([0-9a-f]{40})$/.exec(ref) ?? [];
    assert.ok(name && sha, `${ref} must be a 40-hex commit, not a tag`);
    assert.match(workflow, new RegExp(`${sha}[^\\n]*# v\\d`), `${name} must carry its version in a comment`);
  }
});

test('the SARIF upload annotates, and the verdict is what fails the build', () => {
  assert.match(workflow, /security-events: write/, 'upload-sarif needs it, scoped to the job');
  assert.match(workflow, /category: impeccable/, 'so these alerts sit beside CodeQL instead of replacing it');
  assert.match(workflow, /if: always\(\)/, 'a failing scan still uploads its log — that is when it is wanted');
  assert.match(workflow, /continue-on-error: true[\s\S]*upload-sarif|upload-sarif[\s\S]*continue-on-error: true/,
    'code scanning switched off must not fail the design gate');
  assert.match(workflow, /id: detect/, 'the findings step records its outcome');
  assert.match(workflow, /steps\.detect\.outcome != 'success'/, 'and the verdict reads it');
  assert.match(workflow, /exit 1/, 'the verdict exits non-zero');
});

test('the script fails on findings, on a stale waiver, and on a scan that could not run', () => {
  // The contract, read from the script: three non-zero paths, and none of them is "carry on".
  assert.match(script, /run\.status === 2/, 'findings are exit 2 from the detector');
  assert.match(script, /a waiver waives nothing/, 'a stale waiver is named');
  assert.match(script, /a target that could not be scanned is not a pass/, 'an incomplete scan is a failure');
  assert.match(script, /IMPECCABLE_OFFLINE: '1'/, 'offline');
  assert.match(script, /DO_NOT_TRACK: '1'/, 'and no telemetry');
  assert.match(script, /IMPECCABLE_VERSION = '\d+\.\d+\.\d+'/, 'the pin is a named constant');
});
