/**
 * license-sync — the only place in this system that talks to Central.
 *
 * Two ways in, one way out:
 *
 *   POST /functions/v1/license-sync           (cron, or an operator)  → every clinic that is due
 *   POST /functions/v1/license-sync  + JWT    (the app's "Check now")  → that caller's clinic only
 *
 * The caller's clinic is **derived**, never accepted: from the JWT we resolve the signed-in user, and from
 * `staff` we find the clinic they own. A client cannot ask about a clinic it does not own, cannot see the
 * answer, cannot see the secret, and cannot replay an answer it captured, because nothing about the answer
 * reaches the browser except the row it becomes.
 *
 * What Central must send back, and how it is checked
 * -------------------------------------------------
 *   POST {CENTRAL_LICENSE_URL}/v1/licence/check
 *   { clinic_id, owner_email, origin, nonce, requested_at }
 *
 *   answer: 200, headers `x-central-signature: hmac-sha256=<hex>`, `x-central-timestamp: <unix seconds>`,
 *            body JSON `{ nonce, status, tier, expires_at, ... , receipt?: { nonce, amount_paise, reference } }`
 *
 *   verified:  HMAC-SHA256(secret, `${timestamp}.${nonce}.${rawBody}`) === signature      (constant time)
 *              |now − timestamp| ≤ MAX_SKEW_SECONDS
 *              body.nonce === the nonce we sent       (an answer is for the question we asked)
 *              not older than the last answer applied for this clinic  (ordering, in the database)
 *
 * The nonce is spent through `record_authority_answer()` before anything is applied, so the same signed body
 * presented twice is a primary-key conflict, not a second opinion. A verdict that would *raise* the licence is
 * refused by the database (`a licence can only be lowered here`), and is then applied through
 * `apply_keyless_grant()` **only if** Central's signed body carries a receipt — which is the payment.
 *
 * Fail-open is deliberate and is not this function's decision: if Central cannot be reached, nothing is written
 * and the clinic keeps working on the licence its own row already holds.
 *
 * Environment (Supabase → Project Settings → Edge Functions → Secrets):
 *   CENTRAL_LICENSE_URL          https://central.example.com            (no trailing slash)
 *   CENTRAL_HMAC_SECRET         the shared secret Central signs with    (never in the bundle)
 *   SUPABASE_URL                https://<ref>.supabase.co               (provided)
 *   SUPABASE_SERVICE_ROLE_KEY   service role                            (provided; never sent to a browser)
 *   LICENSE_SYNC_CRON_SECRET    a long random string, checked for the cron path
 *
 * Deploy:  supabase functions deploy license-sync --no-verify-jwt
 *          (the JWT is verified *inside* the function, because the cron path has none)
 */

// Deno is the runtime; declared here so an editor without Deno types still reads the file cleanly.
declare const Deno: { env: { get(name: string): string | undefined } };

type Verdict = {
  nonce?: string;
  status?: string;
  tier?: string;
  plan?: string;
  expires_at?: string;
  current_period_end?: string;
  receipt?: { nonce?: string; amount_paise?: number; reference?: string; months?: number };
};

const MAX_SKEW_SECONDS = 300;      // a signed answer older than five minutes is a replay attempt
const FETCH_TIMEOUT_MS = 8000;     // a slow Central must not hold the clinic's screen hostage
const MAX_CLINICS_PER_RUN = 25;

/* ------------------------------------------------------------------ plumbing */

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const hex = (buffer: ArrayBuffer) =>
  Array.from(new Uint8Array(buffer)).map((b) => b.toString(16).padStart(2, '0')).join('');

/** Constant-time compare, because `===` on a hex string leaks where it first differs. */
function equalInConstantTime(a: string, b: string): boolean {
  const len = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < len; i += 1) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

async function hmacSha256(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'],
  );
  return hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message)));
}

/** PostgREST, with the service role. The only credential this function ever presents. */
function db(env: Env) {
  const headers = {
    apikey: env.SUPABASE_SERVICE_ROLE_KEY,
    authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
    'content-type': 'application/json',
  };
  return {
    async rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
      const res = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/${fn}`, {
        method: 'POST', headers, body: JSON.stringify(args),
      });
      const text = await res.text();
      if (!res.ok) throw new Error(`${fn}: ${text.slice(0, 300)}`);
      return (text ? JSON.parse(text) : null) as T;
    },
    async get<T>(path: string): Promise<T> {
      const res = await fetch(`${env.SUPABASE_URL}/rest/v1/${path}`, { headers });
      if (!res.ok) throw new Error(`GET ${path}: ${(await res.text()).slice(0, 300)}`);
      return (await res.json()) as T;
    },
  };
}

type Env = {
  CENTRAL_LICENSE_URL: string;
  CENTRAL_HMAC_SECRET: string;
  SUPABASE_URL: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
  LICENSE_SYNC_CRON_SECRET?: string;
};

/* ------------------------------------------------------------------ who is asking */

/**
 * The clinic this request is about, derived rather than accepted.
 *
 * `/auth/v1/user` is the only way to turn a bearer token into a person here: the function runs with
 * `--no-verify-jwt`, so the token is verified by GoTrue, not assumed by us.
 */
async function clinicForToken(env: Env, token: string): Promise<{ userId: string; clinicId: string; email: string } | null> {
  const res = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, {
    headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, authorization: `Bearer ${token}` },
  });
  if (!res.ok) return null;
  const user = await res.json() as { id?: string; email?: string };
  if (!user?.id) return null;

  const staff = await db(env).get<Array<{ clinic_id: string }>>(
    `staff?select=clinic_id,role&user_id=eq.${user.id}&role=eq.owner&limit=1`,
  );
  const clinicId = staff?.[0]?.clinic_id;
  if (!clinicId) return null;
  return { userId: user.id, clinicId, email: (user.email ?? '').toLowerCase() };
}

/* ------------------------------------------------------------------ talking to Central */

/**
 * Ask Central, verify the answer, and apply it.
 *
 * Returns a short outcome string that is safe to show and to store: it never contains the secret, the
 * signature, or anything from the body that the screen does not already read from its own row.
 */
async function syncOneClinic(env: Env, clinicId: string, ownerEmail: string, origin: string): Promise<string> {
  if (!env.CENTRAL_LICENSE_URL || !env.CENTRAL_HMAC_SECRET) return 'central-not-configured';

  const nonce = crypto.randomUUID();
  const askedAt = new Date().toISOString();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  let res: Response;
  let raw: string;
  try {
    res = await fetch(`${env.CENTRAL_LICENSE_URL.replace(/\/$/, '')}/v1/licence/check`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ clinic_id: clinicId, owner_email: ownerEmail, origin, nonce, requested_at: askedAt }),
      signal: controller.signal,
    });
    raw = await res.text();
  } catch {
    // Unreachable. Nothing is written; the row keeps the clinic working, which is the whole point of fail-open.
    return 'central-unreachable';
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) return `central-http-${res.status}`;

  // 1. the signature, over the exact bytes we received
  const signatureHeader = res.headers.get('x-central-signature') ?? '';
  const signature = signatureHeader.replace(/^hmac-sha256=/i, '').trim().toLowerCase();
  const timestamp = Number(res.headers.get('x-central-timestamp') ?? '0');
  if (!signature || !timestamp) return 'unsigned-answer';

  const skew = Math.abs(Math.floor(Date.now() / 1000) - timestamp);
  if (skew > MAX_SKEW_SECONDS) return 'answer-outside-window';

  const expected = await hmacSha256(env.CENTRAL_HMAC_SECRET, `${timestamp}.${nonce}.${raw}`);
  if (!equalInConstantTime(expected, signature)) return 'bad-signature';

  let verdict: Verdict;
  try {
    verdict = JSON.parse(raw) as Verdict;
  } catch {
    return 'unreadable-answer';
  }
  // 2. the answer is for the question we asked, not for somebody else's
  if (verdict.nonce && verdict.nonce !== nonce) return 'answer-for-another-request';

  const api = db(env);
  const signedAt = new Date(timestamp * 1000).toISOString();

  // 3. spend the nonce and check the ordering *before* touching the licence
  try {
    await api.rpc('record_authority_answer', {
      p_clinic: clinicId, p_nonce: nonce, p_signed_at: signedAt, p_verdict: verdict,
    });
  } catch (e) {
    const message = String((e as Error).message ?? '');
    if (/cannot be replayed|older than the one already applied|too old to apply/.test(message)) return 'stale-answer';
    return 'record-failed';
  }

  const expiresAt = verdict.expires_at ?? verdict.current_period_end ?? null;
  const tier = verdict.tier ?? verdict.plan ?? '';

  // 4. down is the verdict door's business; up needs the receipt Central signed
  try {
    await api.rpc('apply_authority_license', {
      p_clinic: clinicId,
      p_subscription_id: `central:${clinicId}`,
      p_tier: tier,
      p_fingerprint: `central:${origin}`,
      p_expires_at: expiresAt,
      p_token_exp: new Date(Date.now() + 7 * 86400000).toISOString(),
      p_origin: origin,
    });
    return 'applied';
  } catch (e) {
    const message = String((e as Error).message ?? '');
    if (!/can only be lowered here/.test(message)) return 'apply-failed';
  }

  if (!verdict.receipt?.nonce) {
    // A paid-through date is an upgrade; without a receipt the database is right to refuse it.
    return 'upgrade-without-receipt';
  }

  try {
    await api.rpc('apply_keyless_grant', {
      p_clinic: clinicId,
      p_receipt: verdict.receipt.nonce,
      p_tier: tier,
      p_expires_at: expiresAt,
      p_reference: verdict.receipt.reference ?? '',
      p_amount_paise: verdict.receipt.amount_paise ?? 0,
      p_months: verdict.receipt.months ?? null,
    });
    return 'applied-with-receipt';
  } catch (e) {
    const message = String((e as Error).message ?? '');
    if (/already been spent|cannot be replayed/.test(message)) return 'receipt-replayed';
    return 'grant-failed';
  }
}

/* ------------------------------------------------------------------ the handler */

export default {
  async fetch(req: Request): Promise<Response> {
    if (req.method !== 'POST' && req.method !== 'GET') return json({ error: 'method' }, 405);
    const read = (name: string) => Deno.env.get(name) ?? '';
    const resolved: Env = {
      CENTRAL_LICENSE_URL: read('CENTRAL_LICENSE_URL'),
      CENTRAL_HMAC_SECRET: read('CENTRAL_HMAC_SECRET'),
      SUPABASE_URL: read('SUPABASE_URL'),
      SUPABASE_SERVICE_ROLE_KEY: read('SUPABASE_SERVICE_ROLE_KEY'),
      LICENSE_SYNC_CRON_SECRET: read('LICENSE_SYNC_CRON_SECRET'),
    };
    if (!resolved.SUPABASE_URL || !resolved.SUPABASE_SERVICE_ROLE_KEY) {
      return json({ error: 'not-configured' }, 500);
    }

    const origin = new URL(req.url).origin;
    const bearer = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '').trim();
    const cronSecret = req.headers.get('x-license-cron') ?? '';

    // ---- path 1: the cron. No JWT; a shared secret instead, compared in constant time.
    if (cronSecret) {
      if (!resolved.LICENSE_SYNC_CRON_SECRET || !equalInConstantTime(cronSecret, resolved.LICENSE_SYNC_CRON_SECRET)) {
        return json({ error: 'forbidden' }, 403);
      }
      const due = await db(resolved).rpc<Array<{ clinic_id: string; owner_email: string; reason: string }>>(
        'license_sync_due', { p_limit: MAX_CLINICS_PER_RUN },
      );
      const results: Array<{ clinic: string; outcome: string }> = [];
      for (const row of due ?? []) {
        const outcome = await syncOneClinic(resolved, row.clinic_id, row.owner_email, origin);
        await db(resolved).rpc('mark_license_refresh_served', {
          p_clinic: row.clinic_id, p_outcome: outcome,
        }).catch(() => undefined);
        results.push({ clinic: row.clinic_id, outcome });
      }
      return json({ ran: results.length, results });
    }

    // ---- path 2: a signed-in owner pressing "Check now". The clinic comes from the token.
    if (!bearer) return json({ error: 'unauthorized' }, 401);
    const who = await clinicForToken(resolved, bearer);
    if (!who) return json({ error: 'no-clinic' }, 403);

    const outcome = await syncOneClinic(resolved, who.clinicId, who.email, origin);
    await db(resolved).rpc('mark_license_refresh_served', {
      p_clinic: who.clinicId, p_outcome: outcome,
    }).catch(() => undefined);

    // The answer the browser gets is the same shape as any other refresh: what happened, in a word.
    return json({ clinic_id: who.clinicId, outcome });
  },
};
