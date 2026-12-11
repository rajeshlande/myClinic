/**
 * Two defects that only a Windows checkout can show, and the guards that keep them from returning.
 *
 * 1. **Line endings.** Several gates compare the *bytes* of committed files — the vendored Central
 *    schema is pinned by sha256, the vendored tier contract must be byte-identical to v1, the SBOM
 *    and the third-party notices are compared against what the tree generates, and a dozen
 *    structural tests match patterns across line breaks in source. Git for Windows ships with
 *    `core.autocrlf=true`, so a fresh clone there rewrites every text file to CRLF and the suite
 *    goes red with eighteen failures that all look like different bugs. `.gitattributes` pins
 *    `eol=lf`; this test says so out loud, and tells the person holding the checkout how to repair
 *    one that predates the pin.
 *
 * 2. **Paths from URLs.** `new URL('../src/', import.meta.url).pathname` is not a filesystem path.
 *    On Windows it is `/C:/Users/…`, and `readdirSync` resolves that as `C:\C:\Users\…` — the exact
 *    ENOENT that failed `tests/no-silent-catches.test.mjs` on the first Windows checkout. The
 *    conversion is `fileURLToPath`; the guard below fails if a gate reaches for `.pathname` again.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { extname, join, relative } from 'node:path';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

/** Directories that are not part of the tree a contributor edits by hand. */
const SKIP = new Set(['node_modules', '.git', 'dist', 'coverage', 'build', 'out', '.cache']);

/** Extensions where a CR is data, not a defect. */
const BINARY = new Set(['.png', '.jpg', '.jpeg', '.gif', '.ico', '.webp', '.woff', '.woff2', '.pdf', '.zip']);

/** The remediation printed when the checkout has the wrong endings — copy and paste, one line. */
const FIX = 'git config core.autocrlf false && git rm --cached -rq . && git reset --hard';

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, out);
    else if (!BINARY.has(extname(name).toLowerCase())) out.push(path);
  }
  return out;
}

/**
 * The files that are actually committed — `git ls-files`, when this is a work tree.
 *
 * A directory walk also finds `.env.local`: the owner's own file, holding their project keys, ignored
 * by git, written by whichever editor they use. Failing on its line endings would send a clinic to
 * rewrite a file this repository has no business touching, and it is not one of the files whose bytes
 * any gate compares. Tracked files are.
 */
function trackedFiles() {
  try {
    const out = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    const names = out.split('\0').filter(Boolean);
    // `git ls-files` also lists a file the working tree has just deleted — that is a mid-change tree, not a fault,
    // and this suite is run before a commit as often as after one.
    if (names.length) return names.map((name) => join(ROOT, name))
      .filter((p) => !BINARY.has(extname(p).toLowerCase()) && existsSync(p));
  } catch {
    // Not a work tree (a copied folder, a tarball): walk, which is the best answer available.
  }
  return walk(ROOT);
}

const FILES = trackedFiles();

test('the tree this test reads is the tree it meant to read', () => {
  assert.ok(FILES.length > 300, `expected the repository, found ${FILES.length} files`);
  // Local, ignored files are deliberately out of scope — `.env.local` is the owner's, not ours.
  assert.equal(FILES.some((p) => /[\\/]\.env\.local$/.test(p)), false,
    'the scan must cover committed files only, not an ignored .env.local');
});

test('.gitattributes pins LF, so a Windows clone gets the same bytes as CI', () => {
  const attrs = readFileSync(join(ROOT, '.gitattributes'), 'utf8');
  assert.match(attrs, /^\* text=auto eol=lf$/m,
    '.gitattributes must pin `* text=auto eol=lf` — without it a CRLF checkout breaks the digest pins');
  for (const ext of ['.woff2', '.png', '.pdf']) {
    assert.match(attrs, new RegExp(`^\\*\\${ext} binary$`, 'm'), `${ext} must be marked binary`);
  }
});

test('no file in the working tree has CRLF line endings', () => {
  const crlf = [];
  for (const path of FILES) {
    const bytes = readFileSync(path);
    // A lone CR is fine (a test fixture may assert one); CRLF in a committed text file is not.
    if (bytes.includes('\r\n')) crlf.push(relative(ROOT, path));
  }
  assert.deepEqual(crlf.slice(0, 5), [],
    `${crlf.length} tracked file(s) have CRLF line endings, and the digest/notice/SBOM gates compare bytes.\n`
    + `Fix this checkout with:\n\n  ${FIX}\n`);
});

test('no gate resolves a filesystem path from a URL pathname', () => {
  // `function-imports.test.mjs` legitimately reads `.pathname` — of *remote module specifiers*, to
  // check they carry a package path and an exact version. No file may use it to open a local file.
  const allowed = new Set(['tests/function-imports.test.mjs']);
  const offenders = [];
  for (const path of FILES.filter((p) => /\.(?:mjs|js)$/.test(p))) {
    const rel = relative(ROOT, path).replace(/\\/g, '/');
    if (!/^(?:tests|scripts)\//.test(rel) || allowed.has(rel)) continue;
    const code = readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    for (const m of code.matchAll(/new URL\([^)]*\)\.pathname/g)) {
      offenders.push(`${rel}: ${m[0]}`);
    }
  }
  assert.deepEqual(offenders, [],
    'a URL pathname is not a filesystem path on Windows (/C:/… resolves to C:\\C:\\…). '
    + 'Use `fileURLToPath(new URL(...))` — see tests/no-silent-catches.test.mjs for the bug this caught.');
});
