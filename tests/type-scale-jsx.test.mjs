import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 1.77.0 — the type scale had a hole, and it was in JSX.
 *
 * `tests/type-scale.test.mjs` reads `src/styles.css` and nothing else, so the ramp it calls "the only way in" was
 * only the only way in *from CSS*. Thirty-five `fontSize` props are written in JSX, where the stylesheet cannot see
 * them, cannot override them without `!important`, and cannot move them when a step changes — the stylesheet already
 * carries the app's only `!important` font-size for exactly that reason. 1.79.0 cleared the last two that were under the floor — see the two waivers this file used to carry.
 *
 * This file does not resize anything either. It makes the JSX sizes a list with a reason each, so that:
 *   - a new inline size fails until someone writes a sentence about why it exists;
 *   - an inline size equal to a ramp step is a failure, because that is the drift the token exists to stop;
 *   - a size under 12px must name the box that makes it impossible, not "it looked fine".
 */

// `fileURLToPath`, not `.pathname`: a URL pathname is not a filesystem path on Windows (/C:/… -> C:\C:\…).
const ROOT = fileURLToPath(new URL('..', import.meta.url));

function jsxFiles(dir = join(ROOT, 'src')) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...jsxFiles(full));
    else if (entry.name.endsWith('.jsx')) out.push(full);
  }
  return out.sort();
}

/** Every `fontSize:` in the app's JSX, as file + the value exactly as written. */
function inlineSizes() {
  const found = [];
  for (const file of jsxFiles()) {
    const source = readFileSync(file, 'utf8');
    const relative = file.slice(ROOT.length);
    // A quoted value may contain commas (clamp), so it is read as a string first and only then as a bare token.
    for (const match of source.matchAll(/fontSize:\s*(?:'([^']*)'|([^,}\n]+))/g)) {
      const value = match[1] !== undefined ? `'${match[1]}'` : match[2].trim();
      const line = source.slice(0, match.index).split('\n').length;
      found.push({ file: relative, value, line });
    }
  }
  return found;
}

const found = inlineSizes();

/** The ramp, as computed at the browser's default 16px root — `html` declares no font-size, so 1rem is 16px. */
const STEPS = [
  { token: 'var(--fs-tiny)', px: 12 },
  { token: 'var(--fs-small)', px: 13 },
  { token: 'var(--fs-body)', px: 14 },
  { token: 'var(--fs-card-title)', px: 16 },
  { token: 'var(--fs-section)', px: 16 },
];

/**
 * Every inline size, with the reason it is not a step of the ramp. Keyed by file and the value as written,
 * with a count, so that a second copy in the same file is still a new decision.
 */
const INLINE_SIZES = [
  // Display headings: the largest thing on their own page, and a clamp() no single step can express.
  { file: 'src/pages/Landing.jsx', value: "'clamp(1.5rem, 1.1rem + 1.4vw, 2.1rem)'", count: 2, section: true, why: "a marketing display heading that scales with the viewport; a clamp() is the opposite of a fixed step" },
  { file: 'src/pages/Landing.jsx', value: "'clamp(1.4rem, 1.1rem + 1vw, 1.9rem)'", count: 1, section: true, why: "the same display heading one level down, on the how-it-works section" },
  { file: 'src/pages/Landing.jsx', value: "'clamp(1.3rem, 1rem + 1vw, 1.8rem)'", count: 1, section: true, why: "the closing call to action heading, on the dark panel" },
  { file: 'src/pages/Setup.jsx', value: "'clamp(1.6rem, 1.3rem + 1.4vw, 2.2rem)'", count: 1, section: true, why: "the one heading of a first-run screen that is not inside the app shell" },
  { file: 'src/components/AuthShell.jsx', value: "'1.5rem'", count: 1, section: true, why: "the auth panel is a marketing surface with its own ramp, the way .document-demo sits outside the app ramp" },
  { file: 'src/components/AuthShell.jsx', value: "'1.62rem'", count: 1, section: true, why: "the sign-in card title, sized against the dark panel rather than the app" },
  { file: 'src/components/AuthShell.jsx', value: "'0.9rem'", count: 1, section: true, why: "marketing body copy on the dark panel, which is not the workspace ramp" },
  { file: 'src/components/AuthShell.jsx', value: "'0.86rem'", count: 1, section: true, why: "a feature line on the dark panel, marked by its icon rather than by a type step" },
  { file: 'src/components/LicenseBanner.jsx', value: "'0.86rem'", count: 1, section: true, why: "the licence banner is a strip above the shell, not a card inside it" },
  { file: 'src/pages/Landing.jsx', value: "'0.94rem'", count: 1, section: true, why: "a feature-card title on the marketing page, ranked against the heading above it" },

  // One value given its own size: a number read across a desk, a total under a form.
  { file: 'src/components/QueueToken.jsx', value: "26", count: 1, why: "the token number, read from a chair two metres away: larger than any heading step" },
  { file: 'src/pages/Queue.jsx', value: "'1.7rem'", count: 1, why: "the same token number on the board seat card, so the desk and the board agree at a glance" },
  { file: 'src/components/TokenForm.jsx', value: "'1.7rem'", count: 1, why: "the token the desk has just issued: the one number on that screen" },
  { file: 'src/components/InvoiceForm.jsx', value: "'1.1rem'", count: 1, why: "the running total under the line items, whose neighbours are labels rather than amounts" },
  { file: 'src/pages/PatientDetail.jsx', value: "'1.35rem'", count: 1, why: "money owed on the patient header, sized to be seen before the name is read" },
  { file: 'src/pages/Subscription.jsx', value: "'1.35rem'", count: 1, why: "the plan name on the subscription card, which is the answer that card exists to give" },
  { file: 'src/pages/Subscription.jsx', value: "'1.4rem'", count: 1, why: "a plan price in the catalogue, where two prices are compared side by side" },
  { file: 'src/pages/Subscription.jsx', value: "'1.3rem'", count: 1, why: "the current price tile, one step below the catalogue beside it so the eye ranks them" },
  { file: 'src/components/settings/PlanDataTab.jsx', value: "'1.5rem'", count: 2, why: "the plan fact tiles: a word and an amount at one size because they are one fact" },
  { file: 'src/pages/Team.jsx', value: "'0.98rem'", count: 1, why: "a team member name a hair above body size, so the row reads name first and role second" },
  { file: 'src/components/AppLayout.jsx', value: "'0.95rem'", count: 1, why: "the clinic name in the sidebar, set against the nav labels rather than the body" },

  // A card heading whose size belongs to the card, not the page.
  { file: 'src/components/LockScreen.jsx', value: "'1.05rem'", count: 1, why: "a lock-screen card heading: that screen has one card, and its heading is not a section title" },
  { file: 'src/components/MfaGate.jsx', value: "'1.05rem'", count: 2, why: "the same lock-screen card heading and its six-digit code, letter-spaced: a mark, not a sentence" },
  { file: 'src/pages/Subscription.jsx', value: "'1.05rem'", count: 3, why: "a date and a plan name that must sit level with each other on the renewal card" },

  // Drawn into an SVG, where the app already writes px (`.chart .axis-label` is 12px for the same reason).

  // Computed, so there is no number to put on a ramp.
  { file: 'src/components/Branding.jsx', value: "Math.round(size * 0.4)", count: 1, computed: true, why: "the avatar initial is 40% of the avatar: a function of size rather than a step" },

  // 1.79.0 removed the last two sub-12px inline sizes rather than re-waiving them. The donut label was
  // waived as "16 characters inside a 114px inner diameter"; the rendered pass measured it at 92 units in
  // a 113.8-unit chord, so the box was never the constraint and it is `var(--fs-tiny)` now. The tab-bar
  // badge was waived with the fix already written down — "the honest fix is a bigger pill" — so the pill
  // is 18px instead of 15px and the count is 12px type. Both are tokens, so both left this list.
];

const sizeOf = (value) => {
  const rem = value.match(/^'([\d.]+)rem'$/);
  if (rem) return Number(rem[1]) * 16;
  const px = value.match(/^([\d.]+)$/);
  return px ? Number(px[1]) : null;
};

test('every inline font size is on record, with a reason', () => {
  assert.ok(found.length >= 30, `expected the whole app, scanned ${found.length} inline sizes`);
  const budget = new Map();
  for (const entry of INLINE_SIZES) {
    const key = `${entry.file}\u0000${entry.value}`;
    assert.ok(!budget.has(key), `${entry.file} ${entry.value} is listed twice — merge the counts`);
    assert.ok(entry.why.length > 40, `${entry.file} ${entry.value}: say what the size is for, not that it is fine`);
    budget.set(key, entry.count);
  }
  for (const size of found) {
    // A step of the ramp is always allowed: that is the answer this test wants.
    if (size.value.startsWith("'var(--fs-")) continue;
    const key = `${size.file}\u0000${size.value}`;
    const allowed = budget.get(key) ?? 0;
    assert.ok(allowed > 0,
      `${size.file}:${size.line} sets fontSize: ${size.value} — that size is not on record. `
      + 'If it is a step, use var(--fs-…); if not, add it to INLINE_SIZES with the reason.');
    budget.set(key, allowed - 1);
  }
  const unused = [...budget].filter(([, left]) => left !== 0).map(([key, left]) => `${key.split('\u0000').join(' ')} (${left} unaccounted)`);
  assert.deepEqual(unused, [], `these entries no longer match the source — remove them from INLINE_SIZES:\n${unused.join('\n')}`);
});

test('no inline size is a ramp step written by hand', () => {
  const twins = found.filter((size) => STEPS.some((step) => sizeOf(size.value) === step.px));
  assert.deepEqual(twins.map((t) => `${t.file}:${t.line} ${t.value}`), [],
    'these equal a step of the ramp — use the token, so changing the step moves them');
});

test('nothing inline is under 12px without naming the box that bound it', () => {
  const recorded = new Set(INLINE_SIZES.filter((e) => e.small).map((e) => `${e.file}\u0000${e.value}`));
  for (const size of found) {
    const px = sizeOf(size.value);
    if (px === null || px >= 12) continue;
    assert.ok(recorded.has(`${size.file}\u0000${size.value}`),
      `${size.file}:${size.line} is ${px}px with no box named as the reason`);
    const entry = INLINE_SIZES.find((e) => e.file === size.file && e.value === size.value);
    assert.match(entry.why, /\d+px|px\b/, `${size.file} ${size.value}: a sub-12px size has to name the measurement that forces it`);
  }
});

test('the count of hand-written sizes may only shrink', () => {
  // The ramp is the answer; this number is the size of the question that is left. 1.77.0 converted the two that were
  // exactly `--fs-tiny` (12px) written as a number, recorded the other thirty-three, and 1.79.0 converted the last
  // two that were under 12px outright. Lowering this number means converting; raising it needs a sentence in INLINE_SIZES and this line.
  //
  // 1.83.0's chart pass lowered it to thirty by deleting the donut's centre value rather than converting it: the
  // centre is HTML sized by `.donut-center` now, so there is no inline size there to account for at all. The four
  // ramp-valued inline sizes that used to live in `Charts.jsx` went the same way — into classes — which is why the
  // "stay converted" floor that used to sit here has nothing left to guard. The test beside this one is what keeps a
  // ramp step from being written inline again.
  const byHand = found.filter((size) => !size.value.startsWith("'var(--fs-"));
  assert.ok(byHand.length <= 30, `${byHand.length} inline sizes written by hand — this may only shrink`);
});
