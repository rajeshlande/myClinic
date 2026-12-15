import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { bookingApi, SAMPLE_SLUG, sampleBookingApi } from '../src/lib/public-booking.mjs';

/*
 * The sample booking page (1.88.0).
 *
 * The marketing page's "Patient booking page" link pointed at `/book/sunrise-multispecialty`: a slug that
 * exists only in the demo workspace in this browser. On the deployed site there is a Supabase client, so the
 * link went live, found nothing, and answered "No clinic is published at this address" — the one link that
 * promises "this is what your patient sees" refused to show anything.
 *
 * The fix is one page, two sources. What these tests hold, because a reviewer should not have to click:
 *
 *   1. the sample reads the demo clinic and never a network;
 *   2. nothing on the sample can write — a fake reference on a marketing page is worse than no page;
 *   3. it answers on its own address only, so a real clinic's slug cannot be worn by a fictional practice;
 *   4. it is a route and a prop, not a query parameter: the address a real patient is sent can never become
 *      a sample.
 */

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

test('the sample page reads, and every write refuses in words', async () => {
  for (const write of ['book', 'cancel', 'claim']) {
    await assert.rejects(
      async () => sampleBookingApi[write]({ slug: SAMPLE_SLUG }),
      /sample/i,
      `${write} must refuse on a sample, not silently pretend to work`,
    );
  }
  // The reads a visitor may use are the harmless ones: the diary, the board, and a reference they already
  // hold. None of them writes and none of them names anybody.
  for (const read of ['profile', 'busy', 'board', 'lookup', 'token', 'byCode']) {
    assert.equal(typeof sampleBookingApi[read], 'function', `${read} is part of the sample`);
  }
  assert.equal(await sampleBookingApi.mode(), 'sample');
});

test('the sample and the live API have the same shape', () => {
  // A method added to one and forgotten in the other is the bug this catches: the page calls through a
  // single `api` binding, so a missing method would crash the sample on a screen nobody tests by hand.
  assert.deepEqual(Object.keys(sampleBookingApi).sort(), Object.keys(bookingApi).sort());
});

test('the sample clinic answers on its own address, and no other', async () => {
  const mine = await sampleBookingApi.profile(SAMPLE_SLUG);
  assert.ok(mine, 'the sample clinic exists');
  assert.equal(mine.enabled, true);
  assert.ok(Array.isArray(mine.doctors) && mine.doctors.length > 0, 'and has doctors to book with');
  // A stranger typing a real clinic's slug into `/sample/booking` must not be shown a fictional practice
  // wearing that name — the sample answers with the sample clinic or not at all.
  const other = await sampleBookingApi.profile('some-real-clinic');
  assert.equal(other?.clinic?.slug, SAMPLE_SLUG);
});

test('the route is a route, and the source is a prop', () => {
  const app = read('../src/App.jsx');
  assert.match(app, /<Route path="\/sample\/booking" element=\{<PublicBooking sample \/>\}/,
    'the sample is its own address');
  const page = read('../src/pages/PublicBooking.jsx');
  assert.match(page, /export default function PublicBooking\(\{ sample = false \}/,
    'the page takes the source as an argument');
  assert.match(page, /const api = sample \? sampleBookingApi : bookingApi;/, 'and chooses once');
  assert.doesNotMatch(page, /location\.(search|hash)[\s\S]{0,120}sample/i,
    'nothing about it may be reachable from the address bar of a real booking link');
});

test('the sample is opened as a patient screen, never through the staff shell', () => {
  // The regression this exists for: `/sample/booking` was routed, built, and linked — and then rendered the
  // marketing page, because `PUBLIC_SCREEN` is what decides whether the app asks for a session first, and
  // `/sample` was not in it. Outside that list the route met the staff shell's catch-all and redirected to
  // `/`. So the pattern is evaluated here, not read.
  const app = read('../src/App.jsx');
  const literal = app.match(/const PUBLIC_SCREEN = (\/.*?\/);/)?.[1];
  assert.ok(literal, 'the public-screen list is a single regular expression');
  const publicScreen = new RegExp(literal.slice(1, literal.lastIndexOf('/')), '');
  for (const path of ['/sample/booking', '/book/a-clinic', '/booking/ABC123', '/board/a-clinic']) {
    assert.equal(publicScreen.test(path), true, `${path} is a patient screen`);
  }
  for (const path of ['/app/dashboard', '/', '/samples']) {
    assert.equal(publicScreen.test(path), false, `${path} is not the patient surface`);
  }
});

test('the sample cannot be mistaken for a clinic', () => {
  const page = read('../src/pages/PublicBooking.jsx');
  // A band, in words, before the diary.
  assert.match(page, /className="pub-sample" role="note"/, 'the band is on the page');
  assert.match(read('../src/styles.css'), /\.pub-sample \{[\s\S]{0,240}border: 1\.5px solid/,
    'and it is outlined, so it survives a monochrome screenshot');
  // No tab strip (the waiting room is a different screen), no live lookup, and a button that cannot fire.
  assert.match(page, /\{sample \? null : <PublicTabs/, 'no tabs on a sample');
  assert.match(page, /disabled=\{!time \|\| sample\}/, 'confirming is switched off');
  assert.match(page, /In a real clinic this button books the slot/, 'and says why');
});

test('the marketing page links to the sample, not to a slug that does not exist', () => {
  const landing = read('../src/pages/Landing.jsx');
  const menu = read('../src/lib/responsive.mjs');
  for (const [file, body] of [['Landing.jsx', landing], ['responsive.mjs', menu]]) {
    assert.match(body, /\/sample\/booking/, `${file} links to the sample`);
    assert.doesNotMatch(body, /\/book\/sunrise/, `${file} no longer links to a demo-only slug`);
  }
  assert.match(landing, /Sample booking page/, 'and says that it is one');
  assert.match(read('../src/lib/page-title.mjs'), /\['\/sample', 'Sample booking page'\]/,
    'the tab can name the route');
});

test('the service worker is never read from the HTTP cache', () => {
  // GitHub Pages says `cache-control: max-age=600` for every file, so without this a clinic can be pinned to
  // yesterday's build for ten minutes after a deploy. The versioned URL is the first half; this is the other.
  assert.match(read('../src/lib/pwa.jsx'), /updateViaCache: 'none'/);
  assert.match(read('../src/components/WaitingRoomTab.jsx'), /updateViaCache: 'none'/,
    'the waiting room registers the same worker, so it needs the same rule');
});
