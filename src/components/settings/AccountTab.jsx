/**
 * My account: the signed-in person's details, the password form and sign-out.
 * Extracted verbatim from Settings.jsx in v1.30.0 (docs/ARCHITECTURE.md §3 step 4) —
 * markup and copy unchanged.
 */

import { Avatar, Card, CardHead, SaveBar } from '../ui.jsx';
import { useKit } from '../uikit/KitContext.jsx';
import { ExternalLink, LogOut, Save, ShieldCheck, UserRound } from 'lucide-react';
import { useNavigate } from 'react-router';
import { useToast } from '../ui.jsx';
import { useAuth } from '../../lib/auth-context.jsx';
import { useSignOutFlow } from '../SignOutDialog.jsx';
import { useStore } from '../../lib/store.jsx';
import TwoStepCard from '../TwoStepCard.jsx';

export default function AccountTab({ profile, setProfile, pw, setPw, saveProfile, saving }) {
  const { Button, Field, Input } = useKit();
  const navigate = useNavigate();
  const toast = useToast();
  const { user, configured, updatePassword } = useAuth();
  const signOutFlow = useSignOutFlow();
  const store = useStore();
  return (
    <>
        <div className="stack" style={{ gap: 16 }}>
          <Card>
            <CardHead title="My account" sub={user?.email ?? 'Demo workspace — no live account'} icon={UserRound} />
            <div className="card-body">
              {/* The reference opens with the face and the name; here the face is your
                  initials, and the line under it says where the name is printed. */}
              <div className="settings-identity">
                <Avatar name={profile.full_name || 'You'} size="lg" />
                <div className="settings-identity-text">
                  <strong>{profile.full_name || 'Add your name'}</strong>
                  <span className="small muted">
                    {[profile.designation, store.clinic?.name].filter(Boolean).join(' · ') || 'Printed on the prescriptions you sign'}
                  </span>
                </div>
              </div>
              <div className="form-grid">
                <Field label="Full name"><Input value={profile.full_name} onChange={(e) => setProfile((p) => ({ ...p, full_name: e.target.value }))} /></Field>
                <Field label="Designation"><Input value={profile.designation} onChange={(e) => setProfile((p) => ({ ...p, designation: e.target.value }))} placeholder="Consultant Physician" /></Field>
                <Field label="Phone"><Input value={profile.phone} onChange={(e) => setProfile((p) => ({ ...p, phone: e.target.value }))} inputMode="tel" /></Field>
                <Field label="Email" hint={configured ? 'Change this in Supabase Auth' : 'Available once Supabase is connected'}>
                  <Input value={user?.email ?? 'demo@myclinic.app'} disabled />
                </Field>
              </div>
              <SaveBar note="Your name and designation are printed on every prescription you sign.">
                <Button variant="primary" icon={Save} onClick={() => saveProfile('account')} loading={saving}>Save</Button>
              </SaveBar>
            </div>
          </Card>

          {configured ? (
            <Card>
              <CardHead title="Password" sub="Use at least 8 characters" icon={ShieldCheck} />
              <div className="card-body stack">
                <div className="form-grid">
                  <Field label="New password"><Input type="password" value={pw.next} onChange={(e) => setPw((p) => ({ ...p, next: e.target.value }))} autoComplete="new-password" /></Field>
                  <Field label="Confirm password"><Input type="password" value={pw.confirm} onChange={(e) => setPw((p) => ({ ...p, confirm: e.target.value }))} autoComplete="new-password" /></Field>
                </div>
                <div>
                  <Button variant="subtle" icon={Save} onClick={async () => {
                    if (pw.next.length < 8) { toast.error('Use at least 8 characters.'); return; }
                    if (pw.next !== pw.confirm) { toast.error('Passwords do not match.'); return; }
                    try { await updatePassword(pw.next); toast.success('Password updated.'); setPw({ next: '', confirm: '' }); }
                    catch (e) { toast.error(e.message ?? 'Could not update the password.'); }
                  }}>Update password</Button>
                </div>
                <div className="row" style={{ borderTop: '1px solid var(--border)', paddingTop: 12 }}>
                  <span className="small muted">Signed in as {user?.email}</span>
                  <span className="spacer" />
                  <Button size="sm" variant="ghost" icon={LogOut} onClick={signOutFlow.start}>Sign out</Button>
                </div>
              </div>
            </Card>
          ) : (
            <Card className="pad">
              <p className="small muted">Signing in, password changes and email confirmation activate once Supabase keys are configured.</p>
              <Button size="sm" variant="subtle" icon={ExternalLink} style={{ marginTop: 10 }} onClick={() => navigate('/setup')}>Open setup guide</Button>
            </Card>
          )}

          {/* SEC-07. Sits under the password, because it is the second half of the same
              question: what it takes to become this person. Shown in a demo build too —
              the card is where the setting will live, and it says so. */}
          <TwoStepCard role={store.role ?? 'owner'} />
        </div>
      {signOutFlow.dialog}
    </>
  );
}
