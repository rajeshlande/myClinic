/**
 * Getting an invitation to a person without a mail server.
 *
 * The invitation is created by the database (`invite_staff()`), which returns the token and the expiry. What
 * remains is delivery, and there are two ways to do it:
 *
 *   1. **the link, sent by hand** — copy it, or hand it to WhatsApp. No server, no credential, no deployment.
 *      This is the default, because it is the one that cannot fail for a reason outside the clinic's control.
 *   2. **email** — an Edge Function on the project. Optional: it needs a custom SMTP server, and a project that
 *      has not deployed it refuses every attempt (see docs/SUPABASE-SETUP.md).
 *
 * What this module must never do is let the screen claim something it did not do. Pressing "Copy" copies; it does
 * not send. So the invitation row keeps saying "not emailed" until a server recorded a delivery, and the sentence
 * after copying says who has to send it — the owner, not the app.
 */

/** The one message an invitation is sent as, whether by WhatsApp or by hand. */
export function inviteMessage({ clinicName, role, link }) {
  const clinic = String(clinicName ?? '').trim() || 'the clinic';
  const seat = role === 'doctor' ? 'a doctor' : 'front desk';
  const url = String(link ?? '').trim();
  return `Join ${clinic} on myClinic as ${seat}: ${url}`;
}

/**
 * WhatsApp, which is how most of these invitations actually arrive in a clinic.
 *
 * `https://wa.me/?text=` is the documented share link with no phone number: the app (or WhatsApp Web) opens and
 * asks which chat. It sends nothing by itself — the owner still presses send there, so this is a hand-off, not a
 * delivery, and nothing in the app pretends otherwise.
 */
export function whatsAppHref(text) {
  return `https://wa.me/?text=${encodeURIComponent(String(text ?? ''))}`;
}

/** Said under the created invitation: what is done, and what is left to the person holding the phone. */
export function invitationCreatedSentence(invite, { clinicName } = {}) {
  const email = String(invite?.email ?? '').trim();
  const who = email || 'They';
  return `The invitation for ${who} is created and holds its seat. Send this link — ${who === 'They' ? 'they' : who} opens it, sets a password, and lands in ${String(clinicName ?? 'the clinic').trim() || 'the clinic'} as ${invite?.role === 'doctor' ? 'a doctor' : 'front desk'}.`;
}

/**
 * How long the link has left, in the words the modal uses.
 *
 * A link that is not copied today and sent tomorrow is still good — 14 days is the invitation's own expiry from
 * the server, never a number this module invents. When the row carries no expiry it says so instead of guessing.
 */
export function inviteExpiryNote(invite, { now = new Date() } = {}) {
  if (!invite?.expires_at) return 'This link works until the invitation expires.';
  const expires = new Date(invite.expires_at);
  if (Number.isNaN(expires.getTime())) return 'This link works until the invitation expires.';
  const days = Math.ceil((expires.getTime() - now.getTime()) / 86_400_000);
  if (days <= 0) return 'This invitation has expired — withdraw it and invite the address again.';
  const day = expires.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  return days === 1
    ? `This link works until tomorrow (${day}).`
    : `This link works for ${days} more days, until ${day}.`;
}
