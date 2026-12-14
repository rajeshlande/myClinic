import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

/**
 * The floor docs/UI-STANDARDS.md §5.1 states: 40px for any control, 44px for a menu row,
 * on any screen a thumb can reach.
 *
 * The rendered audit on a 390px phone found 125 controls under it. They were not spread
 * over the app — they were the compact variants and the pill rails, each a rule that had
 * been sized for a mouse and then inherited by the phone layer. Fixing them once is worth
 * little if the next compact variant is free to start at 38 again, so this file holds the
 * line in the two places a fix can silently come undone: the stylesheet, and the two
 * controls whose size lives in JSX rather than CSS.
 *
 * What this file cannot do: run the browser. `audit/run-rendered-pass.py` measures the real
 * layout and remains the proof; these are the tripwires that keep it passing.
 */

const FLOOR = 40;

/** Every rule in the stylesheet, with the media conditions it sits inside. */
function parseRules(css) {
  const source = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = [];
  const stack = [];
  const braces = /[{}]/g;
  let last = 0;
  let match;
  while ((match = braces.exec(source))) {
    const chunk = source.slice(last, match.index).trim();
    if (match[0] === '{') {
      stack.push(chunk);
    } else {
      const selector = stack.pop();
      if (selector && !selector.startsWith('@')) {
        rules.push({
          media: stack.filter((s) => s.startsWith('@media')).join(' '),
          selector,
          body: chunk,
        });
      }
    }
    last = match.index + 1;
  }
  return rules;
}

/** Contexts where the input device is a finger, not a mouse. */
const TOUCH = /max-width:\s*(560|620|700|900)px|pointer:\s*coarse/;

/** Selectors that render something a user is expected to hit. */
const INTERACTIVE =
  /\.btn\b|\.icon-btn\b|\.segmented button|\.settings-rail-item|\.mk-menu-btn|\.skip-link|\.brand\b|\.nav-item|\.tabbar|\.tab\b|\.chip\b|\.switch\b/;

const SIZES = /(?:min-height|min-width|height|width)\s*:\s*(\d+(?:\.\d+)?)px/g;

test('no thumb target is declared below the floor in a phone or touch block', async () => {
  const css = await readFile(new URL('../src/styles.css', import.meta.url), 'utf8');
  const offenders = [];
  for (const rule of parseRules(css)) {
    if (!TOUCH.test(rule.media) || !INTERACTIVE.test(rule.selector)) continue;
    for (const [, value] of rule.body.matchAll(SIZES)) {
      if (Number(value) < FLOOR) {
        offenders.push(`${rule.selector} → ${value}px inside ${rule.media}`);
      }
    }
  }
  assert.deepEqual(offenders, [], `controls under ${FLOOR}px on touch:\n${offenders.join('\n')}`);
});

test('the specific controls the 390px audit flagged each carry a declaration at the floor', async () => {
  const css = await readFile(new URL('../src/styles.css', import.meta.url), 'utf8');
  const rules = parseRules(css);
  const atFloor = (selectorPattern) =>
    rules
      .filter((r) => selectorPattern.test(r.selector))
      .some((r) => [...r.body.matchAll(SIZES)].some(([, v]) => Number(v) >= FLOOR));

  // 38px and 36px before this change; 58 and 30 controls respectively in the audit.
  assert.ok(atFloor(/^\.btn\.sm$/), '.btn.sm');
  assert.ok(atFloor(/^\.icon-btn\.sm$/), '.icon-btn.sm');
  // 30px — the Day/Week/List row on the appointments screen, 17 controls.
  assert.ok(atFloor(/^\.segmented button$/), '.segmented button');
  // 36.2px — ten tabs in the settings rail.
  assert.ok(atFloor(/^\.settings-rail-item$/), '.settings-rail-item');
  // The public screens a patient opens first: the menu button, the nav button, the logo.
  assert.ok(atFloor(/\.mk-menu-btn/), '.mk-menu-btn');
  assert.ok(atFloor(/\.mk-nav \.btn/), '.mk-nav .btn');
  assert.ok(atFloor(/\.mk-nav \.brand/), '.mk-nav .brand');
  // 39.5px, keyboard-only, and still a target.
  assert.ok(atFloor(/\.skip-link/), '.skip-link');
  // 36px in the phone layer, which the selector specificity made easy to miss.
  assert.ok(atFloor(/\.recent-chips > \.btn/), '.recent-chips > .btn');
});

test('the two controls sized in JSX are at the floor too', async () => {
  // These are inline styles on components, not classes, so the stylesheet test above cannot
  // see them and the rendered pass is the only other witness. Both were measured: the brand
  // swatch was a 26px button containing a 26px swatch, the day-off chip 52×34.
  const clinicTab = await readFile(new URL('../src/components/settings/ClinicTab.jsx', import.meta.url), 'utf8');
  const swatch = clinicTab.slice(clinicTab.indexOf('aria-label={`Brand colour'), clinicTab.indexOf('Brand colour') + 900);
  assert.match(swatch, /width:\s*40/, 'brand colour button width');
  assert.match(swatch, /height:\s*40/, 'brand colour button height');

  const hours = await readFile(new URL('../src/components/HoursEditor.jsx', import.meta.url), 'utf8');
  const chip = hours.slice(hours.indexOf('minWidth: 52'));
  assert.match(chip.slice(0, 200), /minHeight:\s*\d+/, 'day-off chip min-height');
  const minHeight = Number(chip.match(/minHeight:\s*(\d+)/)[1]);
  assert.ok(minHeight >= FLOOR, `day-off chip is ${minHeight}px`);
});
