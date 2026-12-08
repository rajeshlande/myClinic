#!/usr/bin/env node
/**
 * The notices that travel with the built app (SEC-17).
 *
 * `THIRD_PARTY_NOTICES.md` answers a reader's question — *what is in this thing, and under
 * what licence*. This generates the **legal** artefact: the copyright notices and permission
 * texts of every package whose code can reach a browser, written into a file that is copied
 * into `dist/` and served beside the app. That is not decoration. MIT, BSD and ISC all require
 * the notice to accompany copies, Apache-2.0 requires the licence and any NOTICE, and the SIL
 * Open Font License requires it to travel *with the font files* — and this app ships twelve
 * `.woff2` files with no licence text anywhere near them.
 *
 *   npm run notices              → public/THIRD-PARTY-NOTICES.txt
 *   npm run notices -- --check   → regenerate in memory and diff; exit 1 on drift
 *   npm run notices -- --stdout  → print, write nothing
 *
 * Rules, all of them deliberate:
 *
 * - **Runtime packages get their full text.** Development packages build the artefact; they do
 *   not appear in it, so they are listed compactly by name and licence and nothing more. The
 *   reverse mistake — quietly omitting a package that does ship — is the one this cannot make,
 *   because the runtime list comes from the lockfile, not from a hand-kept table.
 * - **No dates, no counts of the day, no absolute paths.** Two runs on two machines must
 *   produce the same bytes, or the drift gate teaches people to regenerate instead of read.
 * - **A gap fails the build.** A runtime package with neither a licence file nor a curated
 *   entry in `licence-texts.mjs` throws with the package named. That is the ratchet: adding a
 *   dependency whose licence you have not read cannot pass silently.
 */
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { CURATED, VENDORED } from './licence-texts.mjs';

// scripts/qa/notices.mjs → the repository root is three levels up from here.
const root = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
export const NOTICES_PATH = 'public/THIRD-PARTY-NOTICES.txt';

const LICENCE_FILES = [
  'LICENSE', 'LICENSE.md', 'LICENSE.txt', 'LICENCE', 'LICENCE.md', 'LICENCE.txt',
  'COPYING', 'COPYING.md', 'COPYING.txt', 'LICENSE-MIT', 'LICENSE.MIT',
];

/** `sha512-…`, `file:…`, links and workspace entries are not packages that can ship. */
function packagesFromLock(lock = {}) {
  const out = [];
  for (const [path, entry] of Object.entries(lock.packages ?? {})) {
    if (!path) continue;                       // the workspace root
    if (entry.link) continue;                  // a symlink to another entry
    const name = entry.name ?? path.replace(/^.*node_modules\//, '');
    if (!name || !entry.version) continue;
    out.push({
      name,
      version: entry.version,
      licence: entry.license ?? null,
      dev: Boolean(entry.dev),
      dir: join(root, path),
    });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
}

/** The licence file a package actually ships, if it ships one. */
function licenceText(dir) {
  if (!existsSync(dir)) return null;
  let names;
  try { names = readdirSync(dir); } catch { return null; }
  const hit = names.find((n) => LICENCE_FILES.includes(n.toUpperCase()) || LICENCE_FILES.includes(n));
  if (!hit) return null;
  const file = join(dir, hit);
  try {
    return { file: hit, text: tidy(readFileSync(file, 'utf8')) };
  } catch {
    return null;
  }
}

/** An Apache package's NOTICE has to travel with its licence, so pick it up when present. */
function noticeFile(dir) {
  if (!existsSync(dir)) return null;
  let names;
  try { names = readdirSync(dir); } catch { return null; }
  const hit = names.find((n) => /^NOTICE(\.md|\.txt)?$/i.test(n));
  if (!hit) return null;
  try { return tidy(readFileSync(join(dir, hit), 'utf8')); } catch { return null; }
}

/** Stable across platforms: no CRLF, no trailing spaces, no blank runs at either edge. */
function tidy(text) {
  return String(text)
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const RULE = '-'.repeat(78);

/**
 * Build the whole document as a string. Pure: takes the lockfile object, reads only the
 * installed packages under `node_modules`, and never looks at the clock.
 */
export function renderNotices(lock, { name = 'myClinic', version = '' } = {}) {
  const packages = packagesFromLock(lock);
  const shipped = packages.filter((p) => !p.dev);
  const build = packages.filter((p) => p.dev);

  const blocks = [];
  const gaps = [];

  for (const pkg of shipped) {
    const own = licenceText(pkg.dir);
    const notice = noticeFile(pkg.dir);
    const curated = CURATED[pkg.name];
    const declared = pkg.licence ?? curated?.licence ?? 'NO LICENCE DECLARED';

    let body = '';
    if (own) body = own.text;
    else if (curated) body = [curated.notice, curated.text].filter(Boolean).join('\n\n');
    else { gaps.push(`${pkg.name}@${pkg.version}`); continue; }

    const lines = [
      `### ${pkg.name}@${pkg.version} — ${declared}`,
      '',
      body,
    ];
    if (notice) lines.push('', 'NOTICE:', '', notice);
    if (!own && curated) lines.push('', `Source of this text: ${curated.source}`);
    blocks.push(lines.join('\n'));
  }

  if (gaps.length) {
    const error = new Error(
      `no licence text for ${gaps.join(', ')} — add an entry to scripts/qa/licence-texts.mjs `
      + 'with the notice and where it came from, then run `npm run notices`',
    );
    error.gaps = gaps;
    throw error;
  }

  const header = [
    `${name}${version ? ` ${version}` : ''} — third-party notices`,
    '='.repeat(78),
    '',
    'This file accompanies the application. Every package whose code can reach a browser is',
    'listed below with its copyright notice and licence text, verbatim as the package ships it.',
    'That is what MIT, BSD, ISC, Apache-2.0 and the SIL Open Font License ask of a distributed',
    'copy, and it is why the file is served next to the app rather than kept in the repository.',
    '',
    `Generated from package-lock.json by \`npm run notices\`; \`npm run check:contributing\``,
    'fails if it drifts from the lockfile. Do not edit it by hand.',
    '',
    `Packages distributed with the application: ${shipped.length}`,
    `Source copied into the repository but not published to npm: ${VENDORED.length}`,
    `Build-time packages (not distributed): ${build.length}`,
    '',
    RULE,
    '',
  ].join('\n');

  const shippedSection = [
    '1. Packages distributed with the application',
    RULE,
    '',
    'These ship in the bundle, the fonts and the icons included. Where a package declares one',
    'licence in its manifest and ships another text, the text is what is reproduced.',
    '',
    blocks.join('\n\n'),
    '',
  ].join('\n');

  const vendoredSection = [
    '',
    '2. Source copied into this repository',
    RULE,
    '',
    VENDORED.map((v) => [
      `### ${v.name} — ${v.licence}${v.distributed ? '' : ' (not distributed)'}`,
      '',
      `Where: ${v.where}`,
      '',
      v.note,
    ].join('\n')).join('\n\n'),
    '',
  ].join('\n');

  const buildSection = [
    '3. Build-time packages (not distributed)',
    RULE,
    '',
    'Compilers, linters, test runners and packaging tools. None of their code reaches the',
    'artefact a user receives, so their licence texts are not reproduced here — each is named',
    'with the licence its manifest declares, which is what an inventory needs to be complete.',
    '',
    ...build.map((p) => `${p.name}@${p.version} — ${p.licence ?? 'no licence declared in package.json'}`),
    '',
  ].join('\n');

  return `${header}${shippedSection}${vendoredSection}\n${buildSection}`;
}

export function currentNotices() {
  const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'));
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  return renderNotices(lock, { name: pkg.name, version: pkg.version });
}

/* ------------------------------------------------------------------------ CLI */

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = new Set(process.argv.slice(2));
  let text;
  try {
    text = currentNotices();
  } catch (e) {
    console.error(`notices: ${e.message}`);
    process.exit(1);
  }

  if (args.has('--stdout')) {
    process.stdout.write(text);
    process.exit(0);
  }

  const target = join(root, NOTICES_PATH);
  if (args.has('--check')) {
    const onDisk = existsSync(target) ? readFileSync(target, 'utf8') : null;
    if (onDisk === text) {
      console.log(`notices: ${NOTICES_PATH} matches the lockfile`);
      process.exit(0);
    }
    console.error(onDisk === null
      ? `notices: ${NOTICES_PATH} is missing — run \`npm run notices\``
      : `notices: ${NOTICES_PATH} has drifted from package-lock.json — run \`npm run notices\``);
    process.exit(1);
  }

  writeFileSync(target, text);
  const lines = text.split('\n').length;
  console.log(`notices: wrote ${NOTICES_PATH} (${lines} lines, ${(text.length / 1024).toFixed(0)} kB)`);
}
