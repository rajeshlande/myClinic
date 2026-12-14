import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The phone layer, pinned.
 *
 * This app is a PWA on a reception tablet and a link in patients' hands, and the rules below are
 * the ones that decide whether it feels installed or embedded. None of them is visible in a
 * desktop browser or in device emulation — a sticky hover state, a grey tap flash, the page zooming
 * into a 14px field, a board sized against the largest viewport — which is exactly why they are
 * worth a test instead of a review. The audit that produced them, with what held up and what was
 * refused, is `docs/INTERACTION-AUDIT.md`.
 */

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const read = (p) => readFileSync(join(root, p), 'utf8');
const CSS = read('src/styles.css');
/** Comments stripped the same way: index.html explains that it does *not* disable zoom. */
const HTML = read('index.html').replace(/<!--[\s\S]*?-->/g, '');

/** Strip comments: this file explains these rules at length in them. */
const css = CSS.replace(/\/\*[\s\S]*?\*\//g, '');

/** Walk a stylesheet and hand back every rule with the media conditions around it. */
function walk(source) {
  const rules = [];
  const stack = [];
  let buffer = '';
  for (const ch of source) {
    if (ch === '{') {
      const head = buffer.trim();
      buffer = '';
      stack.push(head);
      if (head.startsWith('@media')) continue;
      continue;
    }
    if (ch === '}') {
      const head = stack.pop() ?? '';
      if (!head.startsWith('@media') && head) {
        rules.push({ selector: head, media: stack.filter((s) => s.startsWith('@media')).join(' ') });
      }
      buffer = '';
      continue;
    }
    if (stack.length && !stack[stack.length - 1].startsWith('@media')) {
      // inside a declaration block: the selector is what we kept, the body does not matter here
      continue;
    }
    if (stack.length && stack[stack.length - 1].startsWith('@media')) buffer += ch;
    else if (!stack.length) buffer += ch;
  }
  return rules;
}

test('every hover state is gated behind a device that can hover', () => {
  const rules = walk(css);
  const hovers = rules.filter((r) => r.selector.includes(':hover'));
  assert.ok(hovers.length > 30, `the stylesheet still has hover states (${hovers.length})`);
  const ungated = hovers.filter((r) => !/\(hover: hover\)/.test(r.media) || !/\(pointer: fine\)/.test(r.media));
  assert.deepEqual(ungated.map((r) => r.selector).slice(0, 5), [],
    'touch has no hover, so the browser fakes one and leaves it on after the tap — every :hover needs both conditions');
});

test('the tap flash, the landscape text inflation and the rubber band are handled once, on html', () => {
  const html = css.slice(css.indexOf('\nhtml {'));
  assert.match(html, /-webkit-tap-highlight-color: transparent/, 'a tapped button must not flash grey over its own :active state');
  assert.match(html, /-webkit-text-size-adjust: 100%/, 'iOS inflates body text in landscape without this');
  assert.match(css, /overscroll-behavior: none/, 'pull-to-refresh drags the whole shell out from under the tab bar');
  // and the inner scrollers keep their own bounce instead of chaining to the page
  assert.ok((css.match(/overscroll-behavior: contain/g) ?? []).length >= 4, 'inner scrollers use contain');
});

test('a field is 16px on a touch screen, because iOS zooms the page otherwise', () => {
  assert.match(css, /@media \(pointer: coarse\) \{[\s\S]*?font-size: max\(16px, var\(--fs-body\)\)/, 
    'the input font size is the fix; maximum-scale is not');
  assert.match(css, /--fs-body: 0\.875rem/, 'the desktop size it overrides is still 14px');
  // Never take zoom away from the people who need it.
  assert.equal(/maximum-scale|user-scalable/.test(HTML), false, 'zoom is not disabled in the viewport meta');
});

test('the status bar is the colour of the top of the page, not the brand', () => {
  // `--surface` is what `.topbar` is painted with, so it is what the status bar must be. A brand
  // teal bar above a white header is the loudest remaining "this is a website" tell, and it is
  // only visible in the installed app — which is why it is pinned here rather than remembered.
  const root = CSS.slice(CSS.indexOf(':root {'), CSS.indexOf(":root[data-theme='dark']"));
  const dark = CSS.slice(CSS.indexOf(":root[data-theme='dark']"));
  const surface = (block) => block.match(/--surface:\s*(#[0-9a-fA-F]{3,8})/)[1].toLowerCase();
  const light = surface(root);
  const night = surface(dark);

  const metas = [...HTML.matchAll(/<meta name="theme-color" content="([^"]+)" media="\(prefers-color-scheme: (light|dark)\)"/g)]
    .map((m) => [m[2], m[1].toLowerCase()]);
  assert.deepEqual(metas, [['light', light], ['dark', night]], 'the two theme-color values are the two top-of-page surfaces');

  const manifest = JSON.parse(read('public/manifest.webmanifest'));
  assert.equal(manifest.theme_color.toLowerCase(), light, 'the manifest agrees with the meta tag');
  assert.equal(manifest.background_color.toLowerCase(), '#f5f6f8', 'the splash background stays the app background');
  assert.notEqual(manifest.theme_color.toLowerCase(), '#0f766e', 'and it is no longer the brand colour');
});

test('the viewport meta covers the notch and the keyboard', () => {
  const meta = HTML.match(/<meta name="viewport" content="([^"]+)"/)?.[1] ?? '';
  assert.match(meta, /width=device-width/);
  assert.match(meta, /viewport-fit=cover/, 'without it the safe-area insets are all 0px');
  assert.match(meta, /interactive-widget=resizes-content/, 'the Android keyboard shrinks the viewport instead of covering it');
  assert.equal(/maximum-scale|user-scalable/.test(meta), false);
});

test('height is the visible height, never the largest one', () => {
  assert.equal((css.match(/\b100vh\b/g) ?? []).length, 0, '`100vh` is the viewport with the URL bar retracted, on load it overflows');
  assert.ok((css.match(/\b100dvh\b/g) ?? []).length >= 5, 'the shell and overlays track the dynamic viewport');
});

test('a safe-area inset never silently does nothing', () => {
  const insets = [...css.matchAll(/env\(safe-area-inset-[a-z]+/g)];
  assert.ok(insets.length > 5, 'the app pads for the notch and the home indicator');
  const withoutFallback = [...css.matchAll(/env\(safe-area-inset-[a-z]+\)/g)];
  assert.deepEqual(withoutFallback.map((m) => m[0]), [],
    'inside a calc() a missing fallback turns the whole expression into 0px on a device without insets');
});

test('controls are not selectable, and content is', () => {
  const rule = css.match(/button, \[role='button'\][^{]*\{[^}]*user-select: none[^}]*\}/);
  assert.ok(rule, 'a long-press on a button selects its label and pops the copy callout on iOS');
  assert.equal(/(^|\})\s*body\s*\{[^}]*user-select: none/.test(css), false, 'never on body: people copy numbers out of this app');
});

test('no UI animation sits over the 300ms budget without being an indicator', () => {
  const timings = [...css.matchAll(/(?:animation|transition)(?:-duration)?:\s*([^;]+);/g)].flatMap((m) => {
    const seconds = [...m[1].matchAll(/([0-9.]+)(ms|s)\b/g)].map((t) => (t[2] === 'ms' ? Number(t[1]) / 1000 : Number(t[1])));
    return seconds.map((value) => ({ value, declaration: m[0].trim() }));
  });
  const slow = timings.filter((t) => t.value > 0.3);
  // Spinners and skeleton shimmers loop for as long as the wait lasts; they are not UI transitions.
  const allowed = slow.filter((t) => /infinite|spin|sheen|shimmer/.test(t.declaration));
  assert.equal(slow.length, allowed.length, `over budget: ${slow.filter((t) => !allowed.includes(t)).map((t) => t.declaration).join(' | ')}`);
});

test('reduced motion is honoured, and the ease is out, not in', () => {
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/, 'motion is turned off for people who ask');
  // Gentler, not zero: the colour and opacity fades survive, the movement does not.
  const reduced = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'));
  const block = reduced.slice(0, reduced.indexOf('}') + 1);
  assert.match(block, /transition-property: color/, 'a control may still fade as it acknowledges a press');
  assert.match(block, /opacity/, 'and so may an overlay');
  assert.equal(/transition-duration: 0\.01ms/.test(block), false, 'but not by snapping everything to nothing');
  assert.match(block, /animation-iteration-count: 1/, 'and no animation loops for ever');
  assert.match(block, /animation-duration: 0\.01ms/, 'entrances land immediately instead of sliding in');
  assert.match(css, /\.record-skeleton \{ animation: none; \}/, 'the looping skeleton stops too');
  assert.equal(/(^|[^-\w])ease-in(?![-\w])/.test(css), false, '`ease-in` delays the first frames, which is the part people watch');
  assert.equal(/transition:\s*all\b/.test(css), false, '`transition: all` animates properties nobody meant to animate');
});

test('the public page draws its avatars from the library, not from a fourth inline copy', () => {
  const booking = read('src/pages/PublicBooking.jsx');
  assert.match(booking, /import \{[^}]*initials[^}]*\} from '\.\.\/lib\/logic\.mjs'/);
  assert.equal(/\.split\(' '\)\.map\(\(p\) => p\[0\]\)/.test(booking), false, 'the inline initials are gone');
  assert.match(booking, /className="pub-doc-avatar" aria-hidden="true"/, 'the name beside it is what a screen reader reads');
});
