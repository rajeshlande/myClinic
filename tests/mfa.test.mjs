import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  MFA_REQUIRED_ROLES, STEP_UP_CAPABILITIES, STEP_UP_GRACE_MS,
  factorLabel, mfaState, mfaSummary, needsStepUpFor, normaliseTotpCode,
  pickChallengeFactor, totpCodeError, unverifiedFactors, verifiedFactors,
} from '../src/lib/mfa-policy.mjs';
import { SCHEMA_VERSION } from '../src/lib/version.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const policy = read('../src/lib/mfa-policy.mjs');
const client = read('../src/lib/mfa.mjs');
const gate = read('../src/components/MfaGate.jsx');
const layout = read('../src/components/AppLayout.jsx');
const context = read('../src/lib/auth-context.jsx');
const card = read('../src/components/TwoStepCard.jsx');
const account = read('../src/components/settings/AccountTab.jsx');

const verified = { id: 'f1', status: 'verified', factor_type: 'totp', friendly_name: 'Phone' };
const pending = { id: 'f2', status: 'unverified', factor_type: 'totp', friendly_name: 'New phone' };
const webauthn = { id: 'f3', status: 'verified', factor_type: 'webauthn' };

test('the policy module is pure — it decides, it does not call', () => {
  assert.doesNotMatch(policy, /from '\.\/supabase\.js'/);
  assert.doesNotMatch(policy, /supabase\./);
  assert.doesNotMatch(policy, /await /);
});

test('only a verified TOTP factor counts as a second factor', () => {
  assert.deepEqual(verifiedFactors([verified, pending, webauthn]).map((f) => f.id), ['f1']);
  assert.deepEqual(unverifiedFactors([verified, pending]).map((f) => f.id), ['f2']);
  assert.equal(pickChallengeFactor([pending, webauthn]), null);
  assert.equal(pickChallengeFactor([pending, verified]).id, 'f1');
  assert.deepEqual(verifiedFactors(undefined), []);
});

test('an owner with a factor at aal1 must present it', () => {
  const state = mfaState({ factors: [verified], currentLevel: 'aal1', nextLevel: 'aal2', role: 'owner' });
  assert.equal(state.enrolled, true);
  assert.equal(state.required, true);
  assert.equal(state.needsStepUp, true);
  assert.equal(state.needsEnrolment, false);
});

test('and the same account at aal2 is through', () => {
  const state = mfaState({ factors: [verified], currentLevel: 'aal2', nextLevel: 'aal2', role: 'owner' });
  assert.equal(state.needsStepUp, false);
});

test('an owner with no factor is nagged, not blocked', () => {
  const state = mfaState({ factors: [], currentLevel: 'aal1', nextLevel: 'aal1', role: 'owner' });
  assert.equal(state.enrolled, false);
  assert.equal(state.needsEnrolment, true);
  assert.equal(state.needsStepUp, false, 'there is nothing to present yet');
  assert.match(mfaSummary(state), /owner account can read and export every record/);
});

test('a half-finished enrolment is not a second factor', () => {
  const state = mfaState({ factors: [pending], currentLevel: 'aal1', nextLevel: 'aal2', role: 'owner' });
  assert.equal(state.enrolled, false);
  assert.equal(state.pending.id, 'f2');
  assert.equal(state.needsStepUp, false, 'an unverified factor cannot be challenged');
});

test('a doctor is never told they must enrol, and the owner always is', () => {
  assert.deepEqual(MFA_REQUIRED_ROLES, ['owner']);
  assert.equal(mfaState({ factors: [], role: 'doctor' }).needsEnrolment, false);
  assert.equal(mfaState({ factors: [], role: 'frontdesk' }).needsEnrolment, false);
});

test('step-up is asked for on the capabilities that touch money, identity or exports', () => {
  const base = { role: 'owner', factors: [verified], currentLevel: 'aal1', nextLevel: 'aal2' };
  assert.ok(STEP_UP_CAPABILITIES.includes('clinic:settings'));
  assert.ok(STEP_UP_CAPABILITIES.includes('data:export'));
  for (const capability of STEP_UP_CAPABILITIES) assert.equal(needsStepUpFor({ ...base, capability }), true, capability);
  // Clinical work is not gated: a doctor reading a chart at aal1 is what the gate is for,
  // not a per-read prompt.
  assert.equal(needsStepUpFor({ ...base, capability: 'consultation:read' }), false);
  assert.equal(needsStepUpFor({ ...base, capability: '' }), false);
});

test('a step-up already made in this session is not asked for again', () => {
  const base = { capability: 'clinic:settings', role: 'owner', factors: [verified], currentLevel: 'aal1', nextLevel: 'aal2' };
  const now = Date.now();
  assert.equal(needsStepUpFor({ ...base, verifiedAt: now, now }), false);
  assert.equal(needsStepUpFor({ ...base, verifiedAt: now - STEP_UP_GRACE_MS - 1, now }), true, 'the grace expires');
  assert.equal(needsStepUpFor({ ...base, currentLevel: 'aal2' }), false, 'the session is already stepped up');
  assert.equal(needsStepUpFor({ ...base, factors: [] }), false, 'nothing to present: enrolment is the ask');
});

test('a code is six digits, and the complaint says which part is wrong', () => {
  assert.equal(totpCodeError('123456'), '');
  assert.equal(totpCodeError('123 456'), '', 'spaces are what a person types');
  assert.equal(totpCodeError('123-456'), '');
  assert.match(totpCodeError(''), /six-digit code/);
  assert.match(totpCodeError('12345'), /That is 5 digits; the code is six\./);
  assert.match(totpCodeError('1234567'), /That is 7 digits/);
  assert.match(totpCodeError('12a456'), /no letters/);
  assert.equal(normaliseTotpCode(' 12 34-56 '), '123456');
});

test('a factor is named, never described by its secret', () => {
  assert.equal(factorLabel(verified), 'Phone');
  assert.equal(factorLabel({ friendly_name: '   ' }, 1), 'Authenticator 2');
  assert.equal(factorLabel(null), 'Authenticator 1');
});

test('the gate is mounted by the shell, not by the sign-in page', () => {
  // It has to cover a reload taking an aal1 session straight back into the workspace —
  // a check on the login form cannot see that.
  assert.match(layout, /import MfaGate from '\.\/MfaGate\.jsx'/);
  assert.match(layout, /const mfaRequired = mfaState\(\{ \.\.\.authState\.mfa, role \}\)\.needsStepUp/);
  assert.match(layout, /<MfaGate clinic=\{store\.clinic\} role=\{role\} onSignOut=\{handleSignOut\} \/>/);
  // and only when the workspace is not already walled by the idle lock
  assert.match(layout, /\{!locked && mfaRequired \?/);
  assert.match(layout, /inert=\{locked \|\| mfaRequired \|\| undefined\}/);
  // with no factors (a demo workspace) the state is inert, and the gate itself renders
  // nothing — so the wall cannot appear where there is nothing to prove
  assert.equal(mfaState({ factors: [], currentLevel: 'aal1', nextLevel: 'aal1', role: 'owner' }).needsStepUp, false);
  assert.match(gate, /if \(!state\.needsStepUp \|\| !factor\) return null;/);
});

test('the gate cannot be dismissed, and asks for the one thing that works', () => {
  assert.match(gate, /role="dialog" aria-modal="true"/);
  assert.doesNotMatch(gate, /onMouseDown=\{.*setOpen\(false\)/);
  assert.match(gate, /autoComplete="one-time-code"/);
  assert.match(gate, /presentCode\(factor\.id, normaliseTotpCode\(code\)\)/);
  assert.match(gate, /onSignOut/);
  // no Escape hatch: the only key it handles is Tab, to keep focus inside the card
  assert.match(gate, /if \(e\.key !== 'Tab'\) return;/);
  assert.doesNotMatch(gate, /key === 'Escape'/);
});

test('enrolment shows a key a person can type as well as a QR', () => {
  // A QR rendered from a data: URI is exactly what a strict CSP blocks, so the secret is
  // also shown as text and the otpauth URI as a link.
  assert.match(card, /draft\.secret/);
  assert.match(card, /userSelect: 'all'/);
  assert.match(card, /href=\{draft\.uri\}/);
  // nothing is enrolled until a code is proved
  assert.match(card, /confirmEnrolment\(draft\.factorId/);
  assert.match(card, /presentCode\(draft\.factorId/);
});

test('an owner is told the second step is required, and removing it says what that means', () => {
  assert.match(card, /Required for an owner account/);
  assert.match(card, /password alone opens every record in this clinic/);
  assert.match(card, /mfaSummary\(state\)/);
  assert.match(account, /<TwoStepCard role=\{store\.role \?\? 'owner'\} \/>/);
});

test('the four calls exist, and none of them swallow a failure', () => {
  for (const fn of ['readMfaState', 'startEnrolment', 'confirmEnrolment', 'presentCode', 'removeFactor']) {
    assert.match(client, new RegExp(`export async function ${fn}`), `${fn} is missing`);
  }
  assert.doesNotMatch(client, /catch\s*\{\s*\}/, 'an MFA failure must never be silent');
  assert.match(client, /noteFault\(e, 'Reading two-step verification state'\)/);
  assert.match(context, /presentCode: async \(factorId, code\)/);
  assert.match(context, /refreshMfa/);
  // the auth context refreshes on a token change: a refresh can change the assurance level
  assert.match(context, /if \(next\) refreshMfa\(\);/);
});

test('the client ships a schema at least as new as the MFA work', () => {
  assert.ok(SCHEMA_VERSION >= 27, `client schema ${SCHEMA_VERSION} predates the MFA gate`);
});
