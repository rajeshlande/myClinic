#!/usr/bin/env node
/**
 * Regenerate `docs/DEPENDENCIES.md` from the tree that ships (SEC-15).
 *
 * The file said *"Audited 2026-11-02 · app version 1.2.1 · 59 packages (9 direct)"* while the
 * truth was 219 packages and 16 direct — four dependencies were added and the inventory was
 * never touched. The fix is not "write it again", it is "stop writing it by hand": this
 * script reads `package.json` and `package-lock.json`, and `npm run check:contributing`
 * fails when the committed file disagrees with them.
 *
 *   npm run deps:report
 *
 * The "latest stable" column the old table carried is gone on purpose: it needs the npm
 * registry, so it was the one column that could silently rot. `npm outdated` answers it in
 * one command and cannot drift from a file.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const readJson = (rel) => JSON.parse(readFileSync(join(root, rel), 'utf8'));

export const REPORT_HEADING = '# Dependencies';

/** The facts the report asserts, so a checker can compare without parsing prose. */
export function dependencyFacts({ pkg = {}, lock = {}, appVersion = '' } = {}) {
  const packages = lock.packages ?? {};
  const installed = Object.entries(packages).filter(([path]) => path && !packages[path]?.link);
  const directRuntime = Object.keys(pkg.dependencies ?? {});
  const directDev = Object.keys(pkg.devDependencies ?? {});
  const licenceOf = (name) => {
    const entry = Object.entries(packages).find(([path, value]) => !path.endsWith('node_modules') && (value?.name === name || path === `node_modules/${name}`));
    return entry?.[1]?.license ?? '';
  };
  const versionOf = (name) => packages[`node_modules/${name}`]?.version ?? '';
  return {
    appVersion,
    lockfileVersion: String(lock.lockfileVersion ?? ''),
    total: installed.length,
    direct: directRuntime.length + directDev.length,
    transitive: installed.length - directRuntime.length - directDev.length,
    runtime: directRuntime.length,
    development: directDev.length,
    rows: [
      ...directRuntime.map((name) => ({ name, kind: 'runtime', range: pkg.dependencies[name], installed: versionOf(name), licence: licenceOf(name) })),
      ...directDev.map((name) => ({ name, kind: 'dev', range: pkg.devDependencies[name], installed: versionOf(name), licence: licenceOf(name) })),
    ].sort((a, b) => a.name.localeCompare(b.name)),
  };
}

const cell = (v) => String(v ?? '').replace(/\|/g, '\\|');

export function renderReport(facts) {
  const rows = facts.rows
    .map((r) => `| \`${cell(r.name)}\` | ${r.kind} | \`${cell(r.range)}\` | ${cell(r.installed || '—')} | ${cell(r.licence || 'see package')} |`)
    .join('\n');
  return `${REPORT_HEADING}

Complete inventory of every package in the locked tree.

**App version:** ${facts.appVersion} · **Lockfile:** v${facts.lockfileVersion} · **Installed tree:** ${facts.total} packages (${facts.direct} direct — ${facts.runtime} runtime, ${facts.development} development — and ${facts.transitive} transitive)

This file is **generated**. Do not edit it by hand:

\`\`\`bash
npm run deps:report     # rewrites this file from package.json + package-lock.json
npm run sbom            # writes sbom.cdx.json (CycloneDX 1.5, one component per package)
npm audit               # the vulnerability scan CI runs
npm outdated            # what is behind, which needs the registry and so is not in this file
\`\`\`

\`npm run check:contributing\` fails if the counts above disagree with the tree, so the
inventory cannot quietly go stale again.

## Upgrade policy

- **Direct dependencies** are upgraded in a dedicated commit, never mixed with a feature change.
- **Transitive packages** are never force-overridden. If npm resolves an older major than the registry latest, it is because a direct dependency declares that range; forcing a newer copy risks duplicate or broken runtime state.
- **Breaking majors** are validated against the full gate: \`npm test\`, \`npm run build\`, \`npm run check:pages\`, \`npm run test:security\`, and a browser pass over every route at 1440 / 390 px.
- **Security:** \`npm audit --audit-level=high\` runs on every push in CI.

## Direct dependencies

| Package | Kind | Range in package.json | Installed | License |
| --- | --- | --- | --- | --- |
${rows}

## The rest of the tree

The ${facts.transitive} transitive packages are not listed here, because a list of 200 rows is
read by nobody. They are in \`sbom.cdx.json\` — one CycloneDX component each, with the resolved
version, integrity hash and licence — which is the artefact to hand to an IT team or quote in
\`THIRD_PARTY_NOTICES.md\`.

## The notices that travel with the app

\`npm run notices\` writes \`public/THIRD-PARTY-NOTICES.txt\`: every package whose code can reach
a browser with its copyright notice and licence text verbatim, then the build-time ones by name.
Vite copies it into \`dist/\`, so it is served at \`/THIRD-PARTY-NOTICES.txt\` beside the app — which
is what MIT, BSD, Apache-2.0, the SIL Open Font License and the Remix Icon licence actually ask
of a distributed copy. \`npm run check:contributing\` fails if it drifts from the lockfile, and a
package whose licence text cannot be found fails the gate by name. The choice of **this
project's own** licence is a business decision, written up in \`docs/LICENSING.md\`.
`;
}

const isMain = process.argv[1] && import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  const pkg = readJson('package.json');
  const lock = readJson('package-lock.json');
  let appVersion = pkg.version ?? '';
  try {
    const v = readFileSync(join(root, 'src/lib/version.js'), 'utf8');
    appVersion = v.match(/APP_VERSION\s*=\s*['"]([^'"]+)/)?.[1] ?? appVersion;
  } catch { /* keep package.json's version */ }
  const facts = dependencyFacts({ pkg, lock, appVersion });
  writeFileSync(join(root, 'docs/DEPENDENCIES.md'), renderReport(facts), 'utf8');
  console.log(`deps:report: ${facts.total} packages (${facts.direct} direct, ${facts.transitive} transitive) · docs/DEPENDENCIES.md rewritten`);
}
