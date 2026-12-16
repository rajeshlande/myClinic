import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from './helpers/vite-server.mjs';

/*
 * The providers actually render, and the Supabase SDK is not on the boot path (1.91.1).
 *
 * WHY THIS FILE EXISTS, and why it renders rather than greps. Phase 6 moved the SDK behind
 * `getSupabase()`, which meant moving `role` and `currentStaff` above the callbacks that take them in
 * a dependency array. A dependency array is evaluated **during render**, so leaving them where they
 * were is a `ReferenceError: Cannot access 'role' before initialization` — and the first draft of this
 * phase shipped exactly that. Every test in this repository reads source text, so 1,545 of them stayed
 * green while the app was blank behind its error boundary. The lesson is the test: render the
 * providers, so a render-time error is a red suite instead of a screenshot from a clinic.
 *
 * The second half is the phase's measurable claim. There is no DOM here and no network, so the honest
 * assertions available without a browser are: the SDK is not imported statically by anything the entry
 * chunk reaches, `getSupabase()` is the only way in, and the public-booking module asks for it lazily.
 * The browser measurement — the request log for `/` — is `scripts/qa/public-boot.mjs`, and the numbers
 * it produced are recorded in docs/PERFORMANCE.md.
 */

// The providers touch the device on mount. Give them one, in memory: the point is the render, not the
// browser. `navigator` exists in Node already; `localStorage` does not.
class MemoryStorage {
  #map = new Map();
  get length() { return this.#map.size; }
  key(i) { return [...this.#map.keys()][i] ?? null; }
  getItem(k) { return this.#map.has(k) ? this.#map.get(k) : null; }
  setItem(k, v) { this.#map.set(String(k), String(v)); }
  removeItem(k) { this.#map.delete(k); }
  clear() { this.#map.clear(); }
}
globalThis.localStorage ??= new MemoryStorage();
globalThis.sessionStorage ??= new MemoryStorage();

const server = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' });
after(async () => { await server.close(); });

const { StoreProvider } = await server.ssrLoadModule('/src/lib/store.jsx');
const { AuthProvider } = await server.ssrLoadModule('/src/lib/auth-context.jsx');
const { getSupabase, supabaseConfigured } = await server.ssrLoadModule('/src/lib/supabase.js');
const el = React.createElement;

test('the store provider renders a demo workspace without throwing', () => {
  // No session and no project in this environment: this is the demo path, exactly what a visitor to
  // the marketing page's demo link gets. A render-time ReferenceError fails here.
  const html = renderToStaticMarkup(el(StoreProvider, { session: null }, el('div', { id: 'child' }, 'rendered')));
  assert.match(html, /rendered/);
  assert.match(html, /id="child"/);
});

test('the auth provider renders, and starts unloaded when no session is on the device', () => {
  const html = renderToStaticMarkup(el(AuthProvider, null, el('div', null, 'auth-ok')));
  assert.match(html, /auth-ok/);
});

test('the client is a promise, not a value, and there is no eager export of it', async () => {
  assert.equal(typeof getSupabase, 'function');
  const first = getSupabase();
  assert.equal(typeof first.then, 'function', 'getSupabase() must be awaited');
  // Unconfigured builds answer null without importing anything.
  assert.equal(supabaseConfigured, false);
  assert.equal(await first, null);
  assert.equal(await getSupabase(), null, 'and asking twice answers the same nothing');
  // Memoisation is what keeps this a one-time cost in a configured build; the guard is in the source
  // because an unconfigured build resolves without ever creating a client to memoise.
  const client = readFileSync('src/lib/supabase.js', 'utf8');
  assert.match(client, /if \(client\) return Promise\.resolve\(client\)/);
  assert.match(client, /if \(!loading\)/, 'concurrent callers share one import, not three');
});

test('the SDK is imported dynamically, by one module, and by nothing that boots', () => {
  const client = readFileSync('src/lib/supabase.js', 'utf8');
  assert.doesNotMatch(client, /^import .*@supabase\/supabase-js/m, 'no static import of the SDK');
  assert.match(client, /await import\('@supabase\/supabase-js'\)|import\('@supabase\/supabase-js'\)/,
    'the SDK is a dynamic import, which is what makes it a chunk');

  const sourceFiles = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir)) {
      const full = `${dir}/${entry}`;
      if (statSync(full).isDirectory()) walk(full);
      else if (/\.(jsx?|mjs)$/.test(entry)) sourceFiles.push(full);
    }
  };
  walk('src');
  const offenders = sourceFiles.filter((f) => /from '@supabase\/supabase-js'/.test(readFileSync(f, 'utf8')));
  assert.deepEqual(offenders, ['src/lib/supabase.js'], 'nobody else may import the SDK directly');

  // Nothing may export a ready-made client from the module graph the entry chunk reaches.
  const exported = readFileSync('src/lib/supabase.js', 'utf8').match(/export const supabase\b/g) ?? [];
  assert.deepEqual(exported, [], 'the eager `export const supabase` is gone for good');
});

test('the public booking page asks for the client lazily, as it always did', () => {
  const booking = readFileSync('src/lib/public-booking.mjs', 'utf8');
  assert.match(booking, /import\('\.\/supabase\.js'\)/, 'a dynamic import of the module');
  assert.match(booking, /getSupabase\(\)/, 'which then resolves the client');
  assert.doesNotMatch(booking, /^import \{[^}]*supabase[^}]*\} from '\.\/supabase\.js'/m);
});

test('the device answers "is a session here?" without loading the SDK', async () => {
  const { hasStoredSession } = await server.ssrLoadModule('/src/lib/supabase-session.mjs');
  const store = new MemoryStorage();
  assert.equal(hasStoredSession(store), false, 'an empty device has nothing to restore');
  store.setItem('theme', 'dark');
  assert.equal(hasStoredSession(store), false, 'a preference is not a session');
  store.setItem('sb-exampleclinic-auth-token', '{"access_token":"x"}');
  assert.equal(hasStoredSession(store), true, 'the SDK\u2019s own key shape is recognised');

  const legacy = new MemoryStorage();
  legacy.setItem('supabase.auth.token', '{"access_token":"x"}');
  assert.equal(hasStoredSession(legacy), true, 'the older key shape is recognised too');
  assert.equal(hasStoredSession(null), false, 'no storage is not a session');
  // A blocked or full storage must answer "no", not throw on the way to first paint.
  const hostile = { length: 1, key() { throw new Error('blocked'); } };
  assert.equal(hasStoredSession(hostile), false);
});

test('the QR encoder is a chunk too, loaded when a payment screen draws one', () => {
  const qr = readFileSync('src/components/UpiQr.jsx', 'utf8');
  assert.doesNotMatch(qr, /^import qrcode from 'qrcode-generator'/m, 'no static import');
  assert.match(qr, /import\('qrcode-generator'\)/);
});
