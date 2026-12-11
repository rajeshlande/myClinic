import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CENTRAL_PROBE_SCHEMA_VERSION } from '../src/lib/plans.mjs';

/*
 * Central publishes one immutable JSON file as the cross-repo wire vocabulary.
 * The checksum below is the reviewed bump: a different hash means the vendor
 * copy changed, and the tier/refusal mirrors on both sides must be revisited.
 */

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const contractPath = join(root, 'contract', 'tier-contract.json');
const raw = readFileSync(contractPath);
const contract = JSON.parse(raw.toString('utf8'));

test('the vendored Central tier contract is byte-identical to contract v1', () => {
  assert.equal(
    createHash('sha256').update(raw).digest('hex'),
    '36c6af2bfe0ba7b82d9f9d240ef3aff1330539e82b1538169a0b66d1b2a96ea1',
  );
  assert.equal(raw.at(-1), 0x0a, 'the vendored file keeps its trailing newline');
});

test('the contract identity pins the Central schema the readiness probe defaults to', () => {
  assert.equal(contract.contract, 'myclinic.central.tier-contract');
  assert.equal(contract.contract_version, 1);
  assert.equal(contract.central_schema_version, 3);
  assert.equal(CENTRAL_PROBE_SCHEMA_VERSION, contract.central_schema_version);
});

test('the JSON import attribute lives only in the plan module, and only there', () => {
  const plans = readFileSync(join(root, 'src/lib/plans.mjs'), 'utf8');
  assert.match(
    plans,
    /import raw from '\.\.\/\.\.\/contract\/tier-contract\.json' with \{ type: 'json' \};/,
  );
  // It used to be a rule about a *second* file that parsed the same JSON and re-exported two of its keys. That file
  // (`central-sync.mjs`) is deleted in 1.60.0, so the rule is now about the first part only: one importer, or the
  // contract has two places to drift between.
  const importers = [];
  const walk = (dir) => {
    for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
      const rel = `${dir}/${entry.name}`;
      if (entry.isDirectory()) { if (!['node_modules', 'dist', '.git'].includes(entry.name)) walk(rel); continue; }
      if (!/\.(mjs|js|jsx)$/.test(entry.name)) continue;
      // An *import*, not a mention: `version.js` quotes the file name in its changelog, which is not a coupling.
      if (/^\s*import\s+\w+\s+from\s+'[^']*tier-contract\.json'/m.test(readFileSync(join(root, rel), 'utf8'))) importers.push(rel);
    }
  };
  walk('src');
  assert.deepEqual(importers, ['src/lib/plans.mjs'], 'the contract JSON has exactly one importer');
});

test('the release note names the reviewed contract digest and the consumer work', () => {
  const changelog = readFileSync(join(root, 'CHANGELOG.md'), 'utf8');
  assert.match(
    changelog,
    /consume Central tier-contract v1 \(sha256 36c6af2b…\): derive CENTRAL_TIER_TO_PLAN; decode \+ explain SUBSCRIPTION_INACTIVE; cross-repo drift tests/,
  );
  assert.match(changelog, /36c6af2bfe0ba7b82d9f9d240ef3aff1330539e82b1538169a0b66d1b2a96ea1/);
});
