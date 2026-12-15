/**
 * Refusing to be somebody else's page (S-2).
 *
 * The app can be framed by any site, because the deployment cannot send `frame-ancestors`: GitHub Pages
 * sets no custom headers, and a `<meta>` CSP cannot carry that directive — it is ignored there by spec,
 * not by accident. So the enforcement has to happen in the document, and this module is that attempt.
 *
 * **It is a mitigation, and it says so in its own name.** A policy header is enforced by the browser
 * before a byte of our JavaScript runs; this runs after the HTML has parsed and only if the script
 * loads. What it does buy is the realistic attack: a page that frames the clinic to clickjack an owner
 * who is already signed in. What it does not buy is a guarantee. The header is the fix; this is what
 * deploys today, and `docs/FRAMING-AND-HEADERS.md` carries the proxy configuration that closes it for
 * real.
 *
 * Two things it does *not* break, both checked before writing it: nothing in this app frames itself
 * (`grep -rn '<iframe' src/` finds only a regex in `branding.mjs` that rejects iframe markup in a
 * logo field), and the print and board surfaces are top-level documents, not children.
 *
 * Pure, and takes its window as an argument, so the decision can be tested without a browser.
 */

/**
 * Is this document inside another one?
 *
 * Comparing `top` with `self` is allowed even cross-origin — it is a reference comparison, not a read —
 * so the normal case answers without an exception. The `catch` is for the exotic environments where
 * even that throws; being unable to tell is treated as framing, because the consequence of a false
 * positive is a notice asking someone to open a tab, and the consequence of a false negative is a
 * clickjackable clinic.
 */
export function blockedByFrame(win = globalThis) {
  try {
    if (!win || !win.self) return false;
    if (!win.top) return false;
    return win.top !== win.self;
  } catch {
    return true;
  }
}

/** The words the person sees. Kept here so a test can pin them without a DOM. */
export const FRAMED_COPY = {
  title: 'Open myClinic in its own tab',
  body: 'This page was opened inside another site, and myClinic will not run that way. Nothing has changed on your account.',
  action: 'Open myClinic',
};

/**
 * Replace the document with that notice, and stop.
 *
 * Built with `createElement` and `textContent` rather than `innerHTML` on purpose: the repository
 * fails its own security gate on an HTML sink, and a frame-buster is not a good reason to add the
 * first one. Returns the element it inserted, so a test can inspect it.
 */
export function refuseToRun(win = globalThis) {
  const doc = win?.document;
  if (!doc?.body) return null;

  doc.title = FRAMED_COPY.title;

  const wrap = doc.createElement('div');
  wrap.setAttribute('data-framed-notice', '1');
  // Inline styles, because the stylesheet may not have loaded and the notice has to be readable
  // on its own. The app's CSP allows inline styles (no inline scripts), which is why this is safe.
  wrap.setAttribute('style', [
    'position:fixed', 'inset:0', 'display:flex', 'align-items:center', 'justify-content:center',
    'background:#f6f8f8', 'color:#152227', 'font:16px/1.5 system-ui, -apple-system, sans-serif',
    'padding:24px', 'text-align:center',
  ].join(';'));

  const card = doc.createElement('div');
  card.setAttribute('style', 'max-width:420px');

  const h = doc.createElement('h1');
  h.setAttribute('style', 'font-size:1.15rem;margin:0 0 8px');
  h.textContent = FRAMED_COPY.title;

  const p = doc.createElement('p');
  p.setAttribute('style', 'margin:0 0 18px;color:#4a5c63');
  p.textContent = FRAMED_COPY.body;

  const a = doc.createElement('a');
  a.setAttribute('href', win.location?.href ?? '/');
  a.setAttribute('target', '_top');
  a.setAttribute('rel', 'noopener');
  a.setAttribute('style', [
    'display:inline-block', 'padding:10px 16px', 'border-radius:5px',
    'background:#0b5d56', 'color:#fff', 'text-decoration:none', 'font-weight:600',
  ].join(';'));
  a.textContent = FRAMED_COPY.action;

  card.appendChild(h);
  card.appendChild(p);
  card.appendChild(a);
  wrap.appendChild(card);

  doc.body.textContent = '';
  doc.body.appendChild(wrap);
  return wrap;
}

/**
 * The rehearsal exception, said out loud.
 *
 * A build made with `VITE_PREVIEW_FRAMING=1` runs inside a frame instead of refusing — which is the only
 * way the app can be seen in a preview pane that embeds it. That build is never the shipped one, and it
 * carries this banner so nobody can mistake a framed copy for the clinic: the real deployment sends
 * `X-Frame-Options: DENY` as well, so even a flagged build cannot be framed where a header-aware host serves it.
 *
 * It appends rather than replaces: the app is about to mount, and the point is that it does.
 */
export const PREVIEW_COPY = {
  title: 'PREVIEW BUILD',
  body: 'This build is running inside another page so it can be previewed. The clinic build refuses to run this way, and a deployment behind a header-aware host refuses it before any script runs.',
};

export function announcePreviewFrame(win = globalThis) {
  const doc = win?.document;
  if (!doc?.body) return null;

  const bar = doc.createElement('div');
  bar.setAttribute('data-preview-frame', '1');
  bar.setAttribute('role', 'status');
  bar.setAttribute('style', [
    'position:fixed', 'left:0', 'right:0', 'bottom:0', 'z-index:2147483647',
    'display:flex', 'gap:8px', 'align-items:baseline', 'justify-content:center',
    'padding:6px 12px', 'background:#3b2f0b', 'color:#fff3cf',
    'font:12px/1.4 system-ui, -apple-system, sans-serif', 'text-align:center',
  ].join(';'));

  const strong = doc.createElement('strong');
  strong.textContent = PREVIEW_COPY.title;
  const span = doc.createElement('span');
  span.textContent = PREVIEW_COPY.body;

  bar.appendChild(strong);
  bar.appendChild(span);
  doc.body.appendChild(bar);
  return bar;
}
