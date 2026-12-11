/**
 * The Content-Security-Policy, in one place.
 *
 * The app ships the same policy twice, because no single mechanism covers both
 * worlds it runs in:
 *
 *   dist/index.html   a <meta http-equiv> tag — honoured by every host, including
 *                     GitHub Pages, which is what `.github/workflows/pages.yml`
 *                     deploys to and which ignores a `_headers` file completely
 *   dist/_headers     the same string as a real header — honoured by Cloudflare
 *                     Pages and Netlify, and the only place `frame-ancestors` works,
 *                     because a meta tag may not express it
 *
 * Both are generated from this module at build time (see `vite.config.js`), so a
 * policy that is tightened here cannot end up tightened in one place and stale in
 * the other. `scripts/check-pages.mjs` asserts the two agree, and
 * `tests/csp.test.mjs` asserts the shape: no `'unsafe-inline'` or `'unsafe-eval'`
 * for scripts, and connect-src limited to this origin plus the Supabase projects
 * the bundle was built for.
 *
 * What was deliberately left out:
 *
 *   'unsafe-inline' for styles   unavoidable: React writes `style={{…}}` everywhere
 *                                and index.html carries a first-paint <style>. A
 *                                style injection cannot read the session or the
 *                                patient cache, so this is the cheap half of the
 *                                trade.
 *   any script escape hatch      there is not one inline <script> in the source, no
 *                                `eval`, no `new Function`, no `dangerouslySetInnerHTML`
 *                                — so `script-src 'self'` costs nothing today and is
 *                                the control that matters: without it, any script that
 *                                reaches the page can read the Supabase JWT and the
 *                                24-hour patient cache in localStorage.
 */

/**
 * A URL that is syntactically real but names nobody's project. `new URL()` accepts
 * `https://YOUR-PROJECT.supabase.co`, and `.env.example` ships exactly that — so a
 * build that inherits the example file would otherwise write a connect target into
 * the policy for a project that does not exist, and quietly widen it.
 */
const PLACEHOLDER = /your-project|your-project-ref|<[^>]*>|\bexample\.(com|org|net)\b/i;

/**
 * Origins the browser may talk to: this clinic's own Supabase project, and nothing else.
 *
 * The policy used to admit a second project — the platform's — because the bundle called it directly to fetch a
 * licence verdict. Since 1.60.0 the browser never contacts it: the check is queued by `request_license_refresh()`
 * and performed by the `license-sync` function. Removing the origin here is the part of that change a browser can
 * enforce, so a future direct call fails loudly instead of working quietly.
 */
export function connectSources({ supabaseUrl = '' } = {}) {
  const origins = new Set();
  for (const raw of [supabaseUrl]) {
    const value = String(raw ?? '').trim();
    if (!/^https?:\/\//i.test(value)) continue;      // empty, relative, or not a URL at all
    if (PLACEHOLDER.test(value)) continue;            // the example file's value, not a project
    try {
      const url = new URL(value);
      origins.add(url.origin);
      if (url.protocol === 'https:') origins.add(`wss://${url.host}`);
    } catch { /* unparseable: skip rather than ship a directive the browser will drop */ }
  }
  return [...origins];
}

/**
 * @param {{ supabaseUrl?: string }} projects  build-time env
 * @returns {string} the value of the Content-Security-Policy header / meta tag
 */
export function contentSecurityPolicy(projects = {}) {
  const connect = ["'self'", ...connectSources(projects)];
  const directives = [
    ["default-src", ["'self'"]],
    ["script-src", ["'self'"]],
    ["style-src", ["'self'", "'unsafe-inline'"]],
    // data: for the generated UPI QR and inline icons, blob: for a preview the
    // browser makes from a logo the owner just picked.
    ["img-src", ["'self'", 'data:', 'blob:']],
    ["font-src", ["'self'"]],
    ["connect-src", connect],
    ["manifest-src", ["'self'"]],
    ["worker-src", ["'self'"]],
    ["media-src", ["'self'"]],
    ["object-src", ["'none'"]],
    ["base-uri", ["'self'"]],
    ["form-action", ["'self'"]],
    // Ignored in a meta tag by spec; real in the header, which is why the header
    // exists. Kept in both so the two strings stay equal.
    ['frame-ancestors', ["'none'"]],
  ];
  // A wildcard is not needed once the build knows its project URLs, and adding one
  // would let any Supabase project be a connect target. When the build has no
  // credentials (the demo workspace) connect-src is same-origin only, which is
  // exactly what a demo needs.
  return directives.map(([name, values]) => `${name} ${values.join(' ')}`).join('; ');
}

/** The subset a meta tag may carry: everything above except frame-ancestors. */
export function metaContentSecurityPolicy(projects = {}) {
  return contentSecurityPolicy(projects)
    .split('; ')
    .filter((directive) => !directive.startsWith('frame-ancestors '))
    .join('; ');
}
