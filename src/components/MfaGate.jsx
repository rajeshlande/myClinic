/**
 * The wall between a password and the clinic, for an account that has a second factor.
 *
 * SEC-07. Supabase gives a password-only session an assurance level of `aal1`; a verified
 * TOTP factor is what makes `aal2` reachable. This gate is what stops an `aal1` session
 * from reaching a patient record: it is rendered by the app shell, not by the sign-in
 * page, so it also catches the case the sign-in page cannot — a page reload taking a
 * half-verified session straight back into the workspace.
 *
 * Like the lock screen it is a wall, not a dialog: no Escape, no click-outside, and the
 * app behind it is inert. Unlike the lock screen there is only one way past it, which is
 * a correct code.
 */
import { useEffect, useRef, useState } from 'react';
import { LogOut, ShieldCheck, TriangleAlert } from 'lucide-react';
import { useAuth } from '../lib/auth-context.jsx';
import { authErrorMessage } from '../lib/supabase.js';
import { factorLabel, mfaState, normaliseTotpCode, pickChallengeFactor, totpCodeError } from '../lib/mfa-policy.mjs';
import { Button, Field, Input } from './ui.jsx';
import { BrandMark } from './Branding.jsx';

export default function MfaGate({ clinic, role, onSignOut }) {
  const { mfa, presentCode, user } = useAuth();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const input = useRef(null);

  const state = mfaState({ ...mfa, role });
  const factor = pickChallengeFactor(mfa.factors);

  useEffect(() => {
    input.current?.focus();
    document.body.dataset.mfagate = 'true';
    return () => { delete document.body.dataset.mfagate; };
  }, []);

  // Keep focus inside the card: the workspace behind it is inert, and tabbing out of a
  // wall is how a keyboard user ends up on a page they cannot see.
  const onKeyDown = (e) => {
    if (e.key !== 'Tab') return;
    const focusable = [...(e.currentTarget.querySelectorAll('input, button, [href]'))];
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };

  const submit = async (e) => {
    e.preventDefault();
    if (busy || !factor) return;
    const complaint = totpCodeError(code);
    if (complaint) { setError(complaint); return; }
    setBusy(true);
    setError('');
    try {
      await presentCode(factor.id, normaliseTotpCode(code));
      setCode('');
    } catch (err) {
      setError(/invalid|incorrect|expired/i.test(String(err?.message ?? ''))
        ? 'That code was not accepted. Codes change every 30 seconds — try the current one.'
        : authErrorMessage(err));
      setCode('');
      input.current?.focus();
    } finally {
      setBusy(false);
    }
  };

  if (!state.needsStepUp || !factor) return null;

  return (
    <div className="lockgate" role="dialog" aria-modal="true" aria-labelledby="mfa-title" onKeyDown={onKeyDown}>
      <div className="lockcard">
        <div className="row" style={{ gap: 10, marginBottom: 18 }}>
          <BrandMark clinic={clinic} size={34} className="brand-mark-logo" />
          <div style={{ minWidth: 0 }}>
            <div className="brand-name">myClinic</div>
            <div className="brand-sub truncate" style={{ maxWidth: 220 }}>{clinic?.name ?? 'Clinic workspace'}</div>
          </div>
        </div>

        <div className="row" style={{ gap: 9, marginBottom: 6 }}>
          <ShieldCheck size={16} style={{ color: 'var(--brand-600, var(--brand-500))' }} />
          <h2 id="mfa-title" className="h3" style={{ margin: 0, fontSize: '1.05rem' }}>Two-step verification</h2>
        </div>
        <p className="small muted" style={{ margin: '0 0 16px' }}>
          {user?.email ? <>Signed in as <strong>{user.email}</strong>. </> : null}
          Enter the six-digit code from {factorLabel(factor)} to open the clinic.
        </p>

        {error ? (
          <div className="row" role="alert" style={{ gap: 8, background: 'var(--danger-bg)', color: 'var(--danger)', padding: '10px 12px', borderRadius: 5, marginBottom: 14 }}>
            <TriangleAlert size={15} style={{ flex: 'none', marginTop: 1 }} />
            <span className="small">{error}</span>
          </div>
        ) : null}

        <form className="stack" onSubmit={submit} noValidate>
          <Field label="Authentication code" htmlFor="mfa-code">
            <Input
              id="mfa-code"
              ref={(node) => { input.current = node; }}
              value={code}
              onChange={(e) => { setError(''); setCode(e.target.value.replace(/[^\d\s]/g, '').slice(0, 7)); }}
              placeholder="000000"
              inputMode="numeric"
              autoComplete="one-time-code"
              autoFocus
              aria-describedby="mfa-help"
              style={{ letterSpacing: '0.32em', fontSize: '1.05rem', fontVariantNumeric: 'tabular-nums' }}
            />
          </Field>
          <p id="mfa-help" className="tiny faint" style={{ margin: 0 }}>
            Open your authenticator app — the code changes every 30 seconds.
          </p>
          <Button type="submit" variant="primary" size="lg" block loading={busy} icon={ShieldCheck}>
            Verify and open
          </Button>
        </form>

        <div className="row" style={{ marginTop: 14, justifyContent: 'space-between', gap: 10 }}>
          <span className="tiny faint">Lost the device? Ask an owner to remove the factor.</span>
          <Button size="sm" variant="ghost" icon={LogOut} onClick={onSignOut}>Sign out</Button>
        </div>
      </div>
    </div>
  );
}
