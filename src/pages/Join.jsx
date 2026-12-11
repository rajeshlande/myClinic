import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { Check, TriangleAlert } from 'lucide-react';
import AuthShell from '../components/AuthShell.jsx';
import { Button, Field, Input } from '../components/ui.jsx';
import { useAuth } from '../lib/auth-context.jsx';
import { supabase } from '../lib/supabase.js';
import { claimInvite } from '../lib/invite-write.mjs';
import { readInviteToken, recallInviteToken, rememberInviteToken } from '../lib/invites.mjs';

/**
 * Where an emailed invitation lands (schema 43).
 *
 * The chain is: `send-invite` emails a Supabase Auth invite → the link returns here with `?code=` (PKCE) and the
 * invitation token → supabase-js exchanges the code for a session before this screen renders → the person sets a
 * password (they have an account but never had one) → `accept_invite()` grants the seat → the dashboard.
 *
 * Each step has to exist. Without this page an invited doctor arrives signed in and unable to sign in again:
 * Supabase created the account, and nothing ever gave it a password. Without the password step the same is true
 * one screen later. And without the claim the seat is a row nobody accepted.
 */
export default function Join() {
  const { session, loading, updatePassword, configured } = useAuth();
  const navigate = useNavigate();
  const token = readInviteToken(window.location.search) || readInviteToken(window.location.hash) || recallInviteToken();
  const [pw, setPw] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [local, setLocal] = useState('');
  const [done, setDone] = useState('');

  // The token has to outlive the password step and any later sign-in: `claimPendingInvite()` reads it from here.
  useEffect(() => { if (token) rememberInviteToken(token); }, [token]);

  async function enter({ setPassword = true } = {}) {
    setBusy(true);
    setLocal('');
    try {
      if (setPassword) {
        if (pw.length < 8) { setLocal('Use at least 8 characters.'); setBusy(false); return; }
        if (pw !== confirm) { setLocal('Both passwords must match.'); setBusy(false); return; }
        await updatePassword(pw);
      }
      // Already-claimed is success: the store claims the invitation on load, so a second claim is a no-op that
      // arrives as an error. Anything else is a real refusal and is said on this screen.
      try {
        await claimInvite(supabase, token);
      } catch (e) {
        // `claimInvite` throws the *described* refusal, so the friendly sentence is what must be matched.
        if (!/no invitation waiting|no pending invitation/i.test(String(e.message ?? ''))) throw e;
      }
      rememberInviteToken('');
      setDone(setPassword ? 'Password set, and you are in. Taking you to the clinic…' : 'You are in. Taking you to the clinic…');
      setTimeout(() => navigate('/app/dashboard', { replace: true }), 1200);
    } catch (e) {
      setLocal(e.message || 'That did not work. Ask the clinic owner for a new invitation.');
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return <AuthShell title="Opening your invitation" sub="One moment."><p className="small muted">Loading…</p></AuthShell>;
  }

  // No session after the code exchange means this link has been used, has expired, or was opened in another
  // browser. Signing in is the way back: the invitation is still pending and is claimed on the way in.
  if (!session) {
    return (
      <AuthShell title="This invitation link has already been used" sub="Sign in with the address the invitation was sent to, and the seat is granted on the way in.">
        <div className="stack" style={{ gap: 12 }}>
          <p className="small muted" style={{ margin: 0 }}>
            Invitation links work once. If the clinic has not withdrawn the invitation, signing in is enough — you
            do not need a second link, and you should not create a clinic of your own.
          </p>
          {!configured ? (
            <div className="row" style={{ gap: 8, background: 'var(--warn-bg)', color: 'var(--warn)', padding: '10px 12px', borderRadius: 5 }}>
              <TriangleAlert size={15} /><span className="tiny">Signing in needs a configured Supabase project.</span>
            </div>
          ) : null}
          <Button variant="primary" block size="lg" onClick={() => navigate('/login', { state: { invite: token } })}>Sign in</Button>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell title="Join the clinic" sub="Choose a password for this account — the invitation is claimed with it.">
      {done ? (
        <div className="card pad" style={{ background: 'var(--success-bg)' }}>
          <div className="row" style={{ gap: 9, color: 'var(--success)' }}><Check size={16} /><strong>You are in</strong></div>
          <p className="small" style={{ marginTop: 6 }}>{done}</p>
        </div>
      ) : (
        <div className="stack" style={{ gap: 12 }}>
          <p className="small muted" style={{ margin: 0 }}>
            {session.user?.email ? `You are signed in as ${session.user.email}. ` : ''}
            Set a password so you can sign in again later, then open the clinic.
          </p>
          {local ? (
            <div className="row" style={{ gap: 8, background: 'var(--danger-bg)', color: 'var(--danger)', padding: '10px 12px', borderRadius: 5 }} role="alert">
              <TriangleAlert size={15} /><span className="small">{local}</span>
            </div>
          ) : null}
          <Field label="Password" htmlFor="join-pw">
            <Input id="join-pw" type="password" value={pw} onChange={(e) => { setLocal(''); setPw(e.target.value); }} autoComplete="new-password" />
          </Field>
          <Field label="Confirm password" htmlFor="join-pw2">
            <Input id="join-pw2" type="password" value={confirm} onChange={(e) => { setLocal(''); setConfirm(e.target.value); }} autoComplete="new-password" />
          </Field>
          <Button variant="primary" block size="lg" loading={busy} onClick={() => enter()}>Set password and enter</Button>
          <Button variant="ghost" block onClick={() => enter({ setPassword: false })} disabled={busy}>
            Skip for now — open the clinic
          </Button>
        </div>
      )}
    </AuthShell>
  );
}
