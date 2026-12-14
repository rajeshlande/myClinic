/**
 * The class, not the instance.
 *
 * Supabase installs `pgcrypto` (and `pg_trgm`, where it is preinstalled) into the `extensions` schema, so
 * `create extension if not exists …` is a silent no-op there and an unqualified `digest()` inside a
 * function whose `search_path` is only `public` raises 42883 at call time. That is not theoretical: on
 * 2026-12-14 the deployed project answered `function digest(text, unknown) does not exist` on every public
 * booking door, and the same scan then found `public_book` (gen_random_bytes) and
 * `search_medicine_brands` (similarity) with the same defect, both of which the first fix missed.
 *
 * This test reads the file rather than trusting a list, so a function added later with the same mistake
 * fails here instead of at a patient's booking page.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const schema = readFileSync(join(root, 'supabase/schema.sql'), 'utf8');

/** Functions that only exist once an extension is installed. `gen_random_uuid` and `md5` are core. */
const EXTENSION_FUNCTIONS = [
  'digest', 'gen_random_bytes', 'crypt', 'gen_salt', 'hmac', 'pgp_sym_encrypt',
  'similarity', 'word_similarity', 'show_trgm', 'unaccent', 'uuid_generate_v4', 'uuid_generate_v1',
];

/** Every `create or replace function` block: header up to the dollar-quote tag, then the body. */
function blocks(source) {
  const out = [];
  const start = /create or replace function (public\.[a-z_0-9]+)\s*\(/gi;
  let match;
  while ((match = start.exec(source))) {
    const after = source.slice(match.index + match[0].length);
    const tag = /\bas\s+(\$[A-Za-z_0-9]*\$)/.exec(after);
    if (!tag) continue;
    const bodyStart = match.index + match[0].length + tag.index + tag[0].length;
    const bodyEnd = source.indexOf(tag[1], bodyStart);
    out.push({
      name: match[1],
      line: source.slice(0, match.index).split('\n').length,
      header: source.slice(match.index, bodyStart),
      body: source.slice(bodyStart, bodyEnd === -1 ? source.length : bodyEnd),
    });
  }
  return out;
}

const callsExtension = (body) => EXTENSION_FUNCTIONS.some((fn) =>
  new RegExp(`(?<![a-z_.])${fn}\\s*\\(`).test(body));

test('every function that calls an extension function can see `extensions`', () => {
  const offenders = blocks(schema)
    .filter((b) => callsExtension(b.body))
    .filter((b) => !/search_path\s*=\s*public\s*,\s*extensions/.test(b.header))
    .map((b) => `${b.name} (line ${b.line}) — ${/search_path/.test(b.header) ? 'search_path is public only' : 'no search_path pinned'}`);

  assert.deepEqual(offenders, [],
    `these would raise 42883 on a project where the extension lives in \`extensions\`:\n${offenders.join('\n')}`);
});

test('the scan would notice, so a clean answer means something', () => {
  // A guard against the test itself becoming vacuous: the list must find the functions it is looking for.
  const found = blocks(schema).filter((b) => callsExtension(b.body)).map((b) => b.name);
  assert.ok(found.includes('public.anon_rate_hit'));
  assert.ok(found.includes('public.public_book'));
  assert.ok(found.includes('public.search_medicine_brands'));
  assert.ok(found.length >= 3, `expected at least three such functions, found ${found.length}`);
});

test('§47 changes the search path of the ones a project at 46 already has', () => {
  for (const signature of [
    'public.anon_rate_hit(text, text, integer, integer, integer)',
    'public.new_booking_ref(text, integer)',
    'public.public_book(text, uuid, date, time, text, text, text, uuid)',
    'public.search_medicine_brands(text, integer)',
  ]) {
    assert.match(schema, new RegExp(`alter function ${signature.replace(/[()]/g, '\\$&')} set search_path = public, extensions`),
      `§47 does not re-point ${signature}`);
  }
});
