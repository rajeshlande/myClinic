/**
 * Older history, read on demand (Phase 5, 1.91.0).
 *
 * Sign-in now holds the last `HISTORY_WINDOW_DAYS` (history-window.mjs): 2.89 MB of JSON on
 * a three-year clinic instead of 18.92 MB. Everything older is still in the database, and
 * these three readers are the only way it comes back:
 *
 *   readRange         — Reports: the month a report draws and the five before it
 *   readPatientRecord — one patient's whole record, however old
 *   readDocument      — one invoice or consultation, for a print route opened from a link
 *
 * They are plain functions taking the client and the clinic id, so they can be tested
 * against a stub client without a browser, and so `store.jsx` keeps its line budget: the
 * provider wraps them in `useCallback` and merges what they return.
 *
 * Two rules they share:
 *
 *   • **the database is still the authority.** RLS decides what comes back, exactly as it
 *     does at sign-in. The invoice read is skipped for a role the policy refuses, so a
 *     doctor's report does not pay for 6,000 row-policy evaluations that return nothing.
 *   • **a failure is reported, never swallowed into an empty result.** A report that could
 *     not load its month must say so; drawing zeroes as if the clinic had been empty is the
 *     one wrong answer.
 */

const MONEY_ROLES = ['owner', 'frontdesk'];

/** True when this role may read invoices at all — the same list `readsMoney` uses. */
export function readsInvoices(role) {
  return MONEY_ROLES.includes(role);
}

const EMPTY = { consultations: 0, appointments: 0, invoices: 0, error: null };
const message = (e, fallback = 'The server did not answer.') => e?.message ?? fallback;

/** Rows for a date-bounded period, for a report. */
export async function readRange(supabase, clinicId, { from, to, role } = {}) {
  if (!supabase || !clinicId || !from || !to) return { ...EMPTY };
  try {
    const [consults, appts, bills] = await Promise.all([
      supabase.from('consultations').select('*').eq('clinic_id', clinicId)
        .gte('visited_on', from).lte('visited_on', to),
      supabase.from('appointments').select('*').eq('clinic_id', clinicId)
        .gte('scheduled_on', from).lte('scheduled_on', to),
      readsInvoices(role)
        ? supabase.from('invoices').select('*').eq('clinic_id', clinicId)
          .gte('issued_on', from).lte('issued_on', to)
        : Promise.resolve({ data: [], error: null }),
    ]);
    const failure = consults.error ?? appts.error ?? bills.error;
    if (failure) throw failure;
    return {
      consultations: consults.data?.length ?? 0,
      appointments: appts.data?.length ?? 0,
      invoices: bills.data?.length ?? 0,
      error: null,
      rows: {
        consultations: consults.data ?? [],
        appointments: appts.data ?? [],
        invoices: bills.data ?? [],
      },
    };
  } catch (e) {
    return { ...EMPTY, error: message(e) };
  }
}

/** Every visit, appointment and bill for one patient, with no date bound at all. */
export async function readPatientRecord(supabase, clinicId, patientId, { role } = {}) {
  if (!supabase || !clinicId || !patientId) return { ...EMPTY };
  try {
    const [consults, appts, bills] = await Promise.all([
      supabase.from('consultations').select('*').eq('clinic_id', clinicId)
        .eq('patient_id', patientId).order('visited_on', { ascending: false }),
      supabase.from('appointments').select('*').eq('clinic_id', clinicId)
        .eq('patient_id', patientId),
      readsInvoices(role)
        ? supabase.from('invoices').select('*').eq('clinic_id', clinicId)
          .eq('patient_id', patientId)
        : Promise.resolve({ data: [], error: null }),
    ]);
    const failure = consults.error ?? appts.error ?? bills.error;
    if (failure) throw failure;
    return {
      consultations: consults.data?.length ?? 0,
      appointments: appts.data?.length ?? 0,
      invoices: bills.data?.length ?? 0,
      error: null,
      rows: {
        consultations: consults.data ?? [],
        appointments: appts.data ?? [],
        invoices: bills.data ?? [],
      },
    };
  } catch (e) {
    return { ...EMPTY, error: message(e) };
  }
}

/** One row by id: a bill or a visit whose print route was opened months later. */
export async function readDocument(supabase, clinicId, table, id) {
  if (!supabase || !clinicId || !id) return { row: null, error: null };
  try {
    const { data, error } = await supabase.from(table).select('*')
      .eq('clinic_id', clinicId).eq('id', id).maybeSingle();
    if (error) throw error;
    return { row: data ?? null, error: null };
  } catch (e) {
    return { row: null, error: message(e) };
  }
}
