/**
 * The audit log, from the browser's side (schema 26).
 *
 * Two calls and one formatter:
 *
 *   logChartOpen()   — "somebody opened this chart". Fired once per chart mount, live
 *                      only, and never allowed to break the page: the server decides who
 *                      the caller is, so a hand-written request cannot attribute an open
 *                      to somebody else or file one against another clinic.
 *   loadAuditTrail() — the owner's read of the log, newest first, with the actor resolved
 *                      to a name.
 *
 * The demo workspace has no audit table and no server to attribute anything to, so both
 * report `live: false` there and the Activity tab says so instead of inventing a log.
 */
import { getSupabase, supabaseConfigured } from './supabase.js';
import { noteFault } from './global-errors.mjs';
import { AUDIT_CSV_COLUMNS, auditActionLabel, auditChangeSummary, auditTableLabel } from './audit-format.mjs';

export { AUDIT_COLUMNS, AUDIT_CSV_COLUMNS, auditActionLabel, auditChangeSummary, auditTableLabel } from './audit-format.mjs';

/**
 * Ask the server to record that this seat opened this chart. Deliberately silent about
 * failures on screen — a chart must open even if the log is briefly unreachable — but
 * never silent in the code: the failure goes to the fault ring like any other.
 */
export async function logChartOpen(patientId) {
  if (!supabaseConfigured || !patientId) return false;
  try {
    const supabase = await getSupabase();
    if (!supabase) return false;
    const { error } = await supabase.rpc('log_chart_open', { p_patient: patientId });
    if (error) throw error;
    return true;
  } catch (e) {
    noteFault(e, 'Recording that this chart was opened');
    return false;
  }
}

/** The owner's read. Throws on a real error so the tab can say what happened. */
export async function loadAuditTrail(clinicId, limit = 200) {
  if (!supabaseConfigured) return { live: false, rows: [] };
  if (!clinicId) return { live: true, rows: [] };
  const supabase = await getSupabase();
  if (!supabase) return { live: true, rows: [] };
  const { data, error } = await supabase.rpc('audit_trail', { p_clinic: clinicId, p_limit: limit });
  if (error) throw error;
  return { live: true, rows: Array.isArray(data) ? data : [] };
}

/** True when there is a server to attribute to — the demo workspace has none. */
export function isAuditLive() {
  return supabaseConfigured;
}
