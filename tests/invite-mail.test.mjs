import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  describeInviteSendError, inviteDeliveryNote, inviteMailBody, inviteSentSentence, readInviteSendResponse,
} from '../src/lib/invite-mail.mjs';
import { createConfirmedWrites } from '../src/lib/confirmed-writes.mjs';

/**
 * Schema 43 — an invitation that arrives.
 *
 * Two failures this file exists to prevent, both of which look like success on screen:
 *
 *   1. **"Sent" that was never sent.** The Team screen may only say an invitation went once a server recorded a
 *      delivery. Before 1.62.0 the row existed and nothing distinguished "emailed" from "the owner copied a link".
 *   2. **A function deployed without the one setting it needs.** The first real refusal is Supabase's
 *      `email address not authorized`, which happens for every address outside the Supabase organisation until
 *      custom SMTP is configured. That sentence has to name the screen to change, or the owner re-deploys a
 *      function that was never broken.
 */

// `fileURLToPath`, not `.pathname`: on Windows a URL path starts with `/C:/`, which joins to `C:\C:\…`.
const root = fileURLToPath(new URL('..', import.meta.url));
const read = (p) => readFileSync(join(root, p), 'utf8');

test('the body carries the invitation and nothing else', () => {
  assert.deepEqual(inviteMailBody('abc-123'), { invite_id: 'abc-123' });
  assert.throws(() => inviteMailBody(''), /Choose the invitation/);
  // No address, no token, no clinic: the function reads the row with its own key, so the browser cannot restate it.
  const body = inviteMailBody('x');
  assert.deepEqual(Object.keys(body), ['invite_id']);
});

test('every refusal the function can produce has words that name the next step', () => {
  const cases = [
    [{ code: 'smtp_not_authorised' }, /SMTP Settings/],
    [{ code: 'smtp_not_authorised' }, /copy-the-link path still works/],
    [{ code: 'already_registered' }, /already has an account/],
    [{ code: 'rate_limited' }, /Wait a minute/],
    [{ code: 'bad_address' }, /would not accept that address/],
    [{ code: 'expired' }, /invite the address again/],
    [{ code: 'already_accepted' }, /already been accepted/],
    [{ code: 'just_sent' }, /less than a minute ago/],
    [{ code: 'too_many' }, /five times/],
    [{ code: 'not_owner' }, /Only the clinic owner/],
    [{ code: 'site_url_missing' }, /MYCLINIC_SITE_URL/],
    [{ code: 'not_configured' }, /secrets/],
    [{ code: 'send_failed' }, /copy-the-link still works/],
    [{ message: 'Failed to send a request to the Edge Function' }, /deployed/],
    // The gateway's real answer for an undeployed function, seen on the live project on 2026-12-11.
    [{ code: 'NOT_FOUND', message: 'Requested function was not found' }, /not deployed/],
    [{ message: 'Requested function was not found' }, /not deployed/],
    [{ message: 'Failed to fetch' }, /could not be reached/],
    // The gateway, with the function deployed and `Verify JWT` left on: verified against the live project on
    // 2026-12-11, which answered exactly this for a call with no Authorization header.
    [{ code: 'UNAUTHORIZED_NO_AUTH_HEADER', message: 'Missing authorization header' }, /Sign in again/],
    // …and the case that is not the caller's fault: ES256 user tokens versus the legacy-secret check, answered by
    // the live project on 2026-12-14. It must not say "sign in again" — signing in changes nothing.
    [{ code: 'UNAUTHORIZED_ASYMMETRIC_JWT', message: 'Invalid JWT' }, /Verify JWT/],
    [{ message: 'InvalidJWT: token has expired' }, /Sign in again/],
    [{ code: 'UNAUTHORIZED_INVALID_JWT' }, /Sign in again/],
  ];
  for (const [error, expectation] of cases) {
    const text = describeInviteSendError(error);
    assert.match(text, expectation, `${JSON.stringify(error)} → ${text}`);
    assert.doesNotMatch(text, /try again later|coming soon/i);
  }
});

test('the answer is the row the server stamped, or a thrown sentence', async () => {
  const row = { id: 'i1', email: 'a@b.c', sent_at: '2026-12-11T06:00:00Z', send_count: 1 };
  assert.deepEqual(await readInviteSendResponse({ data: { ok: true, invite: row }, error: null }), row);

  // supabase-js hands back an Error whose `.context` is the Response — the refusal's body is read from there.
  const refusal = new Error('Edge Function returned a non-2xx status code');
  refusal.context = { json: async () => ({ ok: false, code: 'smtp_not_authorised', message: 'nope' }) };
  await assert.rejects(() => readInviteSendResponse({ data: null, error: refusal }), /SMTP Settings/);

  // A body that is not JSON still has to produce a sentence, not a crash.
  const opaque = new Error('Edge Function returned a non-2xx status code');
  opaque.context = { json: async () => { throw new Error('not json'); } };
  await assert.rejects(() => readInviteSendResponse({ data: null, error: opaque }), /not sent/);

  await assert.rejects(() => readInviteSendResponse({ data: { ok: true }, error: null }), /did not return the invitation/);
});

test('the delivery note says what happened, not what was hoped', () => {
  const now = new Date('2026-12-11T12:00:00Z');
  assert.equal(inviteDeliveryNote({ send_count: 0 }), 'Not emailed — link only');
  assert.match(inviteDeliveryNote({ sent_at: now.toISOString(), send_count: 1 }, { now }), /^Sent /);
  assert.match(inviteDeliveryNote({ sent_at: '2026-12-01T06:00:00Z', send_count: 2 }, { now }), /Sent 2×/);
  assert.equal(inviteDeliveryNote({ sent_at: now.toISOString(), send_count: 1, last_send_error: 'smtp_not_authorised' }, { now }),
    'Last attempt failed');
  assert.equal(inviteDeliveryNote({ accepted_at: now.toISOString() }, { now }), 'Accepted');
  assert.equal(inviteDeliveryNote({ expires_at: '2026-12-01T00:00:00Z' }, { now }), 'Expired');

  // Schema 44: attempts and deliveries are different facts, and the column must not blur them. A mail server
  // that refused four times produced nothing; an invitation delivered twice did.
  assert.equal(inviteDeliveryNote({ send_count: 0, attempt_count: 4, last_send_error: 'smtp_not_authorised: x' }, { now }),
    'Not delivered · 4 attempts');
  assert.equal(inviteDeliveryNote({ send_count: 0, attempt_count: 1, last_send_error: 'smtp_not_authorised: x' }, { now }),
    'Not delivered');
  assert.equal(inviteDeliveryNote({ send_count: 0, attempt_count: 2 }, { now }), 'Not delivered — link only');
  assert.match(inviteDeliveryNote({ sent_at: now.toISOString(), send_count: 2, attempt_count: 5 }, { now }), /^Sent 2×/, );
  // A database still on schema 43 has no attempt_count at all, and the sentence must not become "undefined".
  assert.equal(inviteDeliveryNote({ send_count: 3, last_send_error: 'send_failed: x' }, { now }), 'Last attempt failed');
  assert.equal(inviteDeliveryNote(null), '');
});

test('the sentence after a send keeps the fallback honest', () => {
  assert.match(inviteSentSentence({ email: 'dr@clinic.in', sent_at: 'x', send_count: 1 }), /Invitation emailed to dr@clinic\.in/);
  assert.match(inviteSentSentence({ email: 'dr@clinic.in', last_send_error: 'smtp_not_authorised' }), /was not sent[\s\S]*Copy the link/);
});

test('the live path invokes the function and keeps the row it returned', async () => {
  const calls = [];
  const merged = [];
  const writes = createConfirmedWrites({
    mode: 'live',
    supabase: {
      rpc: async () => ({ data: null, error: null }),
      functions: {
        invoke: async (name, args) => {
          calls.push({ name, args });
          return { data: { ok: true, invite: { id: 'i1', email: 'a@b.c', sent_at: 'now', send_count: 1 } }, error: null };
        },
      },
    },
    getState: () => ({ clinic: { id: 'c1' }, invites: [{ id: 'i1', email: 'a@b.c' }] }),
    persistLocal: (fn) => merged.push(fn({ clinic: { id: 'c1' }, invites: [{ id: 'i1', email: 'a@b.c' }] })),
    create: async () => { throw new Error('not used'); },
    update: async () => { throw new Error('a send is not a row write'); },
    getServerCanWrite: () => true,
    newClientId: () => 'req-1',
    isOnline: () => true,
  });
  const row = await writes.sendInviteEmail({ id: 'i1' });
  assert.equal(calls[0].name, 'send-invite');
  assert.deepEqual(calls[0].args, { body: { invite_id: 'i1' } });
  assert.equal(row.sent_at, 'now');
  assert.equal(merged.at(-1).invites[0].send_count, 1, 'the screen keeps the stamped row');
});

test('the demo workspace and an offline device refuse instead of pretending', async () => {
  const demo = createConfirmedWrites({
    mode: 'demo', supabase: null, getState: () => ({}), persistLocal: () => {},
    create: async () => ({}), update: async () => ({}), getServerCanWrite: () => true, newClientId: () => 'r',
  });
  await assert.rejects(() => demo.sendInviteEmail({ id: 'i1' }), /no mail server/);

  const offline = createConfirmedWrites({
    mode: 'live', supabase: { functions: { invoke: async () => { throw new Error('must not be called'); } } },
    getState: () => ({ clinic: { id: 'c1' } }), persistLocal: () => {},
    create: async () => ({}), update: async () => ({}), getServerCanWrite: () => true, newClientId: () => 'r',
    isOnline: () => false,
  });
  await assert.rejects(() => offline.sendInviteEmail({ id: 'i1' }), /offline[\s\S]*Nothing was queued/);
});

test('the Team screen hands the link over on create, and emails only when asked', () => {
  const team = read('src/pages/Team.jsx');
  // 1.63.0 reversed a 1.62.0 decision. Creating the invitation used to email it on the way out, so a project
  // with no mail function answered with a refusal and the owner was left holding a row instead of a link.
  assert.match(team, /setJustCreated\(created\);/, 'the link is put in hand the moment the invitation exists');
  assert.doesNotMatch(
    team,
    /await sendEmail\(created\);/,
    'creating an invitation must not email it: the mail function is optional',
  );
  assert.match(team, /sendEmail\(row\)/, 'emailing stays available from the row');
  assert.match(team, /await store\.sendInviteEmail\(inviteRow\)/);
  assert.match(team, /toast\.error\(e\.message \?\? 'The invitation was not sent\./);
  assert.match(team, /inviteDeliveryNote\(row\)/, 'the row says whether it went');
  assert.match(team, /label: row\.sent_at \? 'Send by email again' : 'Send by email'/);
  assert.match(team, /hint: 'Optional — needs the mail function deployed; the link always works'/, 'email is offered as optional, not as the path');
  assert.match(team, /shareInvite\(row\)/, 'WhatsApp is a first-class way to hand the link over');
  assert.match(team, /label: 'Copy invite link'/, 'the fallback that works with no mail server stays');
  assert.match(team, /Emailed by the server, and granted the first time they sign in/);
  // No standing warning about a healthy flow, and no claim that a send happened before it did.
  assert.doesNotMatch(team, /var\(--warn-bg\)[\s\S]{0,200}[Ii]nvit/);
});

test('the emailed link lands somewhere that can finish the job', () => {
  const app = read('src/App.jsx');
  // Since 1.90.0 the page is a chunk, so its element sits inside a Suspense boundary. What this asserts is
  // unchanged: the emailed link lands on the page that can finish the job.
  assert.match(app, /<Route path="\/join" element=\{<Page[^>]*><Join \/><\/Page>\} \/>/);
  const join = read('src/pages/Join.jsx');
  assert.match(join, /readInviteToken\(window\.location\.search\) \|\| readInviteToken\(window\.location\.hash\)/);
  assert.match(join, /rememberInviteToken\(token\)/, 'the token survives the password step');
  assert.match(join, /await updatePassword\(pw\)/, 'the account Supabase created gets a password it never had');
  assert.match(join, /await claimInvite\(await getSupabase\(\), token\)/, 'and the seat is claimed with it');
  assert.match(join, /This invitation link has already been used/, 'a used link says what to do, not "create a clinic"');
  // Server-renderable and honest: no store, no clock, no fetch of its own.
  assert.doesNotMatch(join, /useStore|new Date\(/);
});

test('the credential lives in the function, never in the app', () => {
  const fn = read('supabase/functions/send-invite/index.ts');
  assert.match(fn, /auth\.admin\.inviteUserByEmail/);
  assert.match(fn, /record_invite_delivery/);
  assert.match(fn, /SUPABASE_SERVICE_ROLE_KEY/);
  assert.match(fn, /email address not authorized/i, 'the first real refusal is recognised by name');
  assert.match(fn, /role !== 'owner'/, 'a front-desk session is not an invitation authority');
  assert.match(fn, /invite_id/, 'the body names the invitation, not the address');
  // It must never echo the token or a key back to the browser.
  assert.doesNotMatch(fn, /json\(\{[^}]*token/);

  // Nothing under src/ may hold the service key or call Admin APIs.
  const offenders = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (/\.(m?js|jsx)$/.test(entry.name)) {
        const text = readFileSync(path, 'utf8');
        if (/SERVICE_ROLE|service_role_key|auth\.admin\./.test(text)) offenders.push(path);
      }
    }
  };
  walk(join(root, 'src'));
  assert.deepEqual(offenders, [], 'no client file may reference a service key or an admin API');
});
