import { useMemo, useRef, useState } from 'react';
import { useStore } from '../lib/store.jsx';
import { useWorkspaceGuard } from '../lib/use-workspace-guard.js';
import { ArrowLeft } from 'lucide-react';
import { useToast } from './ui.jsx';
import { useKit } from './uikit/KitContext.jsx';
import { BLOOD_GROUPS, CHRONIC_TAGS, GENDERS, ageLabel, validatePatient } from '../lib/logic.mjs';
import { localISO } from '../lib/dates.mjs';

const blank = {
  full_name: '', phone: '', email: '', gender: 'Female', dob: '', age_years: '',
  blood_group: '', address: '', city: '', emergency_contact: '', tags: [], allergies: '', notes: '',
  guardian_name: '', guardian_phone: '', guardian_relation: '',
  wa_opt_in: true, wa_opt_out_at: null,
};

export default function PatientForm({ onClose, patient, onCreated }) {
  const { Button, Field, Input, Select, Textarea } = useKit();
  const store = useStore();
  const toast = useToast();
  const [draft, setDraft] = useState(() => ({ ...blank, ...(patient ?? {}) }));
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const allowLeave = useWorkspaceGuard(draft, savingRef);

  const set = (key) => (e) => setDraft((d) => ({ ...d, [key]: e.target?.value ?? e }));
  const toggleTag = (tag) => setDraft((d) => ({ ...d, tags: d.tags.includes(tag) ? d.tags.filter((t) => t !== tag) : [...d.tags, tag] }));

  // The patient code is allocated by the database (schema 29), so a new record has no number
  // to show yet. Guessing one here is what the old allocator did — and it guessed from
  // whatever this browser happened to have cached.
  const nextCode = useMemo(() => patient?.code ?? null, [patient]);

  async function submit(e) {
    e?.preventDefault();
    if (savingRef.current) return;
    const found = validatePatient(draft);
    setErrors(found);
    if (Object.keys(found).length) return;
    savingRef.current = true;
    setSaving(true);
    try {
      const payload = {
        full_name: draft.full_name.trim(),
        phone: draft.phone.trim(),
        email: draft.email.trim(),
        gender: draft.gender,
        dob: draft.dob || null,
        age_years: draft.dob || draft.age_years === '' || draft.age_years == null ? null : Number(draft.age_years),
        blood_group: draft.blood_group,
        address: draft.address.trim(),
        city: draft.city.trim(),
        emergency_contact: draft.emergency_contact.trim(),
        // DPDP §9: who consented on behalf of a patient under 18 (schema 28). Recorded, not
        // verified — the sentence under the fields says so rather than implying more.
        guardian_name: (draft.guardian_name ?? '').trim(),
        guardian_phone: (draft.guardian_phone ?? '').trim(),
        guardian_relation: (draft.guardian_relation ?? '').trim(),
        tags: draft.tags,
        allergies: draft.allergies.trim(),
        notes: draft.notes.trim(),
        ...(!patient ? { archived: false } : {}),
        // Consent is stamped when it is withdrawn, and cleared if the patient
        // changes their mind — the date is what makes the log defensible.
        wa_opt_in: draft.wa_opt_in !== false,
        wa_opt_out_at: draft.wa_opt_in === false
          ? (draft.wa_opt_out_at || new Date().toISOString())
          : null,
      };
      // One call, one answer: in a live workspace `savePatient` is an RPC that allocates the
      // code and returns the committed row; in the demo it writes locally as it always did.
      const saved = await store.savePatient(payload, patient ? { id: patient.id } : {});
      toast.success(patient
        ? 'Patient record saved by the server.'
        : `${saved.full_name ?? payload.full_name} registered as ${saved.code}.`);
      allowLeave();
      onCreated?.(saved);
    } catch (err) {
      toast.error(err.message ?? 'Could not save the patient.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  return (
    <div className="page consultation-workspace">
      <header className="consultation-workspace-head">
        <Button variant="ghost" icon={ArrowLeft} onClick={onClose} type="button">Back</Button>
        <div><h1>{patient ? 'Edit patient' : 'Register a patient'}</h1><p className="small muted">{nextCode ? `Patient ID ${nextCode}` : 'Patient ID allocated by the server on save'}</p></div>
      </header>
      <div className="consultation-workspace-body card pad stack">
      <form className="stack" onSubmit={submit} noValidate>
        <div className="form-grid">
          <Field label="Full name *" error={errors.full_name} className="span-2">
            <Input value={draft.full_name} onChange={set('full_name')} placeholder="e.g. Meera Iyer" error={errors.full_name} autoComplete="off" />
          </Field>
          <Field label="Mobile number" error={errors.phone} hint="Used for reminders and recalls">
            <Input value={draft.phone} onChange={set('phone')} placeholder="+91 98200 00000" inputMode="tel" error={errors.phone} />
          </Field>
          <Field label="WhatsApp" hint="Off means no token, bill, slip or reminder is offered for this patient">
            <label className="row small" style={{ gap: 8, alignItems: 'center', minHeight: 38 }}>
              <input
                type="checkbox"
                checked={draft.wa_opt_in !== false}
                onChange={(e) => setDraft((d) => ({ ...d, wa_opt_in: e.target.checked }))}
              />
              <span>{draft.wa_opt_in === false ? 'Opted out — call instead' : 'Happy to receive messages'}</span>
            </label>
          </Field>
          <Field label="Email" error={errors.email}>
            <Input value={draft.email} onChange={set('email')} placeholder="name@example.com" type="email" error={errors.email} />
          </Field>
          <Field label="Gender">
            <Select value={draft.gender} onChange={set('gender')}>{GENDERS.map((g) => <option key={g}>{g}</option>)}</Select>
          </Field>
          <Field label="Date of birth" error={errors.dob} hint={draft.dob ? ageLabel(draft) : 'Age is calculated automatically'}>
            <Input type="date" value={draft.dob ?? ''} onChange={set('dob')} max={localISO()} error={errors.dob} />
          </Field>
          {!draft.dob ? (
            <Field label="Approx. age (years)" error={errors.age_years}>
              <Input type="number" min="0" max="130" value={draft.age_years ?? ''} onChange={set('age_years')} placeholder="e.g. 34" error={errors.age_years} />
            </Field>
          ) : null}
          <Field label="Blood group">
            <Select value={draft.blood_group} onChange={set('blood_group')}>
              <option value="">Unknown</option>
              {BLOOD_GROUPS.map((b) => <option key={b}>{b}</option>)}
            </Select>
          </Field>
          <Field label="City">
            <Input value={draft.city} onChange={set('city')} placeholder="Mumbai" />
          </Field>
          <Field label="Emergency contact">
            <Input value={draft.emergency_contact} onChange={set('emergency_contact')} placeholder="Name / phone" />
          </Field>
          {/* A child's record needs the adult who consented to it, not just their own name. */}
          <Field label="Parent or guardian" hint="For a patient under 18">
            <Input value={draft.guardian_name ?? ''} onChange={set('guardian_name')} placeholder="Name" autoComplete="off" />
          </Field>
          <Field label="Guardian phone">
            <Input value={draft.guardian_phone ?? ''} onChange={set('guardian_phone')} placeholder="10-digit mobile" inputMode="tel" />
          </Field>
          <Field label="Relationship" hint="Mother, father, guardian…">
            <Input value={draft.guardian_relation ?? ''} onChange={set('guardian_relation')} placeholder="Mother" />
          </Field>
          <Field label="Address" className="span-2">
            <Input value={draft.address} onChange={set('address')} placeholder="Flat, street, area" />
          </Field>
        </div>

        <Field label="Chronic conditions & flags" hint="Visible on the patient chart and in consultations">
          <div className="row wrap" style={{ gap: 6 }}>
            {CHRONIC_TAGS.map((tag) => {
              const active = draft.tags.includes(tag);
              return (
                <button key={tag} type="button" className="badge" onClick={() => toggleTag(tag)} style={{ cursor: 'pointer', background: active ? 'var(--brand-50)' : 'var(--surface-2)', color: active ? 'var(--brand-600)' : 'var(--muted)', border: `1px solid ${active ? 'var(--brand-300)' : 'transparent'}`, minHeight: 28 }}>
                  {tag}
                </button>
              );
            })}
          </div>
        </Field>

        <div className="form-grid">
          <Field label="Known allergies">
            <Input value={draft.allergies} onChange={set('allergies')} placeholder="Penicillin, sulfa…" />
          </Field>
          <Field label="Internal notes" className="span-2">
            <Textarea value={draft.notes} onChange={set('notes')} placeholder="Anything the next doctor should know" rows={2} />
          </Field>
        </div>

        <p className="tiny faint">
          Only your clinic’s staff can view this record. Nothing is shared with third parties, and the record is never deleted automatically.
        </p>
      </form>
      </div>
      <div className="consultation-workspace-actions">
        <Button variant="ghost" onClick={onClose} disabled={saving} type="button">Cancel</Button>
        <Button variant="primary" onClick={submit} loading={saving} type="button">{patient ? 'Save changes' : 'Register patient'}</Button>
      </div>
    </div>
  );
}
