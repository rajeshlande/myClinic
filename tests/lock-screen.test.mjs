/**
 * The lock as a *promise to the clinic*, not as three lines of maths.
 *
 * These assertions are about behaviour a receptionist or an inspector would notice: the
 * screen is covered, the way back in is a password, nothing dismisses it by accident, and
 * the lock is not a sign-out — because signing out mid-consultation is its own data-loss
 * bug and the person who walked away is coming back.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { HIDDEN_LOCK_AFTER_MS, LOCK_AFTER_MS } from '../src/lib/idle-lock.mjs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const LAYOUT = read('../src/components/AppLayout.jsx');
const SCREEN = read('../src/components/LockScreen.jsx');
const CSS = read('../src/styles.css');

const rule = (selector) => {
  const at = CSS.indexOf(`\n${selector} {`);
  assert.ok(at !== -1, `${selector} is missing from styles.css`);
  return CSS.slice(at, CSS.indexOf('}', at));
};

test('the clocks are the ten and two the clinic was promised', () => {
  assert.equal(LOCK_AFTER_MS, 10 * 60 * 1000);
  assert.equal(HIDDEN_LOCK_AFTER_MS, 2 * 60 * 1000);
  assert.ok(HIDDEN_LOCK_AFTER_MS < LOCK_AFTER_MS);
});

test('the lock covers everything that can carry a name', () => {
  const gate = rule('.lockgate');
  assert.match(gate, /position: fixed/);
  assert.match(gate, /inset: 0/, 'a partial overlay would leave part of the screen readable');
  // above the toasts (200) and the sync pill (205): both print patient names
  const z = Number(gate.match(/z-index: (\d+)/)[1]);
  assert.ok(z > 205, `z-index ${z} sits under a surface that shows names`);
  assert.match(gate, /background: var\(--bg\)/, 'the gate must be opaque, not a tint');
  // defence in depth if the gate ever fails to paint
  assert.match(CSS, /body\[data-locked='true'\] \.shell \{ filter: blur/);
});

test('the app underneath is inert, not merely covered', () => {
  // Schema 27 added a second wall (the MFA gate) to the same shell, so the condition is
  // now "locked or awaiting a code" — still `inert`, still out of the a11y tree.
  assert.match(LAYOUT, /className="shell" inert=\{locked \|\| mfaRequired \|\| undefined\}/, 'the shell must leave the tab order and the a11y tree');
  assert.match(LAYOUT, /aria-hidden=\{locked \|\| mfaRequired \? 'true' : undefined\}/);
  assert.match(LAYOUT, /<LockScreen/);
  // stopped while locked and restarted on unlock: that is the fresh clock
  assert.match(LAYOUT, /if \(locked\) return undefined;/);
  assert.match(LAYOUT, /startIdleWatch\(\{/);
});

test('the way back in is the password, and a wrong one fails closed', () => {
  assert.match(SCREEN, /await signIn\(user\?\.email \?\? '', password\)/);
  assert.match(SCREEN, /authErrorMessage\(err\)/);
  assert.match(SCREEN, /autoComplete="current-password"/);
  // the field cannot be pre-filled from anywhere, and an empty password cannot submit
  assert.match(SCREEN, /disabled=\{busy \|\| !password\}/);
  assert.match(SCREEN, /role="dialog"/);
  assert.match(SCREEN, /aria-modal="true"/);
});

test('nothing dismisses it by accident', () => {
  assert.doesNotMatch(SCREEN, /['"]Escape['"]/, 'Escape must not unlock the screen');
  assert.doesNotMatch(SCREEN, /onClose/, 'the lock has no close');
  assert.match(SCREEN, /e\.key !== 'Tab'/, 'Tab is the only key handled, and only to stay inside');
});

test('a demo workspace says it has no password instead of pretending', () => {
  assert.match(SCREEN, /There is no password to check on this build/);
});

test('the lock is not a sign-out, and signing out is still reachable from it', () => {
  // one sign-out implementation, still exactly one
  assert.equal((LAYOUT.match(/onClick=\{handleSignOut\}/g) ?? []).length, 1);
  assert.match(LAYOUT, /onSignOut=\{handleSignOut\}/, 'the escape hatch must be deliberate');
  assert.match(SCREEN, /Sign out instead/);
  // and the lock itself never ends the session
  assert.doesNotMatch(SCREEN, /signOut\(\)/);
});

test('"Lock now" sits with sign-out, and only where there is a session', () => {
  const gateStart = LAYOUT.indexOf('{configured ? (');
  const lockNow = LAYOUT.indexOf('label="Lock now"');
  const signOut = LAYOUT.indexOf('label="Sign out"');
  assert.ok(gateStart !== -1 && lockNow > gateStart, 'Lock now must be gated on a configured session');
  assert.ok(lockNow < signOut, 'Lock now belongs beside sign-out, not somewhere else in the app');
});
