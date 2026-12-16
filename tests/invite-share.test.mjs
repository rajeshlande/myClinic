import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  inviteExpiryNote, inviteMessage, invitationCreatedSentence, whatsAppHref,
} from '../src/lib/invite-share.mjs';

/**
 * The invitation without a mail server.
 *
 * The owner asked for this explicitly: no Deno function, no deployment. So the default path has to be the link,
 * and the default path has to be *honest* — copying is not sending, and WhatsApp shares are not deliveries.
 */

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const read = (rel) => readFileSync(join(root, rel), 'utf8');

test('the message names the clinic, the seat and the link — nothing else', () => {
  assert.equal(
    inviteMessage({ clinicName: 'Aarogya Clinic', role: 'doctor', link: 'https://example.test/myClinic/#/join?invite=abc' }),
    'Join Aarogya Clinic on myClinic as a doctor: https://example.test/myClinic/#/join?invite=abc',
  );
  assert.match(inviteMessage({ clinicName: 'X', role: 'frontdesk', link: 'L' }), /as front desk: L$/);
  // A clinic with no name yet still produces a sentence, not "undefined".
  assert.match(inviteMessage({ role: 'frontdesk', link: 'L' }), /^Join the clinic on myClinic/);
});

test('the WhatsApp link carries the message and sends nothing by itself', () => {
  const href = whatsAppHref('Join A on myClinic as a doctor: https://e.test/#/join?invite=a b');
  assert.match(href, /^https:\/\/wa\.me\/\?text=/);
  assert.ok(!href.includes(' '), 'the text must be encoded, or the link breaks at the first space');
  assert.equal(decodeURIComponent(href.slice('https://wa.me/?text='.length)),
    'Join A on myClinic as a doctor: https://e.test/#/join?invite=a b');
  // No phone number: wa.me opens the app and asks which chat, which is a hand-off, not a send.
  assert.doesNotMatch(href, /wa\.me\/\d/);
});

test('the sentence after creating an invitation says who sends it', () => {
  const sentence = invitationCreatedSentence({ email: 'priya@clinic.in', role: 'frontdesk' }, { clinicName: 'Aarogya' });
  assert.match(sentence, /priya@clinic\.in/);
  assert.match(sentence, /Send this link/);
  assert.match(sentence, /front desk/);
  assert.match(sentence, /Aarogya/);
  // It must not say the invitation was sent, because nothing was.
  assert.doesNotMatch(sentence, /has been sent|was emailed/);
});

test('the expiry note is read from the server’s date, never invented', () => {
  const now = new Date('2026-12-11T09:00:00Z');
  assert.match(inviteExpiryNote({ expires_at: '2026-12-25T09:00:00Z' }, { now }), /15 more days|14 more days/);
  assert.match(inviteExpiryNote({ expires_at: '2026-12-12T09:00:00Z' }, { now }), /tomorrow/);
  assert.match(inviteExpiryNote({ expires_at: '2026-12-01T09:00:00Z' }, { now }), /has expired/);
  assert.equal(inviteExpiryNote({}, { now }), 'This link works until the invitation expires.');
  assert.equal(inviteExpiryNote({ expires_at: 'not a date' }, { now }), 'This link works until the invitation expires.');
});

test('the Team screen never emails on create, and offers copy and WhatsApp instead', () => {
  const team = read('src/pages/Team.jsx');
  assert.match(team, /import \{ inviteExpiryNote, inviteMessage, invitationCreatedSentence, whatsAppHref \} from '\.\.\/lib\/invite-share\.mjs'/);
  assert.match(team, /setJustCreated\(created\)/);
  assert.match(team, />WhatsApp</, 'a WhatsApp button, not only a menu item');
  assert.match(team, /readOnly value=\{justCreated/, 'the link is selectable when the clipboard is blocked');
  assert.match(team, /inviteExpiryNote\(justCreated\)/);
  assert.doesNotMatch(team, /await sendEmail\(created\)/);
});

test('the setup document no longer calls the mail function required', () => {
  const doc = read('docs/SUPABASE-SETUP.md');
  assert.match(doc, /## Invitations without a mail server/, 'the default path is documented as a path');
  assert.match(doc, /optional/i);
});

test('an invitation redeemed with no mail server says what to switch off, not "check your email"', () => {
  const signup = read('src/pages/Signup.jsx');
  assert.match(signup, /const \[needsConfirm, setNeedsConfirm\] = useState\(false\)/);
  assert.match(signup, /if \(inviteToken\) setNeedsConfirm\(true\)/, 'only an invitee is told about the setting');
  assert.match(signup, /Authentication → Providers → Email/, 'the sentence names the one screen to change');
  assert.match(signup, /if \(sent && needsConfirm\)/, 'the dead end is not shown as a success');
});

test('the setup document says the one setting that makes link invitations work', () => {
  const doc = read('docs/SUPABASE-SETUP.md');
  assert.match(doc, /Confirm email/);
  assert.match(doc, /Forgot password/);
});

test('an invitation link opened by somebody with no account is not a dead end', () => {
  const join = read('src/pages/Join.jsx');
  // 1.62.0 handed out `#/join?invite=` links; Supabase Auth only gives `#/join` a session when the mail came from
  // the mail server, so a first-timer landed on "this link has already been used" with nowhere to go.
  assert.match(join, /canClaim/, 'the screen distinguishes "no account yet" from "opened twice"');
  assert.match(join, /Create my account and join/, 'the first-timer is offered the account, not only a password they never chose');
  assert.match(join, /navigate\(`\/signup\?invite=\$\{encodeURIComponent\(token\)\}`\)/, 'and the token travels with them');
  assert.match(join, /I already have a password — sign in/, 'the second visit still gets the way back');
  // The invitation itself is never claimed or withdrawn by looking at this screen: comments stripped, the only
  // claim is the one after the password step, and nothing here can revoke.
  const codeOnly = join.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  assert.doesNotMatch(codeOnly, /revoke/i, 'looking at the invitation must not withdraw it');
  assert.match(codeOnly, /claimInvite\(await getSupabase\(\), token\)/, 'claiming happens once, after the password step');
});
