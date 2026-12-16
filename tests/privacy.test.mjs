import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';

import { unpinnedActions } from '../scripts/check-contributing.mjs';
import { buildBom, componentsFromLock, integrityToHex } from '../scripts/qa/sbom.mjs';
import { dependencyFacts, renderReport } from '../scripts/qa/deps-report.mjs';
import { SCHEMA_VERSION } from '../src/lib/version.js';

/**
 * SEC-12, 13, 14, 15 and 16 — the paperwork and the supply chain.
 *
 * Three of these are "did we write the thing down", which is exactly what a test can check:
 * a runbook that is not in the repository is not a runbook. The fourth and fifth are
 * mechanical (SHA pins, an SBOM that matches the tree) and are checked against the real
 * files, not against a description of them.
 */
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const root = (p) => new URL(p, import.meta.url);

const schema = read('../supabase/schema.sql');
const dpdp = read('../docs/DPDP.md');
const privacy = read('../src/pages/Privacy.jsx');
const booking = read('../src/pages/PublicBooking.jsx');
const app = read('../src/App.jsx');
const form = read('../src/components/PatientForm.jsx');
const chart = read('../src/pages/PatientDetail.jsx');

test('the notice is a page a patient can reach without an account', () => {
  // A chunk since 1.90.0 (the public marketing page should not download the workspace), still a public route.
  assert.match(app, /<Route path="\/privacy" element=\{<Page[^>]*><Privacy \/><\/Page>\} \/>/);
  assert.match(app, /const Privacy = lazy\(\(\) => import\('\.\/pages\/Privacy\.jsx'\)\)/);
  // public: it sits outside the /app tree, which is behind DataGate
  const beforeAppRoute = app.slice(0, app.indexOf('<Route path="/app"'));
  assert.ok(beforeAppRoute.includes('path="/privacy"'), 'the notice must not be behind sign-in');
  // and it renders with no store, session or network
  assert.doesNotMatch(privacy, /useStore|useAuth|supabase/);
});

test('the booking form links the notice next to the button that collects the data', () => {
  const nearSubmit = booking.slice(booking.indexOf('Confirm appointment'));
  assert.match(nearSubmit, /<Link to="\/privacy">what is collected and why<\/Link>/);
  // the old one-liner promised a contact and said nothing about health data
  assert.match(nearSubmit, /the reason you typed are kept with your record/);
});

test('the notice states purposes, retention, rights and who else sees the record', () => {
  for (const phrase of [
    'data fiduciary', 'No advertising, no sale of data',
    'three years', 'turns <strong>21</strong>', '12 hours',
    '30 days', 'Data Protection Board of India',
    'Supabase', 'licence check', 'under 18',
  ]) {
    assert.ok(privacy.includes(phrase), `the notice never says: ${phrase}`);
  }
  // it names the clinic as the fiduciary rather than the software
  assert.match(privacy, /The <strong>clinic<\/strong> is the data fiduciary/);
});

test('a child’s record can name the adult who consented, and the chart shows it', () => {
  assert.match(form, /guardian_name: ''/);
  assert.match(form, /guardian_name: \(draft\.guardian_name \?\? ''\)\.trim\(\)/);
  assert.match(form, /label="Parent or guardian"/);
  assert.match(form, /label="Guardian phone"/);
  assert.match(form, /label="Relationship"/);
  assert.match(chart, /Guardian: <strong>\{patient\.guardian_name\}<\/strong>/);
});

test('schema 28 stores those fields and refuses an absurd one', () => {
  // "28 or later": the columns are the thing being asserted, and pinning the current level here
  // made every later migration look like a regression in schema 28.
  assert.ok(SCHEMA_VERSION >= 28, `guardian columns exist from schema 28 (this build is ${SCHEMA_VERSION})`);
  for (const column of ['guardian_name', 'guardian_phone', 'guardian_relation']) {
    assert.match(schema, new RegExp(`alter table public\\.patients add column if not exists ${column}`));
  }
  assert.match(schema, /char_length\(guardian_name\) <= 120/);
  assert.match(schema, /Records consent; does not prove it/);
});

test('the schema registry is closed to seats but the version is still readable', () => {
  // SEC-13. A revoke alone would be undone by the next permissive policy, so both go.
  const section = schema.slice(schema.indexOf('§28 ·'), schema.indexOf('update public.app_meta set schema_version = 28'));
  assert.match(section, /revoke all on public\.app_meta, public\.schema_migrations from anon, authenticated/);
  assert.match(section, /drop policy if exists app_meta_read on public\.app_meta/);
  assert.match(section, /drop policy if exists schema_migrations_read on public\.schema_migrations/);
  // the reader the app actually uses is a definer function, and it is definer from line one:
  // §0 re-runs on every application of this file and would otherwise undo §28.
  assert.match(schema, /create or replace function public\.app_schema_version\(\)\nreturns integer language sql stable security definer set search_path = public/);
  assert.match(section, /grant execute on function public\.app_schema_version\(\) to authenticated, anon/);
  assert.match(section, /revoke all on function public\.app_migrations\(\) from public, anon, authenticated/);
  // and no policy anywhere still opens the tables
  assert.doesNotMatch(schema, /create policy app_meta_read/);
  assert.doesNotMatch(schema, /create policy schema_migrations_read/);
});

test('the retention schedule and the breach runbook are written down', () => {
  for (const heading of ['## 5. Retention schedule', '## 6. Rights, and how each one is actually served', '## 7. Breach runbook', '## 8. Sub-processors and agreements']) {
    assert.ok(dpdp.includes(heading), `docs/DPDP.md is missing ${heading}`);
  }
  assert.match(dpdp, /Within 1 hour — contain/);
  assert.match(dpdp, /Within 72 hours — notify/);
  assert.match(dpdp, /Data Protection Board/);
  // the honest part: consent is recorded, not verified
  assert.match(dpdp, /Records consent; does not prove it/);
  assert.match(dpdp, /There is no self-service request log/);
  // The transfer section used to describe a digest of the owner's address going to a second project from the
  // browser. Since 1.60.0 there is no such transfer, and the file has to say *that* rather than keep disclosing a
  // path that no longer exists — a stale disclosure is the one kind of privacy copy that is worse than none.
  assert.match(dpdp, /the browser sends nothing about the owner or the device/i);
  assert.match(dpdp, /no owner address from the browser/);
  assert.match(dpdp, /CENTRAL-EMAIL-HASH\.md/, 'the retired path stays readable as history');
  assert.doesNotMatch(dpdp, /posts a \*\*digest of the owner's email address\*\*/);
});

test('the speed measurement cannot identify anybody, and it is not transmitted', async () => {
  // Phase 8, and the plan's own revert criterion: if the payload cannot be shown to be free of identifying
  // data, ship the local-only variant and say so. This is that "shown" — the record is built by one
  // constructor from an allowlist, the route is a declared pattern rather than a path, and the module has
  // no way to send anything. `tests/vitals.test.mjs` exercises the behaviour; this file asserts the shape a
  // privacy review asks about, next to the rest of the paperwork.
  const { ALLOWED_KEYS, makeRecord, exportPayload, routePattern, ROUTE_PATTERNS } = await import('../src/lib/vitals.mjs');
  const record = makeRecord({
    href: '#/app/patients/8f14e45f-ceea-467a-9f3f-6a1b0f4e2a11',
    day: '2026-12-19', app: '1.92.1', width: 390, touch: true, lcp: 1234, inp: 88, cls: 0.04,
  });
  // a closed key set — a version, a day, a route pattern, the app version, a device class, three numbers
  assert.deepEqual(Object.keys(record).sort(), [...ALLOWED_KEYS].sort());
  const serialised = JSON.stringify(exportPayload([record], '1.92.1'));
  assert.doesNotMatch(serialised, /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i, 'a uuid');
  assert.doesNotMatch(serialised, /\b[6-9]\d{9}\b/, 'a phone number');
  assert.doesNotMatch(serialised, /@/, 'an email address');
  // the route is one of the declarations, so a path with an id in it can never be stored
  assert.ok(ROUTE_PATTERNS.includes(routePattern('#/app/patients/8f14e45f-ceea-467a-9f3f-6a1b0f4e2a11')));
  assert.equal(routePattern('#/app/patients/8f14e45f-ceea-467a-9f3f-6a1b0f4e2a11'), '/app/patients/:id');
  // and the notice a patient reads names it, so the sentence and the behaviour are one sentence
  assert.match(privacy, /measures its own speed/i);
  assert.match(privacy, /nobody receives it/i);
});

test('every CI action is pinned to a commit, and the rule is enforced by a gate', () => {
  for (const file of ['ci.yml', 'pages.yml']) {
    const text = read(`../.github/workflows/${file}`);
    assert.deepEqual(unpinnedActions(text), [], `${file} has an unpinned action`);
  }
  // the helper catches the two shapes that were actually in the tree
  assert.equal(unpinnedActions('      - uses: actions/checkout@v4\n').length, 1, 'a major tag is not a pin');
  assert.equal(unpinnedActions('      - uses: denoland/setup-deno@v2\n').length, 1, 'a branch is not a pin');
  assert.equal(unpinnedActions('      - uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262\n')[0].why, 'pinned but no `# vX` version comment');
  assert.equal(unpinnedActions('      - uses: ./local-action\n').length, 0, 'a local action needs no pin');
  assert.equal(unpinnedActions('      - uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262 # v4\n').length, 0);
});

test('the SBOM covers the tree that ships, not a snapshot of it', () => {
  const lock = JSON.parse(read('../package-lock.json'));
  const components = componentsFromLock(lock);
  const installed = Object.entries(lock.packages ?? {}).filter(([path, v]) => path && !v.link).length;
  assert.equal(components.length, installed, 'one component per installed package');
  assert.ok(existsSync(root('../sbom.cdx.json')), 'the SBOM is committed');
  const bom = JSON.parse(read('../sbom.cdx.json'));
  assert.equal(bom.bomFormat, 'CycloneDX');
  assert.equal(bom.specVersion, '1.5');
  const digest = bom.components.map((c) => `${c.name}@${c.version}`).join('\n');
  const claimed = bom.metadata.properties.find((p) => p.name === 'myclinic:treeDigest').value;
  assert.equal(createHash('sha256').update(digest).digest('hex'), claimed, 'the committed digest matches its own list');
  // every component names a version, and a licence where npm recorded one
  assert.ok(bom.components.every((c) => c.name && c.version));
  assert.ok(bom.components.filter((c) => c.licenses).length > bom.components.length * 0.9);
  // hashes are hex, as the spec expects, not the base64 npm writes into the lockfile
  const withHash = bom.components.find((c) => c.hashes?.[0]?.content);
  assert.match(withHash.hashes[0].content, /^[0-9a-f]{32,}$/);
  assert.equal(integrityToHex('sha512-AAAA'), Buffer.from('AAAA', 'base64').toString('hex'));
});

test('the SBOM is reproducible from the tree, not from the clock', () => {
  const pkg = JSON.parse(read('../package.json'));
  const lock = JSON.parse(read('../package-lock.json'));
  const serialise = (bom) => `${JSON.stringify(bom, null, 2)}\n`;

  const a = serialise(buildBom({ pkg, lock, appVersion: pkg.version }));
  const b = serialise(buildBom({ pkg, lock, appVersion: pkg.version }));
  assert.equal(a, b, 'two runs over the same tree must produce the same bytes');
  // A wall-clock timestamp made the file differ on every fresh checkout (the lockfile mtime a
  // `git clone` normalises), so it is opt-in: a release build pins one with SOURCE_DATE_EPOCH.
  assert.doesNotMatch(a, /"timestamp"/, 'no clock in the committed bytes');
  const pinned = buildBom({ pkg, lock, appVersion: pkg.version, timestamp: '2026-12-02T00:00:00.000Z' });
  assert.equal(pinned.metadata.timestamp, '2026-12-02T00:00:00.000Z', 'a pinned epoch is honoured');
  // And the committed file is what this tree produces — the same drift rule as the notices.
  assert.equal(read('../sbom.cdx.json'), a, 'the committed SBOM has drifted — run `npm run sbom`');
});

test('the dependency report is generated from the tree and says so', () => {
  const pkg = JSON.parse(read('../package.json'));
  const lock = JSON.parse(read('../package-lock.json'));
  const facts = dependencyFacts({ pkg, lock, appVersion: pkg.version });
  assert.equal(facts.direct, Object.keys(pkg.dependencies).length + Object.keys(pkg.devDependencies).length);
  assert.ok(facts.total > facts.direct);
  const rendered = renderReport(facts);
  assert.match(rendered, /This file is \*\*generated\*\*/, 'the page must say it is not hand-written');
  assert.match(rendered, /sbom\.cdx\.json/);
  // the committed file is the one this tree would produce, row for row
  const committed = read('../docs/DEPENDENCIES.md');
  const rows = (text) => [...text.matchAll(/^\| `([^`]+)` \| (runtime|dev) \|/gm)].map((m) => m[1]).sort();
  assert.deepEqual(rows(committed), rows(rendered));
  assert.ok(committed.includes(`Installed tree:** ${facts.total} packages`), 'the counts on the page are the tree’s');
  assert.equal(pkg.scripts.sbom, 'node scripts/qa/sbom.mjs');
  assert.equal(pkg.scripts['deps:report'], 'node scripts/qa/deps-report.mjs');
});
