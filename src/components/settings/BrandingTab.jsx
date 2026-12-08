/**
 * Logos & branding: the two uploads, the live preview and the note about where the
 * files are stored. Extracted verbatim from Settings.jsx in v1.30.0
 * (docs/ARCHITECTURE.md §3 step 4) — markup and copy unchanged.
 */

import { can } from '../../lib/permissions.js';
import { BrandMark, BrandingFields } from '../Branding.jsx';
import { Card, CardHead, SaveBar } from '../ui.jsx';
import { useKit } from '../uikit/KitContext.jsx';
import { ImagePlus, Save, ShieldCheck } from 'lucide-react';
import { useStore } from '../../lib/store.jsx';

export default function BrandingTab({ clinic, setClinic, saveClinic, saving, profile }) {
  const { Button } = useKit();
  const store = useStore();
  const role = store.role ?? null;
  const canEdit = Boolean(store.currentStaff) && store.currentStaff.active !== false && can(role, 'clinic:settings');
  return (
    <>
        <Card>
          <CardHead
            title="Logos & branding"
            sub="Used on prescriptions, invoices, and ready for WhatsApp and email"
            icon={ImagePlus}
          />
          <div className="card-body stack" style={{ gap: 14 }}>
            {!can(role, 'clinic:settings') ? (
              <div className="row small" style={{ gap: 8, background: 'var(--warn-bg)', color: 'var(--warn)', padding: '9px 12px', borderRadius: 5 }}>
                <ShieldCheck size={14} />
                <span>Only the clinic owner can change branding.</span>
              </div>
            ) : null}

            <div className="branding-preview">
              <div className="row" style={{ gap: 10 }}>
                <BrandMark clinic={clinic} size={44} />
                <div>
                  <div className="strong">{clinic.name || 'Your clinic'}</div>
                  <div className="tiny faint">How the clinic appears across myClinic</div>
                </div>
              </div>
              <div className="branding-preview-note tiny muted">
                Upload a square logo for avatars and profile photos, and a wide one for letterheads.
                Either can stand in for the other, so one upload is enough to get started.
              </div>
            </div>

            <BrandingFields
              clinic={{ ...clinic, name: store.clinic?.name }}
              nameReadOnly
              disabled={!canEdit || saving || store.mode === 'live'}
              onChange={(patch) => setClinic((c) => ({ ...c, ...patch }))}
            />

            <div className="row small" style={{ gap: 8, background: 'var(--surface-2)', padding: '10px 12px', borderRadius: 5 }}>
              <ShieldCheck size={14} className="muted" />
              <span className="muted">
                Logos are resized in your browser and stored with the clinic, so they print correctly
                offline and are covered by the same access rules as the rest of your clinic data.
              </span>
            </div>
            <SaveBar note="Both marks and the document switch save together.">
              <Button variant="primary" icon={Save} onClick={() => saveClinic('branding')} loading={saving} disabled={!canEdit || store.mode === 'live'}>Save</Button>
            </SaveBar>
          </div>
        </Card>
    </>
  );
}
