#!/usr/bin/env node
/**
 * The four checks no local build can make — run them the day there is a project to run them
 * against (SEC-07, SEC-05b, SEC-16, and platform behaviour).
 *
 *   SUPABASE_URL=https://<ref>.supabase.co \
 *   SUPABASE_ANON_KEY=<anon key> \
 *   TEST_EMAIL=qa@clinic.example TEST_PASSWORD=<the test user's password> \
 *   APP_URL=https://clinic.example.github.io \
 *   node scripts/qa/live-probe.mjs
 *
 * Every check is independent. One that has no credentials to run with reports **skipped** with
 * the variable it needs — it never reports a pass it did not observe, which is the whole point:
 * `FINAL-VERIFICATION.md` §4 lists these five because a green local suite was being read as if it
 * covered them.
 *
 * | check | what it proves | needs |
 * |---|---|---|
 * | `mfa` | a TOTP factor really enrols, and a real code lifts the session to `aal2` | project with MFA enabled, one test user |
 * | `signout` | the **server** ends the session: the refresh token stops working | same |
 * | `platform` | what the host and PostgREST actually do with the headers and the RPC | `APP_URL`, `SUPABASE_URL` |
 * | `central` | Central matches on the digest (delegates to `central-migration --against-project`) | the four Central variables |
 * | `live-boot` | an encrypted snapshot boots after a reload **with a session** | a browser — printed as a checklist, not run here |
 *
 * Nothing here prints a token, a password or the owner's address.
 */

const failures = [];
let ran = 0;
let skipped = 0;

const say = (label, state, detail = '') => {
  const mark = state === 'pass' ? '✓' : state === 'fail' ? '✗' : '·';
  console.log(`  ${mark} ${label}${detail ? `  ${detail}` : ''}`);
  if (state === 'pass') ran += 1;
  if (state === 'fail') { ran += 1; failures.push(label); }
  if (state === 'skip') skipped += 1;
};

const env = (k) => String(process.env[k] ?? '').trim();

/* ------------------------------------------------------------------------------ TOTP (RFC 6238) */

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/** Base32 decode, no padding required — what an authenticator app does with the secret. */
export function base32Decode(input) {
  const clean = String(input).toUpperCase().replace(/=+$/, '').replace(/\s/g, '');
  let bits = '';
  for (const ch of clean) {
    const i = B32.indexOf(ch);
    if (i < 0) throw new Error(`not base32: ${ch}`);
    bits += i.toString(2).padStart(5, '0');
  }
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Uint8Array.from(bytes);
}

/**
 * The six digits an authenticator shows. Implemented here rather than taken from a dependency
 * because this script's job is to prove the *factor*, and a stub that always returned a valid
 * code would prove nothing.
 */
export async function totp(secret, { time = Date.now(), step = 30, digits = 6, algo = 'SHA-1' } = {}) {
  const counter = Math.floor(time / 1000 / step);
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(counter / 2 ** 32), 0);
  buf.writeUInt32BE(counter % 2 ** 32, 4);

  const { createHmac } = await import('node:crypto');
  const mac = createHmac(algo, Buffer.from(base32Decode(secret))).update(buf).digest();
  const offset = mac[mac.length - 1] & 0x0f;
  const code = ((mac[offset] & 0x7f) << 24 | mac[offset + 1] << 16 | mac[offset + 2] << 8 | mac[offset + 3])
    % 10 ** digits;
  return String(code).padStart(digits, '0');
}

/* ------------------------------------------------------------------------------- HTTP helpers */

const call = async (url, { method = 'GET', token, key, body } = {}) => {
  const headers = { 'content-type': 'application/json' };
  if (key) headers.apikey = key;
  if (token) headers.authorization = `Bearer ${token}`;
  let res;
  try {
    res = await fetch(url, {
      method, headers, body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(20000),
    });
  } catch (err) {
    return { status: 0, json: null, error: err.message };
  }
  let json = null;
  try { json = await res.json(); } catch { /* empty body */ }
  return { status: res.status, json, headers: res.headers };
};

const authUrl = () => `${env('SUPABASE_URL').replace(/\/+$/, '')}/auth/v1`;
const restUrl = () => `${env('SUPABASE_URL').replace(/\/+$/, '')}/rest/v1`;

const haveCore = () => Boolean(env('SUPABASE_URL') && env('SUPABASE_ANON_KEY'));
const haveUser = () => haveCore() && Boolean(env('TEST_EMAIL') && env('TEST_PASSWORD'));

/** Password sign-in. The address and password are never echoed — including in errors. */
const signIn = async () => {
  const answer = await call(`${authUrl()}/token?grant_type=password`, {
    method: 'POST', key: env('SUPABASE_ANON_KEY'),
    body: { email: env('TEST_EMAIL'), password: env('TEST_PASSWORD') },
  });
  if (answer.status !== 200) return { ok: false, why: `sign-in answered ${answer.status} ${answer.json?.error_code ?? answer.json?.msg ?? ''}`.trim() };
  return { ok: true, access: answer.json.access_token, refresh: answer.json.refresh_token };
};

/* ------------------------------------------------------------------------------------ checks */

async function mfa() {
  if (!haveUser()) return say('mfa — a real TOTP factor enrols and lifts the session to aal2', 'skip',
    'needs SUPABASE_URL, SUPABASE_ANON_KEY, TEST_EMAIL, TEST_PASSWORD');
  const session = await signIn();
  if (!session.ok) return say('mfa', 'fail', session.why);

  const enrolled = await call(`${authUrl()}/factors`, {
    method: 'POST', key: env('SUPABASE_ANON_KEY'), token: session.access,
    body: { factor_type: 'totp', friendly_name: `qa-probe ${new Date().toISOString().slice(0, 10)}` },
  });
  if (enrolled.status >= 300) return say('mfa', 'fail', `enrol answered ${enrolled.status} ${enrolled.json?.error_code ?? ''}`.trim());
  const factorId = enrolled.json?.id;
  const secret = enrolled.json?.totp?.secret;
  if (!factorId || !secret) return say('mfa', 'fail', 'the enrolment answer carried no factor id or secret');

  const challenge = await call(`${authUrl()}/factors/${factorId}/challenge`, {
    method: 'POST', key: env('SUPABASE_ANON_KEY'), token: session.access, body: {},
  });
  if (challenge.status >= 300) return say('mfa', 'fail', `challenge answered ${challenge.status}`);

  const verify = await call(`${authUrl()}/factors/${factorId}/verify`, {
    method: 'POST', key: env('SUPABASE_ANON_KEY'), token: session.access,
    body: { challenge_id: challenge.json.id, code: await totp(secret) },
  });
  if (verify.status >= 300) return say('mfa', 'fail', `verify answered ${verify.status} ${verify.json?.error_code ?? ''}`.trim());

  // The claim is the proof: `aal` is what the app's wall reads.
  const claims = JSON.parse(Buffer.from(String(verify.json.access_token).split('.')[1], 'base64url').toString('utf8'));
  say('mfa — a real TOTP factor enrols and lifts the session to aal2',
    claims.aal === 'aal2' ? 'pass' : 'fail', `aal=${claims.aal ?? '(absent)'}`);

  // Leave the project as it was: an unverified factor is not a second factor.
  await call(`${authUrl()}/factors/${factorId}`, { method: 'DELETE', key: env('SUPABASE_ANON_KEY'), token: verify.json.access_token });
}

async function signout() {
  if (!haveUser()) return say('signout — the server ends the session, not just the device', 'skip',
    'needs SUPABASE_URL, SUPABASE_ANON_KEY, TEST_EMAIL, TEST_PASSWORD');
  const session = await signIn();
  if (!session.ok) return say('signout', 'fail', session.why);

  const out = await call(`${authUrl()}/logout`, {
    method: 'POST', key: env('SUPABASE_ANON_KEY'), token: session.access, body: {},
  });
  if (out.status >= 300) return say('signout', 'fail', `logout answered ${out.status}`);

  // The refresh token is the session. If it still refreshes, "sign out" only cleared a device.
  const refreshed = await call(`${authUrl()}/token?grant_type=refresh_token`, {
    method: 'POST', key: env('SUPABASE_ANON_KEY'), body: { refresh_token: session.refresh },
  });
  say('signout — the server ends the session, not just the device',
    refreshed.status >= 400 ? 'pass' : 'fail',
    refreshed.status >= 400 ? `refresh refused (${refreshed.status})` : 'THE REFRESH TOKEN STILL WORKS');
}

async function platform() {
  if (!haveCore() && !env('APP_URL')) return say('platform — headers and RPC resolution', 'skip',
    'needs APP_URL and/or SUPABASE_URL + SUPABASE_ANON_KEY');

  if (env('APP_URL')) {
    const page = await call(env('APP_URL'), { method: 'GET' });
    const csp = page.headers?.get('content-security-policy') ?? '';
    const hsts = page.headers?.get('strict-transport-security') ?? '';
    // Both outcomes are informative: GitHub Pages ignores `_headers`, which is why the meta tag
    // is the carrier there. What matters is that this is *recorded*, not assumed.
    say('platform — the deployed host sends (or does not send) the CSP header', 'pass',
      `${page.status} · CSP ${csp ? `present (${csp.slice(0, 40)}…)` : 'ABSENT (expected on Pages — the meta tag carries it)'}`
      + (hsts ? ' · HSTS present' : ''));
  }

  if (haveCore()) {
    const version = await call(`${restUrl()}/rpc/app_schema_version`, {
      method: 'POST', key: env('SUPABASE_ANON_KEY'), body: {},
    });
    say('platform — PostgREST resolves a function by name for the anon role',
      version.status === 200 ? 'pass' : 'fail',
      version.status === 200 ? `schema ${JSON.stringify(version.json)}` : `${version.status} ${version.json?.code ?? ''}`.trim());
  }
}

async function central() {
  const vars = ['CENTRAL_URL', 'CENTRAL_ANON_KEY', 'OWNER_EMAIL', 'OWNER_ORIGIN'];
  const missing = vars.filter((k) => !env(k));
  if (missing.length) return say('central — the licence check against the real project', 'skip',
    `needs ${missing.join(', ')}`);
  const { spawnSync } = await import('node:child_process');
  const { fileURLToPath } = await import('node:url');
  // Not `.pathname`: on Windows that is `/C:/…`, which spawn cannot execute.
  const run = spawnSync(process.execPath, [fileURLToPath(new URL('./central-migration.mjs', import.meta.url)), '--against-project'],
    { stdio: 'inherit', env: process.env });
  say('central — the licence check against the real project', run.status === 0 ? 'pass' : 'fail',
    run.status === 0 ? 'see the checks above' : `central-migration exited ${run.status}`);
}

function liveBoot() {
  // Deliberately not automatable here: it needs a browser holding a session, and a headless
  // browser signing into the owner's clinic is a worse idea than a two-minute manual check.
  console.log('  · live-boot — an encrypted snapshot boots after a reload with a session  checklist:');
  const steps = [
    'sign in at the deployed app, open two patient records so the snapshot is written',
    'reload with DevTools → Application → Session Storage: the snapshot must be ciphertext',
    'reload again offline (DevTools → Network → Offline): the shell boots from the service worker and the board renders',
    'lock the screen, unlock with the passphrase: the queue is unsealed and the pending badge matches',
    'sign out: the snapshot and the queue are gone from storage, and the next boot asks for a sign-in',
    'record the build id from Settings → About beside each line above',
  ];
  for (const step of steps) console.log(`      □ ${step}`);
  skipped += 1;
}

/* --------------------------------------------------------------------------------------- main */

console.log('live-probe: the checks a local build cannot make');
if (!haveCore()) console.log('  (no SUPABASE_URL / SUPABASE_ANON_KEY — those checks will skip, not pass)');

// Only run when executed, so `tests/live-probe.test.mjs` can import the TOTP generator without
// firing requests at a project.
const isMain = (() => {
  try {
    return import.meta.url === new URL(`file://${process.argv[1]}`).href;
  } catch {
    return false;
  }
})();

if (isMain) {
  await mfa();
  await signout();
  await platform();
  await central();
  liveBoot();

  console.log(failures.length
    ? `\nlive-probe: ${failures.length} failed, ${ran} ran, ${skipped} skipped`
    : `\nlive-probe: ${ran} passed, ${skipped} skipped, 0 failed`);
  if (skipped) console.log('  a skip is not a pass: these are the items FINAL-VERIFICATION.md §4 lists.');
  process.exit(failures.length ? 1 : 0);
}
