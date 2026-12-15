// myClinic · waiting-push
//
// The sender for the waiting room's ping. Four actions, one file, no scheduler anywhere.
//
// Why it exists: schema 50 writes a `push_outbox` row in the same transaction that calls a token and holds one
// device endpoint against one appointment. What it cannot do is speak to a push service — that needs the VAPID
// private key, and a private key in a browser is a private key given away. So the key lives here, in the
// platform's environment, and the browser only ever learns the *public* half (action `key`) and "saved" or not.
//
// **No cron, and that is the design.** A scheduler would have to discover that a token was called, 1,440 times a
// day, to learn something the desk could simply have said. The desk taps Call; `set_appointment_status()` writes
// the call and the trigger writes the intent; the desk's own request invokes `send` here; this function drains
// what is pending for that clinic and posts it. If the desk's browser dies mid-request the row stays pending and
// the next staff action drains it — pending work only exists while staff are in the app, which is exactly when it
// can be drained. There is no schedule to own, no job to watch, and nothing to notice as broken at 3 a.m.
//
// What a notification says, and nothing else: a token number, a clinic slug and the kind. `{ "kind": "called",
// "token": "07", "slug": "sunrise-clinic" }`. No name, no phone, no reason, no doctor. A lock screen is readable
// by whoever is nearest to it, so it may say a number.
//
// Secrets (Supabase → Project Settings → Edge Functions → Secrets):
//   VAPID_PUBLIC     the applicationServerKey a browser subscribes with (safe to hand out; it is public by design)
//   VAPID_PRIVATE    the signing key. Never leaves this function, never in a build, never in a log line
//   VAPID_SUBJECT    a mailto: address the push services can contact. They require one
//
//   Generate the pair once, and keep the private half:
//     npx web-push generate-vapid-keys
//
//   Rotating the pair invalidates every existing subscription — they are bound to the applicationServerKey — so a
//   rotation is followed by patients subscribing again. That is the correct behaviour, and the reason the public
//   key is fetched at subscribe time rather than baked into the build.
//
// MYCLINIC_ORIGINS is optional, exactly as in send-invite: a comma-separated allowlist, defaulting to *.
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are injected by the platform.
//
// Deploy, either way — the same file, no second copy to drift:
//
//   · CLI:       npx supabase functions deploy waiting-push --remote=<clinic-ref>
//   · Dashboard: Supabase → Edge Functions → Deploy a new function → name it `waiting-push` → paste this whole
//                file → switch **Verify JWT** off (three of the four actions serve patients who have no account,
//                and this file authenticates every action itself, below) → Deploy.
//
// This file is deliberately *one file*: no relative imports, nothing from `_shared`, because the dashboard editor
// takes a single body. `tests/function-imports.test.mjs` keeps that true, and `tests/waiting-push.test.mjs` holds
// the action surface.
//
// This function never returns a key it was not asked for, an endpoint it was not given, or a patient.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.119.0';

// web-push ships no types of its own, so the types are named here rather than installed as a second copy. Both
// halves are pinned: a floating `npm:web-push` would let a new major change the encryption this clinic sends with
// without a commit in this repository.
// @ts-types="npm:@types/web-push@3.6.4"
import webpush from 'npm:web-push@3.6.7';

const FUNCTION_VERSION = '1.86.0';

/** The four actions, named once. `send` is the only one that is not a patient's. */
const ACTIONS = ['key', 'subscribe', 'unsubscribe', 'send'] as const;
type Action = (typeof ACTIONS)[number];

/** How many pushes one invocation will post. The edge runtime has a wall clock; a backlog drains over calls. */
const MAX_SENDS = 40;

/** A push service that stops answering must not hold the desk's request open. */
const SEND_TIMEOUT_MS = 8000;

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

/** A refusal with a stable code the app maps to one sentence, and the context that decides it — no patient data. */
function refuse(code: string, message: string, status = 400, extra: Record<string, unknown> = {}): Response {
  console.log(`[waiting-push ${FUNCTION_VERSION}] ${code} (${status})`, JSON.stringify(extra));
  return json({ ok: false, code, message, version: FUNCTION_VERSION }, status, code);
}

function originAllowed(req: Request): boolean {
  const origin = req.headers.get('origin') ?? '';
  if (!origin) return true; // a server-side call, or a service worker fetching from the same site
  const allow = (Deno.env.get('MYCLINIC_ORIGINS') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!allow.length) return true;
  return allow.some((entry) => entry === '*' || origin === entry || origin.endsWith(entry.replace(/^\*\./, '')));
}

/**
 * The notification. A token number and a slug, which is all a lock screen may carry.
 *
 * `tag` collapses two notifications for one token into one — a patient whose phone was offline while the desk
 * retried should see one card, not four. `data.hash` is where the service worker sends a tap: the waiting room for
 * this clinic, which then shows the live state.
 */
function notificationFor(job: { payload: { kind: string; token: string; slug: string } }) {
  const token = String(job.payload.token ?? '');
  const slug = String(job.payload.slug ?? '');
  return {
    title: `Token ${token} — it's your turn`,
    body: 'Please go to the counter.',
    tag: `myclinic-token-${token}`,
    data: { slug, token, kind: job.payload.kind ?? 'called' },
  };
}

type Subscription = { endpoint: string; p256dh: string; auth: string };
type Job = { outbox: string; appointment: string; token_no: number | null; payload: { kind: string; token: string; slug: string }; subscriptions: Subscription[] };

/** One push, and the two answers that mean "this device is gone for good". */
async function pushOne(sub: Subscription, payload: Record<string, unknown>): Promise<{ endpoint: string; ok: boolean; dead: boolean; error: string }> {
  const target = { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } };
  const timeout = new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), SEND_TIMEOUT_MS));
  try {
    await Promise.race([
      webpush.sendNotification(target, JSON.stringify(payload), { TTL: 600, urgency: 'high' }),
      timeout,
    ]);
    return { endpoint: sub.endpoint, ok: true, dead: false, error: '' };
  } catch (e) {
    const status = Number((e as { statusCode?: number })?.statusCode ?? 0);
    // 404 and 410 are the push service saying the device is unsubscribed or gone. Everything else (a 429, a 5xx, a
    // timeout) is a bad minute somewhere else, and the subscription is kept for the next attempt.
    const dead = status === 404 || status === 410;
    return { endpoint: sub.endpoint, ok: false, dead, error: `${status || 'x'}:${String((e as Error)?.message ?? e).slice(0, 80)}` };
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return refuse('method_not_allowed', 'Use POST.', 405);
  if (!originAllowed(req)) return refuse('origin_not_allowed', 'This origin is not allowed to ask for a ping.', 403);

  const url = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const vapidPublic = Deno.env.get('VAPID_PUBLIC') ?? '';
  const vapidPrivate = Deno.env.get('VAPID_PRIVATE') ?? '';
  const vapidSubject = Deno.env.get('VAPID_SUBJECT') ?? '';
  if (!url || !serviceKey) return refuse('not_configured', 'This function has no Supabase keys in its environment.', 500);

  let body: Record<string, unknown> = {};
  try {
    body = await req.json();
  } catch {
    return refuse('bad_body', 'Send a JSON body with an `action`.', 400);
  }
  const action = String(body?.action ?? '').trim() as Action;
  if (!ACTIONS.includes(action)) {
    return refuse('bad_body', `Send one of: ${ACTIONS.join(', ')}.`, 400, { action });
  }

  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

  /* ---------------------------------------------------------------- key: the public half, and only it
   * Public by definition — it is the value a browser passes to `pushManager.subscribe()`. It is read from this
   * function's environment rather than from a build so that a rotation does not need a release.
   */
  if (action === 'key') {
    if (!vapidPublic) return refuse('not_configured', 'VAPID_PUBLIC is not set on this function, so nothing can subscribe.', 500);
    return json({ ok: true, publicKey: vapidPublic, version: FUNCTION_VERSION });
  }

  /* ---------------------------------------------------------------- subscribe / unsubscribe: proved by the code
   * The proof is the booking reference the patient already holds — the same credential as the waiting room's wide
   * door. The SQL decides what it means (`push_subscribe`, schema 50) and refuses a booking that is not today's,
   * has no number, or is cancelled. This function only carries the keys across.
   */
  if (action === 'subscribe' || action === 'unsubscribe') {
    const code = String(body?.code ?? '').trim();
    if (code.length < 8) return refuse('bad_code', 'A booking code is required.', 400);

    if (action === 'unsubscribe') {
      const endpoint = String(body?.endpoint ?? '').trim();
      if (!endpoint) return refuse('bad_body', 'An endpoint is required.', 400);
      const { data, error } = await admin.rpc('push_unsubscribe', { p_code: code, p_endpoint: endpoint });
      if (error) return refuse('not_migrated', 'The waiting-room ping needs schema 50. Run supabase/schema.sql, then try again.', 500, { err: error.message.slice(0, 120) });
      return json({ ok: true, removed: Boolean((data as { removed?: number })?.removed), version: FUNCTION_VERSION });
    }

    const sub = (body?.subscription ?? {}) as { endpoint?: string; keys?: { p256dh?: string; auth?: string } };
    const endpoint = String(sub?.endpoint ?? '').trim();
    const p256dh = String(sub?.keys?.p256dh ?? '').trim();
    const auth = String(sub?.keys?.auth ?? '').trim();
    if (!/^https:\/\//.test(endpoint) || endpoint.length < 16) return refuse('bad_subscription', 'That is not a push endpoint.', 400);
    if (p256dh.length < 16 || auth.length < 8) return refuse('bad_subscription', 'That subscription is missing its keys.', 400);

    const { data, error } = await admin.rpc('push_subscribe', {
      p_code: code,
      p_endpoint: endpoint,
      p_p256dh: p256dh,
      p_auth: auth,
      p_ua: String(body?.ua ?? '').slice(0, 200),
    });
    if (error) return refuse('not_migrated', 'The waiting-room ping needs schema 50. Run supabase/schema.sql, then try again.', 500, { err: error.message.slice(0, 120) });
    const answer = (data ?? {}) as { found?: boolean };
    // `found: false` is the only refusal this action gives, and it is the same one for a code that opens no
    // booking, a booking that is not today's and a cancelled one — the door cannot be used as a list.
    return json({ ok: true, saved: answer.found === true, version: FUNCTION_VERSION });
  }

  /* ---------------------------------------------------------------- send: staff only, and the call's fast path
   * Three things are checked before a single push leaves: the caller is signed in, the caller holds an active seat
   * in a clinic, and the drain answers for *that* clinic only. A patient who learned the function's URL can do
   * nothing here, because a patient has no seat.
   */
  if (action === 'send') {
    if (!vapidPublic || !vapidPrivate || !vapidSubject) {
      return refuse('not_configured',
        'The push keys are not set on this function, so nothing can be sent. Set VAPID_PUBLIC, VAPID_PRIVATE and VAPID_SUBJECT, then deploy it again.',
        500);
    }
    const authHeader = req.headers.get('authorization') ?? '';
    if (!/^Bearer\s+/i.test(authHeader)) return refuse('not_signed_in', 'Sign in to send a ping.', 401);

    const asCaller = createClient(url, serviceKey, {
      global: { headers: { Authorization: authHeader } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: who, error: whoError } = await asCaller.auth.getUser();
    if (whoError || !who?.user) return refuse('not_signed_in', 'Sign in to send a ping.', 401);

    const { data: seats, error: seatError } = await admin
      .from('staff')
      .select('id, clinic_id, active')
      .eq('user_id', who.user.id)
      .eq('active', true);
    if (seatError) return refuse('read_failed', 'This seat could not be read.', 500, { err: seatError.message.slice(0, 120) });
    const clinicIds = [...new Set((seats ?? []).map((s: { clinic_id: string }) => s.clinic_id))];
    if (!clinicIds.length) return refuse('not_staff', 'Only a member of the clinic can send its pings.', 403);
    // The body may name a clinic only to choose *among the caller's own seats*; it can never add one.
    const asked = String(body?.clinic_id ?? '').trim();
    const clinicId = asked && clinicIds.includes(asked) ? asked : clinicIds[0];

    webpush.setVapidDetails(vapidSubject, vapidPublic, vapidPrivate);

    const { data: drained, error: drainError } = await admin.rpc('push_drain', { p_clinic: clinicId, p_limit: MAX_SENDS });
    if (drainError) return refuse('not_migrated', 'The waiting-room ping needs schema 50. Run supabase/schema.sql, then try again.', 500, { err: drainError.message.slice(0, 120) });

    const jobs = ((drained as { jobs?: Job[] })?.jobs ?? []);
    let sent = 0;
    let failed = 0;
    let skipped = 0;

    for (const job of jobs) {
      const subs = job.subscriptions ?? [];
      if (!subs.length) {
        // Nobody asked to be pinged for this token: the row is closed rather than retried forever.
        await admin.rpc('push_mark_sent', { p_outbox: job.outbox, p_dead: [], p_error: 'no subscription' });
        skipped += 1;
        continue;
      }
      const payload = notificationFor(job);
      const results = await Promise.all(subs.map((s) => pushOne(s, payload)));
      const dead = results.filter((r) => r.dead).map((r) => r.endpoint);
      const good = results.filter((r) => r.ok).length;
      const bad = results.filter((r) => !r.ok && !r.dead);
      sent += good;
      failed += bad.length;
      await admin.rpc('push_mark_sent', {
        p_outbox: job.outbox,
        p_dead: dead,
        p_error: bad.length ? bad.map((r) => r.error).join(' | ').slice(0, 400) : null,
      });
    }

    // Counts only. A log line is a place PHI leaks from, and a token number is not worth one.
    console.log(`[waiting-push ${FUNCTION_VERSION}] send`, JSON.stringify({ jobs: jobs.length, sent, failed, skipped }));
    return json({ ok: true, jobs: jobs.length, sent, failed, skipped, version: FUNCTION_VERSION });
  }

  return refuse('bad_body', `Send one of: ${ACTIONS.join(', ')}.`, 400);
});
