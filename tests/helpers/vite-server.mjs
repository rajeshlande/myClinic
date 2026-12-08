/**
 * `vite` — imported late, and only after saying why it cannot be.
 *
 * Four suites (`chart-a11y`, `mfa-gate`, `record-list`, `ui-field`) compile the JSX they render with
 * vite's `ssrLoadModule`. Vite's pipeline is **native code**: rolldown, lightningcss and
 * `@tailwindcss/oxide` each ship a per-platform binary as an *optional* dependency, and an install
 * made by an npm old enough to skip optionals — or a lock produced on another machine — leaves the
 * binding for the current platform out.
 *
 * What that looks like is not an error message. The test file runs for about twenty seconds and then
 * the *process* dies:
 *
 *     memory allocation of 114688 bytes failed
 *     note: run with `RUST_BACKTRACE=1` environment variable to display a backtrace
 *
 * …and node's runner reports a bare `test failed` for the whole file, which reads as "the app is
 * broken" to anybody looking at it. It cost a clinic's owner three rounds of debugging to find out
 * it was an optional binary. So the binding is checked *before* vite is imported, and the failure is
 * a thrown Error with the diagnosis in it — instant, readable, and one command away from fixed.
 */
import { readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const modules = join(root, 'node_modules');

const PLATFORM = process.platform === 'win32' ? 'win32' : process.platform === 'darwin' ? 'darwin' : 'linux';
const ARCH = process.arch === 'arm64' ? 'arm64' : 'x64';

/** Directories under node_modules that ship a compiled binding, and the platform each one is for. */
function compiledBindings() {
  const found = [];
  const look = (dir, prefix = '') => {
    let entries;
    try {
      entries = readdirSync(dir);
    } catch {
      return;
    }
    for (const name of entries) {
      if (name.startsWith('.')) continue;
      const path = join(dir, name);
      let isDir = false;
      try {
        isDir = statSync(path).isDirectory();
      } catch {
        continue;
      }
      if (!isDir) continue;
      // `@rolldown/binding-win32-x64-msvc`, `lightningcss-win32-x64-msvc`, `@tailwindcss/oxide-darwin-arm64`
      const pkg = prefix ? `${prefix}/${name}` : name;
      const platform = /-(win32|linux|darwin)-/.exec(name)?.[1];
      if (platform) {
        try {
          if (readdirSync(path).some((f) => f.endsWith('.node'))) found.push(pkg);
        } catch { /* an unreadable optional package is not this check's problem */ }
      }
      if (name.startsWith('@') && !platform) look(path, name);
    }
  };
  look(modules);
  return found;
}

/** What this machine has — the same list `npm run doctor` reports, from the same code path. */
export const bindingsFor = compiledBindings;

const MESSAGE = (found) => `vite cannot compile JSX on this machine: no native binding for ${PLATFORM}-${ARCH}${
  found.length ? ` (installed: ${found.join(', ')})` : ''
}.

  vite's pipeline is native — rolldown, lightningcss and @tailwindcss/oxide all ship a binary per
  platform as an OPTIONAL dependency. An npm older than 10.9 skips optional dependencies, and so does
  a node_modules tree copied from another platform. Without the binding this file does not fail, it
  ABORTS after ~20 seconds with "memory allocation of N bytes failed / RUST_BACKTRACE=1".

  npm  -v            must be >= 10.9 (run \`npm install -g npm@latest\`, or use the npm bundled with Node)
  then               rm -rf node_modules && npm ci
  check              npm run doctor      (the \`native-bindings\` line says what it found)`;

/**
 * Import vite, or explain precisely why it is not going to work.
 * @returns {Promise<typeof import('vite')>}
 */
export async function importVite() {
  const found = compiledBindings();
  const mine = found.filter((name) => name.includes(`-${PLATFORM}-`) && name.includes(ARCH));
  if (mine.length === 0) throw new Error(MESSAGE(found));
  try {
    return await import('vite');
  } catch (error) {
    throw new Error(`${MESSAGE(found)}

  vite itself then failed to load: ${error.message}`);
  }
}

/**
 * `createServer` from vite, behind the binding check — same call shape the suites already used
 * (`createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })`).
 */
export async function createServer(options = {}) {
  const vite = await importVite();
  return vite.createServer(options);
}
