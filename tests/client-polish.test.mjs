import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

/*
 * The 1.79.1 polish pass, pinned.
 *
 * Every item here is one line of CSS or one sentence, which is exactly the kind that comes back:
 * nobody diffs a letter-spacing, so nothing stops an uppercase label reappearing on the settings
 * rail or a tenth chip rejoining the landing strip. These tests are the only memory of the reasons.
 *
 * The rules are the ones `references/signs.md` in the unslop skill names — uppercase wide-tracked
 * labels, negative tracking on small text, gradient washes, a hero strip that repeats the page
 * under it, a caveat printed above the numbers it is about.
 */

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(ROOT, p), 'utf8');

const CSS = read('src/styles.css');
const LANDING = read('src/pages/Landing.jsx');
const DASHBOARD = read('src/pages/Dashboard.jsx');
const LAYOUT = read('src/components/AppLayout.jsx');
const LOGIN = read('src/pages/Login.jsx');
const WATCHER = read('src/components/FaultWatcher.jsx');
const MFA = read('src/lib/mfa.mjs');

/** The declaration block whose selector is exactly `selector`, or null. */
function block(selector) {
  const start = CSS.indexOf(`\n${selector} {`);
  if (start < 0) return null;
  const end = CSS.indexOf('}', start);
  return CSS.slice(start, end);
}

/* ----------------------------------------------------------------- type */

test('the settings rail label is sentence case at 600, like every other group label', () => {
  const rail = block('.settings-rail-label');
  assert.ok(rail, '.settings-rail-label still exists');
  assert.doesNotMatch(rail, /text-transform:\s*uppercase/, 'no uppercase label in a rail');
  assert.doesNotMatch(rail, /font-weight:\s*[89]00/, 'no 800 weight on a 12px label');
  assert.match(rail, /letter-spacing:\s*0\.02em/, 'a whisper of tracking, not 0.09em');
  assert.match(rail, /font-weight:\s*600/);

  // The nav groups above the rail set the house treatment; a rail that disagrees is the drift.
  const nav = block('.nav-label');
  assert.match(nav, /font-weight:\s*600/);
  assert.doesNotMatch(nav, /text-transform/);
});

test('the clinic name under the brand is not set in uppercase wide tracking', () => {
  // Uppercase at 0.08em was wider than the name it holds and truncated it to
  // "SUNRISE MULTISPE…" in the sidebar it labels.
  const sub = block('.brand-sub');
  assert.ok(sub);
  assert.doesNotMatch(sub, /text-transform:\s*uppercase/);
  assert.doesNotMatch(sub, /letter-spacing:\s*0\.0[5-9]em/);
});

test('no small text carries negative tracking', () => {
  // Negative tracking on 0.8rem type is a heading habit applied to a label: the
  // appointment time is the case that was fixed, so the whole stylesheet is checked.
  const offenders = [...CSS.matchAll(/^[^@\n][^\n{]*\{([^}]*)\}/gm)]
    .filter(([, body]) => /letter-spacing:\s*-\d/.test(body))
    .filter(([, body]) => /font-size:\s*(0?\.\d+rem|\d+px|var\(--fs-tiny\)|var\(--fs-small\))/.test(body))
    .map(([rule]) => rule.trim().split('{')[0].trim());
  assert.deepEqual(offenders, [], 'negative tracking belongs on display sizes only');
});

/* -------------------------------------------------------------- surfaces */

test('there is no gradient surface left on a card', () => {
  // `.card.feature` was a brand-50-to-surface wash. A gradient behind running text is
  // the "template look" sign, and the card already has an edge to distinguish it.
  for (const selector of ['.card.feature', '.card.tinted', '.card', '.card.subtle']) {
    const rule = block(selector);
    if (!rule) continue;
    assert.doesNotMatch(rule, /linear-gradient|radial-gradient/, `${selector} is flat`);
  }
  assert.match(block('.card.feature'), /background:\s*var\(--surface\)/);
  assert.match(block('.card.feature'), /border-color:\s*var\(--brand-300\)/);

  // The rest of the stylesheet's gradients, named so a new one cannot arrive quietly.
  // Each is a material, not a decoration behind running text:
  //   .record-skeleton — the loading shimmer, which is what a skeleton is for;
  //   .mk-final        — the closing band on the marketing page, white text on dark;
  //   .logo-preview    — the transparency checkerboard, which is a pattern, not a fade;
  //   .settings-rail   — 55% tonal step between two surfaces, no colour involved;
  //   .waitboard       — the board's stage light, kept on purpose (DESIGN.md §6);
  //   .rx-crop::after  — the landing hero's crop, which is the whole point of the frame: it says
  //                      the sheet continues past the edge. Direction B, 2026-12-14.
  const gradientRules = [...CSS.matchAll(/^([^@\n][^\n{]*)\{([^}]*)\}/gm)]
    .filter(([, , body]) => /(?:linear|radial|conic)-gradient\(/.test(body))
    .map(([rule]) => rule.trim().split('{')[0].trim().split(',')[0].trim());
  assert.deepEqual(
    [...new Set(gradientRules)].sort(),
    ['\.logo-preview', '\.mk-final', '\.record-skeleton', '\.rx-crop::after', '\.settings-rail', '\.waitboard']
      .sort()
      .map((s) => s.replaceAll('\\.', '.')),
    'a new gradient rule appeared, or one of the six left',
  );
});

/* ---------------------------------------------------------------- copy */

test('a background-fault toast does not promise a console that holds nothing', () => {
  // `noteFault` records into a ring and never prints, so "the detail is in the browser
  // console" sent people to an empty console. The record is real; name how to read it.
  assert.doesNotMatch(WATCHER, /the detail is in the browser console/);
  assert.match(WATCHER, /myclinicFaults\(\)/, 'the toast names the helper that shows the record');
  assert.match(WATCHER, /Nothing you typed was lost/, 'and still says the reassuring part');
});

test('the signed-out MFA read asks for the session before it asks GoTrue', () => {
  // On the deployed landing page this call ran with no session, answered
  // "Auth session missing!" and raised the toast a visitor saw: a fault that was not one.
  const body = MFA.slice(MFA.indexOf('export async function readMfaState'));
  const guard = body.indexOf('getSession()');
  const call = body.indexOf('listFactors()');
  assert.ok(guard > -1, 'the read starts by asking whether there is a session');
  assert.ok(call > guard, 'and only then asks GoTrue for the factors');
  assert.match(body.slice(0, call), /if \(!sessionData\?\.session\)/, 'the guard returns early');
  assert.doesNotMatch(body.slice(0, call), /noteFault/, 'a signed-out visitor is not a fault');
  // A real failure still reports.
  assert.match(body, /noteFault\(e, 'Reading two-step verification state'\)/);
});

test('the login subtitle describes the action, not the person’s mood', () => {
  assert.doesNotMatch(LOGIN, /Welcome back/, 'no greeting as a headline');
  assert.match(LOGIN, /sub="Sign in to your clinic workspace\."/);
});

test('the header search says what it is and keeps the shortcut out of the button', () => {
  assert.match(LAYOUT, />Search<\/span>/, 'the visible label is one word');
  assert.doesNotMatch(LAYOUT, /<kbd[^>]*>⌘K<\/kbd>/, 'no fake keyboard chip drawn inside the button');
  assert.match(LAYOUT, /title="Search patients, invoices — ⌘K"/, 'the real shortcut is in the tooltip');
  // …and it is a real shortcut, which is why the tooltip may name it.
  assert.match(LAYOUT, /e\.key\.toLowerCase\(\) === 'k'/);
});

test('the plan card mark is an icon, not a sparkle', () => {
  assert.doesNotMatch(LAYOUT, /<Sparkles/, 'no sparkle on a subscription box');
  assert.match(LAYOUT, /<CalendarClock size=\{13\}/, 'a clock-shaped calendar for a trial that ends');
});

/* --------------------------------------------------------------- layout */

test('the landing strip is a shortlist, not a second table of contents', () => {
  const strip = LANDING.slice(LANDING.indexOf('className="mk-strip"'));
  const labels = (strip.slice(0, strip.indexOf('mk-section')).match(/'[^']+'/g) ?? []).map((s) => s.slice(1, -1));
  assert.equal(labels.length, 5, `five labels, found ${labels.length}: ${labels.join(', ')}`);
  assert.equal(new Set(labels).size, labels.length, 'and no repeats');

  // The six cards below already name every module; a chip that repeats one is noise.
  const featureTitles = [...LANDING.matchAll(/\{ icon: \w+, title: '([^']+)'/g)].map((m) => m[1].toLowerCase());
  for (const label of labels) {
    assert.ok(
      !featureTitles.some((title) => title === label.toLowerCase()),
      `"${label}" is already a heading below`,
    );
  }
});

test('the dashboard caveat sits under its chart, folded, not above the KPIs', () => {
  const kpis = DASHBOARD.indexOf('grid kpis');
  const disclosure = DASHBOARD.indexOf('className="note-disclosure"');
  assert.ok(disclosure > kpis, 'the caveat comes after the KPI block it used to sit above');
  assert.ok(
    DASHBOARD.indexOf('Revenue vs billed') < disclosure,
    'and after the chart it is about',
  );
  assert.match(DASHBOARD, /<summary>How the chart above is counted<\/summary>/);
  assert.doesNotMatch(DASHBOARD, /Do not use them for collection reconciliation/, 'the standing warning is gone');
  assert.match(DASHBOARD, /These are billed figures, not a record of what came into the drawer/, 'and still refuses to be a collection total');
  // The disclosure does not name a screen either: a capability-guarded shortcut was removed from
  // this page in v1.26.0 so reconciliation would stop competing with "Issue token", and
  // tests/rbac.test.mjs fails on the literal string coming back.
  assert.doesNotMatch(DASHBOARD, /Day close/);
  assert.match(CSS, /\.note-disclosure > summary \{ cursor: pointer; list-style: none;/);
});
