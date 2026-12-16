# Dependencies

Complete inventory of every package in the locked tree.

**App version:** 1.92.0 · **Lockfile:** v3 · **Installed tree:** 220 packages (17 direct — 12 runtime, 5 development — and 203 transitive)

This file is **generated**. Do not edit it by hand:

```bash
npm run deps:report     # rewrites this file from package.json + package-lock.json
npm run sbom            # writes sbom.cdx.json (CycloneDX 1.5, one component per package)
npm audit               # the vulnerability scan CI runs
npm outdated            # what is behind, which needs the registry and so is not in this file
```

`npm run check:contributing` fails if the counts above disagree with the tree, so the
inventory cannot quietly go stale again.

## Upgrade policy

- **Direct dependencies** are upgraded in a dedicated commit, never mixed with a feature change.
- **Transitive packages** are never force-overridden. If npm resolves an older major than the registry latest, it is because a direct dependency declares that range; forcing a newer copy risks duplicate or broken runtime state.
- **Breaking majors** are validated against the full gate: `npm test`, `npm run build`, `npm run check:pages`, `npm run test:security`, and a browser pass over every route at 1440 / 390 px.
- **Security:** `npm audit --audit-level=high` runs on every push in CI.

## Direct dependencies

| Package | Kind | Range in package.json | Installed | License |
| --- | --- | --- | --- | --- |
| `@fontsource-variable/inter` | runtime | `^5.3.0` | 5.3.0 | OFL-1.1 |
| `@fontsource-variable/manrope` | runtime | `^5.3.0` | 5.3.0 | OFL-1.1 |
| `@remixicon/react` | runtime | `^4.9.0` | 4.9.0 | Remix Icon License 1.0 |
| `@supabase/supabase-js` | runtime | `^2.118.0` | 2.118.0 | MIT |
| `@tailwindcss/vite` | dev | `^4.3.5` | 4.3.5 | MIT |
| `@vitejs/plugin-react` | dev | `^6.2.1` | 6.2.1 | MIT |
| `javascript-obfuscator` | dev | `5.2.1` | 5.2.1 | BSD-2-Clause |
| `lucide-react` | runtime | `^1.66.0` | 1.68.0 | ISC |
| `qrcode-generator` | runtime | `^2.0.4` | 2.0.4 | MIT |
| `react` | runtime | `^19.3.1` | 19.3.1 | MIT |
| `react-aria-components` | runtime | `^1.23.0` | 1.23.0 | Apache-2.0 |
| `react-dom` | runtime | `^19.3.1` | 19.3.1 | MIT |
| `react-router` | runtime | `^8.5.1` | 8.5.1 | MIT |
| `tailwind-merge` | runtime | `^3.7.3` | 3.7.3 | MIT |
| `tailwindcss` | dev | `^4.3.5` | 4.3.5 | MIT |
| `vite` | dev | `^8.3.5` | 8.3.5 | MIT |
| `web-vitals` | runtime | `^6.2.3` | 6.2.3 | Apache-2.0 |

## The rest of the tree

The 203 transitive packages are not listed here, because a list of 200 rows is
read by nobody. They are in `sbom.cdx.json` — one CycloneDX component each, with the resolved
version, integrity hash and licence — which is the artefact to hand to an IT team or quote in
`THIRD_PARTY_NOTICES.md`.

## The notices that travel with the app

`npm run notices` writes `public/THIRD-PARTY-NOTICES.txt`: every package whose code can reach
a browser with its copyright notice and licence text verbatim, then the build-time ones by name.
Vite copies it into `dist/`, so it is served at `/THIRD-PARTY-NOTICES.txt` beside the app — which
is what MIT, BSD, Apache-2.0, the SIL Open Font License and the Remix Icon licence actually ask
of a distributed copy. `npm run check:contributing` fails if it drifts from the lockfile, and a
package whose licence text cannot be found fails the gate by name. The choice of **this
project's own** licence is a business decision, written up in `docs/LICENSING.md`.
