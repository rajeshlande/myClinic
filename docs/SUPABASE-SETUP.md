# Supabase go-live checklist

> **Feature-branch safety notice:** schemas 23–27 have been executed end-to-end on a real
> PostgreSQL 19 engine (PGlite/WASM) — the whole file, twice, from a blank database — and
> schemas 25–28 have had their row-level security exercised by signing in as each seat,
> but not yet on a Supabase project, and their row-level-security policy tests have not
> been run against a live project's `auth` schema. §26’s audit triggers write as the table
> owner, which is also untested against Supabase’s own roles, and §27 reads `auth.users`
> from a `security definer` function — the same shape Supabase uses, not the same project. Do not apply this branch to a real
> clinic or deploy it as a safety control; see DURABILITY-REMEDIATION-STATUS.md.

myClinic runs in **demo mode** until two public values are present at build time.
This page is the shortest path from an empty Supabase project to a live clinic,
and it ends with a self-test you can run in the browser.

Target deployment for this repository:

| Item | Value |
| --- | --- |
| Pages URL | `https://rajeshlande.github.io/myClinic/` |
| Login redirect | `https://rajeshlande.github.io/myClinic/#/login` |
| Reset redirect | `https://rajeshlande.github.io/myClinic/#/reset-password` |
| Schema version required | **v28** (`supabase/schema.sql`) |
| App version | 1.44.1 |

---

## 1. Create the project

1. <https://supabase.com/dashboard> → **New project**. Pick the region closest to the clinic (Mumbai / `ap-south-1` for India).
2. Save the database password somewhere safe — the app never needs it.
3. Wait for provisioning; a **paused** project answers every request with a network error and will fail the self-test.

## 2. Copy the two public values

**Project settings → API**:

| Supabase field | Environment variable | Notes |
| --- | --- | --- |
| Project URL | `VITE_SUPABASE_URL` | `https://<ref>.supabase.co` — HTTPS only |
| Publishable key (`sb_publishable_…`) or anon key | `VITE_SUPABASE_ANON_KEY` | Public by design; RLS is what protects data |

> Never put the **service_role** / `sb_secret_…` key in a `VITE_` variable. Vite inlines
> every `VITE_*` value into the JavaScript bundle, so a secret key would be handed to
> every visitor. The app refuses to boot in live mode if the key looks like a secret.

Local development:

```bash
cp .env.example .env.local     # then paste both values
npm run dev                    # http://localhost:5173/#/setup
```

`.env.local` is git-ignored.

## 3. Apply the schema

Open **SQL Editor**, paste all of `supabase/schema.sql`, and run it.

**That is the whole database step.** The file is the single source of truth for every
version — there are no per-release scripts to apply in order, and nothing to look up
when a clinic's database "needs updating": re-run the same file.

It is written to be safe from any starting point:

| Starting point | What happens |
| --- | --- |
| Empty project | every table, policy, trigger and function is created; version set to 22 |
| Already at the current version | no-op — guarded blocks see the version and skip |
| An older database (v1 … v21) | the missing migrations apply in place, straight to v22; clinical and billing rows are never touched |
| Interrupted half-way | the whole file is one transaction — either it fully applies or nothing changes |

Nothing in the file drops a table or deletes a row. Re-running it can never be destructive.

The version story lives inside the file itself:

```sql
select public.app_schema_version();   -- installed schema version
select * from public.app_migrations(); -- one row per migration: version, name, applied_at
select * from public.schema_migrations; -- the raw ledger the guards consult
```

For this branch, the expected installed version is `22`, with a migration ledger through version 22. This expectation has not been validated against a scratch database.

### What each migration added

| Version | Section | Contents |
| --- | --- | --- |
| 1 | §1 | `clinics`, `staff`, `profiles`, `patients`, `appointments`, `consultations`, `invoices`, RLS policies, `create_clinic()`, `issue_token()` |
| 2 | §2 | role helpers, invitation flow, offline/replay support columns |
| 3 | §3 | `clinic_subscriptions`, `plan_seat_limit()`, `plan_price_paise()`, `license_state()`, `change_plan()`, `renew_subscription()`, `start_trial()`, `set_license_status()`, `seat_guard`, `subscription_write_guard` |
| 4 | §4 | `logo_square_url`, `logo_wide_url`, `logo_on_documents` with size/format guards |
| 5 | §5 | UPI collection: `upi_id`, `upi_payee_name`, `upi_qr_on_invoices`, plan gate |
| 6 | §6 | prescription numbering (`rx_number`, `rx_version`, `rx_safety`), per-clinic unique |
| 7 | §7 | `day_closes` (frozen day snapshot, cash reconciliation) and `reminders` (append-only send log) |
| 8 | §8 | public booking: `clinics.booking_*`, `appointments.booking_ref` / `cancelled_at`, live-slot partial unique index, five `anon`-granted RPCs |
| 9 | §9 | clinic slug: `clinics.slug` (unique), backfill for existing clinics, owner-editable `set_clinic_slug()` |
| 10 | §10 | role split: notes readable by owner + doctor, money writable by owner + front desk — the split the Team page prints |
| 11 | §11 | WhatsApp consent (`patients.wa_opt_in`, `wa_opt_out_at`) and a message log that accepts token, invoice and prescription rows |
| 12 | §12 | sessions and days off (`clinics.sessions`, `staff.sessions`, `closed_weekdays`, `closed_dates`), 3–45 day follow-up window |
| 13 | §13 | a profile row for every existing account — the missing row that made the account screen unsaveable |
| 14 | §14 | drug directory: `medicines`, trigram indexes, `search_medicine_brands()` for signed-in seats, starter rows |
| 15 | §15 | drug search at 240,000 rows: index-usable candidates, GIN trigrams, `drug_edit_distance()` for typo ties |
| 16 | §16 | `consultations.investigations` — the tests advised at the visit, printed on the slip |
| 17 | §17 | audit fixes: the booking reference belongs to the device that made it, one door to a paid state with a collection log, membership checks on the counter helpers, same-clinic patient on every clinical write |
| 18 | §18 | licence authority: `authority_*` columns, `apply_authority_license()` (`service_role` only), renewal/plan/trial refused once bound, the `authority` block in `license_state()` |
| 19 | §19 | set-up collects: `create_clinic()` writes hours, days off, sessions, GSTIN, the follow-up window and the doctor's registration number, each range-checked and defaulted when absent |
| 20 | §20 | branches: child `branches` table, `staff_branches` assignments, `branch_id` on visits/invoices, a default **Main branch** for every clinic, owner-only `create_branch()` / `set_staff_branches()` / `set_active_branch()` RPCs, and branch-scoped RLS |
| 21 | §21 | branch views: `profiles.branch_scope`, `day_closes.branch_id` and `invites.branch_id`, one day sheet per branch per day, `set_branch_scope()`, a five-argument `invite_staff()`, branch-aware `accept_invite()` and branch-scoped day-close RLS |
| 22 | §22 | reminder role privacy: restrict balance and invoice reminder bodies to owner/front desk |
| 23 | §23 | the booking reference is a credential: `appointments (booking_ref)` is unique **across every clinic** instead of per clinic, references are `PREFIX-XXXXXXXX` (eight characters from `gen_random_bytes`, four-letter clinic prefix), `public_booking_lookup` and `public_cancel_booking` take a second argument (`p_last4`, the last four digits of the booking phone) and the one-argument versions are dropped |
| 24 | §24 | the anon surface has a speed limit: `anon_rate_counters` (a bounded 4096-slot ring per bucket, no pruning, no deletes), `anon_caller_ip()` reading the platform's `x-forwarded-for` and `anon_rate_hit()`, checked inside `public_book`, `public_booking_lookup` and `public_cancel_booking`; the last two gain a `p_client` argument and the two-argument versions are dropped |
| 25 | §25 | archiving is not a front-desk decision: a `patients_guard` trigger makes `archived` (and an insert that arrives already archived) owner/doctor only, and a patient cannot be moved between clinics |
| 26 | §26 | every record now says who wrote it (`created_by`/`updated_by`, set by a trigger, not by the client) and every create/change/delete plus every chart open lands in the append-only `audit_events` table; only the clinic owner can read it, through `audit_trail()` |
| 27 | §27 | an invitation can only be claimed by an address that has been **confirmed**: `accept_invite()` checks `auth.users.email_confirmed_at`, so the guarantee no longer depends on the dashboard's *Confirm email* switch |
| 28 | §28 | `app_meta` and `schema_migrations` are no longer readable by any seat — the app reads the version through `app_schema_version()`, which is now a definer function; `patients` gains `guardian_name` / `guardian_phone` / `guardian_relation` for consent on behalf of a minor |
| 29 | §29 | `patients` is written only by `upsert_patient()`: `clinic_counters` allocates the code under a row lock, `write_requests` makes a retry idempotent, and the direct insert/update/delete grants **and** policies on `patients` are revoked so no build — old or new — can bypass the safety stop |
| 30 | §30 | A token number is allocated by the database, not the browser: `issue_token_confirmed()` takes it from `clinic_counters` under a row lock, one token per patient per day is enforced there, the licence gate now covers token issuance, and `appointments.insert` is revoked from signed-in callers |
| 31 | §31 | An appointment is booked or rescheduled by `book_appointment()`: the patient and doctor are re-authorised against the clinic, the doctor's day is locked, an overlap with another **booked** appointment is refused (`23P01`), walk-in tokens are exempt because a queue is not a calendar, and the call is idempotent on its request id |
| 32 | §32 | A visit is saved by `save_consultation()`: the chart entry, the prescription number, the appointment status and — when the desk bills it — the draft invoice are committed in one transaction, both numbers come from `clinic_counters` under a row lock, an edit keeps the number and bumps `rx_version`, a follow-up is stored only when dated, and a payload field the function does not know is **refused rather than dropped** |
| 33 | §33 | A payment is a row in `invoice_payments`, appended only by `record_payment()` under the invoice's row lock — `invoices.paid_paise` is the ledger's cached total, part payments are normal, and a reversal is an owner-only row with a reason that undoes one payment exactly once. The ledger has no write grant at all, and `invoices.insert` is revoked from every seat |
| 34 | §34 | A day close is computed by `close_day()` from the invoice and payment ledger under a per-(clinic, branch, day) advisory lock — the desk sends only the cash it counted; one drawer per branch; money taken after a close is marked `post_close` instead of changing a signed figure; a variance needs a note; `day_closes` writes are revoked from every seat |
| 35 | §35 | A bill is voided by `void_invoice()` — owner only, with a reason, and refused while any payment still stands (each must be reversed with its own reason first); the bill keeps its number, its lines and its ledger rows forever, and a void that lands after its day was closed is marked `post_close` instead of changing the signed sheet; `invoices` can no longer be inserted, edited or deleted by any seat |
| 36 | §36 | A bill can be written by hand: `save_invoice()` prices the lines, the tax and the bill discount exactly as `computeInvoice()` does, refuses a payload that states a number or a total, and saves it either as a **draft** (`DRAFT/<id>`, not billed, no money can be taken) or **issued** (number from `clinic_counters`, same series as a visit bill); `issue_invoice()` turns a draft into a bill under the row lock; `close_day()` stops counting drafts and `record_payment()` refuses one. Editing an issued bill is still refused |
| 37 | §37 | The owner can correct a bill that has already been issued: `save_invoice()` re-prices the lines by the same arithmetic, re-derives `paid_paise` from the ledger (`greatest(invoices.paid_paise, invoice_paid_total)`), recomputes the status from it, refuses a total below what has been taken, and stamps a correction made after the drawer was closed with `post_close` instead of changing a signed sheet. An issued bill keeps its day |
| 38 | §38 | `save_clinic_settings()` is the one path to the clinic row: owner only, `expected_updated_at` honoured, every value checked before casting (fees, hours, days off, GSTIN, tax rate, UPI, logo size), the invoice prefix frozen once a bill exists, the booking address still written by `set_clinic_slug()` in the same transaction, and `insert/update/delete` on `public.clinics` revoked from every seat |
| 39 | §39 | `save_staff()` is the one path to the roster: the owner adds, edits, deactivates and assigns branches; a member may change only their own six profile fields; `role owner` is refused; a doctor's hours must sit inside the clinic's `sessions_cover()`; the seat limit is refused in words with `seat_guard()` underneath; branches go through `set_staff_branches()` in the same transaction; `insert/update/delete` on `public.staff` revoked. Branch creation and assignment are live again too |
| 40 | §40 | `invite_staff()` and `revoke_invite()` are the only writers of `public.invites`: owner only, the invitation holds a plan seat while it is pending, one pending invitation per address, the branch is chosen or defaulted by `ensure_default_branch()`, the token and the 14-day expiry are the database's, withdrawing marks `revoked_at` instead of deleting the row, `accept_invite()` ignores a withdrawn invitation, and `insert/update/delete` on `public.invites` is revoked from every seat. The legacy `invite_staff(uuid,text,text,text[,uuid])` overloads are dropped |
| 41 | §41 | No browser writes a licence: `insert/update/delete` on `clinic_subscriptions` revoked from `anon` and `authenticated`, the owner write policy dropped, the read policy kept. A `BEFORE UPDATE` trigger allows three writers — `authority` (downward only, its own bookkeeping columns, monotonic capability token so a replayed answer cannot outrank a live one), `clinic` (a signed-in owner through an RPC, refused when bound) and `admin` (the SQL editor or a service-role script, recorded in `license_events`). `apply_keyless_grant()` is the only upward door: `service_role` only, one single-use receipt in `authority_grants`. `request_license_refresh()` queues a check for the Edge Function, one a minute. `license_state()` gains `sync_requested_at` and keeps its `authority` block; `apply_authority_license()`, `clinic_can_write()` and `plan_seat_limit()` are unchanged |
| 42 | §42 | The queue is server-confirmed: `set_appointment_status()` moves one token (arrived, called in, completed, no-show) with the row locked `for update`, the same per-doctor/day advisory lock `book_appointment()` takes, a state machine that decides what may follow what (`completed`/`cancelled` final, a no-show reinstatable), `p_expected` so a stale board is refused rather than overwriting, idempotent when the state is unchanged, and the room limit read from `queue_room_limit()` (2) instead of trusted from the browser. The clinic licence is still enforced, and the `[Arrived late HH:MM]` marker is written where `token-policy.mjs` reads it |
| 43 | §43 | An invitation arrives: `invites` gains `sent_at`, `send_count`, `last_send_error`, written only by `record_invite_delivery()` — `service_role` only, refused for an accepted or expired invitation, capped at five attempts and one a minute. The `send-invite` Edge Function posts the mail through Supabase Auth, which needs a **custom SMTP server** (Authentication → Emails → SMTP Settings) and the `MYCLINIC_SITE_URL` secret; the browser never sees a mail credential |
| 44 | §44 | An attempt is not a send: `invites` gains `attempt_count` and `last_attempt_at`, and `send_count` now counts **confirmed deliveries only** — so five refusals from a mail server that was never configured can no longer spend the five-send ceiling and lock an invitation nobody received. A refused attempt still records `last_send_error`, and the one-a-minute pause now reads `last_attempt_at`, so a refusing server is paced too. Rows from schema 43 are backfilled to the only values that cannot overstate a delivery: 1 where `sent_at` was set, 0 where it never was |
| 45 | §45 | The queue number, asked for online: `public_booking_token(p_ref, p_last4, p_client)` returns the patient's own place in **today's** queue — the same `max(token_no) + 1` series the desk issues, under the same per-doctor/day advisory lock — gated by the reference *and* the phone's last four digits exactly as lookup is, rate-limited the same way, and idempotent (a second press returns the number the first one took). It refuses with `not_today` for any other day, `cancelled` for a cancelled booking and `read_only` when `clinic_can_write()` is false, and discloses nothing about anybody else. Deliberately **not** folded into `public_book()`, which would then hand out a number for a day that has not started |
| 46 | §46 | The waiting room without the names: `public_waiting_board(p_slug)` publishes today's queue as **numbers only** — per doctor the token in the room, the tokens checked in and waiting, how many have not arrived and how many are done, plus totals — to `anon` with no session at all, so a clinic can put it on a lounge television at `/board/<slug>`. It names no patient, phone, reference or reason anywhere in the payload, answers `found: false` for an unknown slug **or a clinic whose public booking is switched off**, keeps answering on a read-only licence (licence governs writes, not truth) and is rate-limited per clinic and per caller. The same block adds `appointments_one_per_day`: a trigger that refuses a second **live** appointment for one patient on one day with errcode 53400 and names the token already held — on new writes and patient/day edits only, never on a status change, so cancelling the wrong booking then booking the right one works, and with an operator-only escape (`myclinic.repeat_visit = 'on'` **and** no signed-in caller) for a genuine second visit |
| 47 | §47 | The boundary asks for the factor: `aal_ok()` reads the `aal` claim out of the request's JWT and refuses **only** when the account has a verified factor and this session has not presented it (`aal1`) — a clinic that never enrolled is not locked out of its own money, because enrolment is a nag rather than a wall. `record_payment`, `issue_invoice`, `void_invoice` and `save_clinic_settings` each move their body behind a `*_impl` door whose wrapper answers `mfa:stepup` with **42501**, which is the server half of the step-up the screens have enforced since 1.72.0. The same block closes a hole the schema-24 limits had: every public per-caller budget was keyed on `p_client`, a value the caller types, so rotating it reset the budget; `public_book`, `public_booking_lookup`, `public_cancel_booking` and `public_booking_token` now spend a second budget keyed on `anon_caller_ip()` before they reach the device budget |
| 48 | §48 | The caller dimension is a hop, not a claim: `anon_caller_ip()` stops reading the first element of `x-forwarded-for` — a string the caller writes, which `docs/SECURITY-TESTS.md` §1 showed plainly by rotating it past a limit — and reads `cf-connecting-ip`, which the edge replaces on the way in, falling back to the **last** non-empty element of `x-forwarded-for`, the hop a proxy appends and a caller cannot remove. Same signature, same six callers: the per-address budgets from §47 and the per-caller budgets from §24 all inherit the fix without a wrapper being redefined, so a project at 47 is brought to 48 by this block alone |
| 49 | §49 | The waiting room, for the patient in it: `appointments.called_at` and `completed_at` are stamped by `appointments_stamp_times` — a `before update of status` trigger, so one copy of the rule rather than a second copy of §42 — and are recorded although nothing reads them yet, because a pace cannot be back-filled. `queue_position(clinic, doctor, day, token)` decides `serving`, `ahead` and `next` **once**, for all three doors: `ahead` counts tokens that are **checked in** and numbered below yours (a `booked` token has not arrived and is not a person in the queue), and `next` is the two lowest of those. Two doors are added to `anon`: `public_queue_claim(p_slug, p_phone, p_name)` — today, one clinic, places only, five attempts an hour per hashed phone and twenty per address, one identical `{found: false}` for a wrong name, an unknown phone, an unnumbered booking, another day, a cancelled booking or an unknown clinic, and a payload of exactly `found, token_no, status, serving, ahead, next` — no doctor, no time, no name, no reference; and `public_queue_by_code(p_code)`, keyed on the `booking_ref` the front desk already shares (28^8 wide, globally unique, so no slug is needed and the eight characters work without the clinic prefix), which may name the doctor and the time because it is the patient's own booking. Neither takes `p_client`, for the reason §47 and §48 established. `public_booking_token` gains the same three numbers, and a read-only clinic still answers the claim: the licence governs writes, not truth |
| 50 | §50 | The ping, server side. `push_subscriptions` holds one device endpoint (`endpoint` primary key, `p256dh`, `auth`, user agent) against one `appointment_id`, with `expires_on` set to the booking day and an `active` flag — retired, never deleted, because this schema issues no `DELETE`. RLS is on with **no policies at all**, and both tables are revoked from `anon` and `authenticated`: the only caller is the `waiting-push` Edge Function with the service key. `push_outbox` is the intent — written by `appointment_queue_ping()`, an `after update of status` trigger on `appointments` that fires when a token goes `in-consult`, `unique (appointment_id, kind, day)` so one call pings once however many times the button is pressed. `push_subscribe(code, endpoint, p256dh, auth, ua)` binds an endpoint to a token only with the `booking_ref` the patient already holds (or its eight characters) and refuses a booking that is not today's, has no number, or is cancelled; `push_unsubscribe(code, endpoint)` retires it. `push_drain(clinic, limit)` claims pending rows `for update skip locked`, retires expired subscriptions inline, and returns a payload of **a token number and a slug** — no name, no phone, no reason. `push_mark_sent(outbox, dead[], error)` records the send and retires endpoints the push service reported as gone. No cron: pending work only exists while staff are in the app, which is when it can be drained |
| 51 | §51 | The same rules, asked of a set. Every policy that called `has_role()`, `is_clinic_staff()` or `is_clinic_owner()` **with a column** — which PostgreSQL evaluates once per row — now asks the same question as an uncorrelated membership subquery, `clinic_id in (select m.clinic_id from public.staff m where m.user_id = (select auth.uid()) and m.active and m.role = any (array[…]))`, which the planner builds once per statement and probes per row: a hashed `SubPlan`, visible in `EXPLAIN` and asserted by `scripts/qa/rls-plan.mjs`. The branch guard the twelve branch-aware policies carried, `can_access_branch(clinic_id, branch_id)`, became `public.my_branches()` — the same answer as a set of (clinic, branch) pairs — for the same reason. Two new `security definer` set-returning functions, `my_clinic_ids()` and `my_branches()`, exist because a policy on `public.staff` that reads `public.staff` is an infinite policy recursion. **Nothing decides anything differently**: the harness records the visible id set per table per seat on both sides of the migration and refuses to report a win unless they are identical — 4 seats × 9 tables — and `schema-pglite.mjs` asserts the doctor's asymmetry by name (appointments yes, invoices zero, the other clinic's rows none). The three role helpers stay: the `security definer` RPC bodies still authorise writes through them. Authorisation on appointments, measured: 61.9 ms → 0.7 ms per 1,000 rows |

Confirm the licensing and branding objects exist:

```sql
select public.license_state('<your-clinic-uuid>'::uuid);  -- status, plan, seats, can_write
select logo_square_url, logo_wide_url from public.clinics limit 1;
```

Both logo columns only accept `data:image/…` URLs and are capped at 700 KB / 900 KB, so a
clinic row (and the offline snapshot that carries it) stays small. Logos are uploaded in
**Settings → Logos & branding**, resized in the browser before they are saved.

Check the public booking surface once, from outside the clinic (schema 8):

```sql
set role anon;
select public.public_clinic_profile('<your-clinic-slug>');   -- name, address, doctors
select count(*) from public.patients;                        -- permission denied
reset role;
```

The first statement answering and the second refusing is the whole design: a patient's
browser can call five named functions, and read no table at all. Turn the page off per
clinic in **Settings → Clinic → Public booking**.

## 4. Configure authentication

**Authentication → URL configuration**:

- **Site URL**: `https://rajeshlande.github.io/myClinic/`
- **Redirect URLs** (add all four):
  - `https://rajeshlande.github.io/myClinic/#/login`
  - `https://rajeshlande.github.io/myClinic/#/reset-password`
  - `https://rajeshlande.github.io/myClinic/#/join`   (where an emailed staff invitation lands)
  - `http://localhost:5173/#/login`
  - `http://localhost:5173/#/reset-password`

**Authentication → Providers → Email**: keep *Confirm email* on. The client uses the
PKCE flow, which requires the redirect allow-list above. Since schema 27 an invitation
cannot be claimed by an unconfirmed address even if that switch is off — but leaving it on
is still what makes the *sign-up* itself verified, and an invitee with no mail cannot
confirm.

## Invitations without a mail server

**This is the default, and it needs nothing deployed.** One dashboard setting matters, and it is the only one:

> **Authentication → Providers → Email → switch _Confirm email_ off.**

With it on, creating an account returns no session and the person must click a confirmation mail — and a project
with no custom SMTP can only mail members of your own Supabase organisation, at two an hour. So the invitation
would end at *"we sent you a link"* and the link would never arrive. With it off, signing up signs you in, the
address counts as confirmed, and `accept_invite()` grants the seat on the way in.

What that costs: **"Forgot password" also sends mail**, so a staff member who forgets their password cannot reset
it until SMTP is configured. That is a reason to add SMTP later; it is not a reason to deploy anything.

An invitation is created by the database — `invite_staff()` decides the seat limit, the token, the branch and the
14-day expiry — and then the link is handed over:

1. **Team → Invite staff** → the work email, the role, the branch → **Create invitation**.
2. The modal that follows shows the message in full, with **Copy link** and **WhatsApp**.
   - **Copy link** puts `Join <clinic> on myClinic as a doctor: https://…/#/join?invite=<token>` on the clipboard.
   - **WhatsApp** opens `wa.me` with that message filled in; you pick the chat and press send there.
3. The person opens the link on their phone, sets their own password, and lands in the clinic with the role you
   chose. You never see or send a password.

The invitation row then says `Not emailed — link only`, which is a fact, not a failure. It holds its seat while it
waits, it can be withdrawn until it is accepted, and it stops working after 14 days.

The same two controls are on every pending invitation's row (`Link`, `WhatsApp`, and a **⋯** menu with *Copy
invite link*, *Send by email*, *Withdraw invitation*), so a link can be re-sent without creating a second seat.

**Why there is no "email" button that just works:** sending mail needs a credential, a credential must never be in
the browser, so email is an Edge Function on the project — optional, and skipped by everything above. If it is not
deployed, pressing *Send by email* answers *"the send-invite function is not deployed… copy the link and send it
yourself — nothing was lost"*, and no invitation is harmed.

### Optional: email invitations from the project (schema 43)

Only needed if you would rather the project post the mail. Two things must be in place first, and neither can be
done from the app.

**1. A custom SMTP server.** Supabase's built-in sender delivers **only to members of your Supabase organisation**,
at **2 messages an hour**, with no SLA, so every staff address is refused with `email address not authorized`
until this is set. A Gmail app password is enough — no domain and no new vendor:

1. Google account → Security → 2-Step Verification → **App passwords** → create one for *Mail*.
2. Supabase → **Authentication → Emails → SMTP Settings** → enable custom SMTP:
   - Host `smtp.gmail.com`, port `587`, user the full Gmail address, password the 16-character app password.
   - Sender email: the same Gmail address. Sender name: the clinic's name.
3. **Authentication → Rate Limits**: raise *Emails sent* above your busiest hour (30/hour is the new default).
4. Optional: **Authentication → Emails → Invite user** — edit the template. `{{ .Data.clinic_name }}` and
   `{{ .Data.invite_link }}` are filled in by the function, so the mail can name the clinic and link straight in.

With a domain of your own, use that provider instead (Resend, ZeptoMail, SES, Postmark — anything that speaks
SMTP) and a sender on the verified domain; deliverability is better and the mail is not sent from a personal Gmail.

**2. The `send-invite` function, deployed, with its one secret.**

There are two ways to deploy it, and they are the same file — do not keep a second copy:

- **Dashboard, no CLI and no Deno:** Supabase → **Edge Functions** → *Deploy a new function* → name it
  `send-invite` → paste the whole of `supabase/functions/send-invite/index.ts` into the editor → switch
  **Verify JWT** *off* → **Deploy**. Secrets are project-wide, so `MYCLINIC_SITE_URL` (already set) is there
  without pasting it. Why JWT off: the function authenticates the caller itself with the caller's own token and
  refuses with its own sentence; the gateway's "Missing authorization header" never reaches the app.
- **CLI:**

  ```bash
  npm run deploy:function -- nosqdnmnztsikfygyiqa send-invite
  npx --yes supabase@3 secrets set MYCLINIC_SITE_URL=https://rajeshlande.github.io/myClinic --remote=nosqdnmnztsikfygyiqa
  ```

Update the secret if the site moves. `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are injected by the platform;
nothing is pasted into a build, and the app bundle contains no mail credential (`tests/invite-mail.test.mjs`
asserts that `src/` never references a service key or an admin API).

With both in place, *Send by email* on an invitation's row posts the mail, and the row then says `Sent 4:10 pm` —
or names the reason the last attempt failed — capped at five *deliveries* and one *attempt* a minute (schema 44), so a
mail server that refuses cannot spend the ceiling an invitation nobody received. **Deploying this function is
not required for invitations to work**, and nothing in the app depends on it.

### Optional: the wait-room ping from the project (schema 50)

The waiting room shows a patient their token and how many are ahead of them by asking the database every few
seconds. That is enough on its own — the card is complete without this. What a **notification** adds is the case
the poll cannot cover: the phone is in a pocket, the screen is off, and the number is called. That needs a push
service, which needs a signing key, and a signing key in a browser is a signing key given away. So it lives in a
function's environment, and this section is how it gets there.

**1. Generate the key pair once.**

```bash
npx --yes web-push generate-vapid-keys
```

Two values come out: a **public** key (88 characters, base64url) and a **private** key. Keep the private one.

**2. Set three secrets on the project.**

```bash
npx --yes supabase@3 secrets set \
  VAPID_PUBLIC=<the public key> \
  VAPID_PRIVATE=<the private key> \
  VAPID_SUBJECT=mailto:you@example.com \
  --remote=<your-project-ref>
```

`VAPID_SUBJECT` is a contact the push services can write to if a clinic's sending misbehaves; a `mailto:` is
enough, and they require one. Secrets are project-wide, so `send-invite`'s `MYCLINIC_SITE_URL` is beside them.

**3. Deploy the `waiting-push` function.**

- **Dashboard, no CLI and no Deno:** Supabase → **Edge Functions** → *Deploy a new function* → name it
  `waiting-push` → paste the whole of `supabase/functions/waiting-push/index.ts` into the editor → switch
  **Verify JWT** *off* → **Deploy**. JWT *off* because three of its four actions serve patients who have no
  account; the function checks the fourth (`send`) against the caller's own session and an active staff seat, and
  refuses with its own sentence.
- **CLI:**

  ```bash
  npm run deploy:function -- <your-project-ref> waiting-push
  ```

**Rotating the pair unsubscribes every device.** A subscription is bound to the public key it was made with, so a
new pair is followed by patients tapping *Notify me* again. The next call to a token finds no live subscriptions
and sends nothing — which is why the key is fetched from the function at subscribe time rather than baked into a
release.

**What a notification says.** A token number, a clinic slug, and *"Please go to the counter."* No name, no phone
number, no doctor, no reason for the visit — a lock screen is readable by whoever is nearest to it, so it may say
a number and nothing else. `tests/waiting-push.test.mjs` holds that, and holds the drain's payload to exactly
`kind`, `token` and `slug`.

**On an iPhone** notifications work in Safari 16.4 and later, and only once the tab has been added to the Home
Screen — *Share → Add to Home Screen*, then open the app from that icon. A patient in an ordinary Safari tab gets
no prompt at all, because Safari will not make one; the card says *"Keep this tab open — we'll show your token and
call it here"* instead of promising a notification it cannot deliver. Android Chrome and desktop browsers need
nothing.

**Nothing depends on this.** With no keys, no function or no permission, the waiting room polls exactly as it did
before, the *Notify me* button is absent, and no error is shown to a patient. `send` is a fire-and-forget call from
the desk after a token is called: if it fails, the outbox row stays pending and the next staff action drains it.

### Two-step verification (required for an owner)

An owner seat can read and export every record in the clinic, so a password alone is not
enough. The client ships TOTP enrolment (Settings → My account → **Two-step verification**)
and a gate in the app shell: once a factor is verified, every sign-in asks for a six-digit
code before a single record is readable.

To turn it on for a project:

1. **Authentication → Providers → Multi-factor**: enable **TOTP**. Leave *Require MFA for
   …* off; the app decides who needs it, and a doctor's clinical work is not interrupted.
2. Sign in as the owner, go to **Settings → My account → Two-step verification**, choose
   *Add an authenticator app*, scan or type the key, then prove it with the current code.
3. Tell every owner to do the same before the clinic's first real patient. Until they do,
   the card carries a warning — the app does not silently pretend the account is protected.
4. **Losing a phone** is a support call: an owner who still has access can remove the factor
   from their own account; a clinic whose only owner has lost both the phone and the
   password needs Supabase support, so keep two owners on a paid plan.

## 5. Add the GitHub repository secrets

**Settings → Secrets and variables → Actions → New repository secret**:

| Secret | Value |
| --- | --- |
| `VITE_SUPABASE_URL` | `https://<ref>.supabase.co` |
| `VITE_SUPABASE_ANON_KEY` | the publishable / anon key |

The Pages workflow inlines them at build time; they are never committed.
Without them the site still deploys — in demo mode, which is fine for a preview.

Leave the `VITE_BASE` **variable** unset: the build uses relative asset URLs and
works from `/myClinic/` as-is. Set it to `/myClinic/` only if you deliberately want
absolute paths.

## 5b. What the build reports about itself

The Pages workflow prints, in the Actions log:

- `node -v` / `npm -v` — must read **v26.13.0** and **12.2.1**
- `::notice::Supabase keys present` **or** `::warning::… the site will deploy in demo mode`
- `::error::` and a failed job if a placeholder URL (`YOUR-PROJECT`, `abc.supabase.co`) was
  baked into the bundle
- the resolved `VITE_BASE` (empty = relative assets, correct for `/myClinic/`)

## 6. Deploy

**Settings → Pages → Build and deployment → Source: GitHub Actions**, then push to
`main` (or run the workflow manually). The workflow prints a notice saying whether the
Supabase keys reached the build — read it before sharing the URL.

### Deploying somewhere else (Cloudflare, Netlify, Vercel, S3, a VPS)

The app is a static, hash-routed SPA: `vite build` emits `dist/`, every route is
`/#/…`, asset URLs are relative, and `VITE_*` is inlined at build time. Any HTTPS
static host works; there is no server code and no SPA rewrite to configure.

**Cloudflare Workers Builds** needs the repository's `wrangler.jsonc`, which declares
`assets.directory: "./dist"` and no `main`. Without it `wrangler deploy` cannot tell
what it is deploying, tries to detect the framework by bundling `vite.config.js` with
esbuild, and fails with `Error parsing file: …/vite.config.js` — a build fault that
reads like a syntax error. `public/_headers` travels with the build so `index.html`
and `sw.js` are served `no-cache` and `/assets/*` as `immutable` on every host.

**Allow for one thing before you switch hosts:** `p_origin` is
`window.location.origin`, and it is half of the licence match. A new host is a new
origin, so add a Central subscription row for it (keeping the old one alive through
the overlap) and add it to **Authentication → URL Configuration** (Site URL and
Redirect URLs), or signup-confirmation and password-reset links bounce to the old
host. A refusal deletes the sealed lease immediately; only a genuine transport
failure gets the grace window.

## 7. Verify from inside the app

Visit `https://rajeshlande.github.io/myClinic/#/setup` and press **Run test** in the
*Connection self-test* card. Six checks run:

| Check | Passes when |
| --- | --- |
| Project URL is set | `VITE_SUPABASE_URL` is non-empty |
| Publishable key is set | a key is present **and** it is not a service-role/secret key |
| Project URL is HTTPS | the URL starts with `https://` |
| Base path matches deployment | assets are relative (`./`) or the base equals the Pages sub-path |
| REST API reachable with this key | `GET /rest/v1/` with the key returns 2xx (not 401/403) |
| Database schema version | `app_schema_version()` equals the version this build needs (22) |

All green means: sign-up, sign-in, tenant isolation and cloud sync are wired.
Any red check names the exact thing to fix — no key material is ever displayed.

## 8. Security gates before real patient data

```bash
npm run test:security    # operator instructions for the RLS suite
```

Then run `supabase/schema-tests.sql` in the SQL Editor. Seventeen rolled-back suites
assert the role matrix, tenant isolation, token issuance, invoice guards, seat
limits, grace/read-only licensing, plan changes and the schema-20/21 branch
releases — ending in `ALL RLS CHECKS COMPLETED`,
`ALL LICENSING CHECKS COMPLETED`,
`ALL BRANCH CONFIGURATION CHECKS COMPLETED`,
`ALL BRANCH VIEWS CHECKS COMPLETED` and `ALL SQL OK`. Suite P proves owners can
hold several branches, seats hold one, patients stay shared and front desk cannot
read another branch's appointments or invoices. Suite Q proves the owner's
all-branches view keeps one real write branch, an invitation assigns its chosen
branch, two branches can close the same day and a front desk reads only its own
day sheet. **Development projects only**; it rolls itself back, but never point it
at real patient data. See [`docs/SECURITY.md`](SECURITY.md) for the full audit
summary.

## Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| Setup page says **Demo mode** after deploying | secrets missing in the repo, or the workflow ran before they were added | add the secrets, re-run the Pages workflow |
| REST check returns **401 / 403** | wrong or truncated key; or the legacy anon key was disabled | re-copy the key from Project settings → API |
| REST check says **unreachable** | project paused, wrong ref, or a proxy blocking the request | resume the project, re-check the URL |
| Schema check says **re-run schema.sql** | `app_meta` reports an older version | run the whole `supabase/schema.sql` again — it upgrades in place |
| Login loops back to the sign-in page | redirect URL not allow-listed | add the exact hash URL from §4 |
| "Email not confirmed" | confirmation mail not clicked / SMTP rate-limited | confirm manually in Authentication → Users, or add SMTP |
