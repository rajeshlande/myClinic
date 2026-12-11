import test from 'node:test';
import assert from 'node:assert/strict';
import { contentSecurityPolicy, metaContentSecurityPolicy, connectSources } from '../src/lib/csp.mjs';

/**
 * The policy is the app's only script-execution boundary, so these tests pin its
 * shape rather than its exact text: a directive may be added, but the two that
 * matter cannot weaken without a failing test.
 */

const directives = (policy) => new Map(policy.split('; ').map((d) => {
  const [name, ...rest] = d.split(' ');
  return [name, rest];
}));

test('scripts may only come from this origin', () => {
  const script = directives(contentSecurityPolicy()).get('script-src');
  assert.deepEqual(script, ["'self'"]);
  // The two that turn a CSP into decoration.
  for (const policy of [contentSecurityPolicy(), metaContentSecurityPolicy()]) {
    assert.doesNotMatch(policy, /script-src[^;]*'unsafe-inline'/);
    assert.doesNotMatch(policy, /script-src[^;]*'unsafe-eval'/);
    assert.doesNotMatch(policy, /script-src[^;]*\*/);
  }
});

test('styles may be inline, because React writes them inline', () => {
  const style = directives(contentSecurityPolicy()).get('style-src');
  assert.deepEqual(style, ["'self'", "'unsafe-inline'"]);
});

test('nothing may be framed, embedded or navigated away from', () => {
  const d = directives(contentSecurityPolicy());
  assert.deepEqual(d.get('frame-ancestors'), ["'none'"]);
  assert.deepEqual(d.get('object-src'), ["'none'"]);
  assert.deepEqual(d.get('base-uri'), ["'self'"]);
  assert.deepEqual(d.get('form-action'), ["'self'"]);
  assert.deepEqual(d.get('default-src'), ["'self'"]);
});

test('connect-src starts same-origin and grows only by this clinic\'s own project', async () => {
  assert.deepEqual(connectSources({}), []);
  assert.deepEqual(directives(contentSecurityPolicy()).get('connect-src'), ["'self'"]);

  const projects = { supabaseUrl: 'https://abcd1234.supabase.co' };
  assert.deepEqual(connectSources(projects), [
    'https://abcd1234.supabase.co',
    'wss://abcd1234.supabase.co',
  ]);
  assert.deepEqual(directives(contentSecurityPolicy(projects)).get('connect-src'), [
    "'self'",
    'https://abcd1234.supabase.co',
    'wss://abcd1234.supabase.co',
  ]);
  // A second project cannot be admitted even by a caller that asks for one: the parameter is gone, so `connectSources`
  // has nowhere to put it. (Read the module the way this file reads the policy: from disk.)
  const fs = await import('node:fs');
  const csp = fs.readFileSync(new URL('../src/lib/csp.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(csp, /centralUrl/i);
});

test('a placeholder or a malformed URL never reaches the policy', () => {
  // Both of these parse as URLs. Neither names a project, and a policy that
  // carried them would look configured while pointing at nothing.
  const policy = contentSecurityPolicy({
    supabaseUrl: 'https://YOUR-PROJECT.supabase.co',   // the .env.example default
  });
  assert.equal(/YOUR-PROJECT|your-project/i.test(policy), false);
  assert.equal(policy.includes('example.com'), false);
  assert.equal(contentSecurityPolicy({ supabaseUrl: 'not a url' }).includes('not a url'), false);
  assert.deepEqual(directives(policy).get('connect-src'), ["'self'"]);
});

test('a local Supabase is still a real project', () => {
  // Self-hosting a build against `supabase start` must not be blocked by the guard
  // that exists only to drop example values.
  assert.deepEqual(connectSources({ supabaseUrl: 'http://localhost:54321' }), ['http://localhost:54321']);
});

test('the meta carrier is the header carrier minus frame-ancestors, and nothing else', () => {
  const projects = { supabaseUrl: 'https://abcd1234.supabase.co' };
  const header = contentSecurityPolicy(projects);
  const meta = metaContentSecurityPolicy(projects);
  assert.match(header, /frame-ancestors 'none'/);
  assert.doesNotMatch(meta, /frame-ancestors/);
  assert.equal(
    header.split('; ').filter((d) => !d.startsWith('frame-ancestors ')).join('; '),
    meta,
    'the two carriers must differ only by the one directive a meta tag may not carry',
  );
});
