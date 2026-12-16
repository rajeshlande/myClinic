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
 * This used to be answered by *calling* `upsert_patient()` with a null request id and reading the
 * refusal: a real 400 in the browser console, on a page whose job is to reassure. A clinic owner
 * read it as a failed save and reported it as one, which is the worst possible outcome for a
 * diagnostic — the tool that should have answered the question raised a new one.
 *
 * The two facts it actually needs are already in hand: schema 29 is what defines the function, and
 * the licence comes from the store's own gate. Both are reads. Nothing here writes, and nothing here
 * is expected to fail.
 *
 * @param {{ server: number|null, client: number, writable: boolean|null, license: object|null }} facts
 */
export function patientWriteLine({ server, client, writable, license } = {}) {
  const hasFunction = Number.isFinite(server) ? server >= 29 : null;
  if (hasFunction === false) {
    return { tone: 'bad', text: `Patient records: cannot be saved — the database is on schema ${server}, and the patient write arrives in schema 29 (paste supabase/schema.sql)` };
  }
  // The licence is only worth reporting when the function is known to exist: a read-only licence on
  // a database without schema 29 hides the cause that actually has to be fixed first.
  if (writable === false) {
    const reason = license?.reason ?? license?.state ?? 'the subscription is not active';
    return { tone: 'bad', text: `Patient records: read-only — ${reason}` };
  }
  if (hasFunction === null) {
    return { tone: 'warn', text: `Patient records: not checked — the server did not report its schema (this build needs ${client ?? 29} or newer)` };
  }
  return { tone: 'ok', text: 'Patient records: can be saved by the server' };
}

/**
 * One line to paste into a message. Deliberately free of anything clinical: no clinic name, no
 * patient, no email — just the facts that decide where to look.
 *
 * Since 1.92.1 the last of those facts is the app's own speed on this device, measured locally and
 * never sent anywhere (`src/lib/vitals.mjs`). It is in the *copied* line and not in the cards above,
 * because "is it slow for everyone or only on this phone?" is the question a support call reaches
 * fourth, and the answer should be one paste away rather than one screenshot away.
 */
export function diagnosticText({ appVersion, buildId, schema, patient, vitals }) {
  const parts = [
    `myClinic ${appVersion} (${buildId ?? 'dev'})`,
    (schema ?? {}).text ?? 'schema unknown',
    (patient ?? {}).text ?? 'patient writes unknown',
  ];
  if (vitals?.text) parts.push(vitals.text);
  return parts.join(' · ');
}
