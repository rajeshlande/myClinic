/**
 * Is this the same person, or a new token for the same person?
 *
 * The whole app is keyed on the session object: the workspace loader, the licence card, the central sync
 * and the data gate all re-run when `session` changes identity. Supabase hands back a *new* session object
 * when it refreshes the access token, and it refreshes when a tab comes forward — so on every switch away
 * and back the app treated a fresh token as a new arrival: the loader cleared `ready`, `DataGate` swapped
 * the entire clinic for a spinner, and the workspace was fetched again from nothing. That is what the
 * owner saw as "the app reloads whenever I switch tabs". It was not reloading; it was throwing the app
 * away and fetching it again.
 *
 * Nothing in this codebase reads `session.access_token` from React state — the Supabase client keeps the
 * live token itself and refreshes it in the background — so the safe rule is: a token is not a person.
 * Keep the existing object while the principal stays the same, and let the client carry the token.
 */

/** Two sessions belong to the same principal when they name the same user (or both name none). */
export const samePrincipal = (a, b) => (a?.user?.id ?? null) === (b?.user?.id ?? null);

/** Events that can only ever be a re-issue of the session we already hold. */
const CREDENTIAL_EVENTS = new Set(['TOKEN_REFRESHED', 'SIGNED_IN', 'INITIAL_SESSION']);

/**
 * What `session` should become after an auth event.
 *
 * Returns `prev` *by identity* in the refresh case, so React bails out of the state update entirely and
 * nothing downstream re-runs. `USER_UPDATED` and `SIGNED_OUT` always pass through: those change what the
 * screen says, not just the credential.
 */
export function nextSession(prev, event, next) {
  if (CREDENTIAL_EVENTS.has(event) && samePrincipal(prev, next)) return prev;
  return next;
}

/**
 * What the next boot is: an arrival, or a refresh of somebody already here?
 *
 * The store needs both halves — who this is, and whether the workspace it is already holding belongs to them —
 * and it must never answer them differently in two places.
 */
export function bootPlan(prevPrincipal, session) {
  const principal = session?.user?.id ?? null;
  return { principal, quiet: prevPrincipal === principal };
}
