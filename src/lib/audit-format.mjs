/**
 * Turning an audit row into words (schema 26).
 *
 * Pure, and separate from `audit.mjs` on purpose: this half is what the Activity tab and
 * the CSV export both read, and it is the half that can be tested without a server. The
 * server keeps clinical text out of the log — a change to `allergies` arrives as a column
 * name and nothing else — so the summary has to read well when it has no values.
 */

/** Columns the log can show, in the order a person reads them. */
export const AUDIT_COLUMNS = ['at', 'actor', 'actor_role', 'table', 'action', 'changed'];

const TABLE_LABEL = {
  patients: 'Patient',
  appointments: 'Appointment',
  consultations: 'Consultation',
  invoices: 'Invoice',
  staff: 'Staff',
  clinics: 'Clinic',
};

export function auditTableLabel(table) {
  return TABLE_LABEL[table] ?? String(table || '').replace(/_/g, ' ');
}

export function auditActionLabel(action) {
  switch (action) {
    case 'insert': return 'Created';
    case 'update': return 'Changed';
    case 'delete': return 'Deleted';
    case 'view': return 'Opened';
    default: return String(action || '').replace(/^./, (c) => c.toUpperCase());
  }
}

/**
 * What changed, in words. Values are only present for status/money/identity columns —
 * the server keeps clinical text out of the log on purpose — so a clinical change reads
 * as "allergies, notes" and a money change reads as "₹500.00 → ₹450.00".
 */
export function auditChangeSummary(row) {
  // The RPC flattens the diff onto the row; a raw `audit_events` row nests it. Both work.
  const nested = row?.changed && !Array.isArray(row.changed) ? row.changed : null;
  const changed = nested ? (nested.changed ?? []) : (row?.changed ?? []);
  const before = row?.before ?? nested?.before ?? {};
  const after = row?.after ?? nested?.after ?? {};
  if (row?.action === 'view') return 'Viewed the chart';
  // Keep the raw key beside the human label: the value lookup needs the column name,
  // and a person needs the words.
  const named = changed
    .filter((key) => !['updated_at', 'updated_by', 'created_at'].includes(key))
    .map((key) => ({ key, label: key.replace(/_paise$/, '').replace(/_/g, ' ') }));
  if (!named.length) return row?.action === 'insert' ? 'Created the record' : 'No field change';
  // Show a value where the server kept one, so "total: ₹500.00 → ₹450.00" is readable.
  const withValues = named.slice(0, 3).map(({ key, label }) => {
    const from = before[key];
    const to = after[key];
    if (to === undefined || to === null) return label;
    const money = /paise$/.test(key);
    const show = (v) => (money ? `₹${(Number(v) / 100).toFixed(2)}` : String(v));
    return from === undefined || from === null ? `${label}: ${show(to)}` : `${label}: ${show(from)} → ${show(to)}`;
  });
  return withValues.join(' · ') + (named.length > 3 ? ` · +${named.length - 3} more` : '');
}

/**
 * The export SEC-03 asked for: the owner can take the log with them. Shaped for the
 * existing `toCSV`, which already neutralises spreadsheet formula injection.
 */
export const AUDIT_CSV_COLUMNS = [
  { label: 'When', value: (row) => (row.at ? new Date(row.at).toISOString() : '') },
  { label: 'Who', value: (row) => row.actor ?? '' },
  { label: 'Seat', value: (row) => row.actor_role ?? '' },
  { label: 'Record', value: (row) => auditTableLabel(row.table) },
  { label: 'Action', value: (row) => auditActionLabel(row.action) },
  { label: 'What changed', value: (row) => auditChangeSummary(row) },
  { label: 'Record id', value: (row) => row.row_id ?? '' },
];
