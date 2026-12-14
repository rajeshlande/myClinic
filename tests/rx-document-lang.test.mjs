import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { RX_LANGUAGES, documentLang, patientInstruction } from '../src/lib/rx-language.js';

/**
 * A prescription is written in the patient's language, and the document never said which one.
 *
 * `.doc-page` carried no `lang`, so a Tamil directions column was announced by a screen reader with
 * English phonetics, and the text shaper had no reason to treat the script as Tamil. The ten codes in
 * `RX_LANGUAGES` are already BCP-47, so the tag is the code — and the English words that legitimately
 * live inside a translated document (medicine names, column headings, the English copy printed under a
 * translated direction) say `lang="en"` where they occur.
 */

const source = await readFile(new URL('../src/pages/PrescriptionView.jsx', import.meta.url), 'utf8');

test('every language the product can print has its own tag', () => {
  const codes = RX_LANGUAGES.map((entry) => entry.code);
  assert.deepEqual(codes, ['en', 'hi', 'mr', 'gu', 'bn', 'ta', 'te', 'kn', 'ml', 'pa']);
  for (const code of codes) {
    assert.equal(documentLang(code), code, `${code} is its own BCP-47 tag`);
    assert.match(code, /^[a-z]{2}$/, `${code} is a language subtag, not a guess`);
  }
  for (const nothing of [undefined, null, '', '   ', 'xx', 'en-GB', 42, {}]) {
    assert.equal(documentLang(nothing), 'en', `${JSON.stringify(nothing)} prints as English, which is what it would have been`);
  }
  // The translations themselves are not English: a document that says so must actually say something else.
  const rx = { frequency: 'OD', timing: 'after_food', duration_days: 5 };
  assert.notEqual(patientInstruction(rx, 'ta'), patientInstruction(rx, 'en'), 'Tamil instructions differ from English ones');
});

test('the document declares its language, and English words inside it say so', () => {
  assert.match(source, /lang=\{documentLang\(lang\)\}/, 'the document root carries the language');
  assert.equal(/className=\{`doc-page rx-document[^`]*`\}/.test(source), true, 'and it is the element that does');

  // Medicine names stay English — the screen says so in as many words — so they are marked as such even
  // inside a Tamil document.
  assert.match(source, /<div className="rx-drug" lang="en">/, 'the medicine name is English');
  assert.match(source, /<div className="rx-salt rx-generic" lang="en">/, 'and the salt line under it');
  assert.match(source, /<div className="rx-lang" lang="en">\{patientInstruction\(rx, 'en'\)\}/,
    'the English copy printed under a translated direction is English');

  // Column headings: `Medicine`, `Qty`, `#` are English words; the dose heading comes from the sheet and is
  // in the patient's language, so that one inherits the document.
  for (const heading of ['#', 'Medicine']) {
    assert.match(source, new RegExp(`lang="en">${heading.replace('#', '#')}<`), `the ${heading} heading is English`);
  }
  assert.match(source, /lang="en">Qty</, 'the Qty heading is English');
  assert.match(source, /<th style=\{\{ width: 80 \}\}>\{sheet\.columns\.dose\}<\/th>/, 'the dose heading is not');
});

test('the language chips were already right, and stay right', () => {
  // This one was done in the first pass and is the pattern the rest of the document now follows.
  assert.match(source, /lang=\{l\.code\}/, 'each chip names its own language, so a screen reader switches voice');
});
