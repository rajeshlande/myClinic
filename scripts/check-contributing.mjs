#!/usr/bin/env node
/**
 * Enforces CONTRIBUTING.md — the parts of it a machine can check.
 *
 * The guidelines are prose; prose drifts. This script is the sentence that cannot:
 * it scans the tracked tree, the dependency list, the test layout and the vendored
 * audit skill, and fails the build on the rules that are not negotiable.
 *
 *   node scripts/check-contributing.mjs            # offline, fast (CI default)
 *   node scripts/check-contributing.mjs --online   # adds npm audit
 *   node scripts/check-contributing.mjs --strict   # warnings fail too
 *   node scripts/check-contributing.mjs --json     # machine-readable
 *   node scripts/check-contributing.mjs --only secrets,deps
 *
 * Exit code is 1 when any check fails (or, with --strict, warns).
 */
import { execFileSync } from 'node:child_process';
import { shellOptions } from './lib/platform.mjs';
// No top-level `await` is allowed in this file (see the note in tests/), so the notices
// generator is imported statically rather than dynamically inside the check.
import { currentNotices, NOTICES_PATH } from './qa/notices.mjs';
import { readFileSync, existsSync, statSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { extname } from 'node:path';

/* ------------------------------------------------------------------ vocabulary */

/**
 * Dependency safe-list (CONTRIBUTING §1). A new runtime dependency has to be a
 * deliberate edit to this list *and* a row in THIRD_PARTY_NOTICES.md, which is the
 * point: the review happens here, not after the install.
 */
export const ALLOWED_DEPENDENCIES = [
  '@fontsource-variable/inter',
  '@fontsource-variable/manrope',
  '@supabase/supabase-js',
  'lucide-react',
  'qrcode-generator',
  // Phase 8 (1.92.1): the three Core Web Vitals, measured on the device and transmitted nowhere.
  // Apache-2.0, no transitive dependencies, imported in an idle callback so it is not on the boot path.
  'web-vitals',
  'react',
  'react-dom',
  'react-router',
  // BoardUI spike (branch spike/boardui-tokens): the design system's runtime and
  // its class merge helper. See THIRD_PARTY_NOTICES.md.
  '@remixicon/react',
  'react-aria-components',
  'tailwind-merge',
];

// javascript-obfuscator is pinned to 5.2.1 rather than the latest release: from
// 5.3.0 it depends on @vercel/blob, which pulls a zod version with an open
// high-severity advisory — and `npm audit --audit-level=high` in ci.yml counts
// dev dependencies, so "latest" would have made every build red for a reason
// that has nothing to do with this app.
export const ALLOWED_DEV_DEPENDENCIES = [
  '@vitejs/plugin-react',
  'javascript-obfuscator',
  'vite',
  // BoardUI spike: Tailwind v4 compiler and its Vite plugin.
  '@tailwindcss/vite',
  'tailwindcss',
];

/** Files we never scan for secrets, and why. */
export const SECRET_SCAN_SKIP = [
  'package-lock.json',          // integrity hashes, not credentials
  'src/lib/demo-data.js',       // fictional patients and a demo clinic
  'supabase/schema-tests.sql',  // fixture UUIDs
  '.claude/skills/security-audit/', // vendored upstream, MIT, no credentials
];

// `tests/` used to be on that list, "fixtures use obvious dummy values". They did
// not: seven credential-shaped literals sat in tests/contributing.test.mjs, and
// GitHub's secret scanning raised a publicly-leaked-secret alert on one of them
// because it cannot tell a fixture from a leak. A scanner has no skip list, so
// neither do we — test fixtures are assembled from fragments instead, and this
// check fails if that discipline lapses.

/**
 * Secret shapes worth failing a build over. Each is anchored to something a real
 * credential looks like — a generic "password = ..." rule finds only test fixtures
 * and teaches contributors to ignore the check.
 */
export const SECRET_PATTERNS = [
  { id: 'private-key', label: 'private key block', re: /-----BEGIN (?:RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----/ },
  { id: 'supabase-secret', label: 'Supabase secret key', re: /\bsb_secret_[A-Za-z0-9_-]{16,}/ },
  { id: 'supabase-service-role', label: 'service_role key in source', re: /service_role["'\s:=]+eyJ[A-Za-z0-9_-]{10,}/i },
  { id: 'jwt', label: 'JSON Web Token', re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/ },
  { id: 'aws', label: 'AWS access key id', re: /\bAKIA[0-9A-Z]{16}\b/ },
  { id: 'github-token', label: 'GitHub token', re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36}\b|\bgithub_pat_[A-Za-z0-9_]{22,}/ },
  { id: 'openai', label: 'API key with a sk- prefix', re: /\bsk-[A-Za-z0-9]{20,}\b/ },
  { id: 'slack', label: 'Slack token', re: /\bxox[abprs]-[A-Za-z0-9-]{10,}/ },
  { id: 'google-api', label: 'Google API key', re: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { id: 'cloudflare-token', label: 'Cloudflare API token', re: /\b(?:CLOUDFLARE|CF)_API_TOKEN\s*[:=]\s*["'][A-Za-z0-9_-]{30,}["']/ },
];

/** Source extensions we read. Binaries, images and the lockfile are not text. */
export const TEXT_EXTENSIONS = new Set([
  '.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx', '.json', '.sql', '.md',
  '.css', '.html', '.yml', '.yaml', '.toml', '.sh', '.example', '',
]);

/* --------------------------------------------------------------------- scanning */

/**
 * Every file git would commit: tracked, plus untracked-but-not-ignored.
 *
 * Untracked is included on purpose. `git ls-files` alone sees only committed work, so a
 * credential sitting in a file that has not been `git add`ed yet — which is exactly the
 * window a security review happens in — would scan as zero hits. Ignored paths stay out,
 * so `node_modules/`, `dist/` and a local `.env` are still never read.
 *
 * Throws when the directory is not a git work tree, rather than returning nothing: an
 * empty file list makes every scan below pass by scanning zero files, which is a green
 * tick for having looked at nothing. A tarball export must `git init && git add -A` first.
 */
export function scannedFiles({ cwd = process.cwd() } = {}) {
  let out;
  try {
    out = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
      { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch {
    throw new Error('not a git work tree — run `git init && git add -A` before the scan '
      + '(scanning nothing must not read as scanning everything)');
  }
  return out.split('\0').filter(Boolean);
}

/** @deprecated kept for importers of the old name; same behaviour as `scannedFiles`. */
export const trackedFiles = scannedFiles;

export function isScannable(file) {
  if (SECRET_SCAN_SKIP.some((skip) => file === skip || file.startsWith(skip))) return false;
  if (file.split('/').some((part) => part === 'node_modules' || part === 'dist')) return false;
  const ext = extname(file);
  return TEXT_EXTENSIONS.has(ext);
}

/**
 * Find credentials in one file's text. Returns the pattern ids that matched, each
 * with the line number — never the matched text: a secret in a CI log is a second
 * leak, and the person who needs it already has the file.
 */
export function findSecrets(file, text) {
  const hits = [];
  const lines = text.split('\n');
  for (const { id, label, re } of SECRET_PATTERNS) {
    lines.forEach((line, i) => {
      if (re.test(line)) hits.push({ file, line: i + 1, id, label });
    });
  }
  return hits;
}

/**
 * `supabase/schema.sql` is pasted whole into the Supabase SQL editor by real
 * operators, and the editor warns before it runs: "destructive operations" and
 * "UPDATE without a WHERE clause". Both warnings are keyword heuristics, and this
 * file trips them by design — it re-creates 51 policies, 16 triggers and 20
 * constraints with `drop … if exists`, which is how a re-run stays idempotent.
 *
 * The warnings are still worth taking seriously, because a genuine `delete from`
 * or `drop table` in this file would wipe a clinic's patients the first time
 * somebody pasted it. So the shapes that *would* destroy data are banned here,
 * and any `update` without a `where` must say why on the line above:
 *
 *     -- unconditional-update: <what it touches, and why every row is intended>
 *
 * docs/SCHEMA-APPLY-SAFETY.md explains what the editor's two warnings mean and
 * what the file does and does not do.
 */
export const DESTRUCTIVE_SQL = [
  { id: 'delete', re: /\bdelete\s+from\b/i, label: 'DELETE' },
  { id: 'truncate', re: /\btruncate\b/i, label: 'TRUNCATE' },
  { id: 'drop-object', re: /\bdrop\s+(?:table|schema|database|type|column)\b/i, label: 'DROP of a table, schema, type or column' },
];


/**
 * SEC-14: a workflow may only run an action pinned to a commit SHA.
 *
 * A tag is mutable — `actions/checkout@v4` is whatever `v4` points at today — and
 * `denoland/setup-deno@v2` is not even a tag: `v2` is a *branch* in that repository, so it
 * was tracking whatever was pushed to a branch. A commit SHA cannot move under the build.
 * The trailing `# vX` comment is required, because a bare SHA is unauditable.
 */
export function unpinnedActions(workflowText = '') {
  const problems = [];
  const lines = String(workflowText).split('\n');
  lines.forEach((line, i) => {
    const match = /^\s*(?:-\s*)?uses:\s*(\S+)/.exec(line);
    if (!match) return;
    const ref = match[1];
    if (ref.startsWith('./') || ref.startsWith('docker://')) return;   // local action
    const spec = ref.split('@')[1] ?? '';
    if (!/^[0-9a-f]{40}$/.test(spec)) problems.push({ line: i + 1, ref, why: 'not a 40-character commit SHA' });
    else if (!/#\s*v?\d/.test(line)) problems.push({ line: i + 1, ref, why: 'pinned but no `# vX` version comment' });
  });
  return problems;
}

/** Statements that would destroy data, and `update`s that touch every row unasked. */
export function destructiveSqlProblems(text = '') {
  const problems = [];
  const lines = String(text).split('\n');

  lines.forEach((line, i) => {
    for (const { id, label, re } of DESTRUCTIVE_SQL) {
      if (re.test(line)) problems.push({ line: i + 1, id, why: label });
    }
  });

  lines.forEach((line, i) => {
    if (!/^\s*update\s/i.test(line)) return;
    let j = i;
    let statement = '';
    while (j < lines.length) {
      statement += `${lines[j]}\n`;
      if (lines[j].includes(';')) break;
      j += 1;
    }
    if (/\bwhere\b/i.test(statement)) return;
    const context = lines.slice(Math.max(0, i - 4), i).join('\n');
    if (/--\s*unconditional-update:\s*\S/.test(context)) return;
    problems.push({ line: i + 1, id: 'update-all-rows', why: 'UPDATE with no WHERE and no `-- unconditional-update:` reason' });
  });

  return problems;
}

/** A tracked file that should have been in .gitignore. */
export function envFileTracked(files) {
  return files.filter((f) => /(^|\/)\.env($|\.)/.test(f) && !f.endsWith('.env.example'));
}

/**
 * Listeners and timers left running (CONTRIBUTING §2, Resource management).
 * Counting per file is crude but it catches the common leak: an effect that adds a
 * listener and forgets the cleanup, which is exactly what the guidelines name.
 */
export function unbalancedListeners(file, text) {
  if (!/\.(jsx?|mjs)$/.test(file) || /node_modules|\/dist\//.test(file)) return null;
  const count = (re) => (text.match(re) ?? []).length;
  const added = count(/addEventListener\s*\(/g) + count(/setInterval\s*\(/g);
  const removed = count(/removeEventListener\s*\(/g) + count(/clearInterval\s*\(/g);
  if (added === 0 || removed >= added) return null;
  return { file, added, removed };
}

/** Raw HTML injection is an XSS boundary; React escapes for us unless we opt out. */
export function unsafeHtml(file, text) {
  if (!/\.(jsx?|tsx?|mjs)$/.test(file)) return null;
  const pattern = /dangerouslySetInnerHTML|\.innerHTML\s*=|outerHTML\s*=|insertAdjacentHTML/;
  // Comment-only lines are dropped before matching. A comment cannot execute, so
  // `// we never use dangerouslySetInnerHTML` is documentation of the rule, not a
  // violation of it — flagging the prose taught nothing and hid the real reason a
  // file was failing. Code on the same physical line is still matched.
  const code = text
    .split('\n')
    .filter((line) => !/^\s*(?:\/\/|\/?\*|<!--)/.test(line))
    .join('\n');
  return pattern.test(code) ? file : null;
}

/** Files that are deliberately not named after one component. */
export const NAMING_EXEMPT = ['src/components/ui.jsx'];

/** Vendored component source keeps its upstream file names and layout, so
 * `boardui add` stays diffable against the published tree. App code in
 * src/components and src/pages still has to follow the conventions. */
export const VENDOR_DIRS = [
  'src/components/base/',
  // vendored with `boardui add`: BoardUI ships its own file naming, and renaming
  // these would make every future `boardui add` diff a rename instead of an add
  'src/components/foundations/',
  'src/components/select/',
  'src/components/textarea/',
];

/**
 * One visible icon set.
 *
 * lucide-react draws every icon in the app's own screens. BoardUI's components
 * carry @remixicon glyphs internally (the info mark on a label, directional
 * chevrons); those are allowed to stay inside the vendored files, and app code is
 * not allowed to import them — otherwise a migrated screen quietly grows a second
 * icon family, which is the drift the BoardUI plan (docs/BOARDUI-EVALUATION-AND-PLAN.md
 * §6) asked to settle before Phase 3.
 */
export const ICON_OWNER = 'lucide-react';
export const REMIXICON_ALLOWED = ['src/components/base/', 'src/components/foundations/', 'src/utils/'];

export function iconSetProblems(files, read) {
  const problems = [];
  for (const file of files) {
    if (!/\.(mjs|js|jsx|ts|tsx)$/.test(file)) continue;
    if (!/^src\//.test(file)) continue;
    if (REMIXICON_ALLOWED.some((dir) => file.startsWith(dir))) continue;
    if (/from\s+['"]@remixicon\/react['"]/.test(read(file))) {
      problems.push({ file, rule: `app icons come from ${ICON_OWNER}` });
    }
  }
  return problems;
}

/**
 * Class names the vendored utility layer already owns.
 *
 * Tailwind ships `.block { display: block }`. The app had `.btn.block` and 19 buttons
 * written `className="block"`, so the utility won the cascade and those buttons
 * stopped being `inline-flex`: the icon un-centred from its label, and the Dashboard's
 * four quick actions measured 43.5px beside 30px siblings — invisible in a screenshot,
 * obvious on the screen. `.grid` and `.truncate` are deliberately absent: the app
 * declares both itself with the same meaning, so sharing the name changes nothing.
 */
export const RESERVED_UTILITY = [
  'block', 'inline', 'inline-block', 'flex', 'inline-flex', 'hidden', 'contents',
  'absolute', 'fixed', 'relative', 'sticky',
];

export function reservedUtilityProblems(files, read) {
  const problems = [];
  for (const file of files) {
    if (!/\.jsx$/.test(file) || !/^src\/(pages|components)\//.test(file)) continue;
    if (VENDOR_DIRS.some((dir) => file.startsWith(dir))) continue;
    const source = read(file);
    for (const match of source.matchAll(/className=(?:"([^"]*)"|\{`([^`]*)`\})/g)) {
      const tokens = (match[1] ?? match[2] ?? '').split(/[\s`${}?:]/).filter(Boolean);
      const hit = tokens.find((token) => RESERVED_UTILITY.includes(token));
      if (hit) problems.push({ file, rule: `className="${hit}" belongs to the utility layer — use the component's own prop or a namespaced class` });
    }
  }
  return problems;
}

/**
 * The language boundary, decided in docs/BOARDUI-EVALUATION-AND-PLAN.md §8.
 *
 * BoardUI ships TypeScript and this app is JavaScript. Rather than migrate the app
 * (381 files, no payout on a spike) or pretend the vendor files are JS, the rule is:
 * TypeScript lives exactly where it was vendored or mandated, and nowhere else.
 * Vite already compiles both; this check exists so the boundary does not drift file
 * by file, which is how a JavaScript codebase ends up half-typed and unreviewable.
 *
 *   vendored BoardUI components   `boardui add` writes .tsx; renaming would turn
 *                                every future add into a rename diff
 *   src/utils/                   three vendored helpers the above components import
 *   supabase/functions/          Deno edge functions, which must be .ts to deploy
 */
export const TS_ALLOWED = ['src/utils/', 'supabase/functions/'];

export function languageBoundaryProblems(files) {
  const allowed = [...VENDOR_DIRS, ...TS_ALLOWED];
  return files
    .filter((file) => /\.(ts|tsx)$/.test(file))
    .filter((file) => !allowed.some((dir) => file.startsWith(dir)))
    .map((file) => ({ file, rule: 'app code is JavaScript: .ts/.tsx only in vendored components, src/utils and Deno functions' }));
}

/** Component and page files are PascalCase; library modules are not. */
export function namingProblems(files) {
  const problems = [];
  for (const file of files) {
    if (!/^src\/(components|pages)\//.test(file)) continue;
    if (NAMING_EXEMPT.includes(file)) continue;
    if (VENDOR_DIRS.some((dir) => file.startsWith(dir))) continue;
    const base = file.split('/').pop();
    if (!/^[A-Z][A-Za-z0-9]*\.jsx$/.test(base)) problems.push({ file, rule: 'PascalCase.jsx in src/components and src/pages' });
  }
  for (const file of files) {
    if (!/^src\/lib\//.test(file)) continue;
    const base = file.split('/').pop();
    if (/[A-Z]/.test(base)) problems.push({ file, rule: 'lower-case file names in src/lib' });
  }
  return problems;
}

/** Minimal YAML frontmatter reader — enough for `name:` and `description:`. */
export function parseFrontmatter(markdown) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(markdown);
  if (!match) return null;
  const meta = {};
  for (const line of match[1].split(/\r?\n/)) {
    const pair = /^([A-Za-z_-]+):\s*(.*)$/.exec(line.trim());
    if (pair) meta[pair[1]] = pair[2].replace(/^['"]|['"]$/g, '');
  }
  return meta;
}

/** The version three files have to agree on. */
export function versionAgreement({ pkg, versionFile, changelog }) {
  const fromPackage = pkg?.version;
  const appVersion = /APP_VERSION\s*=\s*'([^']+)'/.exec(versionFile ?? '')?.[1];
  const schemaVersion = Number(/SCHEMA_VERSION\s*=\s*(\d+)/.exec(versionFile ?? '')?.[1]);
  const changelogHead = /^##\s*\[?(\d+\.\d+\.\d+)\]?/m.exec(changelog ?? '')?.[1];
  return { fromPackage, appVersion, schemaVersion, changelogHead };
}

/* ----------------------------------------------------------------------- checks */

const PASS = 'pass';
const FAIL = 'fail';
const WARN = 'warn';

function readFile(path) {
  try { return readFileSync(path, 'utf8'); } catch { return ''; }
}

/**
 * Run every check. Returns `{ results, failures, warnings }`.
 * `only` narrows to a subset of ids, `online` adds registry-backed checks.
 */
export function runChecks({ cwd = process.cwd(), online = false, only = null } = {}) {
  const want = (id) => !only || only.includes(id);
  const results = [];
  const add = (id, status, title, detail) => results.push({ id, status, title, detail });

  const inventory = (() => {
    try { return { files: scannedFiles({ cwd }), error: null }; }
    catch (err) { return { files: [], error: err.message }; }
  })();
  const files = inventory.files;

  const at = (path) => readFile(`${cwd}/${path}`);
  const read = (file) => { try { return readFileSync(`${cwd}/${file}`, 'utf8'); } catch { return ''; } };

  /* --- §1 security ------------------------------------------------------- */

  if (inventory.error) {
    // No inventory means no scan. Fail loudly instead of letting every file-based check
    // below report "0 files scanned, 0 hits" as a pass.
    add('file-inventory', FAIL, 'the tree can be enumerated for scanning', inventory.error);
  }

  if (want('secrets')) {
    const leaks = [];
    for (const file of files.filter(isScannable)) {
      try {
        if (statSync(`${cwd}/${file}`).size > 2 * 1024 * 1024) continue;
        leaks.push(...findSecrets(file, read(file)));
      } catch { /* deleted between ls-files and read */ }
    }
    add('secrets', leaks.length ? FAIL : PASS,
      'no hardcoded credentials in the tree (tracked and untracked)',
      leaks.length
        ? leaks.slice(0, 8).map((h) => `${h.file}:${h.line} ${h.label}`).join('; ') + (leaks.length > 8 ? ` (+${leaks.length - 8} more)` : '')
        : `${files.filter(isScannable).length} files scanned, 0 hits`);

    const envFiles = envFileTracked(files);
    add('env-files', envFiles.length ? FAIL : PASS,
      '.env files are ignored, only .env.example is tracked',
      envFiles.length ? `tracked: ${envFiles.join(', ')}` : 'clean');

    const gitignore = at('.gitignore');
    const ignoresEnv = /(^|\n)\.env($|\n|\.)/.test(gitignore);
    add('gitignore-env', ignoresEnv ? PASS : FAIL,
      '.gitignore covers .env and .env.local',
      ignoresEnv ? 'covered' : '.gitignore does not ignore .env');

    const unsafe = files.filter((f) => f.startsWith('src/')).map((f) => unsafeHtml(f, read(f))).filter(Boolean);
    add('xss', unsafe.length ? FAIL : PASS,
      'no raw HTML injection (dangerouslySetInnerHTML, innerHTML)',
      unsafe.length ? unsafe.join(', ') : 'React escaping, no opt-outs');

    // The word `service_role` appears in this codebase as a *guard* — health.mjs and
    // supabase.js refuse such a key. What must never appear is the key itself, so the
    // rule looks for the word next to something that could be one.
    const serviceRole = files
      .filter((f) => f.startsWith('src/'))
      .filter((f) => read(f).split('\n').some((line) => /service_role/i.test(line) && /[A-Za-z0-9_-]{40,}/.test(line)));
    add('service-role', serviceRole.length ? FAIL : PASS,
      'no service-role key in the client (the word, as a guard, is fine)',
      serviceRole.length ? serviceRole.join(', ') : 'guards only, no credential');
  }

  if (want('deps-report')) {
    // SEC-15: the inventory said 59 packages while the tree held 219. It is generated now,
    // so the only question a gate has to ask is whether the committed copy is the one this
    // tree would produce.
    const pkg = JSON.parse(at('package.json') || '{}');
    const lock = JSON.parse(at('package-lock.json') || '{}');
    const doc = read('docs/DEPENDENCIES.md');
    const installed = Object.entries(lock.packages ?? {}).filter(([path]) => path && !lock.packages[path]?.link).length;
    const direct = Object.keys(pkg.dependencies ?? {}).length + Object.keys(pkg.devDependencies ?? {}).length;
    const claim = /Installed tree:\*\* (\d+) packages \((\d+) direct/.exec(doc);
    const listed = (doc.match(/^\| `[^`]+` \| (?:runtime|dev) \|/gm) ?? []).length;
    const problems = [];
    if (!claim) problems.push('no "Installed tree" line');
    else {
      if (Number(claim[1]) !== installed) problems.push(`says ${claim[1]} packages, tree has ${installed}`);
      if (Number(claim[2]) !== direct) problems.push(`says ${claim[2]} direct, package.json has ${direct}`);
    }
    if (listed !== direct) problems.push(`lists ${listed} direct dependencies, package.json has ${direct}`);
    add('deps-report', problems.length ? FAIL : PASS,
      'docs/DEPENDENCIES.md matches the locked tree',
      problems.length ? `${problems.join('; ')} — run \`npm run deps:report\`` : `${installed} packages, ${direct} direct, listed in full`);

    const sbomPath = `${cwd}/sbom.cdx.json`;
    if (!existsSync(sbomPath)) {
      add('sbom', WARN, 'an SBOM is committed beside package.json', 'missing — run `npm run sbom`');
    } else {
      const bom = JSON.parse(read('sbom.cdx.json'));
      const components = Array.isArray(bom.components) ? bom.components.length : 0;
      // The digest of the component list is what a reviewer compares; it is derived from the
      // tree, so a stale SBOM is a wrong digest even when the count still matches.
      const digest = createHash('sha256')
        .update((bom.components ?? []).map((c) => `${c.name}@${c.version}`).join('\n'))
        .digest('hex');
      const claimed = (bom.metadata?.properties ?? []).find((p) => p.name === 'myclinic:treeDigest')?.value ?? '';
      const ok = bom.bomFormat === 'CycloneDX' && components === installed && digest === claimed;
      add('sbom', ok ? PASS : FAIL,
        'the committed SBOM is the one this tree produces',
        ok
          ? `CycloneDX ${bom.specVersion}, ${components} components, digest matches`
          : `CycloneDX ${bom.specVersion ?? '?'}, ${components} components vs ${installed} installed${digest === claimed ? '' : ', digest does not match its own list'} — run \`npm run sbom\``);
    }
  }

  if (want('deps')) {
    // SEC-17: the notices that travel with the built app. `public/` is copied into `dist/` by
    // Vite, so this one check covers both "the file exists" and "the file is the one this
    // lockfile produces" — the second is the part a human cannot keep true by hand.
    try {
      let drift = null;
      const expected = currentNotices();
      const onDisk = existsSync(`${cwd}/${NOTICES_PATH}`) ? read(`${NOTICES_PATH}`) : null;
      if (onDisk === null) drift = `${NOTICES_PATH} is missing — run \`npm run notices\``;
      else if (onDisk !== expected) drift = `${NOTICES_PATH} has drifted from package-lock.json — run \`npm run notices\``;
      add('notices-shipped', drift ? FAIL : PASS,
        'the shipped third-party notices match the lockfile',
        drift ?? `${expected.split('\n').length} lines served from ${NOTICES_PATH}`);
    } catch (e) {
      // A tree that is not installed cannot generate texts. Say so rather than passing quietly.
      add('notices-shipped', WARN, 'the shipped third-party notices match the lockfile',
        `could not generate: ${String(e.message).split('\n')[0]}`);
    }
  }

  if (want('workflows')) {
    const dir = `${cwd}/.github/workflows`;
    let workflows = [];
    try { workflows = readdirSync(dir).filter((f) => f.endsWith('.yml') || f.endsWith('.yaml')); } catch { workflows = []; }
    const problems = workflows.flatMap((file) => unpinnedActions(read(`.github/workflows/${file}`)).map((p) => ({ file, ...p })));
    add('workflows', problems.length ? FAIL : PASS,
      'every CI action is pinned to a commit SHA, with its version in a comment',
      problems.length
        ? problems.slice(0, 6).map((p) => `${p.file}:${p.line} ${p.ref} — ${p.why}`).join('; ')
        : `${workflows.length} workflow${workflows.length === 1 ? '' : 's'} fully pinned`);
  }

  if (want('deps')) {
    const pkg = JSON.parse(at('package.json') || '{}');
    const installed = Object.keys(pkg.dependencies ?? {});
    const unexpected = installed.filter((name) => !ALLOWED_DEPENDENCIES.includes(name));
    add('deps-allowlist', unexpected.length ? FAIL : PASS,
      'runtime dependencies are on the safe-list',
      unexpected.length
        ? `not on the list: ${unexpected.join(', ')} — add it here, in THIRD_PARTY_NOTICES.md and in the PR`
        : `${installed.length} packages, all reviewed`);

    const devInstalled = Object.keys(pkg.devDependencies ?? {});
    const unexpectedDev = devInstalled.filter((name) => !ALLOWED_DEV_DEPENDENCIES.includes(name));
    add('devdeps-allowlist', unexpectedDev.length ? WARN : PASS,
      'dev dependencies are on the safe-list',
      unexpectedDev.length ? `not on the list: ${unexpectedDev.join(', ')}` : `${devInstalled.length} packages`);

    const notices = at('THIRD_PARTY_NOTICES.md');
    const flat = notices.toLowerCase().replace(/[^a-z0-9]/g, '');
    // "React Router" and react-router are the same dependency to a reader.
    const unlisted = installed.filter((name) => !flat.includes(name.toLowerCase().replace(/[^a-z0-9]/g, '')));
    add('notices', unlisted.length ? FAIL : PASS,
      'every dependency has a licence row in THIRD_PARTY_NOTICES.md',
      unlisted.length ? `missing: ${unlisted.join(', ')}` : 'all listed');

    add('lockfile', existsSync(`${cwd}/package-lock.json`) ? PASS : FAIL,
      'package-lock.json is committed', existsSync(`${cwd}/package-lock.json`) ? 'present' : 'missing');

    if (online) {
      try {
        // `npm` is npm.cmd on Windows: without a shell the spawn fails outright and
        // this rule reported "audit failed" for a check that never ran.
        execFileSync('npm', ['audit', '--audit-level=high', '--omit=dev'], {
          cwd, stdio: 'pipe', ...shellOptions(),
        });
        add('npm-audit', PASS, 'npm audit (production, high+)', 'no high or critical advisories');
      } catch (error) {
        const out = String(error.stdout ?? '') + String(error.stderr ?? '');
        const summary = (/found \d+ vulnerabilit[^\n]*/i.exec(out) ?? ['audit failed'])[0];
        add('npm-audit', FAIL, 'npm audit (production, high+)', summary);
      }
    }
  }

  if (want('perf')) {
    const leaks = files.filter((f) => f.startsWith('src/')).map((f) => unbalancedListeners(f, read(f))).filter(Boolean);
    add('listeners', leaks.length ? FAIL : PASS,
      'every listener and interval has a cleanup',
      leaks.length ? leaks.map((l) => `${l.file} (+${l.added - l.removed})`).join(', ') : 'balanced');

    const blocking = files
      .filter((f) => f.startsWith('src/'))
      .filter((f) => /\b(execSync|readFileSync|writeFileSync)\s*\(/.test(read(f)));
    add('no-sync', blocking.length ? FAIL : PASS,
      'no blocking filesystem or process calls in the browser bundle',
      blocking.length ? blocking.join(', ') : 'none');

    const eager = files.filter((f) => /^src\/pages\//.test(f)).length;
    const lazy = /lazy\(\(\)\s*=>\s*import\(/.test(at('src/App.jsx'));
    add('lazy-routes', lazy ? PASS : WARN,
      'page routes are lazy-loaded',
      lazy ? `${eager} pages behind Suspense` : 'src/App.jsx does not use lazy()');
  }

  if (want('style')) {
    const naming = namingProblems(files);
    add('naming', naming.length ? FAIL : PASS,
      'file naming follows the conventions',
      naming.length ? naming.map((n) => `${n.file} (${n.rule})`).join(', ') : 'PascalCase for components and pages, lower-case for lib');

    const reserved = reservedUtilityProblems(files, read);
    add('utility-names', reserved.length ? FAIL : PASS,
      'app code does not reuse class names the utility layer owns',
      reserved.length ? reserved.map((n) => `${n.file} (${n.rule})`).join(', ') : 'no bare layout utilities in app className strings');

    const boundary = languageBoundaryProblems(files);
    add('language-boundary', boundary.length ? FAIL : PASS,
      'TypeScript stays at the vendored boundary',
      boundary.length ? boundary.map((n) => `${n.file} (${n.rule})`).join(', ') : 'app code is JavaScript; .ts/.tsx only where BoardUI or Deno put it');

    const icons = iconSetProblems(files, read);
    add('icons', icons.length ? FAIL : PASS,
      'one visible icon set: lucide-react in app code',
      icons.length ? icons.map((n) => `${n.file} (${n.rule})`).join(', ') : 'remixicon stays inside the vendored components');

    const stray = files.filter((f) => /^src\//.test(f)).filter((f) => /console\.log\(/.test(read(f)));
    add('console', stray.length ? WARN : PASS,
      'no console.log left in the app',
      stray.length ? stray.join(', ') : 'clean');

    const hasLintConfig = existsSync(`${cwd}/.markdownlint.json`);
    add('lint-config', hasLintConfig ? PASS : WARN,
      'a linter configuration is committed',
      hasLintConfig ? '.markdownlint.json (markdown); tests are the JS gate' : 'no lint config found');
  }

  if (want('tests')) {
    const testFiles = files.filter((f) => /^tests\/.+\.test\.mjs$/.test(f));
    add('test-suite', testFiles.length >= 10 ? PASS : FAIL,
      'the suites are present', `${testFiles.length} test files under tests/`);

    const libs = files.filter((f) => /^src\/lib\/.+\.mjs$/.test(f));
    const testText = testFiles.map(read).join('\n');
    const untested = libs.filter((f) => {
      const base = f.split('/').pop();
      return !testText.includes(base) && !testText.includes(base.replace(/\.mjs$/, ''));
    });
    add('lib-coverage', untested.length ? WARN : PASS,
      'every pure module is exercised by a test',
      untested.length ? `no test imports: ${untested.join(', ')}` : `${libs.length} modules covered`);

    // `npm test` must reach node's test runner. It does not have to spell
    // `node --test` in package.json: the runner builds the file list itself, because
    // a directory argument or a shell glob is not portable to Windows. So follow
    // the pointer — the test script, and then whatever it invokes.
    const script = JSON.parse(at('package.json') || '{}').scripts?.test ?? '';
    const target = /node\s+(\S+)/.exec(script)?.[1] ?? '';
    const targetText = target.endsWith('.mjs') ? (at(target.replace(/^\.\//, '')) ?? '') : '';
    const reachesRunner = script.includes('node --test')
      || (targetText.includes("'--test'") || targetText.includes('"--test"'));
    add('test-script', reachesRunner ? PASS : FAIL,
      'npm test runs the node test runner',
      reachesRunner ? script : `${script || 'missing'} — no node --test`);

    // `node --test tests/` is a Windows trap: node's runner does not classify the
    // directory argument there, so it loads `tests` as a module and the suite dies
    // with MODULE_NOT_FOUND before the first test — green here, red on the machine
    // that matters. The runner script exists precisely to keep the file list out of
    // the shell's hands, so refuse the shape that broke.
    const bareDir = /^node\s+--test\s+(?:--\S+\s+)*[\w./-]+\/?\s*$/.test(script.trim())
      && !/\.[cm]?js\b/.test(script);
    add('test-script-portable', bareDir ? FAIL : PASS,
      'npm test does not hand node a bare directory',
      bareDir ? `${script} — build the file list in node instead (see scripts/run-tests.mjs)` : script);
  }

  if (want('docs')) {
    const versions = versionAgreement({
      pkg: JSON.parse(at('package.json') || '{}'),
      versionFile: at('src/lib/version.js'),
      changelog: at('CHANGELOG.md'),
    });
    const aligned = versions.fromPackage === versions.appVersion
      && versions.changelogHead === versions.fromPackage;
    const schemaProblems = destructiveSqlProblems(at('supabase/schema.sql') ?? '');
    add('schema-apply-safety', schemaProblems.length ? FAIL : PASS,
      'schema.sql deletes nothing and drops no tables, columns or schemas',
      schemaProblems.length
        ? schemaProblems.slice(0, 3).map((p) => `line ${p.line}: ${p.why}`).join(' · ')
        : 'no DELETE, TRUNCATE or object DROP; every UPDATE is row-scoped or says why');

    add('version', aligned ? PASS : FAIL,
      'package.json, APP_VERSION and CHANGELOG agree',
      `${versions.fromPackage} / ${versions.appVersion} / ${versions.changelogHead ?? '—'} · schema ${versions.schemaVersion}`);

    // Three lists describe the same history, and they drifted: schema.sql's header
    // stopped at 16 while the file itself applied 18, and the setup guide's table
    // stopped at 8. Someone asking "which schema is this?" from the file got a
    // wrong answer, so all three are now compared against SCHEMA_VERSION.
    const schemaSql = at('supabase/schema.sql') ?? '';
    const schemaNum = Number(/SCHEMA_VERSION\s*=\s*(\d+)/.exec(at('src/lib/version.js') ?? '')?.[1] ?? 0);
    const highest = (list) => (list.length ? Math.max(...list) : 0);
    const listedHeader = highest([...schemaSql.matchAll(/^--\s+(\d+)\s{2,}\S[^\n]*v\d+\.\d+\.\d+/gm)].map((m) => Number(m[1])));
    const appliedBlocks = highest([...schemaSql.matchAll(/set schema_version = (\d+)/g)].map((m) => Number(m[1])));
    const listedGuide = highest([...(at('docs/SUPABASE-SETUP.md') ?? '').matchAll(/^\|\s*(\d+)\s*\|/gm)].map((m) => Number(m[1])));
    const drift = [];
    if (schemaNum && listedHeader !== schemaNum) drift.push(`schema.sql header lists ${listedHeader}`);
    if (schemaNum && appliedBlocks !== schemaNum) drift.push(`schema.sql applies ${appliedBlocks}`);
    if (schemaNum && listedGuide !== schemaNum) drift.push(`SUPABASE-SETUP.md lists ${listedGuide}`);
    add('schema-version-lists', drift.length ? FAIL : PASS,
      'every released-version list reaches SCHEMA_VERSION',
      drift.length
        ? `${drift.join(' · ')} — SCHEMA_VERSION is ${schemaNum}`
        : `header, migration and setup guide all at ${schemaNum}`);

    // SEC-12: the paperwork is a document, so a missing document is the finding.
    const missing = ['README.md', 'CONTRIBUTING.md', 'SECURITY.md', 'CHANGELOG.md', 'THIRD_PARTY_NOTICES.md',
      'docs/DPDP.md', 'docs/DEPENDENCIES.md', 'sbom.cdx.json']
      .filter((f) => !existsSync(`${cwd}/${f}`));
    add('doc-set', missing.length ? FAIL : PASS,
      'the project documents are present', missing.length ? `missing: ${missing.join(', ')}` : 'all present');

    const contributing = at('CONTRIBUTING.md');
    const required = ['Security & privacy', 'Performance', 'Coding & style', 'Pull request'];
    const absent = required.filter((heading) => !new RegExp(heading, 'i').test(contributing));
    add('contributing-sections', absent.length ? FAIL : PASS,
      'CONTRIBUTING.md still carries every standard',
      absent.length ? `heading missing: ${absent.join(', ')}` : 'security, performance, style, PR process');
  }

  if (want('skill')) {
    const dir = `${cwd}/.claude/skills/security-audit`;
    const skill = readFile(`${dir}/SKILL.md`);
    const meta = parseFrontmatter(skill);
    add('skill-present', skill ? PASS : FAIL,
      'the Cloudflare security-audit skill is vendored',
      skill ? 'found at .claude/skills/security-audit/SKILL.md' : 'missing — see CONTRIBUTING.md §1');

    add('skill-frontmatter', meta?.name === 'security-audit' && (meta?.description?.length ?? 0) > 40 ? PASS : FAIL,
      'SKILL.md frontmatter is loadable',
      meta?.name === 'security-audit' ? `name=${meta.name}, description ${meta.description.length} chars` : 'name/description missing');

    const shipped = ['report-schema.json', 'validate-findings.cjs', 'validate-coverage-ledger.cjs']
      .filter((f) => !existsSync(`${dir}/${f}`));
    add('skill-files', shipped.length ? FAIL : PASS,
      'the schema and both validators ship with the skill',
      shipped.length ? `missing: ${shipped.join(', ')}` : 'schema + 2 validators');

    const vendored = readFile(`${dir}/VENDORED.md`);
    const pinned = /Pinned commit \| `([0-9a-f]{40})`/.exec(vendored)?.[1];
    add('skill-pinned', pinned ? PASS : WARN,
      'the vendored copy records its upstream commit',
      pinned ? pinned : 'VENDORED.md has no pinned commit');
  }

  const failures = results.filter((r) => r.status === FAIL);
  const warnings = results.filter((r) => r.status === WARN);
  return { results, failures, warnings };
}

/* --------------------------------------------------------------------- reports */

export function formatReport({ results, failures, warnings }, { strict = false } = {}) {
  const width = Math.max(...results.map((r) => r.title.length));
  const lines = ['', 'myClinic — CONTRIBUTING.md checks', ''];
  for (const r of results) {
    const mark = r.status === PASS ? '✓' : r.status === FAIL ? '✗' : '!';
    lines.push(`  ${mark} ${r.title.padEnd(width)}  ${r.detail}`);
  }
  const total = results.length;
  lines.push('');
  lines.push(`  ${total - failures.length - warnings.length}/${total} pass · ${failures.length} fail · ${warnings.length} warn`);
  if (failures.length) lines.push(`\n  Fix the ${failures.length} failure${failures.length === 1 ? '' : 's'} above — CI stops on these.\n`);
  else if (warnings.length && !strict) lines.push('\n  Warnings do not fail the build; `--strict` makes them.\n');
  return lines.join('\n');
}

const isMain = process.argv[1] && import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  const args = process.argv.slice(2);
  const only = args.includes('--only')
    ? (args[args.indexOf('--only') + 1] ?? '').split(',').map((s) => s.trim()).filter(Boolean)
    : null;
  const outcome = runChecks({ online: args.includes('--online'), only });
  const strict = args.includes('--strict');
  if (args.includes('--json')) {
    console.log(JSON.stringify({ ...outcome, ok: outcome.failures.length === 0 && (!strict || outcome.warnings.length === 0) }, null, 2));
  } else {
    console.log(formatReport(outcome, { strict }));
  }
  const failed = outcome.failures.length > 0 || (strict && outcome.warnings.length > 0);
  process.exit(failed ? 1 : 0);
}
