/**
 * Two-step verification, as a set of decisions (schema-less, SEC-07).
 *
 * Pure on purpose: what a screen does with MFA is decided by these functions and tested
 * in `tests/mfa.test.mjs`, not re-derived inside a component. The calls themselves live
 * in `mfa.mjs`.
 *
 * The shape of the thing: Supabase issues an `aal1` session for a password and an `aal2`
 * session once a second factor has been presented. `nextLevel` is what the account *can*
 * reach (it is `aal2` only when a verified factor exists), `currentLevel` is what this
 * session has actually done. A seat holding a factor and sitting at `aal1` is exactly the
 * state a step-up prompt exists for.
 */

/** The roles for which a second factor is a requirement, not a suggestion. */
export const MFA_REQUIRED_ROLES = ['owner'];

/** How long a step-up is good for before the prompt comes back, in one tab session. */
export const STEP_UP_GRACE_MS = 15 * 60 * 1000;

/** The capabilities that touch clinic-wide money, identity or data. */
export const STEP_UP_CAPABILITIES = ['clinic:settings', 'clinic:billing', 'data:export'];

export function verifiedFactors(factors = []) {
  return (factors ?? []).filter((f) => f && f.status === 'verified' && f.factor_type === 'totp');
}

export function unverifiedFactors(factors = []) {
  return (factors ?? []).filter((f) => f && f.status === 'unverified' && f.factor_type === 'totp');
}

/** The factor to challenge: the first verified TOTP one. There is usually exactly one. */
export function pickChallengeFactor(factors = []) {
  return verifiedFactors(factors)[0] ?? null;
}

/**
 * Where this account stands. `enrolled` means "has a live second factor", not "has a
 * half-finished enrolment", and `needsEnrolment` is the owner-shaped nag.
 */
export function mfaState({ factors = [], currentLevel = 'aal1', nextLevel = 'aal1', role = '' } = {}) {
  const verified = verifiedFactors(factors);
  const enrolled = verified.length > 0;
  const required = MFA_REQUIRED_ROLES.includes(role);
  return {
    enrolled,
    required,
    factor: verified[0] ?? null,
    /** An enrolment that was started and never proved. */
    pending: unverifiedFactors(factors)[0] ?? null,
    currentLevel,
    nextLevel,
    /** A factor exists and this session has not presented it yet. */
    needsStepUp: enrolled && currentLevel === 'aal1' && nextLevel === 'aal2',
    /** The requirement is on the role and the account has not met it. */
    needsEnrolment: required && !enrolled,
  };
}

/**
 * Is a step-up required before this action? `verifiedAt` is when this tab last presented
 * a code — the grace is per session, not per account, so a colleague at the same desk
 * cannot ride on it.
 */
export function needsStepUpFor({
  capability = '', role = '', factors = [], currentLevel = 'aal1',
  nextLevel = 'aal1', verifiedAt = 0, now = Date.now(),
} = {}) {
  if (!STEP_UP_CAPABILITIES.includes(capability)) return false;
  const state = mfaState({ factors, currentLevel, nextLevel, role });
  if (!state.enrolled) return false;          // nothing to present; enrolment is the ask
  if (currentLevel === 'aal2') return false;  // already stepped up
  if (verifiedAt && now - verifiedAt < STEP_UP_GRACE_MS) return false;
  return true;
}

/** A TOTP code is exactly six digits. Spaces are what a person types. */
export function totpCodeError(code = '') {
  const clean = String(code).replace(/[\s-]/g, '');
  if (!clean) return 'Enter the six-digit code from your authenticator app.';
  if (!/^\d+$/.test(clean)) return 'The code is six digits — no letters.';
  if (clean.length !== 6) return `That is ${clean.length} digit${clean.length === 1 ? '' : 's'}; the code is six.`;
  return '';
}

export function normaliseTotpCode(code = '') {
  return String(code).replace(/[\s-]/g, '');
}

/** What to call a factor on screen. A stable name, never the secret. */
export function factorLabel(factor, index = 0) {
  const name = String(factor?.friendly_name ?? '').trim();
  return name || `Authenticator ${index + 1}`;
}

/**
 * The sentence a seat sees about the state of their second factor. One place, so the
 * login gate and the settings card cannot describe the same state differently.
 */
export function mfaSummary(state) {
  if (state?.enrolled && state.needsStepUp) return 'Confirm the code from your authenticator app to continue.';
  if (state?.enrolled) return 'Two-step verification is on for this account.';
  if (state?.needsEnrolment) return 'An owner account can read and export every record — add a second step before the next sign-in.';
  return 'A second step protects this account if the password is ever reused or guessed.';
}
