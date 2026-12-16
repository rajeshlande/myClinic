# Framing and response headers: what is true today, and the two ways out

**S-2 and S-7 of the 1.79.0 security audit.** This file is the decision record for both, because they have one cause:
the deployment cannot send response headers, and almost everything in S-2 and S-7 is a header.

Measured, not assumed, on 2026-12-14:

| | value | how it was read |
|---|---|---|
| `x-frame-options` | absent | `curl -sSI https://rajeshlande.github.io/myClinic/` |
| CSP header | absent; the policy is a `<meta>` in `index.html` | same request, and the tag |
| `x-content-type-options` | absent | same request |
| `referrer-policy` | absent | same request |
| `strict-transport-security` | present, `max-age=31556952` | same request |
| `access-control-allow-origin` | `*` | same request |
| the app inside a hostile iframe | **rendered, fully usable** | Playwright, `file://` page framing the deployment |

A `<meta>` CSP cannot carry `frame-ancestors` or `report-to` — the spec ignores those two directives there, so this is
not a tag that was forgotten. Nothing in this repository can send a header. That is the whole of the problem.

### What changed in 1.90.1: the same request, answered by a host that reads `_headers`

The header file was already written and tested; what it never had was a host. Before the hostname moves, the build was
served through **workerd** (`npx wrangler dev`, the same runtime Cloudflare runs) and asked for the same things:

| | GitHub Pages (1.89.1) | Worker static assets (1.90.1, local workerd) |
|---|---|---|
| `x-frame-options` | absent | **`DENY`** |
| CSP | `<meta>` only — no `frame-ancestors` | **header**, 274 chars, `frame-ancestors 'none'` |
| `x-content-type-options` | absent | **`nosniff`** |
| `referrer-policy` | absent | **`strict-origin-when-cross-origin`** |
| `permissions-policy` | absent | **`camera=(), microphone=(), geolocation=()`** |
| `/assets/*.js` | `max-age=600` | **`public, max-age=31536000, immutable`** |
| `/sw.js` | `max-age=600` | **`no-cache, must-revalidate`** |
| the app inside a hostile iframe | rendered, fully usable | **empty panel** — refused before our bytes are parsed (`screenshots/framing-blocked.png`) |
| a second visit, over the wire | — | **6.4 KB**, 13 of 13 resources from cache (`perf/worker-probe.py`) |

`node scripts/qa/host-headers.mjs <url>` is the check, not the table: 17 assertions against a running host, exit 1 if any
fails, and it flags a sitemap or canonical link that still names the old origin. Its one warning is kept on purpose —
`_headers` matches on path, so the `/assets/*` rule also decorates a 404, and a browser may keep a 404 it saw once.
Cloudflare's edge does not cache 404s, and the probe's "all 12 files the document names are served" check is what stops
a partial deploy from ever producing one.

The frame-buster in `src/lib/framing.mjs` stays. It is now the second layer rather than the only one, and it is what
still protects a build served by a host that ignores `_headers`.

---

## 1. What 1.80.0 ships instead: a frame-buster, labelled as one

`src/lib/framing.mjs`, called from `src/main.jsx` before anything mounts. If the document discovers it is inside
another one, it replaces itself with a notice and never renders the app:

> **Open myClinic in its own tab** — This page was opened inside another site, and myClinic will not run that way.
> Nothing has changed on your account. [Open myClinic]

Measured after, same attacker page, same browser:

    framed title       : Open myClinic in its own tab
    notice rendered    : True
    app UI present     : False
    top-level title    : myClinic — OPD clinic management
    top-level app runs : True
    top-level notice   : 0

**What it buys.** The realistic attack: a page frames the clinic with a transparent overlay so that a signed-in owner
clicks *Void invoice* instead of *Claim your free paper*. An attacker who frames the app now gets a notice they cannot
remove without controlling our origin.

**What it does not buy, stated plainly, because this is a mitigation and `docs/` is where the difference is recorded:**

- It is JavaScript, so it runs after the browser has already decided to display the document. A header is enforced
  before a byte of ours arrives. This is a difference of kind, not degree.
- It cannot run if our bundle fails to load. In that case the frame is blank rather than harmful — the failure is
  closed, but it is a failure.
- It does not touch S-7 at all. Content-type sniffing and referrer leakage are not things a document can fix about
  itself.

**Why it is not a design regression.** Nothing in this app frames itself: `grep -rn '<iframe' src/` finds one regex, in
`branding.mjs`, which *rejects* iframe markup in a logo field. Print views and the waiting board are top-level
documents. `tests/framing.test.mjs` (5 tests) pins the decision, the copy, the escape hatch, and the fact that the
repository's HTML-sink count stays at zero.

---

## 2. The fix: response headers, and the three ways to get them

All three give the same four headers. The choice is about where the app is served from, which is a hosting decision
and not a code one.

### Option A — a proxy in front of GitHub Pages (Cloudflare, free plan)

Keep `rajeshlande.github.io`. Put a Cloudflare-hosted hostname in front of it and add one Transform Rule
(Rules → Transform Rules → Modify Response Header):

    Set static   content-security-policy   frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'
    Set static   x-content-type-options    nosniff
    Set static   referrer-policy           strict-origin-when-cross-origin
    Set static   permissions-policy        camera=(), microphone=(), geolocation=()

Careful: a rule that sets `content-security-policy` **replaces** the whole header, so the rest of the policy has to be
carried here too (or set the header to `frame-ancestors 'none'` only, and leave the `<meta>` to do the rest — that
also works, because two policies are intersected, and `frame-ancestors` in a header is independently enforced). The
second is the smaller change and is what I would do first.

Cost: a custom hostname (the free `*.pages.dev`/`workers.dev` names work; a custom domain needs DNS on Cloudflare), and
the GitHub Pages URL keeps working unframed-protected. Verification is the same two commands in §3.

### Option B — serve from a host that sends headers (Cloudflare Pages, Netlify) — **CHOSEN 2026-12-14**

Step-by-step: **`docs/DEPLOY-CLOUDFLARE-PAGES.md`** (§2A is the Worker, which 1.90.1 chose and verified; §2B is Pages).

**The file already exists and has for several releases: `public/_headers`.** Vite copies it into `dist/`, and the
build's `security-headers` plugin completes its `Content-Security-Policy: __CSP__` line from `src/lib/csp.mjs`, so the
policy the host sends is the same one the `<meta>` tag carries, `frame-ancestors` included, with no second copy to
drift. Measured in `dist/_headers` after a build today:

    /* 
      X-Content-Type-Options: nosniff
      Referrer-Policy: strict-origin-when-cross-origin
      X-Frame-Options: DENY
      Permissions-Policy: camera=(), microphone=(), geolocation=()
      Cross-Origin-Opener-Policy: same-origin
      Cross-Origin-Resource-Policy: same-origin
      Strict-Transport-Security: max-age=31536000; includeSubDomains
      Content-Security-Policy: (the build's policy, frame-ancestors 'none' included)

So Option B is not "write a header file". It is **connect the repository to a host that reads one**, and the six
headers arrive with the first deploy: no code change, no new file, and the file's own comment already says GitHub Pages
ignores it. Cloudflare Pages and Netlify both read `_headers` from the publish root.

Cost: a second deploy target (both build this repo's `dist/` from the repository directly), and a DNS change if the
clinic's own hostname should point at it. The GitHub Pages URL keeps working beside it, unframed-protected, until the
switch is made and verified with §3.

### Option C — accept the mitigation, and record why

Defensible if the clinic is single-tenant, the staff are trained, and the app is used from a bookmark. It leaves S-2 as
a Medium finding that is *partly* mitigated and S-7 open. If this is the choice, this section is the record, and the
next audit reads it instead of re-deriving it.

---

## 3. How to prove whichever option is chosen (Cloudflare Pages: the same checks, in `docs/DEPLOY-CLOUDFLARE-PAGES.md` §3)

The two commands this decision was made with. Run them after the change; both should fail in the new way.

    # 1. the headers
    curl -sSI https://<host>/ | grep -iE 'frame-ancestors|x-content-type-options|referrer-policy'
    #    expect all three to print a value. Nothing printed means nothing changed.

    # 2. the frame
    #    the script is /tmp/frame-test-local.py in the audit workspace; pointed at the new host it must print
    #    "app UI present: False" and, if the notice shipped too, the notice's title.

**Pass condition for S-2:** with the header in place, the frame is refused by the browser before our JavaScript runs,
so the notice never appears and the console shows a refusal. The frame-buster stays as a second layer for browsers
reached before the header does.

**Pass condition for S-7:** `x-content-type-options: nosniff` and a `referrer-policy` are present on the document
response. Nothing in the app loads a third-party resource, so the referrer exposure today is limited to links a person
clicks; the header closes it anyway.

---

## 4. What is still true after all of this

- The `<meta>` CSP stays, because it is the only policy that survives on a host with no headers, and it costs nothing
  where it is redundant.
- `access-control-allow-origin: *` is not part of this decision: it is a public static document and nothing is scoped
  by it (`IMPROVEMENT-PLAN.md` §9 records that judgement).
- These headers cannot protect the Supabase project's own responses. That surface is S-9's territory and is enforced by
  the database, not the host.
