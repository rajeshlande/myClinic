/**
 * The refusal codes the licence protocol can carry, and one sentence for each.
 *
 * This file is **documentation with a type**: the browser no longer calls the platform, no longer verifies an
 * answer, and no longer decides a licence from one — that moved to `supabase/functions/license-sync` and the doors
 * in schema 41. What is left here is the shared vocabulary that the cross-repo contract test checks and that a
 * support call can quote, so a code the platform can send is never one this repository cannot explain.
 *
 * Rule: nothing in `src/` may make a decision from these values. A screen that reads them is a screen that has
 * started talking to the platform again.
 */

export const CENTRAL_CODES = Object.freeze({
  ACTIVE: 'active',
  SUBSCRIPTION_PAUSED: 'paused',
  SUBSCRIPTION_EXPIRED: 'expired',
  SUBSCRIPTION_INACTIVE: 'inactive',
  SUBSCRIPTION_NOT_FOUND: 'unlicensed',
  SEAT_LIMIT_REACHED: 'seat_limit',
  ORIGIN_MISMATCH: 'origin_mismatch',
  RATE_LIMITED: 'rate_limited',
  INVALID_EMAIL: 'invalid_email',
  INVALID_ORIGIN: 'invalid_origin',
  MISSING_IDENTITY: 'missing_identity',
  // Never from the platform: a build that could not make an HTTP request at all.
  FETCH_UNAVAILABLE: 'fetch_unavailable',
});

export const CENTRAL_CODE_NOTES = Object.freeze({
  SUBSCRIPTION_NOT_FOUND: 'No row on Central carries this email **and** this origin. Pin the exact pair the card names.',
  ORIGIN_MISMATCH: 'The row exists for this email, but its pinned URL is not the origin this build sends.',
  SEAT_LIMIT_REACHED: 'Every machine the plan allows is in use; release a seat on Central.',
  SUBSCRIPTION_PAUSED: 'Central has paused this clinic. The plan resumes only when Central says so.',
  SUBSCRIPTION_EXPIRED: 'Central says the term has ended. Renew on Central.',
  SUBSCRIPTION_INACTIVE: 'Central says the subscription status is not active — set the row back to active on Central; the client writes again on its next sync.',
  RATE_LIMITED: 'Too many calls from this IP. Wait a minute; the client re-syncs every half hour on its own.',
  INVALID_EMAIL: 'Central refused the email as malformed — check the owner address it was pinned from.',
  INVALID_ORIGIN: 'Central refused the origin as malformed. Send scheme + host only, e.g. https://clinic.github.io.',
  MISSING_IDENTITY: 'Central requires an email and an origin; one of them arrived empty.',
  FETCH_UNAVAILABLE: 'This build cannot make HTTP requests at all — a fault in the build, not a network outage.',
});

/** The note for a code, or `''` when there is nothing useful to add. */
export function centralCodeNote(code) {
  return CENTRAL_CODE_NOTES[String(code ?? '').trim().toUpperCase()] ?? '';
}
