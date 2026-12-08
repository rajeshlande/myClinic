/**
 * "One change has not synced. Send it, keep a copy, or discard it?"
 *
 * One implementation with two doors — the sidebar's sign-out icon and Settings → My
 * account — because the alternative is two dialogs that drift, and the drift is always
 * in the direction of the one that forgets to ask.
 *
 * Everything destructive here is named: the button says how many changes it deletes, and
 * the person has already been offered the two non-destructive routes (send, or keep a
 * file) before it appears.
 */
import { useCallback, useState } from 'react';
import { useAuth } from '../lib/auth-context.jsx';
import { useStore } from '../lib/store.jsx';
import { pendingWork, unsealOfflineWork } from '../lib/offline.js';
import { noteFault } from '../lib/global-errors.mjs';
import { pendingFileName, pendingSummaryText, pendingWorkFile } from '../lib/sign-out.mjs';
import { APP_VERSION } from '../lib/version.js';
import { Button, Modal, useToast } from './ui.jsx';

export default function SignOutDialog({ pending, busy, exportable = true, onCancel, onSend, onDownload, onDiscard }) {
  const outbox = pending?.outbox ?? 0;
  const conflicts = pending?.conflicts ?? 0;
  const text = pendingSummaryText(pending ?? {}) || 'work that has not synced';
  return (
    <Modal
      open
      overlayClassName="above-lock"
      onClose={busy ? undefined : onCancel}
      title="This device still holds unsynced work"
      sub={`${text[0].toUpperCase()}${text.slice(1)} on this machine.`}
      footer={<>
        <Button variant="ghost" onClick={onCancel} disabled={busy}>Cancel</Button>
        <Button
          variant="subtle"
          onClick={onDownload}
          disabled={busy || !exportable}
          title={exportable ? 'Save the queued changes as a file' : 'The queued changes belong to a different sign-in on this machine'}
        >
          Keep a copy
        </Button>
        <Button variant="primary" onClick={onSend} disabled={busy || !navigator.onLine} title={navigator.onLine ? 'Send the queue now' : 'This device is offline'}>
          Send now
        </Button>
      </>}
    >
      <div className="stack" style={{ gap: 14 }}>
        <p className="small" style={{ margin: 0 }}>
          The server has not seen them yet. Signing out deletes them from this device — they
          will not appear in the clinic's records, and nobody will be able to recover them.
        </p>
        <p className="small muted" style={{ margin: 0 }}>
          If the connection is the problem, <strong>Send now</strong> retries once the link is
          back. If this machine is being handed to someone else, <strong>Keep a copy</strong>{' '}
          saves the queue as a file your support contact can replay — the file contains patient
          data, so keep it on a clinic device and delete it once it is delivered.
          {exportable ? null : ' Some of this belongs to a different sign-in on this machine; that person has to send it.'}
        </p>
        <div className="row" style={{ borderTop: '1px solid var(--border)', paddingTop: 12 }}>
          <Button
            variant="ghost"
            onClick={onDiscard}
            disabled={busy}
            style={{ color: 'var(--danger)' }}
          >
            Sign out and discard {text || 'these changes'}
          </Button>
          <span className="spacer" />
          {conflicts ? <span className="tiny muted">{conflicts} conflict{conflicts === 1 ? '' : 's'} also deleted</span> : null}
        </div>
      </div>
    </Modal>
  );
}

/**
 * The whole flow, so both doors behave the same.
 *
 * `start()` tries a plain sign-out. A `PendingWorkError` from the auth context is not an
 * error to shout about — it is the app asking a question — so it opens the dialog instead
 * of raising a toast.
 */
export function useSignOutFlow({ onDone, clinic = '' } = {}) {
  const { signOut } = useAuth();
  const store = useStore();
  const { user } = useAuth();
  const toast = useToast();
  const [pending, setPending] = useState(null);
  const [busy, setBusy] = useState(false);

  const attempt = useCallback(async (discardPending) => {
    setBusy(true);
    try {
      // A queue sealed by the idle lock has no count and cannot be sent while it is sealed, so
      // the door unseals before it asks. A failure here is not fatal: the guard still sees a
      // sealed queue and still refuses to delete it without being told to.
      if (!discardPending && user?.id) {
        try { await unsealOfflineWork(user.id); }
        catch (e) { noteFault(e, 'Unsealing the queue before sign-out'); }
      }
      await signOut({ discardPending });
      setPending(null);
      onDone?.();
    } catch (e) {
      if (e?.name === 'PendingWorkError') { setPending(e.pending); return; }
      toast.error(e.message ?? 'Could not sign out.');
    } finally {
      setBusy(false);
    }
  }, [signOut, onDone, toast]);

  const keepACopy = useCallback(() => {
    const file = pendingWorkFile({
      outbox: store.pending ?? [],
      conflicts: store.conflicts ?? [],
      app: APP_VERSION,
      clinic: store.clinic?.name ?? clinic,
    });
    const blob = new Blob([JSON.stringify(file, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = pendingFileName(new Date(), store.clinic?.name ?? clinic);
    document.body.appendChild(link);
    link.click();
    link.remove();
    // Revoking immediately can cut the download off in some browsers; a minute is enough.
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    toast.success('Saved a copy of the queue. It contains patient data — keep it safe.');
  }, [store.pending, store.conflicts, store.clinic, clinic, toast]);

  const sendNow = useCallback(async () => {
    setBusy(true);
    try {
      await store.flushNow();
      const left = pendingWork();
      if (left.outbox || left.conflicts || left.unreadable) {
        setPending(left);
        toast.error(left.outbox || left.conflicts
          ? `${pendingSummaryText(left)} still waiting — the server has not taken them yet.`
          : 'The queue could not be read. Do not clear browser data; contact support.');
        return;
      }
      await attempt(false);
    } finally {
      setBusy(false);
    }
  }, [store, attempt, toast]);

  // Only the signed-in person's queue can be exported; anything else is somebody else's.
  const mine = !pending?.accountIds?.length || pending.accountIds.includes(user?.id);
  const dialog = pending ? (
    <SignOutDialog
      pending={pending}
      busy={busy}
      exportable={mine}
      onCancel={() => setPending(null)}
      onSend={sendNow}
      onDownload={keepACopy}
      onDiscard={() => attempt(true)}
    />
  ) : null;

  return { start: () => attempt(false), dialog, pending, busy };
}
