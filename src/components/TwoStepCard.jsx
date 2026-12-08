/**
 * Two-step verification, as a card on My account (SEC-07).
 *
 * Three states, and the copy for each is written once in `mfaSummary`:
 *   - no factor          → "add one", with the secret and the otpauth URI shown
 *   - half-finished      → prove it with a code, or start again
 *   - verified factor    → "on", with the last step being removal
 *
 * The secret is shown as text as well as a QR: an authenticator app can be told a key by
 * hand, and a QR rendered from a `data:` URI is exactly the thing a strict CSP blocks.
 * Nothing is enrolled until a code is proved, so this card cannot leave an account in a
 * state where the password alone is still enough *and* the user believes otherwise.
 */
import { useState } from 'react';
import { ShieldCheck, ShieldOff, Trash2, TriangleAlert } from 'lucide-react';
import { Card, CardHead, Field, Input } from './ui.jsx';
import { useKit } from './uikit/KitContext.jsx';
import { useToast } from './ui.jsx';
import { useAuth } from '../lib/auth-context.jsx';
import { localISO } from '../lib/dates.mjs';
import {
  factorLabel, mfaState, mfaSummary, needsStepUpFor, normaliseTotpCode, totpCodeError, verifiedFactors,
} from '../lib/mfa-policy.mjs';

export default function TwoStepCard({ role = 'owner' }) {
  const { Button } = useKit();
  const toast = useToast();
  const { mfa, configured, startEnrolment, confirmEnrolment, presentCode, removeFactor } = useAuth();
  const [draft, setDraft] = useState(null);       // { factorId, secret, uri, qr }
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [removing, setRemoving] = useState(false);

  const state = mfaState({ ...mfa, role });
  // The step-up rule is the tested one, not a second copy of it: an owner's settings write
  // is the capability it was written for.
  const needsCodeNow = needsStepUpFor({ capability: 'clinic:settings', role, ...mfa });
  const factors = verifiedFactors(mfa.factors);
  const required = state.required;

  const begin = async () => {
    setBusy(true);
    setError('');
    try {
      setDraft(await startEnrolment(`myClinic ${localISO()}`));
      setCode('');
    } catch (e) {
      setError(e.message ?? 'Could not start enrolment.');
    } finally {
      setBusy(false);
    }
  };

  const finish = async (alreadyVerified) => {
    const complaint = totpCodeError(code);
    if (complaint) { setError(complaint); return; }
    setBusy(true);
    setError('');
    try {
      if (alreadyVerified) await presentCode(draft.factorId, normaliseTotpCode(code));
      else await confirmEnrolment(draft.factorId, normaliseTotpCode(code));
      toast.success('Two-step verification is on for this account.');
      setDraft(null);
      setCode('');
    } catch (e) {
      setError(/invalid|incorrect|expired/i.test(String(e?.message ?? ''))
        ? 'That code was not accepted. Codes change every 30 seconds — try the current one.'
        : (e.message ?? 'Could not verify the code.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHead
        title="Two-step verification"
        sub={mfaSummary(state)}
        icon={state.enrolled ? ShieldCheck : ShieldOff}
      />
      <div className="card-body stack">
        {!configured ? (
          <p className="small muted" style={{ margin: 0 }}>
            Available on a live clinic. The demo workspace has no accounts to protect —
            this is where an authenticator app is enrolled once Supabase is configured.
          </p>
        ) : (
          <>
            {required && !state.enrolled ? (
              <div className="row" style={{ gap: 9, background: 'var(--warn-bg)', color: 'var(--warn-ink)', padding: '10px 12px', borderRadius: 5, alignItems: 'flex-start' }}>
                <TriangleAlert size={15} style={{ marginTop: 2, flex: 'none' }} />
                <span className="tiny">
                  <strong>Required for an owner account.</strong> An owner can read and export every
                  record in this clinic, so a password alone is not enough. Add a second step — the
                  workspace will ask for a code at every sign-in.
                </span>
              </div>
            ) : null}

            {factors.length ? (
              <ul className="stack" style={{ gap: 8, margin: 0, padding: 0, listStyle: 'none' }}>
                {factors.map((factor, i) => (
                  <li key={factor.id} className="row" style={{ gap: 10, alignItems: 'center' }}>
                    <ShieldCheck size={15} />
                    <span className="small grow">{factorLabel(factor, i)}</span>
                    <span className="tiny faint">active</span>
                    <Button
                      size="sm"
                      variant="ghost"
                      icon={Trash2}
                      onClick={() => setRemoving(factor)}
                      disabled={busy}
                    >Remove</Button>
                  </li>
                ))}
              </ul>
            ) : null}

            {state.enrolled && needsCodeNow ? (
              <div className="stack" style={{ gap: 8 }}>
                <p className="small muted" style={{ margin: 0 }}>
                  This session has not presented a code yet. Enter one to keep working.
                </p>
                {!draft ? (
                  <Button size="sm" variant="subtle" icon={ShieldCheck} onClick={() => { setDraft({ factorId: factors[0].id }); setCode(''); }}>
                    Enter a code
                  </Button>
                ) : null}
              </div>
            ) : null}

            {draft ? (
              <div className="stack" style={{ gap: 10, borderTop: '1px solid var(--border)', paddingTop: 12 }}>
                {draft.secret ? (
                  <>
                    <p className="small muted" style={{ margin: 0 }}>
                      In your authenticator app choose <strong>Add account → Enter a setup key</strong>,
                      and give it:
                    </p>
                    <code
                      className="small mono"
                      style={{ display: 'block', padding: '10px 12px', background: 'var(--surface-2, var(--surface))', border: '1px solid var(--border)', borderRadius: 5, wordBreak: 'break-all', userSelect: 'all' }}
                    >
                      {draft.secret}
                    </code>
                    {draft.uri ? (
                      <a href={draft.uri} className="tiny">Open in this device’s authenticator</a>
                    ) : null}
                  </>
                ) : null}
                <Field label="Code from the app" htmlFor="two-step-code">
                  <Input
                    id="two-step-code"
                    value={code}
                    onChange={(e) => { setError(''); setCode(e.target.value.replace(/[^\d\s]/g, '').slice(0, 7)); }}
                    placeholder="000000"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    style={{ letterSpacing: '0.3em', fontVariantNumeric: 'tabular-nums' }}
                  />
                </Field>
                <div className="row" style={{ gap: 8 }}>
                  <Button size="sm" variant="primary" loading={busy} onClick={() => finish(!draft.secret)}>
                    {draft.secret ? 'Turn on' : 'Verify'}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => { setDraft(null); setCode(''); setError(''); }}>Cancel</Button>
                </div>
              </div>
            ) : !state.enrolled && !state.pending ? (
              <div>
                <Button size="sm" variant="subtle" icon={ShieldCheck} loading={busy} onClick={begin}>
                  Add an authenticator app
                </Button>
              </div>
            ) : null}

            {error ? <p className="tiny" style={{ margin: 0, color: 'var(--danger)' }} role="alert">{error}</p> : null}

            {state.enrolled ? (
              <p className="tiny faint" style={{ margin: 0 }}>
                Removing the only factor switches the second step off for this account. Do that
                only on a device you still hold — a lost phone is a support call, not a lockout.
              </p>
            ) : null}
          </>
        )}
      </div>

      {removing ? (
        <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) setRemoving(false); }}>
          <Card style={{ width: 380, maxWidth: '92vw' }} className="pad stack">
            <h3 className="h4" style={{ margin: 0 }}>Remove {factorLabel(removing)}?</h3>
            <p className="small muted" style={{ margin: 0 }}>
              {required
                ? 'This is an owner account. Without a second factor the password alone opens every record in this clinic.'
                : 'The code at sign-in will stop being asked for.'}
            </p>
            <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
              <Button size="sm" variant="ghost" onClick={() => setRemoving(false)}>Keep it</Button>
              <Button
                size="sm"
                variant="danger"
                loading={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    await removeFactor(removing.id);
                    toast.success('Two-step verification removed.');
                    setRemoving(false);
                  } catch (e) {
                    toast.error(e.message ?? 'Could not remove the factor.');
                  } finally { setBusy(false); }
                }}
              >Remove</Button>
            </div>
          </Card>
        </div>
      ) : null}
    </Card>
  );
}
