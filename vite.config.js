import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import JavaScriptObfuscator from 'javascript-obfuscator';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';
import { execSync } from 'node:child_process';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { contentSecurityPolicy, metaContentSecurityPolicy } from './src/lib/csp.mjs';

/** Short commit id for support ("which build are you on?"). */
/**
 * The commit the service worker is stamped with, and therefore the cache namespace open tabs
 * are pushed onto. Three sources, because a deployment can be built without a git checkout and
 * a `+dev` stamp means two releases share one namespace: the checkout, then the SHA the host
 * injects (GitHub Actions, Cloudflare Pages), then the word `dev`, which is kept so a local
 * build stays knowable rather than pretending.
 */
function commitId() {
  try { return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); }
  catch {
    const host = process.env.GITHUB_SHA ?? process.env.CF_PAGES_COMMIT_SHA;
    return String(host ?? 'dev').slice(0, 7);
  }
}

/**
 * Base path resolution. Defaults to a relative base ("./") so the same build
 * works on localhost, https://USER.github.io/REPO/, a custom domain, or any
 * sub-path — no per-repo configuration. Hash routing means every page resolves
 * against index.html, so relative asset URLs are always correct.
 *
 * Set VITE_BASE (e.g. "/myclinic/") only if you deliberately want absolute URLs.
 */
/**
 * The one module that gets obfuscated, and the reason is narrow.
 *
 * `license.mjs` holds the rules that decide whether a clinic may write. It is not a secret — the browser has to run
 * it — but there is no reason to hand a reader its plaintext, so its identifiers are mangled and its strings go
 * through an RC4 string array. (`central-sync.mjs` used to be obfuscated alongside it, which was backwards: that
 * file held a pepper and a verification path that should never have been in the bundle at all. It is gone as of
 * 1.60.0 rather than better hidden.)
 *
 * Everything else is left alone on purpose: React components stay debuggable, and
 * the clinical modules (`medicines.mjs`, `drug-search.mjs`) are large, hot, and
 * have nothing to hide. `node_modules` is never touched.
 */
const OBFUSCATED_MODULES = /\/src\/lib\/license\.[cm]?js$/;

function scopedObfuscation() {
  const options = {
    compact: true,
    controlFlowFlattening: true,
    controlFlowFlatteningThreshold: 0.7,
    stringArray: true,
    stringArrayEncoding: ['rc4'],
    splitStrings: true,
    numbersToExpressions: true,
    selfDefending: false,
    sourceMap: false,
    sourceType: 'module',
    // Keep export names: the rest of the bundle imports the RPC name, the plan
    // map and `canWrite` by name, and mangling those would break the app rather
    // than slow a reader down.
    renameGlobals: false,
  };
  const seen = [];
  return {
    name: 'myclinic:scoped-obfuscation',
    apply: 'build',
    enforce: 'post',
    transform(code, id) {
      const file = String(id).split('?')[0];
      if (!OBFUSCATED_MODULES.test(file)) return null;
      const result = JavaScriptObfuscator.obfuscate(code, options);
      seen.push(file.split(/[\\/]/).pop());
      return { code: result.getObfuscatedCode(), map: null };
    },
    // A build that silently stopped obfuscating is worse than none: it looks like
    // the protection is on. So say what was transformed, every build.
    closeBundle() {
      const list = seen.join(', ') || 'nothing (no module matched)';
      this.warn(`[scoped-obfuscation] obfuscated: ${list}`);
    },
  };
}

/**
 * Security headers, generated rather than typed twice.
 *
 * `src/lib/csp.mjs` owns the policy. This plugin puts it in the two places the
 * app can actually carry it:
 *
 *   · a <meta http-equiv> in the built index.html — the only mechanism that works
 *     on GitHub Pages, which is where `.github/workflows/pages.yml` deploys;
 *   · a `Content-Security-Policy:` line in the /_headers block of dist/_headers,
 *     replacing the `__CSP__` placeholder — Cloudflare Pages and Netlify read that
 *     file, and only a real header can carry `frame-ancestors`.
 *
 * Injection is build-only on purpose: the dev server serves an inline HMR preamble
 * and a ws:// socket, so a strict policy there would break `npm run dev` while
 * proving nothing about what ships.
 */
function securityHeaders() {
  const projects = {
    supabaseUrl: process.env.VITE_SUPABASE_URL ?? '',
  };
  const header = contentSecurityPolicy(projects);
  const meta = metaContentSecurityPolicy(projects);
  return {
    name: 'myclinic:security-headers',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        const tag = `    <meta http-equiv="Content-Security-Policy" content="${meta}" />\n`;
        // After the charset so the document is decoded before anything reads it.
        return html.replace(/(<meta charset="[^"]*" \/>\n)/, `$1${tag}`);
      },
    },
    writeBundle() {
      const source = readFileSync('public/_headers', 'utf8');
      if (!source.includes('Content-Security-Policy: __CSP__')) {
        this.warn('[security-headers] public/_headers has no __CSP__ placeholder — the header was not written');
        return;
      }
      writeFileSync('dist/_headers', source.replace('Content-Security-Policy: __CSP__', `Content-Security-Policy: ${header}`));
      this.warn(`[security-headers] CSP written to dist/index.html and dist/_headers (connect-src: ${projects.supabaseUrl ? 'this Supabase project' : "same-origin only"})`);
    },
  };
}

/**
 * Stamp the service worker with this build's identity.
 *
 * `public/sw.js` ships a `__BUILD_ID__` placeholder. Without a stamp it never changes between releases,
 * so the browser's SW update check finds identical bytes, the "update available" prompt never appears,
 * and a long-lived tab keeps an old bundle — the exact way a screen ends up showing a stale safety banner
 * while the database is current. Stamping also gives the SW a cache namespace per release, so `activate`
 * deletes the previous one instead of accumulating it.
 *
 * A silent failure here is the bug, not a cosmetic detail: if the placeholder is gone, say so loudly.
 */
function swVersion() {
  const version = readFileSync('src/lib/version.js', 'utf8').match(/APP_VERSION = '([^']+)'/)?.[1];
  if (!version) throw new Error('[sw-version] src/lib/version.js has no APP_VERSION — the service worker cannot be stamped');
  const build = `${version}+${commitId()}`;
  return {
    name: 'myclinic:sw-version',
    apply: 'build',
    writeBundle() {
      let source;
      try {
        source = readFileSync('dist/sw.js', 'utf8');
      } catch {
        this.warn('[sw-version] dist/sw.js is missing — the app will run without an offline shell');
        return;
      }
      if (!source.includes("'__BUILD_ID__'")) {
        this.warn('[sw-version] dist/sw.js has no __BUILD_ID__ placeholder — it was NOT stamped, and this release cannot push an update to open tabs');
        return;
      }
      writeFileSync('dist/sw.js', source.replace("'__BUILD_ID__'", `'${build}'`));
      this.warn(`[sw-version] service worker stamped ${build}`);
    },
  };
}

/**
 * The site's own address, written once (1.88.0).
 *
 * Two things need an absolute URL and neither can invent one: a link preview (`og:url`, `og:image`,
 * `twitter:image`) and the two files a crawler looks for. They used to be absent entirely, which is why a
 * link pasted into WhatsApp showed a grey box, and `/robots.txt` and `/sitemap.xml` answered 404.
 *
 * `VITE_SITE_URL` decides it at build time; the default is the deployment that exists today. Moving hosts is
 * one environment variable — `VITE_BASE` already works the same way for the path — and robots.txt and
 * sitemap.xml are generated from the same value so they cannot drift from the `og:` tags beside them.
 */
function siteFiles() {
  const raw = process.env.VITE_SITE_URL ?? 'https://rajeshlande.github.io/myClinic/';
  const site = raw.endsWith('/') ? raw : `${raw}/`;
  return {
    name: 'site-files',
    transformIndexHtml(html) {
      if (!html.includes('%SITE_URL%')) return html;
      return html.replaceAll('%SITE_URL%', site);
    },
    generateBundle() {
      // A hash route is not a URL: `/#/pricing` is the same document as `/`, so there is nothing else to
      // list and nothing to hide. Saying so is better than a sitemap with one line and no explanation.
      const robots = [
        'User-agent: *',
        'Allow: /',
        '',
        '# The clinic workspace lives behind the hash (/#/app/...) and needs a session, so there is no',
        '# crawlable page in it. The marketing page and the sample booking page are the surface.',
        '',
        `Sitemap: ${site}sitemap.xml`,
        '',
      ].join('\n');
      const today = new Date().toISOString().slice(0, 10);
      const sitemap = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
        '  <url>',
        `    <loc>${site}</loc>`,
        `    <lastmod>${today}</lastmod>`,
        '    <changefreq>weekly</changefreq>',
        '    <priority>1.0</priority>',
        '  </url>',
        '</urlset>',
        '',
      ].join('\n');
      this.emitFile({ type: 'asset', fileName: 'robots.txt', source: robots });
      this.emitFile({ type: 'asset', fileName: 'sitemap.xml', source: sitemap });
    },
  };
}

/**
 * Preload the two font files the first screen uses (1.89.0).
 *
 * Measured first: the workspace's dashboard scored **CLS 0.3133**, one shift, at t≈10.1 s — and the
 * probe that recorded font timings alongside the shift put `inter-latin-*.woff2` finishing at 10.03 s
 * and `manrope-latin-*.woff2` just behind it. The shift is the **web font swapping in**, not late
 * data: text measured with the fallback re-measured with Inter, and every KPI card resized. Reserving
 * the cards' height would have hidden the symptom and added a gap.
 *
 * The fix is to have the font in flight before the stylesheet asks for it. Only the plain `latin`
 * subsets of the two families are preloaded — 47 KB and 24 KB, inside the 100 KB font budget — and the
 * extended subsets are deliberately left out: they are Phase 2's problem, and preloading 154 KB of
 * fonts to fix a 0.31 shift would be paying the same bill twice.
 *
 * The file names carry content hashes, so the tags are written after the build has them, the same way
 * `swVersion()` stamps `dist/sw.js`. A build that cannot find both families says so instead of
 * silently shipping no preload.
 */
function fontPreload() {
  // The body face only (1.89.1). Every route paints Inter — the workspace headings included, since
  // `--font-display` is `--font` there — so it is the one file worth a place in the head. Manrope is the
  // marketing shell's display face and the workspace never renders it, so it is left to the stylesheet:
  // preloading it would put 22 KB on a route with no use for it, and the landing page measured CLS 0 with
  // it arriving late (`perf/measure.py`, R1/R2, 1.88.0 — before any preload existed).
  const WANTED = [/(?:^|\/)inter-subset-[\w-]+\.woff2$/];
  let picked = [];
  return {
    name: 'myclinic:font-preload',
    apply: 'build',
    generateBundle(_options, bundle) {
      picked = Object.keys(bundle).filter((file) => WANTED.some((re) => re.test(file)));
      if (picked.length !== WANTED.length) {
        this.warn(`[font-preload] expected ${WANTED.length} subset font file(s), found ${picked.length} — the first screen will swap its font`);
      }
    },
    writeBundle() {
      if (!picked.length) return;
      let html;
      try {
        html = readFileSync('dist/index.html', 'utf8');
      } catch {
        this.warn('[font-preload] dist/index.html is missing — no preload was written');
        return;
      }
      if (/rel="preload" as="font"/.test(html)) return;
      const tags = picked
        .map((file) => `    <link rel="preload" as="font" type="font/woff2" crossorigin href="${base}${file}" />`)
        .join('\n');
      // Immediately before the stylesheet: the font request starts in the same round trip as the CSS
      // that will use it, and never after it.
      const withTags = html.replace(/(\n?)(\s*<link rel="stylesheet")/, `\n${tags}$1$2`);
      writeFileSync('dist/index.html', withTags);
      this.warn(`[font-preload] preloaded ${picked.map((f) => f.split('/').pop()).join(', ')}`);
    },
  };
}

/**
 * Put `hero-boot` in front of the entry in index.html (Phase 10, 1.94.0).
 *
 * WHY A PLUGIN. The marketing page's hero has to paint before `react-dom` is parsed, so it cannot live in
 * the entry bundle: every `import` in a bundle is evaluated before the bundle's own statements, so the
 * hero would be drawn after 300 KB of React — which is the delay it exists to remove. It is a second
 * entry (`rollupOptions.input` above), and a second entry produces a chunk that nothing references: it
 * is not an HTML file, so Vite emits it and stops. This writes the tag, first, so the two module scripts
 * execute in document order. `scripts/qa/hero-boot.mjs` proves in a browser that the paint really happens
 * before React's, rather than trusting the order this comment claims.
 */
function heroBootTag() {
  let outDir = 'dist';
  return {
    name: 'myclinic:hero-boot-tag',
    apply: 'build',
    configResolved(config) { outDir = config.build.outDir; },
    // `closeBundle`, not `generateBundle`: Vite's own html plugin emits index.html in its
    // generateBundle, and a user plugin's hook can run before it. Writing the tag after everything has
    // landed is deterministic, and the file is the last thing this build touches.
    closeBundle() {
      const htmlPath = `${outDir}/index.html`;
      const hero = readdirSync(`${outDir}/assets`).find((f) => /^hero-boot-.*\.js$/.test(f));
      if (!hero) throw new Error('hero-boot: the entry was not emitted — check rollupOptions.input');
      const html = readFileSync(htmlPath, 'utf8');
      // A `modulepreload` link for this file is already in the document (Vite emits one for the entry's
      // graph), so the guard has to be the *script* tag, not the file name.
      if (new RegExp(`<script[^>]*${hero}`).test(html)) return;
      const tag = `<script type="module" crossorigin src="./assets/${hero}"></script>\n    `;
      const entry = /<script type="module"[^>]*src="\.\/assets\/index-[^"]*"><\/script>/;
      if (!entry.test(html)) throw new Error('hero-boot: no entry script tag to put it in front of');
      writeFileSync(htmlPath, html.replace(entry, (m) => tag + m));
    },
  };
}

const override = process.env.VITE_BASE;
const base = override ? (override.endsWith('/') ? override : `${override}/`) : './';

export default defineConfig({
  base,
  plugins: [react(), tailwindcss(), scopedObfuscation(), securityHeaders(), swVersion(), siteFiles(), fontPreload(), heroBootTag()],
  // Spike only: BoardUI components import through "@/". The rest of the app keeps
  // its relative imports.
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  define: {
    __BUILD_BASE__: JSON.stringify(base),
    __MYCLINIC_BUILD__: JSON.stringify({ id: commitId(), at: new Date().toISOString() }),
  },
  server: {
    host: '0.0.0.0',
    port: 5173,
    strictPort: false,
    // The Arena preview proxies the dev server from a different host name.
    allowedHosts: true,
    cors: true,
  },
  preview: { host: '0.0.0.0', allowedHosts: true, cors: true },
  build: {
    outDir: 'dist',
    sourcemap: false,
    chunkSizeWarningLimit: 1200,
    // Fonts are never inlined as data: URIs. Vite inlines assets under 4 KB, and one
    // fontsource subset is smaller than that — which made the Content-Security-Policy
    // need `font-src 'self' data:` to let the app render. A font is inert bytes, so
    // allowing data: there would have been harmless; removing the inlining instead
    // keeps the policy at 'self' and makes the reason a one-line config decision
    // rather than a permanent hole. Everything else keeps the default behaviour.
    assetsInlineLimit: (file) => (/\.(woff2?|ttf|otf|eot)$/i.test(file) ? false : undefined),
    rollupOptions: {
      // Two entries, not one (Phase 10, 1.94.0). `hero-boot` paints the marketing page's hero before
      // React is parsed; it has to be its own file, because in the entry bundle every `import` is
      // evaluated first and it would run *after* 300 KB of react-dom — which is the delay it exists to
      // remove. As separate module scripts in index.html they execute in document order, so this one
      // runs first and React's `createRoot()` replaces what it drew.
      input: { index: 'index.html', 'hero-boot': 'src/hero-boot.js' },
      output: {
        // Vite 8 / rolldown requires a function here, not the object form.
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (id.includes('@supabase')) return 'supabase';
          // The package boundary, with the slash. Without it this pattern also matches `react-aria`,
          // `react-aria-components` and `react-stately` — 800 KB of the UI kit — and 1.90.0's measurement
          // found them riding in a chunk named "react" that every marketing visitor downloaded. The kit is
          // only used inside the workspace, so it belongs with the workspace's own chunks.
          if (/node_modules[\\/](react|react-dom|react-router|scheduler)[\\/]/.test(id)) return 'react';
          return undefined;
        },
      },
    },
  },
});
