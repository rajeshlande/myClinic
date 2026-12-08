# Licensing: what this repository says, what it obliges, and the decision the owner made

**Status: decided.** The engineering half is done and gated (task 12), and the business half —
SEC-17 in `security-compliance-review.md` — was settled by the owner on **2 December 2026**; see §0. The rest of this document is kept because it
is the reasoning behind that decision, and because it is what makes a *future* change cheap rather
than a rewrite.

---

## 0. The decision (owner, 2 December 2026)

**Licence in force: MIT.** `LICENSE`, `package.json`, `README.md` and `THIRD_PARTY_NOTICES.md` are
unchanged, and `tests/licensing.test.mjs` fails if they ever disagree with each other or with this
paragraph.

The owner's stated intention is to **take the project private later**. That is a plan, not a change
of terms today, so nothing in the repository has moved.

### What going private does — and does not — do

| | |
|---|---|
| **Future versions** | You may license them however you like, including all rights reserved. Nothing obliges you to keep publishing. |
| **Versions already out** | MIT is **irrevocable for the copies that were distributed**. Anyone who received v1.45.0 has it under MIT — the right to use, modify, redistribute and resell *that version* — and going private does not take it back. This is the one thing people are most often surprised by. |
| **The git history** | A repository that was public stays public in every fork, clone, cache and archive. Making the repository private stops future access; it does not un-publish what was published. |
| **A deployed app** | This product ships as static files. If the app is served from a public URL — GitHub Pages or any host — the **bundle is downloadable by anyone who visits**, whatever the repository's visibility. Private repo ≠ private app. If the code must not be readable, the deployment has to move too. |
| **Other people's licences** | Unaffected. `public/THIRD-PARTY-NOTICES.txt` still ships, still generated from the lockfile, still gated. The dependencies' obligations come from their licences, not yours. |
| **Your own obligations** | None are created by staying MIT, and none are removed by going private. |

### The checklist for the day it happens

1. `LICENSE` — replace with the proprietary text (or "All rights reserved" plus the commercial
   terms). Keep the copyright line; it is what the past MIT grant rests on.
2. `package.json` → `"license": "UNLICENSED"`. `"private": true` is already set and stays.
3. `README.md` — the badge and the `## License` section.
4. `THIRD_PARTY_NOTICES.md` — the closing line only. **Do not** touch the generated sections: they
   are other people's notices and `npm run notices:check` will fail if they stop matching the
   lockfile.
5. This file — rewrite §0 with the new date and the new licence. The gate in
   `tests/licensing.test.mjs` reads *this paragraph*, so leaving it saying MIT will fail the build
   the moment `package.json` changes. That is deliberate: a licence change should be a decision
   somebody made, with the document updated in the same commit.
6. Move the deployment if the bundle itself must stop being public (see the table above).

### What would reopen the decision

- a competitor actually reselling it — the trigger named in §5;
- a procurement process that treats MIT as a problem (rare: permissive is usually the easy path);
- a decision to monetise the software rather than the service.

---

## 1. What the repository says today

| Where | Says |
|---|---|
| `LICENSE` | MIT, `Copyright (c) 2026 myClinic` |
| `package.json` | `"license": "MIT"`, `"private": true` |
| `README.md` | a `license-MIT` badge and `## License` → "MIT — see `LICENSE`" |
| `CONTRIBUTING.md` | a dependency must be "maintained and free" — no clause about the licence of *contributions* |
| `THIRD_PARTY_NOTICES.md` | closes with "myClinic's own source is MIT" |

## 2. What MIT actually permits, without the fog

Anyone who receives a copy may **use, copy, modify, merge, publish, distribute, sublicense and
sell** it, provided they keep the copyright notice and the permission text. There is no field of
use restriction, no non-compete, no obligation to publish changes, no obligation to pay.

Three things follow that are worth saying out loud, because they are the actual business risk:

1. **A clinic that has the code can self-host and stop paying**, legally, and keep doing so.
2. **A competitor can rebrand it and sell it**, legally. The only thing they must do is keep the
   notice — which is why the notices artefact in task 12 is not just a compliance chore.
3. **`"private": true` does not help.** It stops `npm publish`, which was never the risk. The
   distribution that matters is the repository and the built app.

What MIT does **not** cost you, despite being commonly assumed: it does not oblige you to
support anyone, does not grant a trademark, does not stop you charging for hosting or support,
and does not require you to accept contributions.

**The fact that decides how much any of this matters:** this is a browser app. What ships is
JavaScript, minified but trivially readable, plus `supabase/schema.sql` with the entire data
model, the RLS policies and the triggers in the repository. Anyone who wants the code has the
code. So there is no version of this product where the source is secret — the licence is the
*only* lever that distinguishes "you may" from "you may not", and it is a contractual lever, not
a technical one.

## 3. Obligations that exist regardless of the choice — now met

These come from the dependencies, not from your licence, and they were **not** met before task
12: the built app shipped twelve font files and no licence text anywhere.

- **MIT / BSD-2 / BSD-3 / ISC** (168 + 9 + 6 + 5 packages): reproduce the copyright notice and
  the permission text in copies you distribute.
- **Apache-2.0** (11): the licence text, plus any `NOTICE` file the package ships.
- **MPL-2.0** (12): file-level copyleft — you must make the licence available and, *if you
  modify those files*, those files' source must be available. This tree does not modify them.
- **SIL OFL 1.1** (2 font packages): the notice must accompany the fonts, and a **Reserved Font
  Name** may not be used by a modified version.
- **Remix Icon License 1.0** (1, `@remixicon/react`): individual icons inside a larger product
  need a copyright line and a link, not the full text; selling them *as an icon library* is
  prohibited, and so is using them as a logo.

Now: `public/THIRD-PARTY-NOTICES.txt` (33 shipped packages with full texts, 186 build-time ones
by name) is copied into `dist/` by Vite, served at `/THIRD-PARTY-NOTICES.txt`, linked from the
privacy page, generated from the lockfile, and **fails `npm run check:contributing` if it drifts**.
A dependency whose licence text cannot be found fails the gate by name rather than warning —
that is how `qrcode-generator`, `client-only` and `@remixicon/react` were caught.

**None of the dependency licences force this project to stay open source.** I checked each of
the four groups above against the four options in §4: MPL is file-level and unmodified here,
Apache and MIT are permissive, OFL and Remix Icon restrict the *assets*, not the application
that embeds them.

## 4. The four options

| | **A. Keep MIT** (status quo) | **B. AGPL-3.0** | **C. Source-available, self-host yes, resale no** (BUSL-1.1 or PolyForm Small Business) | **D. All rights reserved + commercial EULA** |
|---|---|---|---|---|
| Clinic self-hosts | allowed | allowed, but if they *offer it to others* they must publish their changes | allowed for their own use — this is the point of the licence | not allowed without an agreement |
| Competitor rebrands and sells | **legal** | legal only if they publish the whole source, which most commercial competitors will not do | **prohibited** | prohibited |
| Hospital / clinic procurement | easiest; permissive licences are what IT departments expect | often flagged by counsel; "viral" scares non-lawyers | usually fine, but a non-standard licence means a legal review each time | needs a signed contract per clinic — slows every pilot |
| Contribution friction | lowest | low | medium: contributors must accept that their work is not open source | highest: needs a CLA |
| What changes in the repo | nothing | `LICENSE`, `package.json`, README, notices closing line | same as B, plus naming the Change Date / the change licence | same, plus a EULA and probably a CLA |
| Reversible? | yes, for future versions only | no, for versions already released | yes, at the Change Date (BUSL converts automatically) | yes, for future versions |
| Honest one-liner | You are selling hosting, support and updates, not the code. | You are betting that no clinic will ever want to fork it and that no competitor wants the AGPL badge. | You keep the "no resale" lever and keep the source readable — a middle that reads as fair to a clinic. | You are asserting a moat that the artefact does not actually provide. |

**A footgun in option C worth naming before anyone signs it:** BUSL-1.1 requires an explicit
*Change Date* and *Change License*, and it is not an OSI licence — some procurement teams treat
"source-available" as a red flag. PolyForm Small Business defines its permission by **revenue
ceiling**, so a large hospital group can fall outside it while a small clinic is inside. Both are
workable; neither is a one-line change.

**A footgun in option B:** AGPL's network clause is about *offering the software to others over a
network*, not about a clinic using it internally — so it deters a hosting competitor, which is
the real threat, and mostly does not affect clinics. Its cost is procurement perception, not
substance.

## 5. What I would do, and why — *accepted as the decision in §0*

**Keep MIT for now (A), and revisit only if a competitor actually resells it.** The reasoning:

- MIT is what the code already is. Changing it does not reach copies already out, and this
  repository has been pushed and deployed.
- The moat is not the code — it is the clinic relationship, the support, the updates, and the
  operational care that `docs/SECURITY.md` documents. An SPA hands over its source anyway.
- Permissive is an asset in hospital procurement: it is the difference between "we can evaluate
  this" and "send it to legal for three weeks".
- If resale ever happens, switching to **C** for *future* versions is one edit to `LICENSE`,
  one to `package.json`, and a line in the notices — all of which is now cheap, because the
  obligations in §3 are already generated and gated rather than remembered.

Choose **C** instead if the business intent is to monetise the software itself rather than the
service; choose **B** only if the threat model is a hosting competitor copying it wholesale and
you are willing to pay the procurement cost. **D** is the one I would not choose, for the reason
in §2: it asserts a secrecy the artefact does not provide.

## 6. If you pick one, exactly what changes

1. `LICENSE` — the new text (for C, keep the Change Date and Change License explicit).
2. `package.json` → `"license"` — an SPDX id (`AGPL-3.0-only`) or `"SEE LICENSE IN LICENSE"` for
   a non-SPDX licence. **This one is checked**: `npm run check:contributing` compares it to
   `LICENSE`'s first line indirectly through `tests/licensing.test.mjs`.
3. `README.md` — the badge and the `## License` section.
4. `THIRD_PARTY_NOTICES.md` — the closing line, and for C, a sentence telling a clinic what it
   *may* do, because that sentence is the product promise.
5. Contributions: MIT-in implies permissive-out is fine, but a licence change after the fact
   technically needs the contributors' agreement. There is one contributor today, which is the
   cheapest moment to decide. If outside contributions are ever expected, adopt a **DCO**
   (`Signed-off-by`) now — it costs a line in `CONTRIBUTING.md` and it is what keeps a future
   licence change possible.

## 7. Open items this task found and did not paper over

- **`@remixicon/react` was recorded as Apache-2.0** in `THIRD_PARTY_NOTICES.md`. It is the
  Remix Icon License 1.0 — a bespoke licence. Corrected today; it was the one wrong licence in
  the one file a lawyer would open first.
- **`src/components/base/**` is copied BoardUI (MIT) source** that keeps the upstream Figma
  comments but not the upstream copyright line. The generated notices now carry a paragraph
  naming it as the notice of record. Closing it properly means restoring the upstream
  copyright line from BoardUI's `LICENSE` — a change to third-party source, so it is flagged
  rather than invented.
- **`THIRD_PARTY_NOTICES.md` covered 13 packages by hand**; the tree has 219. The generated file
  is complete and gated; the hand-kept page remains the readable summary, and the gate now
  checks both.
- **Nothing enforces the licence choice itself**, deliberately. A check that failed unless the
  project stayed MIT (or moved off it) would be encoding a preference into CI. The check
  enforces *consistency* — that the notices match the tree — which is the part with an answer.

---

### The decision, in one line

**A clinic that receives this app may legally self-host it and stop paying, and a competitor may
rebrand and sell it, because MIT permits both and the artefact is open source by construction.**
If that is the business you are in — hosting, support and updates — MIT is the right licence and
nothing needs to change. If it is not, say which of B, C or D you want and §6 is an hour's work.
