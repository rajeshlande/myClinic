/**
 * Leaving the machine, without losing a doctor's notes by accident.
 *
 * `clearAllCache()` used to refuse to run while anything was queued, and sign-out calls
 * it. The intent was right — never delete work the server has not seen — but on a shared
 * front-desk machine the effect was a trap: the person at the keyboard could not sign the
 * previous one out, so the clinic stayed on screen for whoever sat down next.
 *
 * The way out is not to weaken the guard but to *ask*: the count of queued changes
 * travels to the screen, the screen offers to send them first, to save a copy, or to
 * discard them by name, and only that last choice deletes anything.
 *
 * Nothing here touches the database or the DOM, so the whole decision is testable.
 */

/** What is waiting, in a shape both the dialog and the log can read. */
export function pendingSummaryText({ outbox = 0, conflicts = 0, sealed = 0 } = {}) {
  const bits = [];
  if (outbox) bits.push(`${outbox} unsynced change${outbox === 1 ? '' : 's'}`);
  if (conflicts) bits.push(`${conflicts} unresolved conflict${conflicts === 1 ? '' : 's'}`);
  // A sealed queue has no number to show: the device locked before it could be read. Saying
  // "0 changes" while the count is unknown would invite a discard that loses them.
  if (!bits.length && sealed) bits.push('unsynced changes this device has not unlocked to count');
  return bits.join(' and ');
}

/**
 * The refusal that carries its reason.
 *
 * Thrown instead of a bare `Error` so the two sign-out doors can tell "you have work
 * queued, here is the number" from "the network said no", and open the dialog for the
 * first without showing a red toast for it.
 */
export class PendingWorkError extends Error {
  constructor(pending = {}, message) {
    const text = pendingSummaryText(pending);
    super(message ?? (text
      ? `This device still has ${text}. Send them first, or sign out and discard them.`
      : 'This device has work that has not synced.'));
    this.name = 'PendingWorkError';
    this.pending = { outbox: 0, conflicts: 0, sealed: 0, unreadable: false, accounts: 0, accountIds: [], ...pending };
  }
}

/**
 * The file a person can keep.
 *
 * The queue *is* patient data — names, notes, prescriptions waiting to be sent — so this
 * is the copy that goes on the device of the person who chose to keep it, and the dialog
 * says so before the download starts. It deliberately carries no tokens: the ops are the
 * payload, the session is not.
 */
export function pendingWorkFile({ outbox = [], conflicts = [], at = new Date().toISOString(), app = '', clinic = '' } = {}) {
  return {
    format: 'myclinic.pending/1',
    exported_at: at,
    app: app || 'unknown build',
    clinic: clinic || '',
    counts: { outbox: outbox.length, conflicts: conflicts.length },
    warning: 'This file contains patient data. Keep it on a clinic device and delete it once the changes are delivered.',
    outbox,
    conflicts,
  };
}

/** A name a person can find again: the clinic and the moment. */
export function pendingFileName(at = new Date(), clinic = 'clinic') {
  const slug = String(clinic).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'clinic';
  const stamp = new Date(at).toISOString().replace(/[:.]/g, '-').slice(0, 19);
  return `myclinic-pending-${slug}-${stamp}.json`;
}
