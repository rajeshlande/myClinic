# PRODUCT.md — what myClinic is, and what a change to it may not do

**Derived from the code, not from a brief.** Every claim below is checkable in this repository; the authority for
engineering rules is [`AGENTS.md`](AGENTS.md) and [`CONTRIBUTING.md`](CONTRIBUTING.md), and for the token layer it is
[`docs/UI-STANDARDS.md`](docs/UI-STANDARDS.md). Where this file and those disagree, those win — this file exists so a
design or product change starts from the right intent instead of a plausible one.

Last derived at **1.69.0 / schema 46**, 2026-12-14.

---

## 1. The product

An **offline-first OPD (out-patient department) management web app for small Indian clinics**: one to a few doctors,
one front desk, patients who walk in or book online. It runs as a static bundle on GitHub Pages against Supabase, and
it is installed as a home-screen app on the reception tablet.

What it actually does, in the order a clinic touches it: register a patient → book an appointment or issue a walk-in
token → call the token into the room → write the consultation → bill it and take payment → print or share the
prescription and the invoice → close the day and reconcile the cash → look at the month.

## 2. Who uses it, and what they are doing

Three staff roles, and one surface for people who are not staff at all. The role vocabulary is `ROLES` in
[`src/lib/permissions.js`](src/lib/permissions.js) and nothing may invent a fourth.

| role | in the room | what they need from a screen |
|---|---|---|
| `owner` | the clinic's own doctor, usually | everything, including money, team, plan and voids — and the *truth* about what the server did |
| `doctor` | clinical authoring | a chart that opens fast, a list of who is waiting, and no billing noise |
| `frontdesk` | a queue at 9 a.m. and a phone ringing | one obvious next action per row, large hit targets, nothing that needs a second thought |
| **patient** | on `/#/book/<clinic>`, `/#/booking/<ref>`, `/#/board/<clinic>` — no account | to book, to find their own booking with reference + last four digits, and to see **token numbers**, never names |

The patient surfaces are store-free by construction: they read `public_*` RPCs and never load the clinic's
workspace (`src/App.jsx`, `PUBLIC_SCREEN`). That is a privacy boundary, not a routing convenience.

## 3. The invariants a design change may not break

These are enforced by code and tests, so a design pass that violates one is a **refused suggestion**, not a matter of
taste. Each names where it is pinned.

1. **The server is the authority.** Every clinical and billing write is confirmed by Postgres (`save_consultation`,
   `book_appointment`, `record_payment`, `set_appointment_status`, `issue_token_confirmed`, …). Nothing is invented on
   the client, and a refusal is shown as a sentence — never softened into an optimistic success.
   → `docs/SERVER-CONFIRMED-WRITES.md`, `src/lib/*-write.mjs`.
2. **Nothing clinical is queued offline.** Only the pre-1.50.0 legacy queue is replayed, and only after a human looks
   at it. The sync screens say exactly that. → `src/lib/offline.js`, `tests/live-banners.test.mjs`.
3. **A public screen shows numbers, never identity.** The waiting-room board publishes per-doctor token numbers plus
   counts, and no name, phone, reference, reason or time. → §46 in `supabase/schema.sql`,
   `tests/queue-room.test.mjs`, `tests/design-waivers.test.mjs`.
4. **One patient holds one live appointment a day.** The database refuses a second one and names the token already
   held; the desk is told the same sentence before it writes. → `appointments_one_per_day` (§46),
   `src/lib/schedule.mjs` (`sameDayClash`).
5. **Money is integer paise.** Never a floating rupee, never a formatted string in a calculation.
   → `src/lib/money.mjs`, `AGENTS.md`.
6. **Tenant isolation.** Every row carries `clinic_id`; RLS reads the clinic from database state, never from a claim.
7. **The UI never offers an action the server would reject.** `permissions.js` + `<RequireCapability>` mirror the RLS
   policies, and `tests/rbac.test.mjs` fails when they drift.
8. **Secrets never reach a tracked file** — and never a `VITE_` variable.
9. **A refusal is a sentence a receptionist can act on.** Every error names what did not happen and the next step:
   *"That slot is taken — choose another time; nothing was booked."* The pattern is `<what happened> — <what to do>.
   Nothing was <done>.` in `src/lib/appointment-write.mjs` and its siblings; server codes are translated in `src/lib/`,
   **not** in plpgsql, so the words live next to the rest of the copy.
10. **Schema changes are additive blocks** (§N) the owner pastes by hand, each idempotent, each with a ledger row and
    a rehearsal. Never a destructive migration. → `supabase/schema.sql`, `scripts/qa/paste-rehearsal.mjs`.
11. **A design change may not change what a screen says.** This is the one invariant that constrains the *design*
    work rather than the clinical work, and it has a sharp edge on the waiting-room board: the board publishes
    **token numbers, doctor names, counts, and the sentences recorded in `tests/queue-room.test.mjs`** — nothing else.
    A pass may retype, resize, recolour or re-space any of that. A pass may not add a sentence, and may never add a
    way to say something about a patient (no name, no "now serving Mrs Sharma", no reason, no phone, no reference, no
    "book here" affordance on a public board). The veto is mechanical, not editorial: `tests/queue-room.test.mjs`
    renders the board, checks every word it prints against a frozen list, and re-renders it with a payload full of
    identity to prove none of it appears. → `tests/queue-room.test.mjs`, `tests/board-contrast.test.mjs`,
    [`docs/DESIGN-REVIEW.md`](docs/DESIGN-REVIEW.md) §1.

## 4. What it is deliberately not

- **Not a hospital system.** No wards, no admission, no insurance claim pipeline, no multi-branch billing hierarchy.
- **Not a marketing site.** `Landing.jsx` and `.auth-shell` are the only surfaces with their own type rhythm
  (Manrope); the app itself is a working tool.
- **Not a dashboard product.** KPIs exist to answer "how is today going", never to fill a screen.
- **Not offline-capable for clinical writes.** By decision, not by omission: a refused write is better than a queued
  one nobody will reconcile.
- **Not a place for decoration that competes with the task.** A waiting room is not a portfolio piece; the queue at
  9 a.m. is the moment this product is judged.

## 5. The voice

Short sentences, active voice, no exclamation marks, no "Oops", no emoji, no "we". A refusal says **what did not
happen** and **what to do next**, in that order, and never blames the user. Numbers are formatted with `Intl` through
`src/lib/`, never inline. English, Indian clinic idiom (`OPD`, `token`, `consultation`, `follow-up`); no Americanisms.

Measured examples, quoted from the code rather than invented for this page:

- *"This clinic's licence is read-only, so no appointment can be booked. Renew the subscription first — nothing was
  booked."* (`src/lib/appointment-write.mjs`)
- *"One visit a day — cancel that booking first, or open it in the queue."* (`src/lib/schedule.mjs`)
- *"Appointments are confirmed by the server, so nothing was booked while you are offline. Nothing was queued."*
  (`src/lib/confirmed-writes.mjs`)
- *"Please wait in the lounge until staff call you by name. A token number on its own is not a call."*
  (`src/components/WaitingBoardView.jsx`)

## 6. Where the truth about this build lives

`PRODUCTION-STATUS.md` (outside this repo, in the owner's workspace) is the one page that says what is live, what is
pasted, and what is refused on purpose. `CHANGELOG.md` is the release history. If a screen disagrees with either, the
page is right and the screen is a defect.

## 7. How to change this product

One release at a time, with the gates green before the tag: `npm test`, `npm run check:contributing`, `npm run build`,
`npm run check:pages`, `node scripts/qa/schema-pglite.mjs`, `node scripts/qa/paste-rehearsal.mjs`. A visual change also
runs the design detector by hand (impeccable, pinned by version, never a dependency — the rules are in
[`DESIGN.md`](DESIGN.md) §8) and must leave it at **0 findings, 0 unused ignores** — or waive the finding *in the
code, with a reason*, on the line the detector reads, as [`tests/design-waivers.test.mjs`](tests/design-waivers.test.mjs)
enforces.

A design *pass* — a critique, an audit, an adaptation — is a different act with its own rules, its own record and its
own veto: [`docs/DESIGN-REVIEW.md`](docs/DESIGN-REVIEW.md). One surface at a time, every finding dispositioned in
writing (fixed, refused with the reason, or owed to a browser), and nothing on a public screen that §3.11 forbids.
