# Security tests that need the deployment, not the suite

Every check in `npm test` runs without a network. Some security properties cannot be decided that way: they are
facts about the *deployment* — what Supabase's proxy does to a header, what an `aal1` token is allowed to write,
what a hostile page can frame. This file holds those, one procedure each, so they are run once by someone with a
session instead of being re-derived every audit.

Written 2026-12-14 from the security audit of 1.79.0 (`audit/SECURITY-AUDIT.md`), which found each of these by
reading code. **A finding that is only read is `needs_validation`; the point of this file is to turn it into either
`confirmed` or `void`.**

Rules for everything here:

- **No secrets in this file.** Use the shell variables the procedure defines. The anon key is public by design
  (it ships in the bundle); the access token is **not** — never paste one into an issue, a commit or this file.
- **Read-only by default.** Where a procedure writes, it says so and names the blast radius.
- **Run against the clinic you can afford to lose**, not the one with patients in it. If there is only one project,
  skip the write procedures and mark the finding `needs_validation`.

---

## 1. Does `x-forwarded-for` pass through the proxy? (`S-6`) — **answered: it does, and 1.83.0 is the fix**

**Result, 2026-12-14.** Twenty-five calls with the header held still were refused at the limit. Twenty-five with it
rotated one digit at a time were all allowed. The proxy passes the header through rather than replacing it, so the
first element is the caller's own string and every budget keyed on it was per-request. **Schema 48 replaced the key**:
`public.anon_caller_ip()` now reads `cf-connecting-ip`, falling back to the last element of `x-forwarded-for` — the hop
a proxy appends and a caller cannot remove. The procedure below is kept as the regression test: run it against a build
at 1.47 or later and burst **B** must now be refused too.

**Why.** Until schema 48, `public.anon_caller_ip()` read the *first* value of `x-forwarded-for` from
`request.headers` (`supabase/schema.sql`), and that function is the key for every per-address rate limit: the public
board, the booking token, and — after 1.80.0 — booking, lookup and cancel. If Supabase's proxy **replaced** the
header, the dimension was sound. If it **appended** to a client-supplied value (`spoofed, real`), the first element was
the caller's to choose and every per-caller limit became per-request. The measurement said the second, which is why
this section exists in the past tense.

The cheapest limited endpoint today is `public_booking_token`, at 20 calls/hour/caller and 10/hour/reference — so a
burst of 25 is enough to cross it without hammering anything.

**Setup**

```bash
PROJECT=https://<project-ref>.supabase.co
ANON=<the public anon key from the built bundle>
REF=<a real booking reference that is not being used today>
post() { curl -s -o /dev/null -w '%{http_code}\n' -X POST "$PROJECT/rest/v1/rpc/public_booking_token" \
  -H "apikey: $ANON" -H 'Content-Type: application/json' \
  -H "X-Forwarded-For: $1" -d "{\"p_ref\":\"$REF\",\"p_slug\":\"<clinic-slug>\",\"p_device\":\"probe\"}"; }
```

**A — fixed caller, 25 calls.** Expect the limiter to trip (a refusal, not a new token) somewhere at or before 21.

```bash
for i in $(seq 1 25); do post 203.0.113.10; done
```

**B — rotating caller, 25 calls.** One distinct address per request.

```bash
for i in $(seq 1 25); do post "203.0.113.$i"; done
```

**Reading it**

| A (fixed) | B (rotating) | Conclusion |
|---|---|---|
| trips | trips | proxy **replaces** the header — `S-6` is **void**. Record it in the audit and close it. |
| trips | all pass | proxy **passes it through** — `S-6` is **confirmed**. On a build before 1.83.0 this was the finding: move the key to a header the edge sets. Schema 48 did exactly that, so on 1.83.0 and later burst **B** must trip as well. |
| neither trips | neither trips | the limiter did not fire at all: stop and investigate the *limiter* before the header. |

**Clean up.** The reference's token count went up by up to 50 attempts against the 10/hour budget; use a reference
from a test appointment, or wait the hour.

---

## 2. Tests owed to later items (not written yet, on purpose)

Each of these lands with the item that makes it meaningful — writing the procedure before the fix would document a
test for behaviour that does not exist yet:

| Test | Lands with | What it will prove |
|---|---|---|
| An `aal1` token cannot call `save_clinic_settings` / `record_payment` / `issue_invoice`, and an `aal2` token can | `T3-1` (1.80.0) | the two-step requirement is enforced at the boundary, not in React |
| 11 bookings from one caller inside an hour answer `booking:slow` | `T3-2` (1.80.0) | the public write path has a caller limit at all |
| A hostile page cannot frame the app | `T4-1` (1.80.1) | `frame-ancestors` or the frame-buster holds |

---

## 3. What a shell test cannot reach, and who owns it

Kept here so it is not mistaken for covered: the installed PWA's status bar, a real phone's tap targets, Safari's
own header behaviour, and a screen reader. Those are the owner's, and `audit/REPORT.md` §7 lists them with what to
look for.
