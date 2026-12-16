/**
 * Two-step verification against Supabase Auth (SEC-07).
 *
 * Five calls and no decisions: the decisions are in `mfa-policy.mjs`, where they are
 * tested. This module only knows how to talk to GoTrue, and it never swallows a failure —
 * an MFA call that fails silently would leave somebody believing their account is
 * protected when it is not.
 *
 * Demo builds have no `supabase` client at all, so every call reports `live: false` and
 * the UI says two-step verification is a live-clinic feature instead of pretending.
 */
import { localISO } from './dates.mjs';
import { getSupabase, supabaseConfigured, authErrorMessage } from './supabase.js';
import { noteFault } from './global-errors.mjs';

export function isMfaLive() {
  return supabaseConfigured;
}

/** The factors this account has, plus the assurance level this session reached. */
export async function readMfaState() {
  // Phase 6 (1.91.1): the client is a chunk, so it is awaited rather than imported.
  const supabase = await getSupabase();
  if (!supabase || !supabaseConfigured) {
    return { live: false, factors: [], currentLevel: 'aal1', nextLevel: 'aal1' };
  }
  try {
    // A signed-out visitor has no factors and no level, and that is not a failure: asking GoTrue
    // anyway answers "Auth session missing!", which used to raise a background-fault toast on the
    // public landing page. The answer is knowable without the call, so ask the session first.
    const { data: sessionData } = await supabase.auth.getSession();
    if (!sessionData?.session) return { live: true, factors: [], currentLevel: 'aal1', nextLevel: 'aal1' };
    const [{ data: factorData, error: factorError }, { data: aalData, error: aalError }] =
      await Promise.all([supabase.auth.mfa.listFactors(), supabase.auth.mfa.getAuthenticatorAssuranceLevel()]);
    if (factorError) throw factorError;
    if (aalError) throw aalError;
    return {
      live: true,
      factors: factorData?.all ?? factorData?.totp ?? [],
      currentLevel: aalData?.currentLevel ?? 'aal1',
      nextLevel: aalData?.nextLevel ?? 'aal1',
    };
  } catch (e) {
    noteFault(e, 'Reading two-step verification state');
    return { live: true, factors: [], currentLevel: 'aal1', nextLevel: 'aal1', error: authErrorMessage(e) };
  }
}

/**
 * Start an enrolment. Returns the factor id, the base32 secret to type in by hand, and
 * the `otpauth://` URI (plus the QR the platform renders from it) — nothing is active
 * until `confirmEnrolment` proves a code, which is the point.
 */
export async function startEnrolment(friendlyName = '') {
  const supabase = await getSupabase();
  if (!supabase || !supabaseConfigured) throw new Error('Two-step verification needs a live clinic database.');
  const { data, error } = await supabase.auth.mfa.enroll({
    factorType: 'totp',
    friendlyName: friendlyName.trim() || `Authenticator ${localISO()}`,
  });
  if (error) throw error;
  return {
    factorId: data.id,
    secret: data.totp?.secret ?? '',
    uri: data.totp?.uri ?? '',
    qr: data.totp?.qr_code ?? '',
  };
}

/** Prove the enrolment with a first code. Until this succeeds the factor is unverified. */
export async function confirmEnrolment(factorId, code) {
  const supabase = await getSupabase();
  if (!supabase || !supabaseConfigured) throw new Error('Two-step verification needs a live clinic database.');
  const { data: challenge, error: challengeError } = await supabase.auth.mfa.challenge({ factorId });
  if (challengeError) throw challengeError;
  const { error } = await supabase.auth.mfa.verify({ factorId, challengeId: challenge.id, code });
  if (error) throw error;
  return true;
}

/**
 * Present a code for an already-verified factor: the step-up prompt, and the second half
 * of sign-in. This is what lifts the session from `aal1` to `aal2`.
 */
export async function presentCode(factorId, code) {
  const supabase = await getSupabase();
  if (!supabase || !supabaseConfigured) throw new Error('Two-step verification needs a live clinic database.');
  const { data: challenge, error: challengeError } = await supabase.auth.mfa.challenge({ factorId });
  if (challengeError) throw challengeError;
  const { error } = await supabase.auth.mfa.verify({ factorId, challengeId: challenge.id, code });
  if (error) throw error;
  return true;
}

/** Remove a factor. The owner-only policy is applied by the caller, not hidden here. */
export async function removeFactor(factorId) {
  const supabase = await getSupabase();
  if (!supabase || !supabaseConfigured) throw new Error('Two-step verification needs a live clinic database.');
  const { error } = await supabase.auth.mfa.unenroll({ factorId });
  if (error) throw error;
  return true;
}
