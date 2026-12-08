import { test } from 'node:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import {
  ALLOWED_DEPENDENCIES, SECRET_SCAN_SKIP, findSecrets, envFileTracked, isScannable,
  scannedFiles,
  destructiveSqlProblems,
  unbalancedListeners, unsafeHtml, namingProblems, parseFrontmatter, versionAgreement,
  languageBoundaryProblems, reservedUtilityProblems,
  runChecks, formatReport,
} from '../scripts/check-contributing.mjs';
import { shellOptions } from '../scripts/lib/platform.mjs';

/* --------------------------------------------------- §1 secrets at the boundary */

/*
 * Every credential-shaped string in this file is assembled from pieces at run
 * time. Written out whole, each one is a fetchable string in a public repository,
 * and a secret scanner — GitHub's, or anyone's — cannot tell a fixture from a
 * leak: it raises the same alert, notifies the provider, and teaches everyone to
 * ignore the next alert. So the shapes live here only once they have been joined,
 * and `SECRET_SCAN_SKIP` no longer excludes tests/ — if this discipline lapses,
 * `npm run check:contributing` fails before a scanner ever sees it.
 */
const fake = (...parts) => parts.join('');

test('a credential shape is found, and the line is named but never echoed', () => {
  const jwt = ['eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9', 'eyJyb2xlIjoiYW5vbiJ9', 'c2lnbmF0dXJlLWhlcmU'].join('.');
  const found = findSecrets('src/lib/x.js', `const key = '${jwt}';\nconst other = 1;\n`);
  assert.equal(found.length, 1);
  assert.equal(found[0].id, 'jwt');
  assert.equal(found[0].line, 1);
  assert.equal(found[0].file, 'src/lib/x.js');
  assert.ok(!JSON.stringify(found).includes(jwt), 'the report must not repeat the secret');
});

test('the shapes that matter are caught: private keys, tokens, service keys', () => {
  const cases = [
    [fake('-----BEGIN RSA', ' PRIVATE KEY-----'), 'private-key'],
    [fake('const k = "sb', '_secret_', 'abcdefghijklmnopqrst"'), 'supabase-secret'],
    [fake('AKIA', 'IOSFODNN7EXAMPLE'), 'aws'],
    [fake('ghp', '_aB3dE5gH7jK9mN1pQ2sT4vW6yZ8bC0dE1fG3'), 'github-token'],
    [fake('xoxb', '-1234567890abcdef'), 'slack'],
    [fake('AIza', 'SyA1234567890abcdefghijklmnopqrstuv'), 'google-api'],
  ];
  for (const [line, id] of cases) {
    assert.equal(findSecrets('f.js', line)[0]?.id, id, `${id} should be detected`);
  }
});

test('prose about secrets is not a secret', () => {
  // The words appear in this codebase as guards and documentation. Flagging them
  // would teach contributors to ignore the check.
  assert.deepEqual(findSecrets('src/lib/supabase.js', "! /service_role|sb_secret/i.test(key)"), []);
  assert.deepEqual(findSecrets('CONTRIBUTING.md', 'Never put a service_role key in a VITE_ variable.'), []);
  assert.deepEqual(findSecrets('a.js', 'const password = "hunter2";'), [], 'a generic password literal is a test fixture, not a credential shape');
});

test('tests are scanned like any other file, so fixtures cannot hide a shape', () => {
  // The GitHub alert that prompted this: a Google-key-shaped fixture in this very
  // file. `tests/` was exempt from our own scan, which is why it was green while
  // a scanner with no allowlist told the world otherwise.
  assert.ok(!SECRET_SCAN_SKIP.includes('tests/'), 'tests/ must not be exempt');
  assert.equal(isScannable('tests/contributing.test.mjs'), true);
  assert.deepEqual(findSecrets('tests/x.test.mjs', fake('AIza', 'SyA1234567890abcdefghijklmnopqrstuv')), [
    { file: 'tests/x.test.mjs', line: 1, id: 'google-api', label: 'Google API key' },
  ]);
});

test('the scan sees uncommitted work, and refuses to scan nothing at all', () => {
  // The gate used `git ls-files`, which lists committed files only — so on a branch whose
  // work is all uncommitted (the state a security review happens in) it scanned a fraction
  // of the tree and reported a pass. It also returned [] outside a git tree, which made
  // every file-based check below pass while reading zero files.
  const dir = mkdtempSync(join(tmpdir(), 'contrib-scan-'));
  try {
    execFileSync('git', ['init'], { cwd: dir, stdio: 'ignore' });
    writeFileSync(join(dir, '.gitignore'), 'dist/\n');
    writeFileSync(join(dir, 'committed.js'), 'const a = 1;\n');
    execFileSync('git', ['add', 'committed.js'], { cwd: dir, stdio: 'ignore' });
    writeFileSync(join(dir, 'untracked.js'), 'const b = 2;\n');
    mkdirSync(join(dir, 'dist'));
    writeFileSync(join(dir, 'dist', 'bundle.js'), 'const c = 3;\n');

    const files = scannedFiles({ cwd: dir });
    assert.ok(files.includes('committed.js'), 'tracked files are scanned');
    assert.ok(files.includes('untracked.js'), 'a file that is not `git add`ed yet is scanned too');
    assert.ok(!files.some((f) => f.startsWith('dist/')), 'ignored build output stays out');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  const bare = mkdtempSync(join(tmpdir(), 'contrib-nogit-'));
  try {
    writeFileSync(join(bare, 'a.js'), 'const a = 1;\n');
    assert.throws(() => scannedFiles({ cwd: bare }), /not a git work tree/,
      'an unenumerable tree must fail the gate, not pass it by scanning nothing');
  } finally {
    rmSync(bare, { recursive: true, force: true });
  }
});

test('prose about raw HTML is not raw HTML', () => {
  // src/lib/csp.mjs documents "no dangerouslySetInnerHTML" in a header comment; the scan
  // used to fail on the documentation rather than on the code.
  assert.equal(unsafeHtml('src/lib/csp.mjs', ' * no eval, no dangerouslySetInnerHTML\n'), null);
  assert.equal(unsafeHtml('src/a.js', '// never set .innerHTML = here\n'), null);
  assert.equal(unsafeHtml('src/a.js', 'el.innerHTML = html;\n'), 'src/a.js');
  assert.equal(unsafeHtml('src/a.jsx', 'return <div dangerouslySetInnerHTML={{ __html: x }} />;\n'), 'src/a.jsx');
  assert.equal(unsafeHtml('src/a.js', 'el.innerHTML = html; // justified\n'), 'src/a.js',
    'code with a trailing comment is still code');
});

test('a tracked .env is a failure; .env.example is not', () => {
  assert.deepEqual(envFileTracked(['src/a.js', '.env', '.env.local', '.env.example']), ['.env', '.env.local']);
  assert.deepEqual(envFileTracked(['a.js', '.env.example']), []);
});

test('raw HTML injection is refused', () => {
  assert.equal(unsafeHtml('src/a.jsx', '<div dangerouslySetInnerHTML={{ __html: x }} />'), 'src/a.jsx');
  assert.equal(unsafeHtml('src/a.jsx', 'el.innerHTML = html;'), 'src/a.jsx');
  assert.equal(unsafeHtml('src/a.jsx', '<div>{x}</div>'), null);
  assert.equal(unsafeHtml('src/a.css', 'innerHTML'), null, 'only source files are scanned');
});

/* ------------------------------------------------------ §2 resource management */

test('a listener without a cleanup is flagged, one with a cleanup is not', () => {
  const leaky = "window.addEventListener('online', check);";
  assert.deepEqual(unbalancedListeners('src/lib/x.js', leaky), { file: 'src/lib/x.js', added: 1, removed: 0 });

  const tidy = "window.addEventListener('online', check);\nreturn () => window.removeEventListener('online', check);";
  assert.equal(unbalancedListeners('src/lib/x.js', tidy), null);

  const timers = 'setInterval(tick, 1000);\nclearInterval(id);';
  assert.equal(unbalancedListeners('src/lib/x.js', timers), null, 'a cleared interval balances');

  assert.equal(unbalancedListeners('README.md', "addEventListener('x')"), null, 'only JavaScript is parsed');
});

test('the service worker effect is balanced — the regression this check exists for', async () => {
  const { readFileSync } = await import('node:fs');
  const source = readFileSync('src/lib/pwa.jsx', 'utf8');
  assert.equal(unbalancedListeners('src/lib/pwa.jsx', source), null);
});

/* ---------------------------------------------------------- §3 style conventions */

test('components and pages are PascalCase, and the shared kit is exempt', () => {
  assert.deepEqual(namingProblems(['src/pages/PrescriptionView.jsx', 'src/components/Branding.jsx']), []);
  assert.deepEqual(namingProblems(['src/components/ui.jsx']), [], 'the primitive kit is a deliberate exception');
  const problems = namingProblems(['src/components/consultationForm.jsx']);
  assert.equal(problems.length, 1);
  assert.match(problems[0].rule, /PascalCase/);
  assert.equal(namingProblems(['src/lib/RxLanguage.js']).length, 1, 'lib modules are lower-case');
});

test('a className never reuses a name the utility layer owns', () => {
  const read = (source) => () => source;
  const flag = (source) => reservedUtilityProblems(['src/pages/Thing.jsx'], read(source));

  assert.equal(flag('<Button className="block">Save</Button>').length, 1,
    '.block is Tailwind display:block — it un-centres a button');
  assert.equal(flag('<div className={`block ${tone}`} />').length, 1, 'template literals are read too');
  assert.equal(flag('<div className="card pad feature" />').length, 0, 'app classes are fine');
  assert.equal(flag('<button className="btn ghost btn-block" />').length, 0,
    'btn-block is the app\'s own name for width:100%');
  assert.equal(flag('<div className="grid two" />').length, 0,
    '.grid is declared by the app with the same meaning as the utility');
  assert.equal(reservedUtilityProblems(['src/components/base/input/input.jsx'], read('<div className="hidden" />')).length, 0,
    'vendored code may use the utility layer');
});

test('the real tree keeps its class names out of the utility layer', async () => {
  const { runChecks } = await import('../scripts/check-contributing.mjs');
  const outcome = runChecks({ only: ['style'] });
  const reserved = outcome.results.find((r) => r.id === 'utility-names');
  assert.equal(reserved.status, 'pass', reserved.detail);
});

test('TypeScript stops at the vendored boundary', () => {
  assert.deepEqual(languageBoundaryProblems([
    'src/components/select/select.tsx',
    'src/components/base/input/label.tsx',
    'src/components/foundations/icons/chevrons.tsx',
    'src/utils/cx.ts',
    'src/utils/directional-icon.ts',
    'supabase/functions/sync-clinic-license/index.ts',
    'src/pages/Patients.jsx',
    'src/components/uikit/BoardUiKit.jsx',
  ]), [], 'vendored, shared-util and Deno files are the whole allowlist');

  const page = languageBoundaryProblems(['src/pages/Patients.tsx']);
  assert.equal(page.length, 1);
  assert.match(page[0].rule, /app code is JavaScript/);

  assert.equal(languageBoundaryProblems(['src/components/InvoiceForm.ts']).length, 1,
    'a new component written in TypeScript is the drift this check exists for');
  assert.equal(languageBoundaryProblems(['src/lib/money.tsx']).length, 1,
    'src/utils is the exception, not "any folder called utils-ish"');
  assert.equal(languageBoundaryProblems(['src/utilsx/cx.ts']).length, 1,
    'the allowlist is a path prefix with its separator');
});

test('the two languages do not grow in the real tree', async () => {
  const { runChecks } = await import('../scripts/check-contributing.mjs');
  const outcome = runChecks({ only: ['style'] });
  const boundary = outcome.results.find((r) => r.id === 'language-boundary');
  assert.equal(boundary.status, 'pass', boundary.detail);
});

test('version, package and changelog agree — or the check says which one is out', () => {
  const ok = versionAgreement({
    pkg: { version: '1.18.0' },
    versionFile: "export const APP_VERSION = '1.18.0';\nexport const SCHEMA_VERSION = 16;",
    changelog: '# Changelog\n\n## [1.18.0] — 2026-11-06 · schema 16\n',
  });
  assert.deepEqual(ok, { fromPackage: '1.18.0', appVersion: '1.18.0', schemaVersion: 16, changelogHead: '1.18.0' });

  const drifted = versionAgreement({
    pkg: { version: '1.19.0' }, versionFile: "APP_VERSION = '1.18.0'", changelog: '## [1.18.0]',
  });
  assert.notEqual(drifted.fromPackage, drifted.appVersion);
});

test('frontmatter is read the way an agent reads it', () => {
  const meta = parseFrontmatter('---\nname: security-audit\ndescription: Audit a codebase.\n---\n\n# Body\n');
  assert.deepEqual(meta, { name: 'security-audit', description: 'Audit a codebase.' });
  assert.equal(parseFrontmatter('# no frontmatter'), null);
});

/* -------------------------------------------------- the vendored audit skill */

test('the vendored Cloudflare skill is present and loadable', async () => {
  const { readFileSync } = await import('node:fs');
  const skill = readFileSync('.claude/skills/security-audit/SKILL.md', 'utf8');
  const meta = parseFrontmatter(skill);
  assert.equal(meta.name, 'security-audit');
  assert.ok(meta.description.length > 100, 'the description is how the agent decides to load it');
  assert.match(readFileSync('.claude/skills/security-audit/VENDORED.md', 'utf8'), /Pinned commit \| `[0-9a-f]{40}`/);
});

/* ------------------------------------------------------------- the report itself */

test('this repository passes its own contributing checks', () => {
  const outcome = runChecks({});
  assert.equal(outcome.failures.length, 0, formatReport(outcome));
  assert.ok(outcome.results.length >= 20, 'every standard is represented by at least one check');
  const ids = outcome.results.map((r) => r.id);
  for (const required of ['secrets', 'env-files', 'deps-allowlist', 'listeners', 'naming', 'version', 'skill-present']) {
    assert.ok(ids.includes(required), `${required} is checked`);
  }
});

test('the report says what failed and exits non-zero on it', () => {
  const report = formatReport({
    results: [
      { id: 'a', status: 'pass', title: 'a passing rule', detail: 'fine' },
      { id: 'b', status: 'fail', title: 'a broken rule', detail: 'because' },
    ],
    failures: [{ id: 'b' }], warnings: [],
  });
  assert.match(report, /✓ a passing rule/);
  assert.match(report, /✗ a broken rule/);
  assert.match(report, /1 fail/);
  assert.match(report, /CI stops on these/);
});

test('the safe-list is the documented one', () => {
  assert.ok(ALLOWED_DEPENDENCIES.includes('react'));
  assert.ok(ALLOWED_DEPENDENCIES.includes('@supabase/supabase-js'));
  assert.ok(!ALLOWED_DEPENDENCIES.some((n) => /analytics|sentry|segment|mixpanel|gtag/i.test(n)),
    'no analytics or telemetry package may enter the list by accident');
});

/* ------------------------------------------- §6 the schema file operators paste
 * `supabase/schema.sql` is pasted whole into a SQL editor that warns about
 * "destructive operations" and UPDATE-without-WHERE. The warnings are keyword
 * heuristics this file trips on purpose; the rule below bans the shapes that
 * would actually destroy a clinic's records.
 */

test('the idempotent drop-and-recreate idiom is not flagged', () => {
  const sql = [
    'drop trigger if exists clinics_touch on public.clinics;',
    'drop policy if exists clinics_read on public.clinics;',
    'alter table public.clinics drop constraint if exists clinics_follow_up_days_check;',
    'drop index if exists public.medicines_brand_trgm;',
    'drop function if exists public.public_book(text, uuid);',
  ].join('\n');
  assert.deepEqual(destructiveSqlProblems(sql), [], 'these are how a re-run stays safe');
});

test('deleting data is a failure, wherever it appears', () => {
  assert.equal(destructiveSqlProblems('delete from public.patients;')[0].id, 'delete');
  assert.equal(destructiveSqlProblems('  DELETE FROM public.invoices WHERE 1=1;')[0].id, 'delete');
  assert.equal(destructiveSqlProblems('truncate public.consultations;')[0].id, 'truncate');
  assert.equal(destructiveSqlProblems('drop table public.patients;')[0].id, 'drop-object');
  assert.equal(destructiveSqlProblems('alter table public.clinics drop column notes;')[0].id, 'drop-object');
  assert.equal(destructiveSqlProblems('drop schema public cascade;')[0].id, 'drop-object');
});

test('an UPDATE that touches every row must say why on the line above', () => {
  const bare = destructiveSqlProblems('update public.clinics set follow_up_days = 15;');
  assert.equal(bare.length, 1);
  assert.equal(bare[0].id, 'update-all-rows');

  const explained = destructiveSqlProblems([
    '-- unconditional-update: clamp every clinic into the new range before the CHECK',
    'update public.clinics set follow_up_days = least(45, greatest(3, follow_up_days));',
  ].join('\n'));
  assert.deepEqual(explained, []);

  const scoped = destructiveSqlProblems([
    'update public.clinics',
    '   set slug = $1',
    ' where id = $2;',
  ].join('\n'));
  assert.deepEqual(scoped, [], 'a WHERE on the next line still counts');
});

test('the real schema file passes its own rule', () => {
  const sql = readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8');
  assert.deepEqual(destructiveSqlProblems(sql), []);
});

/* ------------------------------------------------ §7 running on the machine we ship to
 * npm, npx and deno are `.cmd` shims on Windows, and Node refuses to execFile a
 * `.cmd`. The first version of `npm run deploy:function` therefore died with
 * ENOENT before the type-checker started, and reported "the function does not
 * type-check" — a false accusation about code that had never been read.
 */

test('a shell is used on Windows only, where the commands are .cmd shims', () => {
  assert.deepEqual(shellOptions('win32'), { shell: true });
  assert.deepEqual(shellOptions('linux'), { shell: false });
  assert.deepEqual(shellOptions('darwin'), { shell: false });
});
