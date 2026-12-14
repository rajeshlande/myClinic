/**
 * Says "that failed" once, out loud.
 *
 * `global-errors.mjs` records every failure nobody caught plus the ones code caught on
 * purpose; this is the one place in the app that turns a recording into something a
 * person can see. It is deliberately a component and not a hook in the store: the
 * store only exists inside the signed-in shell, and the failures that matter most
 * include the ones that happen while that shell is still booting.
 *
 * It renders nothing. The surface is the toast stack the app already has — same
 * styling, same `role="status"` live region, same position — so this adds a signal
 * without adding a second kind of notification to learn.
 *
 * Two rules keep it from becoming noise:
 *
 *   · the first failure is shown immediately, then further ones inside a few seconds
 *     are counted into the next sentence ("4 background failures"), so a failing
 *     interval cannot fill the screen but a one-off is not swallowed by a delay;
 *   · the text is the sentence written for a person, never a stack trace and never the
 *     raw message — that stays in the console and in the diagnostics block.
 */
import { useEffect, useRef } from 'react';
import { useToast } from './ui.jsx';
import { installGlobalErrorHandlers, onFault } from '../lib/global-errors.mjs';

/** How long a burst of faults collapses into one sentence. */
const COALESCE_MS = 4000;

export default function FaultWatcher() {
  const toast = useToast();
  const pending = useRef(0);
  const timer = useRef(null);
  const lastShown = useRef(0);

  useEffect(() => {
    const say = () => {
      const count = pending.current;
      pending.current = 0;
      lastShown.current = Date.now();
      if (!count) return;
      toast.error(count === 1
        ? 'Something failed in the background. Nothing you typed was lost — if it repeats, tell support: the record is kept, and myclinicFaults() in the console shows it.'
        : `${count} background failures. Nothing you typed was lost — if they repeat, tell support: the record is kept, and myclinicFaults() in the console shows it.`);
    };

    const flush = () => {
      timer.current = null;
      say();
    };

    const schedule = () => {
      const since = Date.now() - lastShown.current;
      // Nothing said recently: this one is the person's first sign of trouble, so it
      // goes out now rather than four seconds from now.
      if (since >= COALESCE_MS) { if (timer.current) { clearTimeout(timer.current); timer.current = null; } say(); return; }
      if (!timer.current) timer.current = setTimeout(flush, COALESCE_MS - since);
    };

    const unsubscribe = onFault(() => {
      pending.current += 1;
      schedule();
    });
    const uninstall = installGlobalErrorHandlers(globalThis);

    return () => {
      unsubscribe();
      uninstall();
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
    };
  }, [toast]);

  return null;
}
