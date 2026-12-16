# Threat model — myClinic

**Scope:** the app in this repository, the Supabase project it talks to, and the deployment that serves it. Written
2026-12-14 against 1.80.1 (schema 47), from the code and from the two audits of 1.79.0 (`audit/SECURITY-AUDIT.md`,
`audit/UNSLOP-AUDIT.md`).

**How to keep it current.** Every row below names what enforces it, so a change that breaks an assumption shows up as a
failing test or a section of `supabase/schema.sql`, not as prose that quietly rots. If you add a principal, a table, a
public RPC or a deployment host, this file is wrong until it is edited — the same rule `DESIGN.md` and `PRODUCT.md`
already carry. Nothing here is a claim about a future system: where a control is not in place yet, it says so and names
the tracked item.

---

## 1. The system in one paragraph

A single-clinic OPD app. A front desk books appointments and takes payments, a doctor writes consultations, an owner
manages staff, money and settings. A **public visitor** — no account at all — can book an appointment, look one up with a
reference and a phone number, cancel it, and read the waiting-board screen. The app runs in a browser, keeps working
offline, and stores nothing on a server of its own: the database is a Supabase project reached directly from the browser
with a public anon key, so **every** authorisation decision is made in PostgreSQL, not in React. The document is served
as a static site (GitHub Pages today; Cloudflare Worker static assets per `docs/DEPLOY-CLOUDFLARE-PAGES.md` §2A).

---

## 2. Assets

| asset | why it matters | where it lives | who may read it |
|---|---|---|---|
| patient identity and phone numbers | the most sensitive thing here; a phone number plus a name is enough to contact, harass or target | `patients`, `appointments`, `consultations` tables | staff of that clinic, through RLS; the public doors by reference **and** phone, never by listing |
| clinical notes, diagnoses, prescriptions | health data under the DPDP Act; disclosure is a harm in itself | `consultations` | the clinic's own staff, per role |
| money: invoices, payments, day closes | the clinic's revenue, and the evidence that cash was counted | `invoices`, `payments`, `day_closes` | owner and front desk, per RLS; writes gated by step-up |
| staff accounts and roles | a role change is a privilege escalation | `staff`, `clinics`, Supabase Auth | the owner; the person themselves |
| unsynced work (the offline outbox) | it exists nowhere else; losing it loses a patient's booking | the browser: `localStorage`, encrypted on lock | that device, while unlocked |
| the audit trail | what happened, when, and by whom | `audit_events` (append-only trigger) | owner |
| the licence/plan state | decides whether the clinic may write at all | `clinics`, `apply_authority_license`, the `license-sync` and `sync-clinic-license` functions | the app, to enforce; the owner, to see |
| the deployment itself | if it can be framed or spoofed, it can influence a signed-in person's clicks | hosting origin | everyone |

Not an asset: the anon key. It is public by design, in the bundle, and confers nothing on its own.

---

## 3. Principals

| principal | authenticated by | can do | trust placed in it |
|---|---|---|---|
| **clinic owner** | Supabase Auth (password, optional TOTP factor) | everything inside their clinic, including staff and settings | high, but still subject to step-up for money and identity changes |
| **doctor** | same | consultations, prescriptions, their diary | scoped by role, checked in RLS |
| **front desk** | same | bookings, patients, payments, day close | scoped; payments require the same step-up as the owner |
| **public visitor (anon)** | nothing | 8 RPCs only: book, look up, cancel, token, busy, clinic profile, waiting board, schema version | none. Every one is rate-limited per address *and* per device key |
| **a signed-in session that has not presented its factor** | password only | the app, until the money doors | **distrusted for money**: `aal_ok()` refuses an `aal1` session that holds a factor (schema 47) |
| **edge functions** | the service role key, server-side only | write the licence state, send invites | trusted, and therefore kept off the client entirely |
| **the host** (GitHub Pages, Cloudflare Pages) | DNS | serve the document, set or omit headers | trusted to serve what is in `dist/`; not trusted to carry secrets, and it carries none |
| **Supabase** | the project | store and enforce everything | trusted with the data; not trusted to enforce app policy, which is why every rule is in the schema |
| **attacker with a stolen password** | password | whatever the password allows, until a factor is demanded | the reason 1.80.0 exists |
| **attacker with a stolen device, unlocked** | the session already on it | everything that session can do | bounded by the idle lock (10 min idle, 2 min hidden) and by nothing else |
| **attacker with a stolen device, locked** | nothing | the ciphertext, and a password prompt | the queue and the clinic snapshot are sealed under a non-extractable key; sign-out shreds it |
| **a hostile website** | — | frame the app, or link to it | refused in-document since 1.80.0; refused by the browser once the headers are served |

---

## 4. Trust boundaries

1. **Browser ↔ Supabase.** Crosses: JWTs, RLS-filtered rows, RPC calls. Enforced by: 13 tables with RLS enabled, 130
   policies granted to `authenticated`, 8 RPCs granted to `anon`, and every helper (`can_access_branch`,
   `clinic_can_write`, `clinic_role`, `has_role`) defined in the schema rather than in JavaScript. The client is treated
   as hostile: it may call any endpoint it has a grant for, in any order, with any payload. Since schema 51 a policy
   states its rule as a membership **set** the planner evaluates once per statement rather than a helper call per row
   (`clinic_id in (select m.clinic_id from public.staff m where …)`), with `public.my_clinic_ids()` and
   `public.my_branches()` — `security definer`, set-returning — standing in only where reading `public.staff`
   inline would be a policy recursion. Same predicates, and `scripts/qa/rls-plan.mjs` proves the same row sets.
2. **Password ↔ second factor.** Crosses: the `aal` claim. Enforced by `public.aal_ok()` (schema 47) on `record_payment`,
   `issue_invoice`, `void_invoice` and `save_clinic_settings`. Fails open only when `auth.mfa_factors` is unreadable, and
   that choice is written down in the function.
3. **App ↔ browser storage.** Crosses: the clinic snapshot and the unsynced queue. Enforced by AES-GCM under a
   non-extractable key in IndexedDB (`cache-crypto.mjs`, `cache-key.js`); recomputed by `tests/outbox-seal.test.mjs`.
   A sealed queue is sealed because the device locked, not because a timer expired.
4. **Document ↔ host.** Crosses: response headers — the only thing in this list that a document cannot enforce about
   itself. Enforced by `public/_headers` on a host that reads it; **not enforced on GitHub Pages**, where the in-app
   frame-buster is a mitigation rather than a guarantee (`docs/FRAMING-AND-HEADERS.md`).
5. **Client ↔ edge functions.** Crosses: the service role. Enforced by keeping it server-side; `tests/` fails if a
   service-role string appears in `src/`. The functions are small and named: `license-sync`, `send-invite`,
   `sync-clinic-license`.
6. **Public visitor ↔ the clinic's data.** Crosses: a booking reference and a phone number. Enforced by the reference
   space (an alphabet-based, unguessable code), the requirement to match *both* reference and phone, per-address hourly
   budgets (schema 47) in front of the per-device budgets, and a per-clinic cap that is the real ceiling on nuisance
   bookings.
7. **The room ↔ the screen.** Crosses: everything on screen, at the front desk, in a corridor. Enforced by the idle lock
   and the lock screen, not by anything cryptographic. This is the boundary a threat model most often forgets and a
   clinic most often feels.

---

## 5. Attack paths worth naming

| path | what stops it | evidence | residual |
|---|---|---|---|
| A visitor enumerates patients by guessing references | reference space + mandatory phone match + address budget | `tests/`, `schema.sql` §47, `audit/SECURITY-AUDIT.md` S-9 | a determined attacker with many addresses; budgets are a backstop, not a wall |
| A stolen password moves money | step-up on the four money doors; `aal_ok()` | schema 47, 343 executed checks in `scripts/qa/schema-pglite.mjs` | a clinic that never enrolled a factor gets no protection from this, by design (enrolment is a nag, not a wall) |
| A hostile page frames the app and overlays a button | in-app frame-buster (1.80.0); `X-Frame-Options: DENY` + `frame-ancestors 'none'` once served by a host that reads `_headers` | `perf/worker-framing.png` (1.90.1, local workerd: empty panel), `docs/DEPLOY-CLOUDFLARE-PAGES.md` §3 | **verified against the runtime, open until the hostname moves**; on GitHub Pages the notice is still JavaScript, so it runs after parse |
| A shared front-desk machine is left open | idle lock at 10 min, hidden-lock at 2 min, Lock now | `src/lib/idle-lock.mjs`, its tests | a machine left unlocked *and* in use exposes what is on it, which is the same as exposing the screen |
| A stolen device yields patient names | queue and snapshot sealed on lock; sign-out shreds the key | `tests/outbox-seal.test.mjs` (9) | a device stolen mid-shift and still awake; a device where WebCrypto is unavailable, now announced once per session (1.80.1, S-10) |
| Someone with an account reads another clinic's rows | RLS on all 13 tables, branch helpers, `clinic_id` on every policy | `tests/schema.test.mjs`, 130 policies | a policy written wrong; that is what the schema tests are for |
| A staff member escalates their own role | `save_staff` is owner-gated; role changes are audited | `tests/rbac.test.mjs` | the owner themselves, who is trusted by definition |
| Booking is used to flood a diary | per-clinic hourly cap, address and device budgets, one-per-day rule | `schema.sql`, 62-call sweep check | the per-clinic cap is deliberately the ceiling; flooding it is a denial of the clinic's diary, not of the database |
| The deploy is compromised or spoofed | HTTPS everywhere, HSTS, static artefact built from a tagged commit, SBOM committed | `sbom.cdx.json`, `public/_headers` | the host account, which is a credential like any other |
| A dependency turns malicious | 11 runtime dependencies, all on a reviewed list, pinned lockfile, SBOM | `scripts/security-check.mjs`, `tests/licences.test.mjs` | upstream, as always; the surface is deliberately small and the list is a gate |

---

## 6. Out of scope, and why

- **The Supabase project's own infrastructure.** Its headers, its auth service, its storage. Named, not modelled.
- **A malicious insider at the clinic.** Someone with legitimate access to a patient's record is doing their job or
  breaking the law; the app's contribution is the audit trail, not prevention.
- **Physical security of the device**, beyond the lock and the encryption at rest.
- **Denial of service against Supabase itself.** Rate limits exist to protect a clinic's diary, not to survive a
  botnet.
- **The contents of a printed prescription or a shared WhatsApp message.** Once a value leaves the app it is out of the
  model's reach; `docs/` says so where it matters.

---

## 7. Residual risks, ranked, each with an owner

| risk | severity | owner / tracked item |
|---|---|---|
| the headers depend on a deploy that has not happened yet | medium | `docs/DEPLOY-CLOUDFLARE-PAGES.md` §2A, `scripts/qa/host-headers.mjs` (17 checks, exit 1), plan T4-1 |
| the address budget keys on an address the caller cannot write, but every patient behind one NAT shares it | low | S-6 — **measured and fixed in schema 48** (`cf-connecting-ip`, then the last hop); the shared-address trade is accepted and written down in `docs/SECURITY.md` |
| a clinic that never enrols a TOTP factor is unprotected by the step-up | medium, and a product choice | `PRODUCTION-STATUS.md`; enrolment is prompted, not enforced |
| an unlocked, in-use machine exposes what is on it | low | accepted, `PRODUCTION-STATUS.md` |
| the licence/central path depends on a third party | low | `docs/` for the licence flow; the app keeps working read-only without it |

---

## 8. The one fact that would change this model

One, and it was answered on 2026-12-14 — the other is a product decision, not a fact about the system:

1. ~~**Does `x-forwarded-for` reach PostgreSQL intact through Supabase's pooler?**~~ **Answered: it arrives, and the
   caller could choose its first element.** `docs/SECURITY-TESTS.md` §1 ran the two-burst test on the live project:
   the steady header tripped the limit, the rotating one did not. Schema 48 (1.83.0) keys the address budgets on
   `cf-connecting-ip` and otherwise the last hop, which is the part of the chain a caller cannot remove. What remains
   unknown is whether the edge sets `cf-connecting-ip` at all — if it does not, the last-hop rule is what carries the
   dimension, and it is correct under either proxy behaviour.
2. **Which origin is authoritative after the Pages deploy?** A PWA is per-origin: two hosts are two installs and two
   sign-ins, both valid. `docs/DEPLOY-CLOUDFLARE-PAGES.md` §4 makes that a decision rather than a discovery.

---

## 9. Compliance boundary, stated plainly

Under India's Digital Personal Data Protection Act 2023 the **clinic is the Data Fiduciary**: it decides why patient data
is processed and answers for it. This application is a tool the clinic uses, and its job in that relationship is
narrower than "compliance": enforce that only the clinic's own staff reach its patients' data, keep a record of who did
what, encrypt what sits on a shared machine, and make deletion and export possible without a support ticket. Anything
about notice, consent, retention periods or breach reporting is the clinic's policy and its paperwork, not a property of
this codebase — and this document should not be read as claiming otherwise.
