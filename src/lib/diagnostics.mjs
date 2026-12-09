/**
 * Two questions a support call actually starts with.
 *
 * The About tab used to show one number (`App version`), because the clinic asked for one number.
 * That is still the headline. But since schema 29 the two failures that look identical from the desk
 * — "the database has not been upgraded" and "the licence is read-only" — are answered by two facts
 * the app can fetch, and neither of them is the app version. This module turns those facts into one
 * sentence each, so the person reporting the problem can read the answer off the screen instead of
 * waiting for someone else to guess.
 *
 * Pure on purpose: the wording is the part that has to be right, and it is testable without a
 * browser or a database.
 */

/**
 * @param {{ state: 'match'|'server-behind'|'client-behind'|'unknown', server: number|null, client: number }} status
 *   the result of `schemaStatus()` in version.js
 */
export function schemaLine(status) {
  const client = status?.client;
  switch (status?.state) {
    case 'match':
      return { tone: 'ok', text: `Database schema ${status.server} — up to date` };
    case 'server-behind':
      return {
        tone: 'bad',
        text: `Database schema ${status.server}, this build needs ${client} — paste supabase/schema.sql in Supabase → SQL Editor`,
      };
    case 'client-behind':
      return {
        tone: 'warn',
        text: `Database schema ${status.server}, this build needs ${client} — reload to pick up the new version`,
      };
    default:
      return { tone: 'warn', text: `Database schema not reachable — this build needs ${client}` };
  }
}

/**
 * Whether a patient record can be written right now, and if not, why.
 *
 * `probe` is the answer to "does upsert_patient() exist" — `'ready'`, `'missing'` or `'unknown'`.
 * Licence comes from the store's own gate, so this line and the save button agree by construction.
 */
export function patientWriteLine({ probe, writable, license } = {}) {
  if (probe === 'missing') {
    return { tone: 'bad', text: 'Patient records: cannot be saved — the database is missing schema 29 (paste supabase/schema.sql)' };
  }
  if (writable === false) {
    const reason = license?.reason ?? license?.state ?? 'the subscription is not active';
    return { tone: 'bad', text: `Patient records: read-only — ${reason}` };
  }
  if (probe === 'unknown') {
    return { tone: 'warn', text: 'Patient records: not checked — the server did not answer' };
  }
  return { tone: 'ok', text: 'Patient records: can be saved by the server' };
}

/**
 * One line to paste into a message. Deliberately free of anything clinical: no clinic name, no
 * patient, no email — just the four facts that decide where to look.
 */
export function diagnosticText({ appVersion, buildId, schema, patient }) {
  return [
    `myClinic ${appVersion} (${buildId ?? 'dev'})`,
    (schema ?? {}).text ?? 'schema unknown',
    (patient ?? {}).text ?? 'patient writes unknown',
  ].join(' · ');
}
