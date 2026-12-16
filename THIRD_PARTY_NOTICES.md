# Third-party notices

myClinic is built on open-source software. The production bundle includes:

| Package | Licence | Use |
|---|---|---|
| [React](https://react.dev) / react-dom | MIT | UI runtime |
| [React Router](https://reactrouter.com) (`react-router`) | MIT | Client routing (hash history for static hosting) |
| [Vite](https://vite.dev) | MIT | Build tooling (dev dependency) |
| [javascript-obfuscator](https://github.com/javascript-obfuscator/javascript-obfuscator) | BSD-2-Clause | Build tooling (dev dependency), pinned to 5.2.1 — obfuscates two released modules, `src/lib/central-sync.mjs` and `src/lib/license.mjs`, and nothing else. Not part of the runtime dependency tree |
| [@supabase/supabase-js](https://supabase.com/docs/reference/javascript) | MIT | Auth + Postgres client |
| [lucide-react](https://lucide.dev) | ISC | Icon set |
| [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) | MIT | UPI payment QR codes on invoices (encodes locally, nothing is sent to a QR service) |
| [web-vitals](https://github.com/GoogleChrome/web-vitals) | Apache-2.0 | Measures LCP, INP and CLS on the clinic's own device for the About screen. A library, not a service: nothing is transmitted, and it is imported in an idle callback so it is never on the boot path (1.92.1) |
| [@fontsource-variable/inter](https://fontsource.org/fonts/inter) | SIL OFL 1.1 | Interface typeface |
| [@fontsource-variable/manrope](https://fontsource.org/fonts/manrope) | SIL OFL 1.1 | Display typeface |
| [react-aria-components](https://react-spectrum.adobe.com/react-aria/) | Apache-2.0 | Accessible primitives behind the BoardUI components (spike branch) |
| [@remixicon/react](https://remixicon.com) | **Remix Icon License 1.0** — not Apache-2.0, and not MIT | Icon set used by the BoardUI components (spike branch). Its own licence, which permits use inside a larger product and prohibits redistributing the icons as a library — see §5 and §3.1 of the full text |
| [tailwind-merge](https://github.com/dcastil/tailwind-merge) | MIT | Class merge helper behind `cx` (spike branch) |
| [tailwindcss](https://tailwindcss.com) / [@tailwindcss/vite](https://tailwindcss.com) | MIT | CSS compiler and Vite plugin (dev dependency, spike branch) |
| [BoardUI](https://www.boardui.com) components | MIT | Component source copied into `src/components/base/` (free tier only; no Pro code is present) |

| [Cloudflare `security-audit` skill](https://github.com/cloudflare/security-audit-skill) | MIT | Vendored at `.claude/skills/security-audit/` — developer tooling for agent-run security audits; **not** part of the shipped bundle. Pinned to `c1c8a8c` (see that directory's `VENDORED.md`) |

Every package above is a published dependency with its licence stated. The vendored
skill is the only non-npm entry: it is contributor tooling, it never reaches
`dist/`, and it is MIT like the rest. myClinic's own source is MIT — see [`LICENSE`](LICENSE).

## The file that travels with the app

This page is the answer a reader wants: what is in it, under what licence, and what we use it
for. The **legal** artefact is generated and different in kind:

- [`public/THIRD-PARTY-NOTICES.txt`](public/THIRD-PARTY-NOTICES.txt) — every one of the 33
  packages whose code can reach a browser, with its copyright notice and licence text verbatim,
  followed by the 186 build-time packages by name and licence. Vite copies it into `dist/`, so
  it is served at `/THIRD-PARTY-NOTICES.txt` beside the app, and the app itself links to it
  from the privacy page.
- It is **generated from `package-lock.json`** (`npm run notices`) and `npm run check:contributing`
  fails if it drifts from the lockfile. A dependency whose licence text cannot be found does not
  warn — it fails the gate, naming the package, until somebody writes the notice down with its
  source in `scripts/qa/licence-texts.mjs`. Three packages needed that today:
  `qrcode-generator`, `client-only` and `@remixicon/react`, none of which ships a `LICENSE` file.

Why this matters in practice: twelve `.woff2` files ship in `dist/assets/`, and the SIL Open
Font License requires its notice to accompany the fonts. Before this file existed, the shipped
bundle carried no licence text at all — the obligations were met on paper and not in the
artefact. `docs/LICENSING.md` covers the other half of the question, which is not mine to
settle: **which licence myClinic itself is under.**
