#!/usr/bin/env node
/**
 * A CycloneDX SBOM for the build that ships (SEC-15).
 *
 * `npm audit` answers "is anything in this tree known-bad today". An SBOM answers the
 * question a hospital's IT team asks before a pilot — *what is in this thing, at which
 * version, under which licence* — and it stays answerable after the lockfile moves.
 *
 *   npm run sbom            → sbom.cdx.json beside package.json
 *   npm run sbom -- --stdout
 *
 * No dependencies, on purpose: the tool that lists the tree must not be another package in
 * the tree. `package-lock.json` is the source of truth (`lockfileVersion: 3` records the
 * resolved version, integrity hash and licence of every package), so this reads it rather
 * than re-resolving anything.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

// scripts/qa/sbom.mjs → the repository root is two levels up from here.
const root = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const readJson = (rel) => JSON.parse(readFileSync(join(root, rel), 'utf8'));

/**
 * Flatten `packages` (the v3 map keyed by path) into one component per installed package.
 * The root entry (`""`) is the app itself and is emitted separately as the subject.
 */
export function componentsFromLock(lock = {}) {
  const packages = lock.packages ?? {};
  const out = [];
  for (const [path, entry] of Object.entries(packages)) {
    if (!path) continue;                              // the workspace root
    if (entry.link) continue;                         // a symlink to another entry
    const name = entry.name ?? path.replace(/^.*node_modules\//, '');
    if (!name || !entry.version) continue;
    const purlName = name.startsWith('@') ? `%40${name.slice(1).replace('/', '%2F')}` : name;
    out.push({
      type: 'library',
      'bom-ref': `pkg:npm/${purlName}@${entry.version}`,
      name,
      version: entry.version,
      ...(entry.resolved ? { purl: `pkg:npm/${purlName}@${entry.version}` } : {}),
      ...(entry.license ? { licenses: [{ license: { id: entry.license } }] } : {}),
      ...(entry.integrity ? { hashes: [{ alg: 'SHA-512', content: integrityToHex(entry.integrity) }] } : {}),
      properties: [
        { name: 'myclinic:depth', value: entry.dev ? 'development' : 'runtime' },
        { name: 'myclinic:path', value: path },
      ],
    });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
}

/** `sha512-<base64>` → hex, so the hash is comparable with everything else in the SBOM. */
export function integrityToHex(integrity = '') {
  const [alg, value] = String(integrity).split('-', 2);
  if (!value) return '';
  const map = { sha512: 'sha512', sha1: 'sha1', sha256: 'sha256' };
  if (!map[alg]) return '';
  try {
    return Buffer.from(value, 'base64').toString('hex');
  } catch {
    return '';
  }
}

/**
 * A committed SBOM has to be *reproducible*: two runs over the same tree must produce the
 * same bytes, or every regeneration is a diff nobody can review and the gate cannot tell a
 * real change from a timestamp. So the serial is derived from the component list, and the
 * timestamp is **omitted unless a release build asks for one** with `SOURCE_DATE_EPOCH`.
 *
 * Why not the lockfile's mtime, which was the first attempt: a `git clone` normalises it to
 * whole seconds and a different machine gives a different one, so `npm run sbom` produced a
 * timestamp-only diff on every fresh checkout. A clean-room build of this tree proved it —
 * same components, same digest, different bytes. CycloneDX makes `metadata.timestamp`
 * optional, and an SBOM whose bytes only depend on the tree is worth more than one that says
 * when it was typed.
 */
function stableUuid(seed) {
  const hex = createHash('sha256').update(seed).digest('hex');
  return `urn:uuid:${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export function buildBom({ pkg = {}, lock = {}, appVersion = '', buildLabel = '', timestamp } = {}) {
  const components = componentsFromLock(lock);
  const runtime = components.filter((c) => c.properties.some((p) => p.name === 'myclinic:depth' && p.value === 'runtime'));
  const bom = {
    bomFormat: 'CycloneDX',
    specVersion: '1.5',
    serialNumber: stableUuid(components.map((c) => `${c.name}@${c.version}`).join('\n') + (appVersion || '')),
    version: 1,
    metadata: {
      // Only when a build pins it. See the note above `stableUuid` for why this is not `now`.
      ...(timestamp ? { timestamp } : {}),
      tools: [{ vendor: 'myClinic', name: 'scripts/qa/sbom.mjs', version: appVersion || '1' }],
      component: {
        type: 'application',
        'bom-ref': `${pkg.name ?? 'myclinic'}@${appVersion || pkg.version || ''}`,
        name: pkg.name ?? 'myclinic',
        version: appVersion || pkg.version || '',
        ...(pkg.description ? { description: pkg.description } : {}),
        ...(pkg.license ? { licenses: [{ license: { id: pkg.license } }] } : {}),
      },
      properties: [
        { name: 'myclinic:build', value: buildLabel },
        { name: 'myclinic:lockfileVersion', value: String(lock.lockfileVersion ?? '') },
        { name: 'myclinic:components', value: String(components.length) },
        { name: 'myclinic:runtimeComponents', value: String(runtime.length) },
        { name: 'myclinic:directRuntime', value: String(Object.keys(pkg.dependencies ?? {}).length) },
        { name: 'myclinic:directDevelopment', value: String(Object.keys(pkg.devDependencies ?? {}).length) },
      ],
    },
    components,
  };
  // A stable digest of the component list: two builds from the same lockfile carry the same
  // fingerprint, and a changed one is visible in a diff without reading 220 entries.
  bom.metadata.properties.push({
    name: 'myclinic:treeDigest',
    value: createHash('sha256').update(components.map((c) => `${c.name}@${c.version}`).join('\n')).digest('hex'),
  });
  return bom;
}

const isMain = process.argv[1] && import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  const pkg = readJson('package.json');
  const lock = readJson('package-lock.json');
  let appVersion = pkg.version ?? '';
  try {
    const versionFile = readFileSync(join(root, 'src/lib/version.js'), 'utf8');
    appVersion = versionFile.match(/APP_VERSION\s*=\s*['"]([^'"]+)/)?.[1] ?? appVersion;
  } catch { /* a checkout without the version file still gets an SBOM */ }

  // Reproducible by default: no timestamp at all. A release build that wants one sets
  // SOURCE_DATE_EPOCH, and then the bytes are as reproducible as the epoch it chose.
  const epoch = Number(process.env.SOURCE_DATE_EPOCH);
  const timestamp = Number.isFinite(epoch) && epoch > 0 ? new Date(epoch * 1000).toISOString() : undefined;
  const bom = buildBom({ pkg, lock, appVersion, buildLabel: process.env.BUILD_LABEL ?? '', timestamp });
  const text = `${JSON.stringify(bom, null, 2)}\n`;

  if (process.argv.includes('--stdout')) {
    process.stdout.write(text);
  } else {
    const target = join(root, 'sbom.cdx.json');
    writeFileSync(target, text, 'utf8');
    const count = bom.components.length;
    const digest = bom.metadata.properties.find((p) => p.name === 'myclinic:treeDigest').value.slice(0, 12);
    console.log(`sbom: ${count} components · tree digest ${digest}… · written to sbom.cdx.json`);
  }
}
