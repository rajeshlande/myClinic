#!/usr/bin/env node
/**
 * Ask the checkout what is wrong with it, before asking the suite.
 *
 *   npm run doctor          → a checklist with a verdict and one next step
 *   npm run doctor -- --json
 *
 * Why this exists: three separate reports of "npm test fails" turned out to be three different
 * things — a tree that predated the fix commit, a checkout with CRLF line endings (Git for Windows
 * does that by default, and a dozen gates compare bytes), and a partial `npm ci` (178 of 180
 * packages, which makes the rendered-component suites fail with messages that never say "missing
 * package"). None of those is visible in the test output, so the first twelve minutes went into
 * reading the wrong failure.
 *
 * Every check here is cheap, reads only, and names the exact command that fixes what it found.
 */
import { execFileSync } from 'node:child_process';
import { cpus, totalmem } from 'node:os';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const json = process.argv.includes('--json');

const results = [];
const add = (id, ok, detail, fix = '') => results.push({ id, ok, detail, ...(fix ? { fix } : {}) });

const git = (...args) => {
  try {
    return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  } catch {
    return null;
  }
};

/** Every file a contributor edits, honouring the same skips as the gates. */
function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (['node_modules', '.git', 'dist', 'coverage'].includes(name)) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, out);
    else out.push(path);
  }
  return out;
}

// ---- 1 · the platform, against the floor the project declares rather than a number written here
const manifest = (() => {
  try { return JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')); } catch { return {}; }
})();
const declared = manifest.engines?.node ?? '';
const wanted = /(\d+)(?:\.(\d+))?/.exec(declared.replace(/[^0-9.]/g, ' ')) ?? [];
const [major, minor = 0] = [Number(wanted[1] ?? 0), Number(wanted[2] ?? 0)];
const [curMajor, curMinor] = process.versions.node.split('.').map(Number);
const nodeOk = !declared || curMajor > major || (curMajor === major && curMinor >= minor);
add('node', nodeOk, `Node ${process.versions.node}${declared ? ` (package.json asks for ${declared})` : ''}`,
  nodeOk ? '' : `install Node ${declared || major} — the app is built and tested on it, and an older runtime is the `
    + 'first thing to rule out when a suite dies instead of failing');

// npm is checked separately because the two drift apart in practice: Node 26 with npm 9 is a
// combination npm itself warns about (EBADENGINE), and old npm skips *optional* dependencies — which
// is exactly where vite's per-platform native binaries live. A suite that dies with a native
// allocation failure usually starts here.
// The engines string is already just a range (">=10.9.0"), so the digits are read from it directly.
const npmFloor = /([0-9]+)(?:\.([0-9]+))?/.exec(manifest?.engines?.npm ?? '');
const npmHave = /npm\/(\d+)\.(\d+)\.(\d+)/.exec(process.env.npm_config_user_agent ?? '');
const npmOk = !npmFloor || !npmHave
  || Number(npmHave[1]) > Number(npmFloor[1])
  || (Number(npmHave[1]) === Number(npmFloor[1]) && Number(npmHave[2]) >= Number(npmFloor[2] ?? 0));
add('npm', npmOk,
  npmHave ? `npm ${npmHave.slice(1).join('.')}${npmFloor ? ` (package.json asks for ${manifest.engines.npm})` : ''}`
    : 'npm version unknown (ran outside npm)',
  npmOk ? '' : 'npm install -g npm@latest, then `rm -rf node_modules && npm ci` — an old npm skips optional '
    + 'dependencies, and vite\'s native binaries are optional');

// ---- 2 · which commit is checked out, and does it carry the fixes
const commit = git('log', '-1', '--format=%h %s');
const branch = git('rev-parse', '--abbrev-ref', 'HEAD');
add('checkout', Boolean(commit), `${branch} · ${commit ?? 'not a git work tree'}`,
  commit ? '' : 'run this inside the clone, not a copied folder');

const attrs = existsSync(join(root, '.gitattributes')) ? readFileSync(join(root, '.gitattributes'), 'utf8') : '';
const pinsLf = /^\* text=auto eol=lf$/m.test(attrs);
add('line-ending-policy', pinsLf,
  pinsLf ? '.gitattributes pins eol=lf' : 'no .gitattributes pinning eol=lf — this tree predates it',
  pinsLf ? '' : 'fetch and merge the update bundle: this commit cannot keep a Windows checkout on LF');

// ---- 3 · the bytes of the files that are actually committed
//
// Tracked files only: `git ls-files`, not a directory walk. A walk picks up `.env.local` — the
// owner's own file, holding their project keys, ignored by git and written by whatever editor they
// use — and flagging it tells a clinic to rewrite a file that is none of this repository's business.
// What matters is the files whose bytes a gate compares, and those are the tracked ones.
const tracked = git('ls-files');
const files = (tracked ? tracked.split('\n').filter(Boolean) : walk(root).map((p) => relative(root, p)))
  .filter((p) => !/\.(?:png|jpe?g|gif|ico|webp|woff2?|pdf|zip|bundle)$/i.test(p))
  .map((p) => join(root, p))
  // `git ls-files` lists a file the working tree has just deleted. That is a mid-change tree, not a fault — the
  // doctor is run before a commit as often as after one.
  .filter((p) => existsSync(p));
const crlf = files.filter((p) => readFileSync(p).includes('\r\n')).map((p) => relative(root, p).replace(/\\/g, '/'));
add('line-endings', crlf.length === 0,
  crlf.length === 0 ? `${files.length} tracked files, all LF` : `${crlf.length} file(s) with CRLF, e.g. ${crlf.slice(0, 2).join(', ')}`,
  crlf.length === 0 ? '' : 'git config core.autocrlf false && git rm --cached -rq . && git reset --hard');

// ---- 4 · the install, counted rather than assumed
// Counted against the manifest, not against a directory listing: `node_modules` holds scoped
// folders and dot-files, so comparing its entry count with the lockfile's package count is a number
// that means nothing. What matters is whether every declared dependency is actually resolvable.
const declaredDeps = Object.keys({ ...(manifest.dependencies ?? {}), ...(manifest.devDependencies ?? {}) });
const missingDeps = declaredDeps.filter((name) => !existsSync(join(root, 'node_modules', ...name.split('/'))));
add('dependencies', declaredDeps.length > 0 && missingDeps.length === 0,
  missingDeps.length === 0
    ? `all ${declaredDeps.length} declared packages resolve`
    : `${missingDeps.length} of ${declaredDeps.length} declared packages are missing: ${missingDeps.slice(0, 4).join(', ')}`,
  missingDeps.length === 0 ? '' : 'rm -rf node_modules && npm ci — a partial install makes the rendered-component '
    + 'suites fail for no stated reason, and the message never says "missing package"');

// ---- 4b · the native bindings vite needs
//
// Four suites (chart-a11y, mfa-gate, record-list, ui-field) import `vite` to compile the JSX they
// render, and vite's pipeline is native code: rolldown, lightningcss and @tailwindcss/oxide all ship
// per-platform binaries. When the binary for *this* platform is missing — easy, because they are
// optional dependencies and `npm ci` skips them when the lock was produced elsewhere — those four
// files take twenty seconds and then die with a Rust abort ("memory allocation of N bytes failed",
// "run with RUST_BACKTRACE=1"), reported as a bare 'test failed'. Every other suite passes, which is
// what makes it look like the app is broken.
const platform = process.platform === 'win32' ? 'win32' : process.platform === 'darwin' ? 'darwin' : 'linux';
const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
const nativePkgs = [];
const scanNative = (base) => {
  if (!existsSync(base)) return;
  for (const name of readdirSync(base)) {
    if (name.startsWith('.')) continue;
    const dir = join(base, name);
    let stat;
    try { stat = statSync(dir); } catch { continue; }
    if (!stat.isDirectory()) continue;
    if (name === '@tailwindcss' || name.startsWith('@')) {
      for (const inner of readdirSync(dir)) {
        const full = join(dir, inner);
        try { if (statSync(full).isDirectory() && readdirSync(full).some((f) => f.endsWith('.node'))) nativePkgs.push(inner); } catch { /* unreadable */ }
      }
    } else if (readdirSync(dir).some((f) => f.endsWith('.node'))) nativePkgs.push(name);
  }
};
scanNative(join(root, 'node_modules'));
const mine = nativePkgs.filter((name) => name.includes(`-${platform}-`) && (name.includes(arch) || !/-(?:x64|arm64)-/.test(name)));
const needsNative = existsSync(join(root, 'node_modules', 'vite'));
add('native-bindings', !needsNative || mine.length > 0,
  mine.length ? `${mine.length} binding(s) for ${platform}-${arch}: ${mine.slice(0, 3).join(', ')}`
    : `none for ${platform}-${arch}${publicHint(nativePkgs)}`,
  !needsNative || mine.length ? ''
    : 'run `npm ci` again (or `npm install`): the per-platform binaries are optional dependencies, and a lock produced '
      + 'on another machine leaves them out — the four suites that import vite then abort with a Rust memory error');

// ---- 5 · the date rules, in the clinic's zone. A pre-fix tree fails this in 300 ms.
try {
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', `
    const { followUpDateFor } = await import(${JSON.stringify(new URL('../src/lib/visit-flow.mjs', import.meta.url).href)});
    console.log(followUpDateFor({ follow_up_on: '' }, { days: 15, today: '2026-11-09' }));`], {
    env: { ...process.env, TZ: 'Asia/Kolkata' },
    encoding: 'utf8',
    cwd: root,
  }).trim();
  add('clinic-zone', out === '2026-11-24',
    `Asia/Kolkata · 15 days from 2026-11-09 → ${out}`,
    out === '2026-11-24' ? '' : 'this tree predates the follow-up-date fix: 2026-11-23 means every clinic is offered a day early');
} catch (error) {
  add('clinic-zone', false, `could not run the date helpers — ${error.message.split('\n')[0]}`,
    'check that src/lib/visit-flow.mjs imports src/lib/dates.mjs, then npm ci');
}

// ---- 6 · the optional database engine, used by qa:central and the schema harness
const pglite = existsSync(join(root, 'node_modules', '@electric-sql', 'pglite'));
// Optional on purpose: the repository does not vendor a database engine, so a missing PGlite is not
// a broken checkout — it only means `npm run qa:central` cannot run here.
add('pglite', true, pglite ? 'installed' : 'not installed (optional — only qa:central needs it)');

// ---- 7 · the machine itself
const gb = (n) => `${Math.round((n / 1024 ** 3) * 10) / 10} GB`;
const roomy = process.platform === 'win32' || process.arch !== 'ia32';
add('machine', roomy, `${process.platform} ${process.arch} · ${gb(totalmem())} RAM · ${cpus().length} cpus`,
  'the suite runs one process per test file; if it dies with a memory allocation failure, '
  + '`TEST_CONCURRENCY=1 npm test` runs them one at a time');

/** What platforms *did* get installed — enough to say "this lock was built for Linux". */
function publicHint(names) {
  const kinds = [...new Set(names.map((n) => /-(win32|linux|darwin)-/.exec(n)?.[1]).filter(Boolean))];
  return kinds.length ? ` (installed: ${kinds.join(', ')})` : '';
}

const failed = results.filter((r) => !r.ok);
if (json) {
  console.log(JSON.stringify({ ok: failed.length === 0, checks: results }, null, 2));
} else {
  for (const r of results) {
    console.log(`${r.ok ? '✔' : '✖'} ${r.id.padEnd(20)} ${r.detail}`);
    if (!r.ok && r.fix) console.log(`  → ${r.fix}`);
  }
  console.log(failed.length
    ? `\n${failed.length} problem(s). Fix the first ✖ above, then run \`npm test\`.`
    : '\nEvery check passed — the checkout is sound. `npm test` should speak for itself.');
}
process.exit(failed.length === 0 ? 0 : 1);
