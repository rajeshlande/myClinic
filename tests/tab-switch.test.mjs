import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { samePrincipal, nextSession, bootPlan } from '../src/lib/session-identity.mjs';

/**
 * Switching browser tabs must not throw the clinic away.
 *
 * The owner reported the app "reloading every time" a tab was switched: last screen restored, white
 * splash reading "Opening your clinic…", then a full refetch. Nothing in the app calls `location.reload()`
 * on focus — what happened is that Supabase re-issues the token when a tab comes forward, the auth
 * listener put the new object straight into state, every effect keyed on `session` re-ran, and the
 * workspace loader cleared `ready`, for which `DataGate` renders the splash. So the app was not reloading;
 * it was discarding the clinic and fetching it again. Three separate guards now say it may not.
 */

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const session = (id) => ({ access_token: `token-for-${id}`, expires_at: 0, user: { id } });

/* --------------------------------------------------- the auth events */

test('a refreshed token is not a new arrival', () => {
  const held = session('user-1');
  const refreshed = session('user-1');
  // Same object back *by identity*: React bails out, so nothing downstream re-runs at all.
  assert.equal(nextSession(held, 'TOKEN_REFRESHED', refreshed), held);
  assert.equal(nextSession(held, 'SIGNED_IN', refreshed), held);
  assert.equal(nextSession(held, 'INITIAL_SESSION', refreshed), held);
  assert.ok(samePrincipal(held, refreshed));
});

test('a different person, a sign-out and a changed account still go through', () => {
  const held = session('user-1');
  assert.deepEqual(nextSession(held, 'SIGNED_IN', session('user-2')).user.id, 'user-2');
  assert.equal(nextSession(held, 'SIGNED_OUT', null), null);
  // A changed email or name is not a token: the screen has to say the new one.
  const renamed = { ...session('user-1'), user: { id: 'user-1', email: 'new@clinic.test' } };
  assert.equal(nextSession(held, 'USER_UPDATED', renamed), renamed);
  // Nobody signed in, then somebody does.
  assert.deepEqual(nextSession(null, 'SIGNED_IN', session('user-1')).user.id, 'user-1');
});

test('the auth listener goes through it, and the client keeps carrying the token', () => {
  const auth = read('src/lib/auth-context.jsx');
  assert.match(auth, /setSession\(\(prev\) => nextSession\(prev, event, next\)\)/);
  // Safe precisely because nothing reads the token out of React state: the Supabase client holds it.
  assert.doesNotMatch(auth, /value\s*=\s*useMemo\([^)]*access_token/s);
  for (const file of ['src/lib/store.jsx', 'src/App.jsx', 'src/pages/Queue.jsx', 'src/pages/Dashboard.jsx']) {
    assert.doesNotMatch(read(file), /session\??\.access_token/, `${file} trusts the client for the token`);
  }
});

/* --------------------------------------------------- the splash */

test('a reload for the clinic already on screen does not blank it', () => {
  const store = read('src/lib/store.jsx');
  // The guard exists and protects exactly the flag DataGate renders the splash for.
  assert.match(store, /if \(!hasWorkspace\.current\) setReady\(false\);/);
  assert.match(read('src/App.jsx'), /if \(!store\.ready\) return <Loading \/>;/);
  // A workspace is recorded as on-screen whichever way it arrived: live, or this device's own snapshot.
  const onScreen = store.match(/hasWorkspace\.current = true;/g) ?? [];
  assert.ok(onScreen.length >= 2, 'both the live load and the cached warm start mark the workspace as shown');
  // And the boot effect tells the loader whether this is an arrival or a refresh.
  assert.match(store, /const \{ principal, quiet \} = bootPlan\(loadedPrincipal\.current, session\)/);
  assert.match(store, /loadLive\(\{ quiet \}\)/);
  // The rule itself is unit-tested, not just grepped for.
  assert.deepEqual(bootPlan('user-1', { user: { id: 'user-1' } }), { principal: 'user-1', quiet: true });
  assert.deepEqual(bootPlan(null, { user: { id: 'user-1' } }), { principal: 'user-1', quiet: false });
  assert.deepEqual(bootPlan('user-1', null), { principal: null, quiet: false });
  // Pressing Refresh is the same promise: fresher data, same screen.
  assert.match(store, /const refresh = useCallback\(\(\) => loadLive\(\{ quiet: true \}\), \[loadLive\]\);/);
});

test('a cold start shows this device\'s snapshot instead of a white splash', () => {
  // The read lives in its own hook: store.jsx has a line budget, and the reason for the read belongs with it.
  const warm = read('src/lib/use-warm-start.js');
  assert.match(warm, /readAnyCache\(userId\)/);
  assert.match(warm, /if \(!alive \|\| hasWorkspace\.current \|\| !cached\?\.state\) return;/);
  assert.match(warm, /latest\.current\.show\?\.\(cached\)/);
  // Held, not depended on: a callback in the deps would re-decrypt the snapshot on every render.
  assert.match(warm, /\}, \[enabled, userId, hasWorkspace\]\);/);
  // The store hands it the same snapshot the offline boot already trusted, and marks the clinic as on screen.
  const store = read('src/lib/store.jsx');
  assert.match(store, /useWarmStart\(\{/);
  assert.match(store, /show: \(c\) => \{.*setUsingCache\(true\).*hasWorkspace\.current = true; setReady\(true\); \},/);
  // It stays a cache: the live load that follows replaces it and clears the flag.
  assert.match(store, /setUsingCache\(false\)/);
});

test('nothing in the app reloads the document when the tab comes forward', () => {
  const files = ['src/lib/pwa.jsx', 'src/lib/store.jsx', 'src/lib/idle-lock.mjs', 'src/main.jsx'];
  for (const file of files) {
    const text = read(file);
    const visibilityReload = /visibilitychange[\s\S]{0,400}location\.reload/.test(text);
    assert.equal(visibilityReload, false, `${file} does not reload the page on visibility change`);
  }
});
