import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

/**
 * Getting there without a mouse.
 *
 * The workspace — the part of this product staff live in — had no `main` landmark, no skip link, no
 * navigation landmark around its twelve sidebar links, and it left focus on the sidebar link it was
 * pressed from. A keyboard user pressed Tab twenty times per page to reach the first row of the queue,
 * and a screen reader's landmark list showed exactly one region: the phone tab bar.
 *
 * Every one of these is source-level, so every one of these can be pinned without a browser.
 */

// Comments stripped: a comment that explains a landmark is not a landmark. The first version of this
// test counted `<main>` inside the prose above the element and failed on its own documentation.
const layout = (await readFile(new URL('../src/components/AppLayout.jsx', import.meta.url), 'utf8'))
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/^\s*\/\/.*$/gm, '');
const css = await readFile(new URL('../src/styles.css', import.meta.url), 'utf8');
const publics = ['WaitingBoard.jsx', 'PublicBooking.jsx', 'BookingManage.jsx'];
const shells = await Promise.all(publics.map((name) => readFile(new URL(`../src/pages/${name}`, import.meta.url), 'utf8')));
const authShell = await readFile(new URL('../src/components/AuthShell.jsx', import.meta.url), 'utf8');

test('the page content is a landmark, exactly once', () => {
  const mains = layout.match(/<main\b/g) ?? [];
  assert.equal(mains.length, 1, 'the workspace shell renders one <main>');
  assert.match(layout, /<main id="main" className="app-main" tabIndex=\{-1\} ref=\{mainRef\}>/,
    'it carries the id the skip link points at, is focusable, and holds the ref');
  // The focus target must not be a tab stop of its own: Tab has to land on the page's first control.
  assert.equal(/<main[^>]*tabIndex=\{0\}/.test(layout), false, 'tabIndex -1, never 0');
  assert.match(layout, /<\/main>/, 'and it is closed');
});

test('every other shell already had one, and keeps it', () => {
  for (const [i, name] of publics.entries()) {
    assert.match(shells[i], /<main/, `${name} renders a main landmark`);
  }
  assert.match(authShell, /<main/, 'and so does the sign-in shell');
});

test('the skip link is the first thing in the shell and points at the content', () => {
  const skip = layout.indexOf('className="skip-link"');
  const aside = layout.indexOf('<aside className="sidebar">');
  const main = layout.indexOf('<main id="main"');
  assert.ok(skip > 0, 'the skip link exists');
  assert.ok(skip < aside, 'it comes before the sidebar, so it is the first tab stop');
  assert.ok(skip < main, 'and before the content it skips to');
  assert.match(layout, /<a className="skip-link" href="#main">Skip to content<\/a>/, 'an anchor to #main, with words');
});

test('the sidebar is a navigation landmark, and the two navs are named differently', () => {
  assert.match(layout, /<nav className="sidebar-scroll" aria-label="Sections">/, 'the sidebar is navigation');
  assert.match(layout, /<nav className="tabbar" aria-label="Primary">/, 'the phone tab bar keeps its own name');
  const labels = [...layout.matchAll(/<nav\b[^>]*aria-label="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(labels.sort(), ['Primary', 'Sections'], 'two navigation landmarks, two distinct names');
  // The sidebar's closing tag matches its opening one — a <nav> closed with </div> is how this went wrong once.
  const open = layout.indexOf('<nav className="sidebar-scroll"');
  assert.equal(/<\/nav>/.test(layout.slice(open, layout.indexOf('<div className="sidebar-foot">'))), true,
    'the navigation block is closed as a nav');
});

test('a route change carries focus to the new page, once per change, without moving the viewport', () => {
  assert.match(layout, /mainRef\.current\?\.focus\(\{ preventScroll: true \}\)/, 'focus goes to <main>');
  assert.match(layout, /\}, \[location\.pathname\]\);/, 'on a change of path');
  // The first render is arriving, not moving: it must not steal focus from the skip link.
  assert.match(layout, /if \(!arrived\.current\) \{ arrived\.current = true; return; \}/, 'guarded on the first render');
  assert.equal(/document\.activeElement/.test(layout), false, 'and it does not re-focus what is already focused by hand');
});

test('the skip link is invisible until it has focus, and then it is unmistakable', () => {
  const rule = css.slice(css.indexOf('\n.skip-link {'));
  const body = rule.slice(0, rule.indexOf('}'));
  assert.match(body, /position:\s*fixed/, 'out of the flow');
  assert.match(body, /transform:\s*translateY\(-?\d+%\)/, 'off the top of the screen by default');
  assert.match(body, /z-index:\s*(\d+)/, 'stacked above the header');
  const zIndex = Number(body.match(/z-index:\s*(\d+)/)[1]);
  const topbar = Number(css.slice(css.indexOf('\n.topbar {')).match(/z-index:\s*(\d+)/)[1]);
  assert.ok(zIndex > topbar, `the skip link (${zIndex}) sits above the topbar (${topbar})`);

  const focused = css.slice(css.indexOf('.skip-link:focus-visible'));
  assert.match(focused.slice(0, focused.indexOf('}')), /transform:\s*translateY\(0\)/, 'and it slides into view on focus');
  assert.match(focused.slice(0, focused.indexOf('}')), /outline:\s*2px solid/, 'with the app\'s own focus ring');
});

test('the content wrapper does not change how the page lays out', () => {
  const main = css.slice(css.indexOf('\n.main {'));
  const mainBody = main.slice(0, main.indexOf('}'));
  const appMain = css.slice(css.indexOf('\n.app-main {'));
  const appMainBody = appMain.slice(0, appMain.indexOf('}'));
  for (const declaration of ['display: flex', 'flex-direction: column', 'min-width: 0']) {
    assert.ok(mainBody.includes(declaration), `.main declares ${declaration}`);
    assert.ok(appMainBody.includes(declaration), `.app-main mirrors it: ${declaration}`);
  }
  // A focused <main> is a target, not a control — a ring around the whole page reads as an error.
  const focusRule = css.slice(css.indexOf('.app-main:focus'));
  assert.match(focusRule.slice(0, focusRule.indexOf('}')), /outline:\s*none/);
});
