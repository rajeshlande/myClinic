#!/usr/bin/env node
/**
 * Is the key this build is about to inline actually a publishable one?
 *
 * The check exists because a `VITE_` value is compiled into `dist/` and served to every visitor: a service-role key in
 * `VITE_SUPABASE_ANON_KEY` hands the whole project to anyone who opens the page. It is the one mistake that cannot be
 * undone by redeploying, because the key has already been published.
 *
 * It lives in a file, rather than inline in the workflow, for one reason: **1.60.0 shipped a gate that could not
 * pass.** It grepped the finished bundle for the words `service_role` and `sb_secret`, which appear in a correct
 * build for three legitimate reasons —
 *
 *   · `src/lib/supabase.js` refuses such a key at load time, so the words are in the app's own guard;
 *   · the help text on the sign-in screen names them when telling an owner never to paste one;
 *   · the Supabase SDK checks the key's prefix.
 *
 * So the deploy went red on a good build, and nothing about the app was wrong. The lesson is not "grep more
 * carefully": it is that the thing to test is the **value being inlined**, in a function that a test can call.
 */

/** Key prefixes that are secret by construction, in the format Supabase issues and the legacy JWT form. */
const SECRET_PREFIX = /^(sb_secret_|sbp_)/i;

/**
 * The reason this key must not be built with, or `''` when it is fine.
 *
 * `''` (nothing configured) is not a problem here: the workflow reports demo mode separately, and refusing to build
 * would stop a review deploy that legitimately has no project attached.
 */
export function explainKeyProblem(key) {
  const value = String(key ?? '').trim();
  if (!value) return '';

  if (SECRET_PREFIX.test(value)) {
    return 'the key starts with sb_secret_/sbp_ — that key can read and write the whole project';
  }

  if (/^eyJ/.test(value)) {
    // A legacy key is a JWT. A publishable one carries role=anon; a service key carries role=service_role — and the
    // role is inside the (unencrypted) payload, which is precisely why publishing it is fatal.
    try {
      const payload = JSON.parse(Buffer.from(String(value.split('.')[1] ?? ''), 'base64').toString('utf8'));
      if (payload?.role === 'service_role') return 'the key is a JWT whose role is service_role';
      if (!payload?.role) return 'the key is JWT-shaped but names no role, so it cannot be shown to be publishable';
    } catch {
      return 'the key is JWT-shaped but its payload cannot be read, so its role is unknown';
    }
  }

  return '';
}

/** True when the value is a key this build may publish. */
export const isPublishableKey = (key) => explainKeyProblem(key) === '';

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('build-key-check.mjs')) {
  const problem = explainKeyProblem(process.env.VITE_SUPABASE_ANON_KEY);
  if (problem) {
    console.error(problem);
    process.exit(1);
  }
  console.log('VITE_SUPABASE_ANON_KEY is publishable (or unset).');
}
