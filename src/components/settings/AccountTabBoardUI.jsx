/**
 * My account, rebuilt with BoardUI components — the Phase 2 pilot.
 *
 * Behaviour, copy and validation are the same as AccountTab.jsx; what changes is
 * the field and button layer: React Aria labels, hints, focus handling and
 * disabled states instead of the app's own Input/Button. The surrounding Card
 * and CardHead stay, because a page-by-page migration mixes both for a while.
 *
 * Rendered only when the `?ui=boardui` flag is on (src/lib/ui-flag.mjs).
 */
import { ExternalLink, LogOut, Save, ShieldCheck, UserRound } from 'lucide-react';
import { useNavigate } from 'react-router';
import { Button as BoardButton } from '../base/buttons/button.tsx';
import { Input as BoardInput } from '../base/input/input.tsx';
import { Card, CardHead, useToast } from '../ui.jsx';
import { useAuth } from '../../lib/auth-context.jsx';

export default function AccountTabBoardUI({ profile, setProfile, pw, setPw, saveProfile, saving }) {
  const navigate = useNavigate();
  const toast = useToast();
  const { user, configured, updatePassword, signOut } = useAuth();

  return (
    <div className="stack" style={{ gap: 16 }}>
      <Card>
        <CardHead title="My account" sub={user?.email ?? 'Demo workspace — no live account'} icon={UserRound}
          action={<BoardButton size="small" variant="primary" onClick={() => saveProfile('account')} disabled={saving}>{saving ? 'Saving…' : 'Save'}</BoardButton>} />
        <div className="card-body">
          <div className="form-grid">
            <BoardInput
              label="Full name"
              value={profile.full_name}
              onChange={(value) => setProfile((p) => ({ ...p, full_name: value }))}
            />
            <BoardInput
              label="Designation"
              placeholder="Consultant Physician"
              value={profile.designation}
              onChange={(value) => setProfile((p) => ({ ...p, designation: value }))}
            />
            <BoardInput
              label="Phone"
              inputMode="tel"
              value={profile.phone}
              onChange={(value) => setProfile((p) => ({ ...p, phone: value }))}
            />
            <BoardInput
              label="Email"
              hint={configured ? 'Change this in Supabase Auth' : 'Available once Supabase is connected'}
              value={user?.email ?? 'demo@myclinic.app'}
              isDisabled
            />
          </div>
        </div>
      </Card>

      {configured ? (
        <Card>
          <CardHead title="Password" sub="Use at least 8 characters" icon={ShieldCheck} />
          <div className="card-body stack">
            <div className="form-grid">
              <BoardInput
                label="New password"
                type="password"
                autoComplete="new-password"
                value={pw.next}
                onChange={(value) => setPw((p) => ({ ...p, next: value }))}
              />
              <BoardInput
                label="Confirm password"
                type="password"
                autoComplete="new-password"
                value={pw.confirm}
                onChange={(value) => setPw((p) => ({ ...p, confirm: value }))}
              />
            </div>
            <div>
              <BoardButton variant="secondary" size="small" onClick={async () => {
                if (pw.next.length < 8) { toast.error('Use at least 8 characters.'); return; }
                if (pw.next !== pw.confirm) { toast.error('Passwords do not match.'); return; }
                try { await updatePassword(pw.next); toast.success('Password updated.'); setPw({ next: '', confirm: '' }); }
                catch (e) { toast.error(e.message ?? 'Could not update the password.'); }
              }}>Update password</BoardButton>
            </div>
            <div className="row" style={{ borderTop: '1px solid var(--border)', paddingTop: 12 }}>
              <span className="small muted">Signed in as {user?.email}</span>
              <span className="spacer" />
              <BoardButton size="small" variant="secondary" onClick={async () => { try { await signOut(); navigate('/'); } catch (e) { toast.error(e.message ?? 'Could not sign out.'); } }}>Sign out</BoardButton>
            </div>
          </div>
        </Card>
      ) : (
        <Card className="pad">
          <p className="small muted">Signing in, password changes and email confirmation activate once Supabase keys are configured.</p>
          <BoardButton size="small" variant="secondary" style={{ marginTop: 10 }} onClick={() => navigate('/setup')}>Open setup guide</BoardButton>
        </Card>
      )}
    </div>
  );
}
