/**
 * The deadline, proved against a server that really does not answer.
 *
 * A mock that `setTimeout`s a rejection would only test the mock. These use a Node
 * HTTP server that accepts the connection and then says nothing at all — the same
 * shape as a clinic whose router is up but whose uplink is dead — so the wrapper is
 * exercised against a socket that is genuinely hanging.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import {
  REQUEST_TIMEOUT_MS, TIMEOUT_CODE, abortableFetch, isTimeout, requestTimeout,
} from '../src/lib/http.mjs';
import { classifySyncError } from '../src/lib/offline.js';
import { explainError } from '../src/lib/errors.mjs';

/** A server that accepts and never responds. Every socket is closed on teardown. */
async function hangingServer() {
  const sockets = new Set();
  const server = createServer(() => { /* deliberately silent */ });
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}/restling`,
    close: () => new Promise((resolve) => {
      for (const socket of sockets) socket.destroy();
      server.close(resolve);
    }),
  };
}

test('a request that never answers is cut at the deadline, not at the browser default', async (t) => {
  const server = await hangingServer();
  t.after(() => server.close());
  const call = abortableFetch(globalThis.fetch.bind(globalThis), 120);

  const startedAt = Date.now();
  const error = await call(server.url).then(() => null, (e) => e);
  const elapsed = Date.now() - startedAt;

  assert.ok(error, 'a hanging request must reject, not resolve');
  assert.equal(error.code, TIMEOUT_CODE);
  assert.equal(error.name, 'TimeoutError');
  assert.match(error.message, /timed out/i);
  assert.ok(elapsed >= 100, `cut too early: ${elapsed}ms`);
  assert.ok(elapsed < 3000, `the deadline did not apply: ${elapsed}ms`);
});

test('a caller that aborts first is an abort, not a fabricated timeout', async (t) => {
  const server = await hangingServer();
  t.after(() => server.close());
  const call = abortableFetch(globalThis.fetch.bind(globalThis), 5000);
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 40);

  const error = await call(server.url, { signal: controller.signal }).then(() => null, (e) => e);
  assert.ok(error);
  assert.equal(isTimeout(error), false, 'a cancellation must never be reported as a slow network');
  assert.equal(error.name, 'AbortError');
});

test('an answer that arrives in time is passed through untouched', async () => {
  const server = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true, path: req.url }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/rest/v1/patients`;
  try {
    const call = abortableFetch(globalThis.fetch.bind(globalThis), 5000);
    const response = await call(url, { headers: { accept: 'application/json' } });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true, path: '/rest/v1/patients' });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('a deadline is retryable, and reads as a slow connection rather than an outage', () => {
  const error = requestTimeout(15000);
  assert.equal(classifySyncError(error, 0), 'retry', 'a queued write must stay queued, not become a conflict');

  const explained = explainError(error, { context: 'Saving the patient' });
  assert.equal(explained.fix, 'network');
  assert.match(explained.title, /too slow/i);
  assert.match(explained.hint, /lost/i, 'the hint has to say the work is not lost');
  assert.equal(explained.detail, error.message, 'the raw message stays available for support');
});

test('the deadline is on the client the app actually builds', async () => {
  const { readFileSync } = await import('node:fs');
  const source = readFileSync(new URL('../src/lib/supabase.js', import.meta.url), 'utf8');
  assert.match(source, /global: \{ fetch: abortableFetch\(/)
  // Unbound, `fetch` throws "Illegal invocation" in a browser — every request would
  // fail instantly, which looks exactly like the outage this is meant to survive.
  assert.match(source, /abortableFetch\(globalThis\.fetch\.bind\(globalThis\)/)
  assert.match(source, /REQUEST_TIMEOUT_MS/)
  assert.equal(REQUEST_TIMEOUT_MS, 15000)
});
