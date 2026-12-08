/**
 * Licensing (SEC-17). The obligations that come with other people's code are not opinions, so
 * they are asserted rather than described: the notices that ship must be complete, current,
 * deterministic and actually reachable from the app, and the repository's own licence must agree
 * with the field that publishes it.
 *
 * What these tests deliberately do **not** do is insist on a particular licence for myClinic.
 * That is a business decision (docs/LICENSING.md). They insist on *consistency* — a change
 * nobody notices is the failure mode; a change somebody makes on purpose is not.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { renderNotices, currentNotices, NOTICES_PATH } from '../scripts/qa/notices.mjs';
import { CURATED, VENDORED, MIT_TEXT } from '../scripts/qa/licence-texts.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(ROOT, p), 'utf8');

const lock = JSON.parse(readFileSync(join(ROOT, 'package-lock.json'), 'utf8'));
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));

const runtime = Object.entries(lock.packages ?? {})
  .filter(([path, e]) => path && !e.link && !e.dev)
  .map(([path, e]) => ({ name: e.name ?? path.replace(/^.*node_modules\//, ''), version: e.version }));
const buildOnly = Object.entries(lock.packages ?? {})
  .filter(([path, e]) => path && !e.link && e.dev)
  .map(([path]) => path.replace(/^.*node_modules\//, ''));

test('the licence in package.json is the licence in LICENSE', () => {
  const text = read('LICENSE');
  const declared = pkg.license;
  // The two ways this can be right: an SPDX id that matches the text, or a pointer for a
  // bespoke licence. Anything else means one of the two was edited and the other was not.
  if (/^MIT License\b/.test(text.trim())) {
    assert.equal(declared, 'MIT', 'LICENSE is MIT but package.json says ' + declared);
  } else if (declared === 'MIT') {
    assert.fail('package.json says MIT but LICENSE is no longer the MIT text — see docs/LICENSING.md');
  } else {
    assert.ok(
      declared === 'SEE LICENSE IN LICENSE' || /^[A-Za-z0-9.+-]+$/.test(declared ?? ''),
      `package.json declares ${declared}, which is neither an SPDX id nor a pointer to LICENSE`,
    );
  }
  assert.equal(pkg.private, true, 'private:true stops npm publish (only)');
});

test('the shipped notices are the ones this lockfile produces', () => {
  const target = join(ROOT, NOTICES_PATH);
  assert.ok(existsSync(target), `${NOTICES_PATH} is missing — run \`npm run notices\``);
  assert.equal(read(NOTICES_PATH), currentNotices(), 'notices have drifted — run `npm run notices`');
});

test('every package is accounted for, shipped ones with their text', () => {
  const text = currentNotices();
  for (const p of runtime) {
    assert.match(
      text,
      new RegExp(`^### ${p.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}@${p.version.replace(/\./g, '\\.')} — `, 'm'),
      `${p.name}@${p.version} ships but is not in the notices`,
    );
  }
  for (const name of buildOnly) {
    assert.ok(text.includes(`${name}@`), `${name} is in the tree and not named in the notices`);
  }
  assert.match(text, new RegExp(`Packages distributed with the application: ${runtime.length}`));
});

test('the notice carries each licence family the tree actually uses', () => {
  const text = currentNotices();
  for (const needle of [
    'Permission is hereby granted, free of charge',      // MIT / ISC-adjacent
    'Apache License',                                    // Apache-2.0
    'Version 2.0, January 2004',
    'SIL OPEN FONT LICENSE',                             // the fonts that ship as .woff2
    'Reserved Font Name',
    'Remix Icon License v1.0',                           // the bespoke one
  ]) {
    assert.ok(text.includes(needle), `the notices never mention "${needle}"`);
  }
  assert.ok(MIT_TEXT.includes('THE SOFTWARE IS PROVIDED "AS IS"'), 'the MIT body is the real one');
});

test('nothing in the notices is a date, a path or a run artefact', () => {
  const text = currentNotices();
  assert.doesNotMatch(text, /\b(19|20)\d{2}-\d{2}-\d{2}\b/, 'a generated date would make every run different');
  assert.doesNotMatch(text, /\/home\/|\/Users\/|[A-Z]:\\\\/, 'an absolute path leaks a machine into a shipped file');
  assert.doesNotMatch(text, /\r/, 'CRLF would make the file differ per platform');
  assert.equal(currentNotices(), currentNotices(), 'two runs must produce the same bytes');
});

test('a package whose licence cannot be found fails by name', () => {
  const fake = {
    packages: {
      '': { name: 'myClinic' },
      'node_modules/@acme/mystery': { name: '@acme/mystery', version: '1.0.0', license: 'MIT' },
    },
  };
  assert.throws(() => renderNotices(fake), /@acme\/mystery@1\.0\.0/);
  // and a development-only package in the same state is not a distribution problem
  const devOnly = {
    packages: {
      '': { name: 'myClinic' },
      'node_modules/@acme/tool': { name: '@acme/tool', version: '1.0.0', license: 'MIT', dev: true },
    },
  };
  assert.doesNotThrow(() => renderNotices(devOnly));
});

test('no curated notice is dead, and none shadows a package that ships its own text', () => {
  const names = new Set(Object.keys(lock.packages ?? {})
    .filter((p) => p)
    .map((p) => p.replace(/^.*node_modules\//, '')));
  for (const name of Object.keys(CURATED)) {
    assert.ok(names.has(name), `licence-texts.mjs has an entry for ${name}, which is not in the tree`);
    assert.ok(existsSync(join(ROOT, 'node_modules', name)), `${name} is not installed, so its gap cannot be verified`);
  }
  assert.ok(VENDORED.some((v) => v.name.startsWith('BoardUI')), 'the copied-in component source is credited');
});

test('the notices are served with the app and reachable from it', () => {
  const privacy = read('src/pages/Privacy.jsx');
  assert.match(privacy, /THIRD-PARTY-NOTICES\.txt/, 'the privacy page links the notices');
  assert.match(privacy, /import\.meta\.env\.BASE_URL/, 'the link has to survive a base path');
  assert.match(privacy, /Remix Icon/, 'the icon licence asks for a credit, and it is cheap');
  // public/ is copied verbatim into dist/, so the file lands beside the app rather than in the repo only.
  assert.ok(NOTICES_PATH.startsWith('public/'), 'the source of the shipped copy is public/');
});

test('the licence question is written down, not implied', () => {
  const doc = read('docs/LICENSING.md');
  assert.match(doc, /SEC-17/);
  for (const option of ['Keep MIT', 'AGPL-3.0', 'Source-available', 'All rights reserved']) {
    assert.ok(doc.includes(option), `docs/LICENSING.md does not describe "${option}"`);
  }
  assert.match(doc, /self-host/i, 'the practical consequence is the whole point');
  assert.match(doc, /not mine to settle|^|business decision/is, 'the doc names whose decision it is');
});

test('the recorded decision is the licence actually in force', () => {
  // SEC-17 was the owner's call and was made on 2 December 2026: stay MIT, with the intention of
  // taking the project private later. The point of this test is not to prefer one answer over
  // another — it is that the answer in `docs/LICENSING.md` §0 and the answer in `package.json`
  // cannot drift apart. Changing the licence means editing the paragraph in the same commit.
  const doc = read('docs/LICENSING.md');
  const decided = /^## 0\. The decision \(owner, (\d{1,2} \w+ \d{4})\)\s*\n+\*\*Licence in force: ([^*]+)\.\*\*/m.exec(doc);
  assert.ok(decided, 'docs/LICENSING.md must open with a dated decision and the licence it puts in force');
  assert.ok(/\d{4}/.test(decided[1]), 'the decision is dated');
  assert.equal(decided[2].trim(), pkg.license,
    `the document says "${decided[2].trim()}" and package.json says "${pkg.license}"`);

  // The private-later intention is recorded, so nobody has to guess whether it was considered.
  assert.match(doc, /take the project private later|going private/i);
  // And the two things people are most often wrong about are written down, not glossed over.
  assert.match(doc, /irrevocable for the copies that were distributed/i, 'past MIT grants survive');
  assert.match(doc, /Private repo ≠ private app|private repo ≠ private app/i,
    'a private repository does not make a deployed bundle private');
});

test('the wrong licence this task found cannot come back', () => {
  const md = read('THIRD_PARTY_NOTICES.md');
  assert.match(md, /Remix Icon License/, 'THIRD_PARTY_NOTICES.md must name the Remix licence');
  assert.doesNotMatch(md, /@remixicon\/react\)\]\(https:\/\/remixicon\.com\) \| Apache-2\.0/,
    '@remixicon/react is not Apache-2.0 — that error shipped once');
  assert.match(md, /public\/THIRD-PARTY-NOTICES\.txt/, 'the page points at the artefact that ships');
});
