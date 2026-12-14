/**
 * Sending an invitation (schema 43), as the screen sees it.
 *
 * The mail itself is sent by an Edge Function, because the credential that sends mail cannot live in a browser.
 * This module is the client half of that contract: what the app sends, how a refusal is turned into a sentence
 * the owner can act on, and how "sent" is read back — never assumed.
 *
 * The rule it exists to keep: **the screen may show "sent" only after a server said so.** Before 1.62.0 the
 * invitation row existed and nothing recorded a delivery, so a seat the clinic believed was filled and a seat the
 * recipient never heard about looked identical on the Team screen.
 */

/** The body the function accepts. One field: the invitation. Nothing about the address is trusted from here. */
export function inviteMailBody(inviteId) {
  const id = String(inviteId ?? '').trim();
  if (!id) throw new Error('Choose the invitation to send.');
  return { invite_id: id };
}

export const INVITE_SEND_CODES = Object.freeze([
  'smtp_not_authorised', 'already_registered', 'rate_limited', 'bad_address', 'send_failed',
  'not_owner', 'not_signed_in', 'expired', 'already_accepted', 'just_sent', 'too_many',
  'site_url_missing', 'not_configured', 'origin_not_allowed', 'method_not_allowed', 'bad_body',
  'not_found', 'read_failed',
]);

/**
 * What the owner is told when the function refuses.
 *
 * The first branch is the one that will happen first in real life: the function is deployed, the SMTP is not
 * configured, and Supabase answers `email address not authorized` for anybody outside the organisation. The
 * sentence names the one screen to change, because "the invitation was not sent" is not a fix.
 */
export function describeInviteSendError(error) {
  const code = String(error?.code ?? error?.body?.code ?? '').trim();
  const message = String(error?.message ?? error ?? '');

  const byCode = {
    smtp_not_authorised: 'Supabase will not deliver to that address: no custom SMTP is configured, so it only emails members of your Supabase organisation. Set SMTP in Authentication → Emails → SMTP Settings, then press Send again. The copy-the-link path still works.',
    already_registered: 'That address already has an account. They can sign in and the invitation is claimed on the way in — or copy the link and send it another way.',
    rate_limited: 'The mail server refused for now (rate limited). Wait a minute and press Send again.',
    bad_address: 'The mail server would not accept that address. Check it and try again.',
    not_owner: 'Only the clinic owner can send an invitation.',
    not_signed_in: 'Sign in again, then send the invitation.',
    expired: 'That invitation has expired. Withdraw it and invite the address again.',
    already_accepted: 'That invitation has already been accepted — there is nothing left to send.',
    just_sent: 'That invitation was attempted less than a minute ago. Wait a minute and try again.',
    too_many: 'That invitation has been delivered five times. Withdraw it and invite the address again.',
    site_url_missing: 'The send-invite function has no MYCLINIC_SITE_URL, so the invitation has nowhere to point. Set it on the function and redeploy.',
    not_configured: 'The send-invite function is deployed without its Supabase keys. Check its secrets, then send again.',
    send_failed: 'The invitation was not sent — the mail server refused it. Nothing is lost, and copy-the-link still works.',
    not_found: 'That invitation no longer exists. Refresh the team page.',
  };
  if (byCode[code]) return byCode[code];

  // The gateway's own body, verbatim: `{ code: 'NOT_FOUND', message: 'Requested function was not found' }`. This is
  // what a project answers *before* the function is ever deployed, and it is the state the owner is in the moment
  // they push the app — so it must name the deploy, not shrug.
  if (code === 'NOT_FOUND' || /function was not found|Failed to send a request to the Edge Function|not found|404/i.test(message)) {
    return 'The send-invite function is not deployed for this project, so no email can be sent. Deploy it (see docs/SUPABASE-SETUP.md), or copy the link and send it yourself — nothing was lost.';
  }
  // The gateway, before the function — and one case that is not about the caller at all.
  //
  // This project signs its user tokens asymmetrically (ES256). "Verify JWT (legacy secret)" only validates HS256, so
  // with that switch left on the gateway refuses *every* signed-in user with `UNAUTHORIZED_ASYMMETRIC_JWT` — the
  // owner included, from the app, forever. Telling them to sign in again would be a lie that costs them the rest of
  // the afternoon, so this names the switch. Seen on the live project 2026-12-14: the same endpoint answered the
  // HS256 anon key with the function's own `not_signed_in`, and an ES256 session with `UNAUTHORIZED_ASYMMETRIC_JWT`.
  if (/ASYMMETRIC_JWT/i.test(code) || /asymmetric/i.test(message)) {
    return 'The project signs users in with an asymmetric key and this function still verifies them with the old secret, so it refuses everyone — the owner included. In Supabase: Edge Functions → send-invite → Settings → switch "Verify JWT" off (the function checks the caller itself). Copy the link and send it yourself meanwhile.';
  }
  // A genuine session problem: `UNAUTHORIZED_NO_AUTH_HEADER` / `InvalidJWT` / an expired token.
  if (/^UNAUTHORIZED/i.test(code) || /missing authorization header|invalid jwt|jwt expired|token has expired/i.test(message)) {
    return 'Sign in again, then send the invitation.';
  }
  if (/Failed to fetch|NetworkError|load failed/i.test(message)) {
    return 'The server could not be reached, so the invitation was not sent. Try again when the connection is back — the invitation row is unchanged.';
  }
  return message ? `${message} — the invitation was not sent.` : 'The invitation was not sent. Copy the link and send it yourself.';
}

/**
 * Read the function's answer.
 *
 * Two shapes arrive here: the function's own `{ ok, invite }`, and a refusal that supabase-js has already turned
 * into an Error carrying the JSON body on `.context`. Both end as either a row or a thrown sentence.
 */
export async function readInviteSendResponse(result) {
  const { data, error } = result ?? {};
  if (error) {
    let body = null;
    try { body = await error.context?.json?.(); } catch { /* a body that is not JSON is answered below */ }
    const failure = new Error(describeInviteSendError({ ...(body ?? {}), message: body?.message ?? error.message, code: body?.code ?? error.code }));
    failure.code = body?.code ?? error.code ?? '';
    throw failure;
  }
  const invite = data?.invite ?? null;
  if (!data?.ok || !invite?.id) {
    throw new Error('The server did not return the invitation it sent, so the screen was not updated. Refresh the team page to see where it stands.');
  }
  return invite;
}

/** Said plainly, on the row: was this invitation actually delivered, when, and how many attempts it took. */
export function inviteDeliveryNote(invite, { now = new Date() } = {}) {
  if (!invite) return '';
  if (invite.accepted_at) return 'Accepted';
  const expires = invite.expires_at ? new Date(invite.expires_at) : null;
  if (expires && expires.getTime() <= now.getTime()) return 'Expired';
  // `send_count` counts deliveries and `attempt_count` counts attempts (schema 44). The sentence has to keep them
  // apart: "5 tries" about a mail server that refused everything is a different thing from five invitations that
  // arrived, and 1.62.0 said the same word for both.
  const delivered = Number(invite.send_count ?? 0);
  const attempts = Number(invite.attempt_count ?? 0);
  if (invite.last_send_error) {
    if (attempts > 1) return `Not delivered · ${attempts} attempts`;
    return delivered > 0 ? 'Last attempt failed' : 'Not delivered';
  }
  // Nothing was emailed — which is the normal case for a clinic that sends the link itself, so the column says
  // what happened instead of implying a queue that is still trying.
  if (!invite.sent_at) return attempts > 0 ? 'Not delivered — link only' : 'Not emailed — link only';
  const when = new Date(invite.sent_at);
  const sameDay = when.toDateString() === now.toDateString();
  const time = when.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const day = when.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  return delivered > 1 ? `Sent ${delivered}× · last ${sameDay ? time : day}` : `Sent ${sameDay ? time : day}`;
}

/**
 * The sentence under the invitation once it has gone, and the one that keeps the fallback honest.
 *
 * Copy-the-link is not a lesser path — it is the one that works with no mail server at all, and the one an owner
 * reaches for when the doctor would rather get a WhatsApp message.
 */
export function inviteSentSentence(invite) {
  const email = String(invite?.email ?? 'the address');
  if (invite?.last_send_error) {
    return `The email to ${email} was not sent. Copy the link below and send it on WhatsApp or email — the invitation is valid either way.`;
  }
  return `Invitation emailed to ${email}. Copy the link as well if they would rather get a WhatsApp message.`;
}
