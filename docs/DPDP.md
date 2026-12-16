# Privacy, retention and the breach runbook (SEC-12)

**Who this is for:** whoever runs a clinic on this software, and whoever supports them. It is
the paperwork half of SEC-12 — the part that cannot live in code, written down so it is not
improvised during an incident.

**What it is not:** legal advice, and not a claim that the clinic is compliant. It states what
the software does, what the clinic must decide, and where the boundary between the two is.

---

## 1. Who is who

| Role under DPDP 2023 | Who that is here |
| --- | --- |
| **Data principal** | The patient. |
| **Data fiduciary** | **The clinic.** It decides what is recorded and who may see it. |
| **Data processor** | Whoever hosts the database (Supabase), plus the operator of the Central subscription service if the licence check is on. |
| **Software** | myClinic. It provides the controls; it does not read the records. |

Every sentence a patient is given says "the clinic", because that is who they can write to.
A support engineer at the software vendor cannot grant a copy, a correction or an erasure — and
must say so rather than forwarding the request.

## 2. Notice at collection

The notice lives at **`/#/privacy`** (`src/pages/Privacy.jsx`), is reachable without an
account, and is linked from the sentence directly above the *Confirm appointment* button on the
public booking page.

It states: what is collected (including that the `reason` field is health information), the
purposes, the retention periods, who else sees the record, the rights and how to exercise them,
the position of a patient under 18, and the fact that the clinic — not the software — is the
fiduciary.

**The clinic must add to it:** its own name, address and privacy contact. That is a one-line
edit to `Privacy.jsx` per deployment, and it is the one thing in this document that a failure of
imagination cannot cover.

## 3. Consent

| What | Where it lives | Notes |
| --- | --- | --- |
| Messaging (WhatsApp) | `patients.wa_opt_in`, `wa_opt_out_at`, the send log (§11) | Withdrawal is stamped with a date, and `canMessage()` gates every messaging surface — client and database alike. |
| Consent for a patient under 18 | `patients.guardian_name`, `guardian_phone`, `guardian_relation` (schema 28) | Recorded by the desk at registration, shown on the chart. **Records consent; does not prove it** — see §4. |
| Consent to treatment / clinical records | Paper or the clinic's own form | Not modelled here, deliberately: it is the clinic's form, not the software's. |

## 4. What is *not* verified, and should be said plainly

The guardian columns record who consented. They do not prove the person is the child's
guardian, and they do not verify the phone number. "Verifiable parental consent" under DPDP §9
would need an OTP to the guardian's number, which is a product decision (it slows a paediatric
front desk to a crawl) and is **not implemented**. Until it is, the honest statement is:

> The clinic's desk staff confirm the guardian's identity in person, as they do for any other
> detail on the record, and the note of who they were is kept.

If a deployment needs verification, the shape is: `guardian_verified_at` plus an OTP through
the same messaging path already present in §11, gated the same way.

## 5. Retention schedule

The periods below are the ones the notice states. They are **clinic policy encoded in a
document**, not a cron job in this software — nothing here deletes a medical record
automatically, on purpose: an automated purge that fires a day early destroys evidence in a
medico-legal dispute, and one that fires a day late is a compliance finding. A human decides,
with the numbers written down.

| Record | Kept for | Why |
| --- | --- | --- |
| Patient record + visits, prescriptions, investigations | **≥ 3 years** from the last visit for an adult; for a minor, until **age 21** or 3 years after the last visit, whichever is longer | The National Medical Commission's expectation for maintaining medical records, and the shortest period in the state rules that apply to most clinics. Longer is allowed. |
| Invoices, payments, day close | Statutory accounting period (8 years in India, per the Companies Act / Income-tax Act as applicable) | Money records outlive the clinical ones. |
| Booking enquiries that never became a visit | **12 months** | Enough to resolve a dispute about a missed appointment, not enough to be a shadow register. |
| `audit_events` | Same as the records they describe | An audit log deleted before the record it protects is not evidence. |
| Browser cache / outbox on a clinic machine | **12 hours**, or at sign-out | Encrypted-at-rest is deferred (SEC-05b); the TTL and the forced purge are what stand in its place. |
| Support copies (screenshots, exports) | Destroyed at the end of the support case | |

**Erasure inside retention.** A patient may ask for deletion; the clinic must refuse while the
retention period still runs, and must say why. This is the one place where the software's
behaviour and a patient's request legitimately disagree, and the notice says so before it
happens. After the period ends, the record is anonymised (name, phone, address, identifiers
removed; the clinical facts kept if the clinic still needs the statistics) or deleted outright.

**Erasure is owner-only** (`patients` delete is an owner capability), and every delete is
written to `audit_events` with the seat that did it.

## 6. Rights, and how each one is actually served

| Right | How the clinic serves it today | Turnaround |
| --- | --- | --- |
| Access / a copy | Settings → Plan & data → **Patients CSV**, or the patient's own page for a single record. An owner can also export the activity log. | Same day at the desk |
| Correction | Edit the record — the front desk can correct everything except archive/restore, and that is logged | Same day |
| Withdraw messaging consent | Untick "WhatsApp" on the patient form; the withdrawal date is stamped | Same day |
| Erasure | See §5: after retention, owner-only delete | ≤ 30 days |
| Grievance | The clinic's named privacy contact; then the Data Protection Board of India | 30 days |

**There is no self-service request log.** A request arrives at the desk, in person or by phone,
and is handled there. If a clinic wants one, the shape is a `data_requests` table plus a
Settings panel; it is not built, and pretending otherwise in the notice would be worse than
omitting it.

## 7. Breach runbook

Fires when patient data may have been exposed: a stolen laptop or phone with a clinic session,
a shared login used by the wrong person, a database key leaked, a mis-sent WhatsApp broadcast, a
misconfigured share link.

**Within 1 hour — contain.** Sign the affected seat out (Settings → My account → Sign out, or
"Sign out and discard" if the machine is not in the room). Rotate the Supabase anon key if it
may have been copied, and the database password. Disable the affected staff row rather than
deleting it, so the record of who they were survives.

**Within 24 hours — assess and record.** Answer three questions in writing: *whose* data,
*what kind* (clinical notes and prescriptions are the serious ones), and *how many people*.
Open Settings → **Activity log** (owner only) and export the CSV for the window — it names every
seat that created, changed or opened a chart, which is usually the fastest way to bound a
breach. Keep that export; it is the evidence.

**Within 72 hours — notify.** DPDP §8(6) requires the Data Protection Board to be told without
delay, and the affected data principals to be told where their rights or interests are at risk.
The clinic sends both; the software vendor drafts nothing and decides nothing. A notification
says: what happened, when, which data, what has been done, and what the patient should watch for
(a breach of clinical data is not a financial fraud risk, and saying so matters).

**Afterwards.** Write down what would have caught it earlier. If the answer is "nothing", that
is a finding for this file.

## 8. Sub-processors and agreements

| Processor | What it holds | What must exist before real patients |
| --- | --- | --- |
| Supabase (database, auth, storage) | The whole record, encrypted in transit and at rest at the provider's level | A DPA signed with Supabase; the project region chosen deliberately (Mumbai for Indian clinics, if the plan allows); backups and PITR confirmed |
| The Central subscription service (now only from `supabase/functions/license-sync`) | A clinic identifier and the plan/expiry verdict — **no patient data, and since 1.60.0 no owner address, origin or device id from the browser** | A DPA with whoever operates it. The browser-side disclosure is retired: nothing about the device or the owner's address is sent from the app any more |
| Custom SMTP provider, if configured | Email addresses and the message bodies (invitations, password resets) | A DPA |
| WhatsApp, if a clinic messages patients | The clinic's own number, the patient's number, the message body | The clinic's own WhatsApp Business terms; the app only opens the link |

`docs/SECURITY.md` and `THIRD_PARTY_NOTICES.md` carry the technical side.

## 9. The transfer that is easiest to forget

**Since 1.60.0 the browser sends nothing about the owner or the device.** That section used to describe a licence
check that posted a digest of the owner's address, the page origin and a device identifier to a second Supabase
project from the client. The transfer was minimised, disclosed and pseudonymised — and it was still staff personal
data leaving the clinic on every sync, from a file anybody can download and read.

It no longer happens:

- the browser's only origin is this clinic's own Supabase project (enforced in `src/lib/csp.mjs`);
- a licence check is `request_license_refresh()` — a queued row, no payload;
- the `license-sync` Edge Function performs the check server-side and applies the answer through
  `record_authority_answer()`, with the platform's secret in Supabase Secrets rather than in a bundle;
- what crosses to the platform is a clinic/authority identifier and the plan verdict. No patient data, no patient
  identifiers, and no owner address from the browser.

The destination, retention and DPA still belong to whoever runs the platform, and the clinic should still ask —
this file says so rather than assuming the change makes the question disappear. The history of the retired path
is kept in [`CENTRAL-EMAIL-HASH.md`](CENTRAL-EMAIL-HASH.md) and [`LICENCE-LOOP.md`](LICENCE-LOOP.md).

If a deployment must avoid the transfer entirely, an offline licence file is the alternative;
it is not implemented here.

## 10. The measurement that does not leave the device

**1.92.1 measures the app's own speed on the clinic's device and transmits nothing.** This section exists because
Phase 8 of `IMPLEMENTATION-PLAN-1.89-1.92.md` was, correctly, blocked on a privacy decision rather than an engineering
one, and the answer recorded there is *local-only* — so the code, the notice and this file have to agree about it.

| | |
| --- | --- |
| what is measured | one row per page load: LCP, INP and CLS (the three Core Web Vitals), rounded — milliseconds to the integer, CLS to three decimals |
| what else is in the row | `v` (shape version), `day` (YYYY-MM-DD, never a time), `route` (a *declared route pattern* such as `/app/patients/:id`, never a path with an id in it), `app` (the version), `device` (`phone` or `desktop`) |
| what is **not** in the row | any patient, patient id, phone number, email, clinic id, user id, session id, device id, user-agent string, referrer, IP address or full timestamp. The record's key set is closed by `src/lib/vitals.mjs` (`ALLOWED_KEYS`), and `tests/privacy.test.mjs` asserts that shape |
| where it goes | nowhere. There is no network call in that module and no function to add one; the test scans its source for `fetch`, `sendBeacon`, `XMLHttpRequest`, beacons and third-party RPC endpoints. Nothing leaves the browser unless a person presses *Copy measurements* in Settings → About |
| retention | the last **120 page loads**, at most **14 days**, pruned on write; *Clear* beside the button forgets them |
| why keep it at all | because "the app is slow" is the one report a clinic cannot check and the audit could not measure from one machine. The p75 is shown in About, and `docs/PERFORMANCE.md` states the threshold that turns a number into work |

**If a sink is ever added**, the rule is already decided and is not negotiable by a later implementation: opt-in per
clinic, off in the shipped build, a first-party table with its own retention window, and the egress in a module of its
own so that "what leaves the device" stays one greppable file. Until then, the honest answer to "what do you collect
about me?" is: nothing that leaves the browser, and three numbers about this device that stay in it.

