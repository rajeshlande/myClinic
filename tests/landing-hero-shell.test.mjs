import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { HERO, heroNodes, isMarketingRoute, paint } from '../src/hero-boot.js';

/*
 * The hero shell is a duplicate, and this file is what keeps it from drifting (Phase 10, 1.94.0).
 *
 * `src/hero-boot.js` paints the marketing page's heading before React is parsed, because after 1.93.0 the
 * only row of the plan's success criteria still red was LCP (2.68–2.95 s against 2.5 s) and the delay was
 * `react-dom` being evaluated — 1.9 s of it, on a phone. The cost of that fix is honest and worth saying
 * out loud: the hero's words now live in two files.
 *
 * So the words are asserted, not trusted. Every string the shell prints has to appear verbatim in
 * `src/pages/Landing.jsx`, which is the page React renders; a copy change in one file and not the other is
 * a red suite rather than a shell showing yesterday's headline for a second on a stranger's phone.
 *
 * The rest of the file is about the two ways a first paint can be worse than no first paint: drawing on a
 * route that is not the marketing page (a customer on `/app/dashboard` would think they had been signed
 * out), and drawing something that is not shaped like the real hero (which would be a layout shift when
 * React replaced it — and CLS is a blocking assertion in `lighthouserc.json`).
 */

const source = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const landing = source('src/pages/Landing.jsx');
const flat = (text) => text.replace(/\s+/g, ' ');

test('every word in the shell is a word on the page', () => {
  const page = flat(landing);
  for (const [field, value] of Object.entries(HERO)) {
    assert.ok(page.includes(flat(value)), `the shell's ${field} is not in Landing.jsx — one of the two was edited: "${value}"`);
  }
});

/**
 * The smallest document a `createElement`/`replaceChildren` tree needs. The shell builds nodes rather than
 * an HTML string, because `innerHTML` is banned in this repository — so the test builds the same tree and
 * walks it, which is closer to what the browser does anyway.
 */
function fakeDocument() {
  const make = (tag) => ({
    tag, className: '', textContent: '', style: {}, attributes: {}, children: [],
    setAttribute(name, value) { this.attributes[name] = value; },
    append(...kids) { this.children.push(...kids); },
  });
  const root = { children: [], replaceChildren(...kids) { this.children = kids; } };
  return { createElement: make, getElementById: (id) => (id === 'root' ? root : null), root };
}

/** `div.marketing > header.mk-hero > div.stack > h1.mk-h1` — the path Lighthouse recorded. */
const walk = (node, path = []) => {
  const here = [node.tag, node.className].filter(Boolean).join('.');
  const next = [...path, here];
  return [{ path: next.join(' > '), node }, ...node.children.flatMap((kid) => walk(kid, next))];
};

test('the shell draws the elements the LCP element actually has', () => {
  const tree = heroNodes(fakeDocument());
  const nodes = walk(tree);
  assert.ok(nodes.some((n) => n.path === 'div.marketing > header.mk-hero > div.stack > h1.mk-h1'),
    'the shell does not reproduce the LCP element path: ' + nodes.map((n) => n.path).join(' | '));
  assert.equal(nodes.filter((n) => n.node.tag === 'h1').length, 1, 'one h1, or the LCP element is ambiguous');
  const h1 = nodes.find((n) => n.node.tag === 'h1').node;
  assert.equal(h1.textContent, HERO.title, 'the h1 carries the page’s own headline');
});

test('the shell reserves the nav, because a nav appearing under it is a shift', () => {
  const nav = walk(heroNodes(fakeDocument())).find((n) => n.node.tag === 'nav')?.node;
  assert.ok(nav, 'no nav spacer');
  assert.equal(nav.className, 'mk-nav');
  assert.equal(nav.attributes['aria-hidden'], 'true', 'a spacer is not a menu: it is not announced or tabbed into');
  assert.deepEqual(nav.children, [], 'it reserves height and nothing else');
  assert.match(String(nav.style.minHeight), /^\d+px$/);
});

test('it draws only on the marketing page', () => {
  for (const hash of ['', '#', '#/', '#/pricing']) {
    assert.equal(isMarketingRoute(hash), true, `${hash || '(none)'} is the marketing page`);
    assert.ok(heroNodes(fakeDocument()));
  }
  // The routes that must never see it: the workspace, the auth screens, the notice at collection and every
  // public booking link — the last two because a patient opening a link at 9pm is not the marketing page.
  for (const hash of ['#/app/dashboard', '#/app', '#/login', '#/signup', '#/privacy', '#/book/demo', '#/booking/ABC123', '#/board/demo', '#/setup', '#/onboarding', '#/pricingx']) {
    assert.equal(isMarketingRoute(hash), false, `${hash} is not the marketing page`);
  }
});

test('painting is a pure function of the document it is given, and never throws', () => {
  const doc = fakeDocument();
  doc.root.children = [{ tag: 'div', className: 'boot', textContent: 'Opening myClinic…', children: [] }];

  assert.equal(paint('#/app/dashboard', doc), false);
  assert.equal(doc.root.children[0].className, 'boot', 'a non-marketing route leaves the boot spinner alone');

  assert.equal(paint('#/', doc), true);
  assert.equal(doc.root.children.length, 1, 'the spinner is replaced, not stacked on');
  assert.equal(doc.root.children[0].className, 'marketing');

  // A document without #root is a page that keeps its spinner, and it must not throw on the way.
  assert.equal(paint('#/', { getElementById: () => null }), false);
  assert.equal(paint('#/', null), false);
  assert.equal(paint('#/', {}), false);
});

test('it cannot pull React, or anything else, onto the boot path', () => {
  const module = source('src/hero-boot.js');
  const code = module.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  assert.ok(!/^\s*import\s/m.test(code), 'no imports: this module must not depend on anything being evaluated first');
  assert.ok(!/from 'react'|require\(/.test(code));
  // Never `innerHTML`: the repository's contributing check bans raw HTML injection, and the shell has no
  // reason to build a string it then parses.
  assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML/.test(code), 'build nodes with createElement');
  assert.ok(code.length < 2600, `the whole module is ${code.length} characters — it is meant to be ~1 KB, and anything bigger is work on the critical path`);
});

test('index.html loads it before the app, in that order', () => {
  const html = source('index.html');
  const hero = html.indexOf('/src/hero-boot.js');
  const app = html.indexOf('/src/main.jsx');
  assert.ok(hero > 0, 'index.html does not load the hero shell');
  assert.ok(app > hero, 'the shell has to be listed first: module scripts execute in document order');
  assert.match(html, /<script type="module" src="\/src\/hero-boot\.js"><\/script>/);
});

test('the built page puts it in front of the entry, not beside it', () => {
  // The build half, asserted where the build has happened. `npm test` runs before `npm run build` in both
  // ci.yml and pages.yml, so a test that reads dist/ passes on a laptop with a stale build and fails on every
  // runner — the 1.90.0 → 1.94.0 mistake, which silently stopped GitHub Pages deploying. `scripts/check-pages.mjs`
  // runs after the build, in CI and in `npm run verify`, so that is where the built tree is inspected.
  const gate = readFileSync(new URL('../scripts/check-pages.mjs', import.meta.url), 'utf8');
  assert.match(gate, /hero-boot-[^"]*\.js/, 'the post-build gate must look for the shell in the built page');
  assert.match(gate, /entryTag < heroTag|hero-boot script is listed after the entry/,
    'and it must check the order, because a tag after the entry is a shell that paints into a cleared #root');
});
