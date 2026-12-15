import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/*
 * The waiting room's ping crosses four boundaries that no single test can see across:
 *
 *   the schema writes the intent   →   the Edge Function holds the private key   →   the push service   →
 *   the patient's lock screen
 *
 * Only the first has a database to run against, and only the last is a person. So this file holds the shape of the
 * middle: what the function accepts, what it refuses, and — most of all — what it is allowed to put in a
 * notification. A push notification is the first thing this product has ever printed on a lock screen, and a lock
 * screen is readable by whoever is nearest to it. That is a design constraint, not a formatting choice, and a
 * constraint that lives only in a code review is one that a later refactor quietly removes.
 */

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const read = (rel) => readFileSync(join(root, rel), 'utf8');

const FN = read('supabase/functions/waiting-push/index.ts');
const SCHEMA = read('supabase/schema.sql');

/* ------------------------------------------------------------------ what the function accepts */

const actions = /const ACTIONS = \[([^\]]*)\]/.exec(FN);
const ACTION_LIST = actions ? [...actions[1].matchAll(/'([a-z]+)'/g)].map((m) => m[1]) : [];

test('the action surface is exactly key, subscribe, unsubscribe and send', () => {
  assert.deepEqual(
    ACTION_LIST,
    ['key', 'subscribe', 'unsubscribe', 'send'],
    'the actions are the function\'s whole API — a fifth one is a decision, not a detail',
  );
});

test('every action is handled, and an unknown one is refused rather than ignored', () => {
  for (const action of ACTION_LIST) {
    assert.match(FN, new RegExp(`action === '${action}'`), `nothing handles "${action}"`);
  }
  assert.match(FN, /if \(!ACTIONS\.includes\(action\)\)/, 'an unlisted action must be refused, not fall through');
});

test('a patient can use the three actions that need no account, and only those', () => {
  // `key` and the two subscription actions are the patient's: they hold a booking code, not a session. `send` is
  // the desk's. If a change made `key` require a Bearer token the waiting room would stop being able to subscribe
  // at all, and if `send` stopped requiring one anybody could make a clinic's phones buzz.
  const sendBlock = FN.slice(FN.indexOf("action === 'send'"));
  assert.match(sendBlock, /if \(!\/\^Bearer\\s\+\/i\.test\(authHeader\)\)/, '`send` must require a Bearer token');
  assert.match(sendBlock, /auth\.getUser\(\)/, '`send` must resolve the caller from their own JWT');
  assert.match(sendBlock, /from\('staff'\)/, '`send` must prove a seat in a clinic');
  assert.match(sendBlock, /\.eq\('active', true\)/, 'a deactivated seat must not be able to send');
  for (const anon of ['key', 'subscribe', 'unsubscribe']) {
    const start = FN.indexOf(`action === '${anon}`);
    assert.ok(start > 0, `no branch for ${anon}`);
    const branch = FN.slice(start, start + 700);
    assert.ok(!/Bearer/.test(branch), `"${anon}" must not ask a patient for a session`);
  }
});

test('the body may name a clinic, but only among the caller\'s own seats', () => {
  assert.match(
    FN,
    /asked && clinicIds\.includes\(asked\) \? asked : clinicIds\[0\]/,
    'a clinic id from the request must be checked against the caller\'s seats before it is used',
  );
});

/* ------------------------------------------------------------------ what it may say */

test('the notification carries a token number and a slug, and nothing about a person', () => {
  const build = FN.slice(FN.indexOf('function notificationFor'), FN.indexOf('type Subscription'));
  assert.match(build, /Token \$\{token\}/, 'a notification says the token number');
  assert.match(build, /data: \{ slug, token/, 'the tap carries the slug back to the waiting room');
  for (const forbidden of ['patient', 'phone', 'mobile', 'name', 'doctor', 'reason', 'diagnos']) {
    assert.ok(
      !new RegExp(forbidden, 'i').test(build),
      `the notification builder mentions "${forbidden}" — a lock screen is readable by whoever is nearest to it`,
    );
  }
});

test('and the drain the function reads hands it exactly those three fields', () => {
  assert.match(SCHEMA, /'kind', t\.kind/, 'the drain no longer names the kind');
  assert.match(SCHEMA, /'token', lpad\(coalesce\(t\.token_no, 0\)::text, 2, '0'\)/, 'the token is padded where it is read');
  assert.match(SCHEMA, /'slug', cl\.slug/, 'the drain no longer names the slug');
  const payload = /'payload', jsonb_build_object\(([\s\S]*?)'subscriptions'/.exec(SCHEMA);
  assert.ok(payload, 'the drain\'s payload block moved — re-anchor this test rather than deleting it');
  const keys = [...payload[1].matchAll(/'(\w+)',/g)].map((m) => m[1]);
  assert.deepEqual(keys, ['kind', 'token', 'slug'], `the payload gained a field: ${keys.join(', ')}`);
});

test('two pings for one token collapse into one card', () => {
  assert.match(FN, /tag: `myclinic-token-\$\{token\}`/, 'a phone that was offline while the desk retried must show one card');
});

/* ------------------------------------------------------------------ the private key stays here */

test('the private half of the VAPID pair is never sent anywhere', () => {
  // The public key is public by design — it is the value a browser passes to `pushManager.subscribe()`. The
  // private key signs the JWT to the push service; a browser holding it could impersonate this clinic to Google's
  // or Mozilla's push service. It appears in this file twice: read from the environment, and handed to web-push.
  const uses = [...FN.matchAll(/vapidPrivate/g)];
  assert.ok(uses.length >= 2, 'VAPID_PRIVATE has disappeared from the function');
  for (const line of FN.split('\n').filter((l) => /vapidPrivate/.test(l))) {
    assert.ok(
      !/json\(\{|publicKey|body|payload|return json/.test(line),
      `a response or a payload touches VAPID_PRIVATE: ${line.trim()}`,
    );
  }
  assert.match(FN, /return json\(\{ ok: true, publicKey: vapidPublic/, 'the `key` action returns the public half, by name');
});

test('the three secrets are named, and the deployment docs name them too', () => {
  for (const secret of ['VAPID_PUBLIC', 'VAPID_PRIVATE', 'VAPID_SUBJECT']) {
    assert.ok(FN.includes(`Deno.env.get('${secret}')`), `${secret} is not read from the environment`);
    assert.ok(FN.includes(secret), `${secret} is not mentioned in the file's own instructions`);
  }
  const docs = read('docs/SUPABASE-SETUP.md');
  for (const secret of ['VAPID_PUBLIC', 'VAPID_PRIVATE', 'VAPID_SUBJECT']) {
    assert.ok(docs.includes(secret), `docs/SUPABASE-SETUP.md never tells the owner to set ${secret}`);
  }
  assert.ok(docs.includes('waiting-push'), 'docs/SUPABASE-SETUP.md never mentions the function to deploy');
});

test('a missing key is a sentence about the fix, not a 500 with a stack', () => {
  assert.match(FN, /if \(!vapidPublic\)[\s\S]{0,200}refuse\('not_configured'/, 'a half-configured function must say which half');
  assert.match(FN, /refuse\('not_migrated'[\s\S]{0,120}schema 50/, 'a project that has not pasted §50 must be told so, in those words');
});

/* ------------------------------------------------------------------ no scheduler anywhere */

test('nothing in this release waits on a clock', () => {
  // The words may appear — the schema says in so many words that there is no pg_cron here, which is worth reading.
  // What must not appear is a scheduler: an extension, a schedule, a timer.
  for (const [name, text] of [['the function', FN], ['the schema', SCHEMA]]) {
    assert.ok(!/cron\.schedule\(|create extension[^;]*pg_cron|Deno\.cron\(|setInterval\(/.test(text),
      `${name} grew a scheduler — a token that was called is an event, not something to be discovered 1,440 times a day`);
  }
  assert.match(SCHEMA, /No `pg_cron`, no scheduled job/, 'the absence is a decision, so the schema must say so where the tables are');
});

test('a device the push service calls gone is retired, never deleted', () => {
  // This repository's schema issues no DELETE at all (tests/schema.test.mjs holds the whole file to that), and the
  // ping is the one place where it would be tempting: the row is worthless the moment the device is gone. Worthless
  // and still a record of a device that asked once, so it stops being `active` and stops being sent to.
  assert.ok(!/delete from public\.push_/i.test(SCHEMA), 'the ping tables are deleting rows');
  assert.match(SCHEMA, /update public\.push_subscriptions s\s+set active = false/, 'a dead endpoint must be retired by the drain');
  assert.match(FN, /status === 404 \|\| status === 410/, '404 and 410 are the push service saying the device is gone');
  assert.match(FN, /p_dead: dead/, 'the endpoints the push service refused must go back to the schema to be retired');
});

test('a bad minute somewhere else does not lose a subscription', () => {
  // A 429 or a 503 from FCM is not the device's fault. Retiring on it would silently unsubscribe a patient who did
  // nothing wrong, and the next call would ping nobody.
  assert.match(FN, /const dead = status === 404 \|\| status === 410;/, 'only 404 and 410 may retire a device');
  assert.match(FN, /dead: false, error: ''/, 'a timeout must not be reported as a dead device');
});

/* ------------------------------------------------------------------ pins and shape */

test('the sender library is pinned to one exact version, with its types', () => {
  const spec = /import webpush from 'npm:web-push@([^']+)'/.exec(FN);
  assert.ok(spec, 'web-push is no longer imported by name');
  assert.match(spec[1], /^\d+\.\d+\.\d+$/, `"${spec[1]}" is a range, so a new upstream release would change what the clinic sends with`);
  assert.match(FN, /@ts-types="npm:@types\/web-push@\d+\.\d+\.\d+"/, 'the types must be pinned too, or `deno check` drifts');
});

test('the function is still one file with no relative imports', () => {
  // The dashboard editor takes a single body: a helper split into `_shared` pastes as a function that cannot
  // resolve its own import, and the failure appears at deploy rather than in CI.
  const specs = [...FN.matchAll(/^\s*import\s[^;]*?from\s+['"]([^'"]+)['"]/gm)].map((m) => m[1]);
  assert.ok(specs.length >= 2, 'the imports are gone');
  for (const spec of specs) {
    assert.ok(!spec.startsWith('.'), `"${spec}" is relative, so this file cannot be pasted whole`);
  }
});

test('the function declares the release that ships it', () => {
  assert.match(FN, /const FUNCTION_VERSION = '1\.86\.0';/, 'the refusal header must name this release');
  const changelog = read('CHANGELOG.md');
  assert.match(changelog, /^## \[?1\.86\.0\]?/m, 'a function version nobody can look up is not a diagnosis');
});

test('the counts in the log line are counts, not patients', () => {
  assert.match(FN, /console\.log\(`\[waiting-push \$\{FUNCTION_VERSION\}\] send`, JSON\.stringify\(\{ jobs: jobs\.length, sent, failed, skipped \}\)\)/,
    'the send log names jobs and counts, so no token or endpoint lands in a log');
});
