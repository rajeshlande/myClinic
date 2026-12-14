import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { FRAMED_COPY, blockedByFrame, refuseToRun } from '../src/lib/framing.mjs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

/** The smallest window that answers the two questions this module asks. */
const fakeWindow = ({ framed, throws = false } = {}) => {
  const self = { name: 'self' };
  const win = {
    self,
    get top() { if (throws) throw new Error('SecurityError'); return framed ? { name: 'top' } : self; },
    location: { href: 'https://clinic.example/app' },
    document: fakeDocument(),
  };
  return win;
};

/** A document that records what was built, without a DOM library. */
function fakeDocument() {
  const make = (tag) => {
    const el = {
      tagName: tag, children: [], attributes: {}, textContent: '',
      setAttribute(k, v) { this.attributes[k] = v; },
      appendChild(child) { this.children.push(child); return child; },
      getAttribute(k) { return this.attributes[k] ?? null; },
    };
    return el;
  };
  const body = make('body');
  body.textContent = 'the app was here';
  return { title: '', body, createElement: make };
}

test('a top-level document is not framed, and the app runs', () => {
  assert.equal(blockedByFrame(fakeWindow({ framed: false })), false);
  assert.equal(blockedByFrame({ self: {}, top: {} }), true, 'a different top is a frame');
  // Comparing references must never need access to the parent, so the common case cannot throw.
  assert.equal(blockedByFrame(fakeWindow({ framed: true })), true);
});

test('being unable to tell is treated as framing, because the other answer is a clickjackable clinic', () => {
  assert.equal(blockedByFrame(fakeWindow({ throws: true })), true);
  assert.equal(blockedByFrame(undefined), false, 'a missing window is a test, not a frame');
});

test('the frame is replaced by a notice that offers a way out', () => {
  const win = fakeWindow({ framed: true });
  const notice = refuseToRun(win);
  assert.ok(notice, 'something was inserted');
  assert.equal(win.document.title, FRAMED_COPY.title);
  assert.equal(win.document.body.children.length, 1);
  assert.equal(notice.getAttribute('data-framed-notice'), '1');

  const [card] = notice.children;
  const [heading, para, link] = card.children;
  assert.equal(heading.textContent, FRAMED_COPY.title);
  assert.equal(para.textContent, FRAMED_COPY.body);
  assert.equal(link.textContent, FRAMED_COPY.action);
  assert.equal(link.getAttribute('href'), 'https://clinic.example/app', 'it points at the app itself');
  assert.equal(link.getAttribute('target'), '_top', 'and it breaks out of the frame when followed');
});

test('the notice is built from nodes, so the repository still has no HTML sink', () => {
  // The security gate counts `innerHTML` and `dangerouslySetInnerHTML` as zero. A frame-buster is
  // not a reason to add the first one, and this test is what stops the next edit reaching for it.
  const source = read('../src/lib/framing.mjs');
  // Comments are allowed to name the thing they are avoiding; code is not allowed to use it.
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  assert.doesNotMatch(code, /\.innerHTML\s*=|outerHTML\s*=|insertAdjacentHTML|dangerouslySetInnerHTML/);
  assert.match(code, /doc\.createElement\('a'\)/);
  assert.match(source, /textContent = FRAMED_COPY\.action/);
  assert.match(source, /textContent = FRAMED_COPY\.action/);
});

test('the app only mounts when it is not framed', () => {
  const main = read('../src/main.jsx');
  const guard = main.indexOf('const framed = blockedByFrame(window)');
  const mount = main.indexOf("createRoot(document.getElementById('root'))");
  assert.ok(guard > -1 && guard < mount, 'the guard runs before the mount');
  assert.match(main, /if \(framed\) \{\s*refuseToRun\(window\)/, 'and it refuses on the spot');
  assert.match(main, /if \(!framed\) \{\s*createRoot/, 'nothing mounts behind the notice');
});
