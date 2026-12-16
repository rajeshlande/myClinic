# Deploying myClinic to Cloudflare: Worker static assets (chosen in 1.90.1), or Pages

**Why this document exists:** the app's six security headers are authored, tested and shipped, but GitHub Pages ignores
every one of them — `public/_headers` is not read by Pages-hosted-on-GitHub at all. Cloudflare Pages reads it. So this
is the deployment that closes S-2 and S-7 with no code change to the app, and this file is the whole of it.

Decision record and the alternatives: `docs/FRAMING-AND-HEADERS.md`. The measured state of the deployment headers, and
what each one buys, is in §1 and §4 below.

---

## 0. Which Cloudflare product, and why it is the Worker

Both read `dist/_headers`, so either one closes S-2 and S-7. 1.90.1 chose **Workers static assets**, for three reasons
that are about this app rather than about preference:

| | Worker static assets | Pages |
|---|---|---|
| the config | `wrangler.jsonc` already in the repository (`assets.directory ./dist`) | created in the dashboard |
| a missing chunk | `not_found_handling: "none"` → **404**, which is what makes 1.90.0's chunk-failure screen visible | the SPA fallback is a setting; if it is left on, a missing chunk answers 200 + `index.html` and the screen never gets the error |
| can it be verified before the move | **yes** — `wrangler dev` runs the same runtime (workerd) locally, so the headers, the 404s and the cache rules were measured before any DNS changed | no local equivalent |

That third row is why this release could claim anything at all: §3's checks were run against `npx wrangler dev` on
`127.0.0.1:8788` **before** the deploy, and they are the same commands to run again afterwards.

Measured 1.90.1, local workerd, `node scripts/qa/host-headers.mjs http://127.0.0.1:8788`:

```
  ✓ X-Frame-Options: DENY  deny
  ✓ Content-Security-Policy header carries frame-ancestors  274 chars
  ✓ a hashed asset is immutable for a year  /assets/index-BTlQQUF5.js  public, max-age=31536000, immutable
  ✓ all 12 files the document names are served  none missing
  ✓ a missing chunk answers 404, not the app shell  status 404
  ✓ sw.js is not cached  no-cache, must-revalidate
  17/17 checks pass, 1 warning
```

The one warning is real and is kept visible rather than silenced: `_headers` matches on **path**, not on status, so the
`/assets/*` rule also decorates a 404. Cloudflare's edge does not cache 404s, and the "all 12 files the document names
are served" check is the one that stops a partial deploy exposing the problem in the first place.

---

## 1. What the repository already provides

Nothing has to be written for the deploy itself. Measured in `dist/` after a build on 2026-12-14:

| what a host needs | where it comes from | state |
|---|---|---|
| a static site | `npm run build` → `dist/` | 4.3 kB `index.html`, hashed `assets/`, fonts, icons |
| SPA routing | the app uses `createHashRouter` (`src/main.jsx:66`) | nothing to configure: every route is `#/…` under `index.html`, so no `_redirects` and no 404 rewrite is needed |
| a base path | `vite.config.js` defaults `base` to `./` | works at a domain root (`myclinic.pages.dev`), at a sub-path, and on localhost, from the same build |
| cache rules | `public/_headers` → `dist/_headers` | `/assets/*` immutable for a year, `sw.js` `no-cache`, `index.html` `no-cache` |
| security headers | the same file, CSP completed at build time from `src/lib/csp.mjs` | `X-Frame-Options: DENY`, `frame-ancestors 'none'`, `nosniff`, `Referrer-Policy`, `Permissions-Policy`, COOP, CORP, HSTS |
| the config | `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` at build time | read by `src/lib/supabase.js`; **absent means demo mode**, which is a working app with sample data and no server |

The service worker is stamped `APP_VERSION+commit` at build time (`vite.config.js`), and that stamp is the cache
namespace. On Cloudflare Pages the stamp comes from the checkout; if a build ever runs without one, `CF_PAGES_COMMIT_SHA`
is now the fallback (1.80.1) so two releases cannot share a namespace.

---

## 2A. The Worker route (what 1.90.1 verifies)

The repository is already configured; nothing has to be written.

1. **One-time:** `npx wrangler login` (or set `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` in CI). The Worker
   name comes from `wrangler.jsonc`: `myclinic`.
2. **Build with the host's own name**, or the sitemap and the canonical URL will keep advertising GitHub Pages —
   `node scripts/qa/host-headers.mjs` fails on exactly that:

   ```sh
   VITE_SUPABASE_URL=... VITE_SUPABASE_ANON_KEY=... \
   VITE_SITE_URL=https://myclinic.<your-subdomain>.workers.dev/ \
   npm run build
   ```

   `VITE_SITE_URL` is read by `vite.config.js` (`siteFiles()`), and it is the only variable the move adds. `base`
   already defaults to `./`, so the same build works at a domain root, at a sub-path and on localhost.
3. **Verify locally, before DNS moves** — this is the step that makes the phase measurable:

   ```sh
   npx wrangler dev --port 8788 --ip 127.0.0.1      # serves ./dist through workerd, reading dist/_headers
   node scripts/qa/host-headers.mjs http://127.0.0.1:8788
   /tmp/wpvenv/bin/python perf/worker-probe.py http://127.0.0.1:8788
   ```

   Measured 1.90.1 against that server: 17/17 header checks; the app boots under the **header** CSP with no console
   violation; a second visit transfers **6.4 KB** with 13 of 13 resources served from cache (the phase's DoD asks for
   under 60 KB); an attacker page that frames it renders an empty panel (`perf/worker-framing.png`) because
   `X-Frame-Options: DENY` is enforced before our bytes are parsed; Lighthouse `uses-long-cache-ttl` scores **1.0**
   with **0 resources flagged**.
4. **Deploy:** `npm run build && npx wrangler deploy`.
5. **Then** re-run §3's two scripts against the `workers.dev` hostname, and record the output in the release notes.

A `wrangler dev` caveat worth knowing: it reads the asset manifest at start and reloads when `dist/` changes, and a
rebuild that replaces every hashed file leaves it answering 404 for `/` until the process is restarted. Restart it
after a rebuild rather than debugging a phantom.

---

## 2B. The Pages route (the alternative, unchanged)


1. **Workers & Pages → Create → Pages → Connect to Git**, choose `rajeshlande/myClinic`, branch **`main`**.
2. Build settings:

   | field | value |
   |---|---|
   | Framework preset | `Vite` (or `None`; the two commands below are what matter) |
   | Build command | `npm run build` |
   | Build output directory | `dist` |
   | Root directory | *(leave blank)* |

3. **Environment variables** — set these for **Production** and **Preview**:

   | name | value | why |
   |---|---|---|
   | `NODE_VERSION` | `22.23.4` | the image's own Node 22 build; satisfies `engines: >=22.22.0`. The repo's `.nvmrc` says 26.13.0, which is a local toolchain, not something to make a build image fetch |
   | `VITE_SUPABASE_URL` | your project URL | without it the site is demo mode |
   | `VITE_SUPABASE_ANON_KEY` | your anon key | the public key; it is in the bundle by design, protected by RLS |

   These are the same two values as the GitHub repository secrets of the same name (`Settings → Secrets and variables →
   Actions`). Nothing else is needed: no `SUPABASE_SERVICE_ROLE_KEY`, no build token.

4. **Save and Deploy.** The first build is `npm ci` + `vite build`; on the Pages image it takes about a minute.

5. Note the URL: `https://<project-name>.pages.dev`.

---

## 3. Verify it, the same way everything else here is verified

Run these against the new hostname, not against GitHub Pages. The first two are the checks 1.90.1 ran
locally before the move, so the expectation is already on record:

    node scripts/qa/host-headers.mjs https://<host>      # 17 checks: headers, immutability, 404s, crawl-file host
    /tmp/wpvenv/bin/python perf/worker-probe.py https://<host>   # boot under the header CSP, cache, framing

Then, by hand:

    # 1. the headers exist — this is the whole point of the move
    curl -sSI https://<project>.pages.dev/ | grep -iE 'frame-ancestors|x-frame-options|nosniff|referrer-policy|permissions-policy'
    #    expect five lines. If Content-Security-Policy is missing, `_headers` was not picked up:
    #    check that dist/_headers exists in the build output and that the publish directory is `dist`.

    # 2. the app runs
    #    open https://<project>.pages.dev/ — the sign-in screen, or demo mode if the two
    #    VITE_ variables were not set. The About tab shows "1.80.1 · schema 47".

    # 3. the frame is refused
    #    save this as frame.html and open it locally:
    #
    #      <iframe src="https://<project>.pages.dev/" width="900" height="700"></iframe>
    #
    #    With the header, the browser refuses the frame before any of our code runs: the panel is
    #    empty and the console shows "Refused to frame ... because an ancestor violates the
    #    following Content Security Policy directive: frame-ancestors 'none'". The in-app notice
    #    from 1.80.0 stays as the second layer for anything reached before the header does.

    # 4. the build was stamped, not anonymous
    curl -s https://<project>.pages.dev/sw.js | grep -o "1\.80\.1+[a-z0-9]*"
    #    a commit, not +dev

    # 5. the artefact is cacheable in the right places
    curl -sI https://<project>.pages.dev/sw.js | grep -i cache-control     # no-cache, must-revalidate
    curl -sI https://<project>.pages.dev/assets/<any-hashed-file>.js | grep -i cache-control   # immutable

---

## 4. Then decide what happens to the GitHub Pages deployment

Three options, and the third is what I would do for a week before the first two:

1. **Custom domain on Pages, GitHub Pages retired.** Point the clinic's domain's CNAME at `<project>.pages.dev`, add
   the domain in Pages, deploy, verify §3, then delete or unpublish the GitHub Pages workflow.
2. **Both live, Pages is the one people use.** Keep the Actions deploy as a mirror, bookmark the `pages.dev` URL, and
   record in `PRODUCTION-STATUS.md` which host is authoritative. Two hosts means two service workers and two installs,
   because a PWA is per-origin — that is fine, but it should be a decision, not a discovery.
3. **Pages behind a custom domain, GitHub Pages left as a fallback for a week.** Verify §3 against both, confirm the
   clinic staff are signing in on the new origin (`Auth → Users → last sign in` behaves the same; sessions are per-origin
   in the browser, so people will sign in once more), then retire the old one.

**Set `VITE_SITE_URL` to the new origin when you build**, or `robots.txt`, `sitemap.xml` and the canonical link keep
naming `https://rajeshlande.github.io/myClinic/` on a host that is no longer the app. `host-headers.mjs` fails on that
specifically, because it is the kind of thing that looks fine in a browser and is wrong everywhere else.

What does **not** change: the database, the schema, the paste, and Supabase's own CORS. The anon key is origin-agnostic,
and Supabase Auth redirect URLs are configured per project — if you use email links or magic links, add
`https://<project>.pages.dev` (and the custom domain) to **Authentication → URL Configuration → Redirect URLs** before
relying on those flows. Password sign-in needs nothing.

---

## 5. What this does and does not fix

| finding | before this deploy | after |
|---|---|---|
| S-2 (any site can frame the app) | MITIGATED by the 1.80.0 in-app notice | **fixed**: the browser refuses the frame before our code runs |
| S-7 (headers GitHub Pages cannot send) | open | **fixed**: `nosniff`, `Referrer-Policy`, `Permissions-Policy`, COOP, CORP, HSTS and the full CSP with `frame-ancestors`, all from `_headers` |
| the app's own behaviour | — | unchanged. Same bundle, same database, same screens |

Not fixed by hosting, and not claimed to be: the Supabase project's response headers (its own surface), and anything in
`audit/SECURITY-AUDIT.md` that is about the database rather than the document.
