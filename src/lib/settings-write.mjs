/**
 * Clinic settings, saved by the database (schema 38) — row 7 of the rollout, settings half.
 *
 * The clinic row used to be the one table the app updated directly: the screen posted every column it
 * happened to hold and PostgREST checked the table's `not null`s. That cannot answer the questions a
 * clinic actually asks — is this GSTIN the right shape, does this booking address already belong to
 * another clinic, is this still the row I read before I started typing — so `save_clinic_settings()` does,
 * and this module is the client's half: build the payload, name the refusal, read only the answer.
 *
 * Two rules it keeps from the billing path, for the same reason:
 *
 *   1. the screen sends **intent** — which columns it meant to change — not a whole row;
 *   2. nothing is queued. A settings save that is not confirmed by the server did not happen, and the
 *      form keeps what the person typed so they can try again with a connection.
 */

import { clinicSessions, normaliseDates, normaliseWeekdays, validateFollowUpDays, validateSessions } from './hours.mjs';
import { BOOKING_HORIZON_DAYS, clinicSlug } from './public-booking.mjs';
import { isValidUpiId, normaliseVpa } from './upi.mjs';
import { moneyToPaise } from './logic.mjs';

/** The one key a payload may carry beyond the settings themselves. */
export const SETTINGS_VERSION_KEY = 'expected_updated_at';

/**
 * The columns this screen is allowed to send, by the section it came from.
 *
 * A section is not a security boundary — the database checks the owner, not the tab — but it keeps a save
 * on the Billing tab from writing hours, and it means a new field cannot arrive on the wire because a
 * component started holding it in state. That was the `profiles` bug in 1.51.x, in the other direction.
 */
export const SETTINGS_SECTIONS = Object.freeze({
  clinic: ['name', 'clinic_type', 'phone', 'email', 'address', 'gstin', 'brand_color',
    'consultation_fee_paise', 'follow_up_fee_paise', 'follow_up_days', 'slot_minutes',
    'open_time', 'close_time', 'sessions', 'closed_weekdays', 'closed_dates'],
  booking: ['slug', 'booking_enabled', 'booking_horizon_days', 'booking_note'],
  branding: ['logo_square_url', 'logo_wide_url', 'logo_on_documents'],
  billing: ['gst_enabled', 'gst_rate', 'invoice_prefix'],
  upi: ['upi_id', 'upi_payee_name', 'upi_qr_on_invoices'],
});

/** The label a toast uses for each section, so a save never says "Saved." and nothing else. */
export const SECTION_LABELS = Object.freeze({
  clinic: 'Clinic profile, fees and hours',
  booking: 'Booking page',
  branding: 'Branding',
  billing: 'Tax and invoice numbering',
  upi: 'UPI collection',
});

const SECTION_KEYS = Object.freeze(Object.values(SETTINGS_SECTIONS).flat());

/**
 * Build the payload for `save_clinic_settings()`.
 *
 * Only keys in the named section travel, plus `clinic_id` and — when the screen has one — the version it
 * read the row at. Sending `expected_updated_at` is what makes a second editor receive "reload and review"
 * instead of silently overwriting the first.
 */
export function clinicSettingsPayload({ clinicId, section, patch, expectedUpdatedAt = null } = {}) {
  if (!clinicId) throw new Error('Open a clinic before saving settings.');
  const allowed = SETTINGS_SECTIONS[section] ?? SECTION_KEYS;
  const body = { clinic_id: clinicId };
  for (const [key, value] of Object.entries(patch ?? {})) {
    if (!allowed.includes(key)) continue;
    body[key] = value;
  }
  if (expectedUpdatedAt) body[SETTINGS_VERSION_KEY] = expectedUpdatedAt;
  return body;
}

/**
 * Turn the database's refusal into the sentence the owner reads.
 *
 * Each branch says what to do next, because a settings refusal that only says "invalid" sends a clinic
 * owner hunting through a form for the field the server already knows about.
 */
export function describeSettingsWriteError(error) {
  const message = String(error?.message ?? error ?? '').trim();
  const flat = message.replace(/\s+/g, ' ');

  if (/only the clinic owner can change clinic settings/i.test(flat)) {
    return 'Only the clinic owner can change clinic settings. Nothing was saved.';
  }
  if (/changed on another device/i.test(flat)) {
    return 'These settings changed on another device. Reload and review before saving — nothing was overwritten.';
  }
  if (/unknown setting\(s\):\s*(.+)$/i.test(flat)) {
    const named = flat.match(/unknown setting\(s\):\s*([^-]+)/i)?.[1]?.trim() ?? '';
    return `${named || 'That field'} is not a clinic setting, so it was refused. Nothing was saved.`;
  }
  if (/cannot change once a bill has been issued/i.test(flat)) {
    return 'The invoice prefix cannot change once a bill has been issued under it — that would split one numbering series into two. Nothing was saved.';
  }
  if (/GSTIN/i.test(flat)) {
    return 'That GSTIN is not the 15-character shape a return expects, like 27ABCDE1234F1Z5. Clear it if the clinic is not registered — nothing was saved.';
  }
  if (/follow-up window/i.test(flat)) {
    return 'A follow-up window is 3 to 45 days. Nothing was saved.';
  }
  if (/one or two sessions/i.test(flat)) {
    return 'Clinic hours must be one or two sessions, each at least 15 minutes, in the order they happen and not overlapping. Nothing was saved.';
  }
  if (/closing time must be after the opening time/i.test(flat)) {
    return 'The closing time must be after the opening time. Nothing was saved.';
  }
  if (/days off are weekday numbers/i.test(flat)) {
    return 'Days off are weekday numbers — 0 for Sunday through 6 for Saturday. Nothing was saved.';
  }
  if (/closed date/i.test(flat)) {
    return 'A closed date must be a real date, like 2026-12-25. Nothing was saved.';
  }
  if (/UPI ID looks like/i.test(flat)) {
    return 'A UPI ID looks like clinic@bank. Clear it to take the QR off the bill — nothing was saved.';
  }
  if (/logo must be an image/i.test(flat)) {
    return 'A logo must be an image under the size the bill can hold. Try a smaller file — nothing was saved.';
  }
  if (/tax rate is between|visits are 5, 10/i.test(flat)) {
    return `${flat.replace(/\s*-\s*/g, ' — ')}. Nothing was saved.`;
  }
  if (/read-only|licence/i.test(flat)) {
    return `${flat}. Nothing was saved.`;
  }
  if (/\b(violates|duplicate key|permission denied)\b/i.test(flat)) {
    return `The server refused that settings change (${flat}). Nothing was saved — reload and try again.`;
  }
  return `Could not save these settings: ${flat || 'the server did not answer'}. Nothing was saved.`;
}

/** Read the RPC's answer. A response with no clinic row is a failure, not an empty save. */
export function readSettingsResponse(data) {
  const clinic = data?.clinic ?? null;
  if (!clinic || !clinic.id) {
    throw new Error('The server did not return the saved clinic, so this save cannot be confirmed. Reload the page.');
  }
  return { clinic };
}

/**
 * Who may change settings: the owner, and only the owner.
 *
 * The database enforces this (`has_role(clinic, 'owner')`), so this only decides whether the form opens —
 * the front desk still reads settings, it just cannot save them.
 */
export function canEditSettings(role) {
  if (role === 'owner') return { ok: true, why: '' };
  return { ok: false, why: 'Only the clinic owner can change clinic settings. You can read them here.' };
}

/**
 * Turn what the form holds into the patch one section saves.
 *
 * This is the screen's arithmetic, not the database's: it catches the ordinary mistakes with a sentence
 * beside the field, and the server checks the same things again. It lives here rather than in the page so
 * the page stays a shell (the line-budget ratchet in `tests/settings-tabs`) and so each rule can be tested
 * without rendering anything.
 */
export function buildClinicPatch({ section, clinic = {} } = {}) {
  if (section === 'clinic') {
    if (!String(clinic.name ?? '').trim()) throw new Error('Enter a clinic name.');
    if (!String(clinic.fee ?? '').trim() || !String(clinic.follow_up_fee ?? '').trim()) {
      throw new Error('Enter both fees; use 0 only when intentionally free.');
    }
    const fee = moneyToPaise(clinic.fee), followUp = moneyToPaise(clinic.follow_up_fee);
    if (fee > 99999999 || followUp > 99999999) throw new Error('Fee exceeds the supported limit.');
    const hours = validateSessions(clinic.sessions, { label: 'Clinic hours' });
    if (!hours.ok) throw new Error(hours.error);
    const problem = validateFollowUpDays(clinic.follow_up_days);
    if (problem) throw new Error(problem);
    return {
      name: String(clinic.name).trim(), clinic_type: clinic.clinic_type, phone: clinic.phone, email: clinic.email,
      address: clinic.address, gstin: clinic.gstin, brand_color: clinic.brand_color,
      consultation_fee_paise: fee, follow_up_fee_paise: followUp, follow_up_days: Number(clinic.follow_up_days),
      slot_minutes: Number(clinic.slot_minutes) || 15, open_time: hours.sessions[0].start,
      close_time: hours.sessions.at(-1).end, sessions: hours.sessions,
      closed_weekdays: normaliseWeekdays(clinic.closed_weekdays), closed_dates: normaliseDates(clinic.closed_dates),
    };
  }
  if (section === 'booking') {
    const slug = clinicSlug(clinic.slug || clinic.name);
    if (!slug) throw new Error('Enter a booking link name.');
    return {
      slug, booking_enabled: clinic.booking_enabled !== false,
      booking_horizon_days: Number(clinic.booking_horizon_days) || BOOKING_HORIZON_DAYS,
      booking_note: String(clinic.booking_note ?? '').slice(0, 120),
    };
  }
  if (section === 'branding') {
    return {
      logo_square_url: clinic.logo_square_url ?? null, logo_wide_url: clinic.logo_wide_url ?? null,
      logo_on_documents: clinic.logo_on_documents !== false,
    };
  }
  if (section === 'billing') {
    return { gst_enabled: Boolean(clinic.gst_enabled), gst_rate: Number(clinic.gst_rate) || 0 };
  }
  if (section === 'upi') {
    const vpa = normaliseVpa(clinic.upi_id);
    if (vpa && !isValidUpiId(vpa)) throw new Error('Enter a valid UPI ID or leave it blank.');
    return {
      upi_id: vpa, upi_payee_name: String(clinic.upi_payee_name ?? '').trim(),
      upi_qr_on_invoices: clinic.upi_qr_on_invoices !== false,
    };
  }
  throw new Error('Choose a settings section to save.');
}
