/**
 * The screen a stranger finds instead of a patient list.
 *
 * It is deliberately a *wall*, not a dialog: no way to dismiss it, no Escape, nothing
 * behind it, and the app underneath is `inert` and `aria-hidden` while it is up. The
 * whole point is that walking up to an unattended machine shows nothing.
 *
 * Unlocking is the real thing — the password goes to Supabase's
 * `signInWithPassword` for the address already signed in, so a dismissed receptionist
 * cannot get back in with a wave of the mouse. In a demo workspace there is no password
 * to check and the card says so rather than pretending otherwise.
 */
import { useEffect, useRef, useState } from 'react';
import { KeyRound, Lock, LogOut, TriangleAlert } from 'lucide-react';
import { useAuth } from '../lib/auth-context.jsx';
import { authErrorMessage } from '../lib/supabase.js';
import { HIDDEN_LOCK_AFTER_MS, LOCK_AFTER_MS } from '../lib/idle-lock.mjs';
import { Button, Field, Input } from './ui.jsx';
import { BrandMark } from './Branding.jsx';

// Honest at any scale: a QA build shortens the clock, and "0 minutes" would be a lie
// about a clock that has just fired.
const span = (ms) => (ms < 60_000
  ? `${Math.max(1, Math.round(ms / 1000))} seconds`
  : `${Math.round(ms / 60_000)} minutes`);

function why(reason, afterMs, hiddenAfterMs) {
  if (reason === 'manual') return 'Locked by hand.';
  if (reason === 'hidden') return `The tab was in the background for ${span(hiddenAfterMs)}.`;
  return `No activity for ${span(afterMs)}.`;
}

export default function LockScreen({
  reason = 'idle',
  afterMs = LOCK_AFTER_MS,
  hiddenAfterMs = HIDDEN_LOCK_AFTER_MS,
  clinic,
  onUnlocked,
  onSignOut,
}) {
  const { user, configured, signIn } = useAuth();
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [attempts, setAttempts] = useState(0);
  const card = useRef(null);
  const input = useRef(null);
  const continueBtn = useRef(null);

  useEffect(() => {
    // The one thing to do here takes focus on its own: the password field in a live
    // workspace, Continue in a demo. Without it the lock opens with focus nowhere,
    // because the element it left behind is now inert.
    (input.current ?? continueBtn.current)?.focus();
    // A lock with no way to scroll or dismiss must not let the page behind it move
    // under the thumb on a phone.
    document.body.dataset.locked = 'true';
    return () => { delete document.body.dataset.locked; };
  }, []);

  // No Escape, no click-outside, no close button. Keep Tab inside the card so a
  // keyboard cannot reach the inert app behind it.
  const onKeyDown = (e) => {
    if (e.key !== 'Tab') return;
    const focusable = card.current?.querySelectorAll('input, button, [href], [tabindex]:not([tabindex="-1"])');
    if (!focusable?.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    if (!configured) { onUnlocked?.(); return; }
    if (!password) return;
    setBusy(true);
    setError('');
    try {
      await signIn(user?.email ?? '', password);
      setPassword('');
      onUnlocked?.();
    } catch (err) {
      setAttempts((n) => n + 1);
      setError(authErrorMessage(err));
      setPassword('');
      input.current?.focus();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="lockgate" role="dialog" aria-modal="true" aria-labelledby="lock-title" onKeyDown={onKeyDown}>
      <div className="lockcard" ref={card}>
        <div className="row" style={{ gap: 10, marginBottom: 18 }}>
          <BrandMark clinic={clinic} size={34} className="brand-mark-logo" />
          <div style={{ minWidth: 0 }}>
            <div className="brand-name">myClinic</div>
            <div className="brand-sub truncate" style={{ maxWidth: 220 }}>{clinic?.name ?? 'Clinic workspace'}</div>
          </div>
        </div>

        <div className="row" style={{ gap: 9, marginBottom: 6 }}>
          <Lock size={16} style={{ color: 'var(--brand-600, var(--brand-500))' }} />
          <h2 id="lock-title" className="h3" style={{ margin: 0, fontSize: '1.05rem' }}>Screen locked</h2>
        </div>
        <p className="small muted" style={{ margin: '0 0 16px' }}>
          {why(reason, afterMs, hiddenAfterMs)} Nobody can see the clinic's records until you sign back in.
        </p>

        {error ? (
          <div className="row" role="alert" style={{ gap: 8, background: 'var(--danger-bg)', color: 'var(--danger)', padding: '10px 12px', borderRadius: 5, marginBottom: 14 }}>
            <TriangleAlert size={15} style={{ flex: 'none', marginTop: 1 }} />
            <span className="small">{error}</span>
          </div>
        ) : null}

        <form className="stack" onSubmit={submit} noValidate>
          {configured ? (
            <>
              <Field label="Signed in as" htmlFor="lock-email">
                <Input id="lock-email" value={user?.email ?? ''} readOnly disabled style={{ fontVariantNumeric: 'tabular-nums' }} />
              </Field>
              <Field label="Password" htmlFor="lock-password">
                <div style={{ position: 'relative' }}>
                  <KeyRound size={15} style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: 'var(--faint)' }} />
                  <Input
                    id="lock-password"
                    ref={(node) => {
                      input.current = node;
                      // Commit-time focus: the app behind this card is aria-hidden the
                      // moment it mounts, and leaving focus inside it would be a
                      // contradiction a screen reader has to guess at.
                      if (node && document.activeElement !== node) node.focus();
                    }}
                    type="password"
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => { setPassword(e.target.value); if (error) setError(''); }}
                    placeholder="••••••••"
                    required
                    style={{ paddingLeft: 36 }}
                    disabled={busy}
                  />
                </div>
              </Field>
              <Button type="submit" variant="primary" block loading={busy} disabled={busy || !password}>
                Unlock
              </Button>
              {attempts >= 3 ? (
                <p className="tiny muted" style={{ margin: 0 }}>
                  Still not it? Signing out and back in works too — nothing queued on this device is lost.
                </p>
              ) : null}
            </>
          ) : (
            <>
              <div className="row" style={{ gap: 9, background: 'var(--warn-bg)', color: 'var(--warn-ink)', padding: '11px 12px', borderRadius: 5, alignItems: 'flex-start' }}>
                <TriangleAlert size={15} style={{ marginTop: 2, flex: 'none' }} />
                <div className="tiny">
                  <strong style={{ display: 'block', marginBottom: 2 }}>Demo workspace</strong>
                  There is no password to check on this build, so the lock can only cover the
                  screen. A clinic on a real Supabase project is asked to sign in again.
                </div>
              </div>
              <Button
                type="button"
                variant="primary"
                block
                ref={(node) => { continueBtn.current = node; if (node && document.activeElement !== node && !input.current) node.focus(); }}
                onClick={() => onUnlocked?.()}
              >
                Continue
              </Button>
            </>
          )}
        </form>

        <div className="row" style={{ justifyContent: 'center', marginTop: 14 }}>
          <Button type="button" variant="ghost" size="sm" icon={LogOut} onClick={() => onSignOut?.()}>
            Sign out instead
          </Button>
        </div>
      </div>
    </div>
  );
}
