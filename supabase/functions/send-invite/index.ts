// myClinic · send-invite
//
// Posts one staff invitation to the address the owner named, and records that it went.
//
// Why this exists: an invitation is a row (`invites`, schema 40) plus a link. Until now the sending was the
// owner's own job — copy the link, paste it into WhatsApp or mail. Real delivery needs a mail credential, and a
// mail credential in a browser is a mail credential given away. So the credential lives here, in the platform's
// environment, and the browser only ever learns "sent" or the sentence the mail server answered with.
//
// Where the mail comes from: Supabase Auth's own invite (`auth.admin.inviteUserByEmail`). Two reasons.
//   * It needs no new vendor and no new secret — the SMTP settings are the project's, and the API key is
//     injected by the platform. Nothing to rotate, nothing to paste into a build.
//   * It creates the account and confirms the address in the same step, which is the state `accept_invite()`
//     wants: an invitation may only be claimed by a confirmed address (schema 27).
//
// **The one thing the owner must configure** is a custom SMTP server (Authentication → Emails → SMTP Settings).
// Supabase's built-in sender delivers only to members of the Supabase organisation and is capped at 2 an hour,
// so an invitation to a doctor's own address fails with `email address not authorized`. That refusal is mapped
// below to the sentence that names the fix, because it is the first thing that will go wrong.
//
// Secrets (Supabase → Project Settings → Edge Functions → Secrets):
//   MYCLINIC_SITE_URL   https://<owner>.github.io/<repo>   the app's public URL, used for the invitation link
//   MYCLINIC_ORIGINS    optional, comma-separated allowlist (defaults to *)
//
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are injected by the platform.
//
// Deploy, either way — the same file, no second copy to drift:
//
//   · CLI:       npx supabase functions deploy send-invite --remote=<clinic-ref>
//   · Dashboard: Supabase → Edge Functions → Deploy a new function → name it `send-invite` → paste this whole
//                file into the editor → switch **Verify JWT** off (this function authenticates the caller itself,
//                below, and answers with its own sentence) → Deploy. docs/SUPABASE-SETUP.md has the steps.
//
// This file is deliberately *one file*: no relative imports, nothing from `_shared`. The dashboard editor takes a
// single body, so a helper split out later would paste as a function that cannot resolve its own import.
// `tests/function-imports.test.mjs` keeps that true.
//
// This function never returns a token, an address it was not given, a key, or the mail server's raw response.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.119.0';

const FUNCTION_VERSION = '1.64.0';

const corsHeaders: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Expose-Headers': 'x-myclinic-code, x-myclinic-function',
};

function json(body: Record<string, unknown>, status = 200, code = ''): Response {
  const headers: Record<string, string> = {
    ...corsHeaders,
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'x-myclinic-function': FUNCTION_VERSION,
  };
  if (code) headers['x-myclinic-code'] = code;
  return new Response(JSON.stringify(body), { status, headers });
}

/** A refusal with a stable code the app maps to one sentence, and the context that decides it. */
function refuse(code: string, message: string, status = 400, extra: Record<string, unknown> = {}): Response {
  console.log(`[send-invite ${FUNCTION_VERSION}] ${code} (${status})`, JSON.stringify(extra));
  return json({ ok: false, code, message, version: FUNCTION_VERSION }, status, code);
}

function originAllowed(req: Request): boolean {
  const origin = req.headers.get('origin') ?? '';
  if (!origin) return true; // a server-side call (the app is not the only possible caller)
  const allow = (Deno.env.get('MYCLINIC_ORIGINS') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!allow.length) return true;
  return allow.some((entry) => entry === '*' || origin === entry || origin.endsWith(entry.replace(/^\*\./, '')));
}

/**
 * The invitation link, built from the configured site URL.
 *
 * The token rides in the query string, before the hash: the app is hash-routed, and Supabase Auth appends its
 * own `?code=` to the query on redirect, which the client exchanges for a session on load. `#/join` is where the
 * app picks it up — see `src/pages/Join.jsx`.
 */
function inviteLink(site: string, token: string): string {
  const base = site.replace(/\/+$/, '');
  return `${base}/#/join?invite=${encodeURIComponent(token)}`;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return refuse('method_not_allowed', 'Use POST.', 405);
  if (!originAllowed(req)) return refuse('origin_not_allowed', 'This origin is not allowed to send invitations.', 403);

  const url = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const site = (Deno.env.get('MYCLINIC_SITE_URL') ?? '').replace(/\/+$/, '');
  const authHeader = req.headers.get('authorization') ?? '';
  if (!url || !serviceKey) return refuse('not_configured', 'This function has no Supabase keys in its environment.', 500);
  if (!site) {
    return refuse('site_url_missing',
      'MYCLINIC_SITE_URL is not set on this function, so the invitation has nowhere to point. Set it and redeploy.',
      500);
  }
  if (!/^Bearer\s+/i.test(authHeader)) {
    return refuse('not_signed_in', 'Sign in as the clinic owner to send an invitation.', 401);
  }

  let inviteId = '';
  try {
    const body = await req.json();
    inviteId = String(body?.invite_id ?? '').trim();
  } catch {
    return refuse('bad_body', 'Send { "invite_id": "<uuid>" }.', 400);
  }
  if (!/^[0-9a-f-]{36}$/i.test(inviteId)) return refuse('bad_body', 'Send { "invite_id": "<uuid>" }.', 400);

  // Who is asking? The caller's own JWT, not a claim in the body.
  const asCaller = createClient(url, serviceKey, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: who, error: whoError } = await asCaller.auth.getUser();
  if (whoError || !who?.user) return refuse('not_signed_in', 'Sign in as the clinic owner to send an invitation.', 401);

  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

  // `select *` on purpose: this function may be deployed before §44 is pasted into the project, and naming
  // `attempt_count` in a select would turn a database that is one schema behind into a 500. The columns it
  // reads are explained where they are used, and every one of them is optional.
  const { data: invite, error: readError } = await admin
    .from('invites')
    .select('*')
    .eq('id', inviteId)
    .maybeSingle();
  if (readError) return refuse('read_failed', 'The invitation could not be read.', 500, { err: readError.message });
  if (!invite) return refuse('not_found', 'That invitation does not exist.', 404);

  // Owner of *this* clinic, or nothing. A front-desk seat holding a valid session is not an invitation authority.
  const { data: seat } = await admin
    .from('staff')
    .select('id, role, active')
    .eq('clinic_id', invite.clinic_id)
    .eq('user_id', who.user.id)
    .maybeSingle();
  if (!seat || seat.role !== 'owner' || seat.active === false) {
    return refuse('not_owner', 'Only the clinic owner can send an invitation.', 403);
  }

  if (invite.accepted_at) {
    return refuse('already_accepted', 'That invitation has already been accepted — there is nothing left to send.', 409);
  }
  if (new Date(invite.expires_at).getTime() <= Date.now()) {
    return refuse('expired', 'That invitation has expired. Withdraw it and invite the address again.', 409);
  }
  // Two different facts, two different columns (schema 44). A delivery is what the ceiling counts; an attempt is
  // what the pause counts. On a schema-43 database `attempt_count` does not exist, and there `send_count` held
  // attempts — so it is the honest fallback rather than zero.
  const delivered = Number(invite.send_count ?? 0);
  const lastAttempt = invite.last_attempt_at ?? invite.sent_at ?? null;
  if (delivered >= 5) {
    return refuse('too_many', 'That invitation has been delivered five times. Withdraw it and invite the address again.', 429);
  }
  if (lastAttempt && Date.now() - new Date(lastAttempt).getTime() < 60_000) {
    // Wording matters here: on 1.62.0 this said "went out", which was untrue whenever the mail server had just
    // refused the attempt. An attempt is attempted.
    return refuse('just_sent', 'That invitation was attempted less than a minute ago. Wait a minute and try again.', 429);
  }

  const { data: clinic } = await admin.from('clinics').select('name').eq('id', invite.clinic_id).maybeSingle();
  const link = inviteLink(site, invite.token);
  const roleLabel = invite.role === 'doctor' ? 'a doctor' : 'front desk';

  // Supabase Auth sends this through the project's SMTP. `data` reaches the invitation template as
  // {{ .Data.clinic_name }} / {{ .Data.invite_link }}, so the mail can name the clinic and link straight in.
  const { error: sendError } = await admin.auth.admin.inviteUserByEmail(invite.email, {
    redirectTo: link,
    data: {
      clinic_name: clinic?.name ?? 'a clinic',
      role: invite.role,
      invite_link: link,
      invited_name: invite.full_name || '',
    },
  });

  /** Record the attempt either way, so the screen can show a fact rather than a hope. */
  const record = async (ok: boolean, note: string) => {
    const { data } = await admin.rpc('record_invite_delivery', {
      p_invite: invite.id, p_ok: ok, p_error: note,
    });
    return data;
  };

  if (sendError) {
    const raw = String(sendError.message ?? sendError);
    const code =
      /email address not authorized/i.test(raw) ? 'smtp_not_authorised'
        : /user already registered|already been registered/i.test(raw) ? 'already_registered'
          : /rate limit|too many/i.test(raw) ? 'rate_limited'
            : /invalid|not valid/i.test(raw) && /email/i.test(raw) ? 'bad_address'
              : 'send_failed';
    const message =
      code === 'smtp_not_authorised'
        ? 'Supabase will not deliver to this address: no custom SMTP is configured, so it only emails members of your Supabase organisation. Set SMTP in Authentication → Emails → SMTP Settings (a Gmail app password works), then send again.'
        : code === 'already_registered'
          ? 'That address already has an account. They can sign in and the invitation is claimed on the way in — or copy the link and send it a different way.'
          : code === 'rate_limited'
            ? 'The mail server refused for now (rate limited). Wait a minute and press Send again.'
            : code === 'bad_address'
              ? 'The mail server would not accept that address. Check it and try again.'
              : 'The invitation was not sent. The mail server refused it — nothing is lost, and the copy-the-link path still works.';
    await record(false, `${code}: ${raw}`.slice(0, 300));
    return refuse(code, message, code === 'rate_limited' ? 429 : 502, { invite_id: invite.id });
  }

  const stamp = await record(true, '');
  console.log(`[send-invite ${FUNCTION_VERSION}] sent invite ${invite.id} to a ${roleLabel} seat in clinic ${invite.clinic_id}`);
  return json({ ok: true, invite: stamp?.invite ?? null, version: FUNCTION_VERSION });
});
