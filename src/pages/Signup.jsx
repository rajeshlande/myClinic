import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { ArrowRight, Check, TriangleAlert, UserPlus } from 'lucide-react';
import AuthShell from '../components/AuthShell.jsx';
import { Button, Field, Input } from '../components/ui.jsx';
import { useAuth } from '../lib/auth-context.jsx';
import { readInviteToken, rememberInviteToken } from '../lib/invites.mjs';

export default function Signup() {
  const { signUp, configured, error, clearError } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState({ fullName: '', email: '', password: '', clinicName: '' });
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  // An invitation redeemed with no mail server. `signUp` answers with no session, which means the clinic has
  // "Confirm email" switched on and the confirmation would have to arrive by mail — and a project without SMTP
  // cannot send it to anybody outside its own organisation. Saying "we sent a link" there is a dead end.
  const [needsConfirm, setNeedsConfirm] = useState(false);
  const [localError, setLocalError] = useState('');
  // Someone arriving from an invitation is joining a clinic, not creating one.
  const [inviteToken, setInviteToken] = useState('');

  useEffect(() => {
    const token = readInviteToken(window.location.hash) || readInviteToken(window.location.search);
    if (!token) return;
    setInviteToken(token);
    rememberInviteToken(token);   // survives the email-confirmation round trip
  }, []);

  const set = (k) => (e) => { clearError(); setLocalError(''); setForm((f) => ({ ...f, [k]: e.target.value })); };

  async function submit(e) {
    e.preventDefault();
    if (form.password.length < 8) { setLocalError('Use a password with at least 8 characters.'); return; }
    if (!form.fullName.trim()) {
      setLocalError(inviteToken ? 'Tell us your name.' : 'Tell us the doctor’s or owner’s name.');
      return;
    }
    setBusy(true);
    try {
      const data = await signUp(form.email.trim(), form.password, form.fullName.trim());
      // Both paths end at the app: a new owner is redirected to onboarding by the
      // router, while an invitee has their seat granted on the first load.
      if (data?.session) navigate('/app/dashboard');
      else { setSent(true); if (inviteToken) setNeedsConfirm(true); }
    } catch { /* surfaced via context */ } finally { setBusy(false); }
  }

  if (sent && needsConfirm) {
    return (
      <AuthShell title="The clinic has not set up email yet" sub={`The account for ${form.email} was created, but this clinic asks for a confirmed address and cannot send mail.`}>
        <div className="card pad" style={{ background: 'var(--warn-bg)', border: '1px solid color-mix(in srgb, var(--warn) 30%, transparent)' }}>
          <div className="row" style={{ gap: 9, color: 'var(--warn)' }}><TriangleAlert size={16} /><strong>One setting away</strong></div>
          <p className="small" style={{ marginTop: 6, color: 'var(--text-2)' }}>
            Ask the clinic owner to open Supabase → <strong>Authentication → Providers → Email</strong> and switch
            <strong> Confirm email</strong> off, then try this link again with the same address. Nothing else needs
            changing: your invitation is still waiting, and it is granted the moment you are signed in.
          </p>
        </div>
        <Button variant="subtle" block onClick={() => navigate(`/signup?invite=${encodeURIComponent(inviteToken)}`)}>
          Try again with this invitation
        </Button>
      </AuthShell>
    );
  }

  if (sent) {
    return (
      <AuthShell title="Confirm your email" sub={`We sent a confirmation link to ${form.email}.`}>
        <div className="card pad" style={{ background: 'var(--success-bg)', border: '1px solid color-mix(in srgb, var(--success) 30%, transparent)' }}>
          <div className="row" style={{ gap: 9, color: 'var(--success)' }}><Check size={16} /><strong>Almost there</strong></div>
          <p className="small" style={{ marginTop: 6, color: 'var(--text-2)' }}>
            {inviteToken
              ? 'Open the link in the same browser. Your seat in the clinic is granted the moment you sign in — there is no clinic to set up.'
              : 'Open the link in the same browser. You will land on clinic setup, where you name your clinic and add the first doctor.'}
          </p>
        </div>
        <Button variant="subtle" block onClick={() => navigate('/login')}>Back to sign in</Button>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title={inviteToken ? 'Join your clinic' : 'Create your clinic account'}
      sub={inviteToken
        ? 'Create your account with the address the invitation was sent to — your seat is granted when you sign in.'
        : 'Fourteen days on Growth, no card. Set up the clinic in about two minutes.'}
      aside={inviteToken
        ? { heading: 'You are joining a clinic.', body: 'Use the email address the invitation was addressed to, then confirm it. There is no clinic to set up.' }
        : { heading: 'Start with one doctor. Grow to a polyclinic.', body: 'Solo and multi-doctor clinics run the same workflow — you just add seats later.' }}
      footer={<p className="small muted center">Already have an account? <Link to="/login">Sign in</Link></p>}
    >
      {inviteToken ? (
        <div className="row" style={{ gap: 9, background: 'var(--brand-50)', color: 'var(--brand-700)', padding: '11px 12px', borderRadius: 5, alignItems: 'flex-start' }}>
          <UserPlus size={15} style={{ marginTop: 2, flex: 'none' }} />
          <div className="tiny">
            <strong style={{ display: 'block', marginBottom: 2 }}>You are accepting an invitation</strong>
            Sign up with <strong>the address the invitation was sent to</strong> — any other address has no seat waiting for it.
          </div>
        </div>
      ) : null}

      {!configured ? (
        <div className="row" style={{ gap: 9, background: 'var(--warn-bg)', color: 'var(--warn)', padding: '11px 12px', borderRadius: 5, alignItems: 'flex-start' }}>
          <TriangleAlert size={15} style={{ marginTop: 2, flex: 'none' }} />
          <div className="tiny">
            <strong style={{ display: 'block', marginBottom: 2 }}>Supabase is not configured on this build</strong>
            Account creation is disabled. <Link to="/app/dashboard">Open the demo clinic</Link> to try every feature.
          </div>
        </div>
      ) : null}
      {error || localError ? (
        <div className="row" style={{ gap: 8, background: 'var(--danger-bg)', color: 'var(--danger)', padding: '10px 12px', borderRadius: 5 }} role="alert">
          <TriangleAlert size={15} /> <span className="small">{localError || error}</span>
        </div>
      ) : null}

      <form className="stack" onSubmit={submit} noValidate>
        <Field label="Your name" htmlFor="fullName" hint="Shown to staff as the clinic owner">
          <Input id="fullName" value={form.fullName} onChange={set('fullName')} placeholder="Dr. Anita Rao" autoComplete="name" disabled={!configured} />
        </Field>
        {inviteToken ? null : (
          <Field label="Clinic name" htmlFor="clinicName">
            <Input id="clinicName" value={form.clinicName} onChange={set('clinicName')} placeholder="Sunrise Multispecialty OPD" autoComplete="organization" disabled={!configured} />
          </Field>
        )}
        <Field label="Work email" htmlFor="signup-email">
          <Input id="signup-email" type="email" value={form.email} onChange={set('email')} placeholder="you@clinic.in" autoComplete="email" disabled={!configured} />
        </Field>
        <Field label="Password" htmlFor="signup-password" hint="At least 8 characters">
          <Input id="signup-password" type="password" value={form.password} onChange={set('password')} placeholder="••••••••" autoComplete="new-password" disabled={!configured} />
        </Field>
        <Button type="submit" variant="primary" size="lg" block loading={busy} disabled={!configured} icon={ArrowRight}>
          {inviteToken ? 'Create account and join' : 'Create clinic account'}
        </Button>
        <p className="tiny faint">
          By continuing you agree to keep patient data accurate and share only with authorised staff. myClinic never sells clinic or patient data.
        </p>
      </form>
    </AuthShell>
  );
}
