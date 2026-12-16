/**
 * The marketing page's first paint, before React can render it (Phase 10, 1.94.0).
 *
 * WHY THIS EXISTS. After 1.93.0 took the data layer off the boot path, the only row of the plan's own
 * success criteria still red was LCP: 2.68–2.95 s against 2.5 s. The breakdown said why, and it was not
 * bytes — first contentful paint is 0.91 s and everything has downloaded by 141 ms. The 1.9 s in between
 * is `react-dom` being parsed and evaluated, and then the marketing page being rendered for the first
 * time. On a phone that is the price of the framework, and the framework cannot paint a heading.
 *
 * So the heading is painted by this module instead: 1 KB, no imports, no framework. It runs before
 * `main.jsx` (both are module scripts in `index.html`, and modules execute in document order), reads the
 * hash, and puts the hero into `#root` — in the **app's own CSS classes**, so it is styled by the
 * stylesheet that has already loaded and lays out exactly where the real hero will be. React's
 * `createRoot().render()` clears the container on mount, so the shell is replaced by the real page and
 * the two never coexist.
 *
 * WHAT IT IS NOT. Not a skeleton, and not a placeholder that "counts" for the metric: it is the same
 * words, in the same elements, at the same size, that the real page draws. The alternative — leaving
 * LCP to the framework — means a stranger on a slow phone looks at "Opening myClinic…" for three
 * seconds while 300 KB of React is parsed to render one heading.
 *
 * WHY NOT IN `index.html` AS MARKUP. Because that file serves every route. A deep link to
 * `/app/dashboard` would show the marketing hero until React mounted, which is worse than a spinner —
 * the customer would think they had been signed out. Only a script can read the hash in time, and
 * `script-src 'self'` (public/_headers, and the meta tag as the fallback) means it has to be a file,
 * which is this one.
 *
 * KEEPING IT HONEST. Every word below is also in `src/pages/Landing.jsx`, which is the drift this file
 * invites. `tests/landing-hero-shell.test.mjs` asserts that each string here appears verbatim in the
 * page's source, that the class names are the ones the LCP element actually uses, and that nothing is
 * injected on a route that is not the marketing page. If somebody edits the hero copy in one place and
 * not the other, the suite goes red rather than the shell quietly showing yesterday's headline.
 */

/** The hero copy. The page renders the same strings; the test asserts they match. */
export const HERO = {
  eyebrow: 'OPD, end to end',
  title: 'Your clinic day, from first token to signed prescription',
  sub: 'Appointments, walk-in queues, consultations, prescriptions and billing in one workspace '
    + 'for the front desk and the doctor. The prescription on this page is one it printed.',
};

/**
 * The height the real nav occupies on a phone: `padding: 10px` top and bottom plus a 40px control and
 * the 1px rule under it (styles.css, `.mk-nav` under the 980px breakpoint). Reserved rather than drawn,
 * because drawing a nav would mean duplicating its menu, and a nav appearing under the hero would be a
 * layout shift of everything below it — which is the one thing a first paint must not cause.
 */
const NAV_HEIGHT = 61;

/** The routes that render the marketing page: `/` and its pricing anchor, with or without the `#`. */
export function isMarketingRoute(hash) {
  const path = String(hash ?? '').replace(/^#/, '');
  return path === '' || path === '/' || path === '/pricing';
}

/**
 * The elements for `#root`, or `null` when this is not the marketing page.
 *
 * The path matters: the LCP element is `div.marketing > header.mk-hero > div.stack > h1.mk-h1` (recorded
 * in docs/PERFORMANCE.md from Lighthouse's `lcp-breakdown-insight`), and reproducing it is what makes the
 * shell's geometry identical to the real page's — the grid gives the heading the same column whether or
 * not the prescription screenshot is beside it.
 *
 * Built with `createElement` and `textContent`, never `innerHTML`: this repository's contributing checks
 * ban raw HTML injection outright, and "the string is a constant" is the argument every injection bug
 * starts with. A DOM built from text nodes cannot be an injection.
 */
export function heroNodes(doc) {
  const el = (tag, className, text) => {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  };
  const marketing = el('div', 'marketing');
  const nav = el('nav', 'mk-nav');
  nav.setAttribute('aria-hidden', 'true');
  nav.style.minHeight = `${NAV_HEIGHT}px`;
  const hero = el('header', 'mk-hero');
  const stack = el('div', 'stack');
  stack.style.gap = '20px';
  stack.append(
    el('span', 'eyebrow', HERO.eyebrow),
    el('h1', 'mk-h1', HERO.title),
    el('p', 'mk-sub', HERO.sub),
  );
  hero.append(stack);
  marketing.append(nav, hero);
  return marketing;
}

/** Put it on screen. Safe to call for any route, with no `#root`, or with no document at all. */
export function paint(hash, doc = typeof document === 'undefined' ? null : document) {
  if (!isMarketingRoute(hash)) return false;
  const root = doc?.getElementById?.('root');
  if (!root || typeof root.replaceChildren !== 'function') return false;
  root.replaceChildren(heroNodes(doc));
  return true;
}

// Runs at boot in the browser and does nothing in Node, so the test can import the pure functions above.
if (typeof document !== 'undefined' && typeof location !== 'undefined') {
  try {
    paint(location.hash, document);
  } catch {
    // A first paint that fails is a first paint that did not happen: `main.jsx` is a separate module and
    // renders the page regardless. Throwing here would be the one way this file could stop the app.
  }
}
