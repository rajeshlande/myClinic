import { useMemo, useState, useEffect, useRef } from 'react';
import { useBlocker } from 'react-router';
import {
  ArrowLeft, HeartPulse, Languages, Pill, Plus, Stethoscope, Trash2, FileText, ShieldAlert, Save, History, X, AlertTriangle, Info, CheckCircle2, Sparkles,
} from 'lucide-react';
import MedicinePicker from './MedicinePicker.jsx';
import {
  FORMULARY_VERSION, SCHEDULES, checkPrescriptionSafety, medicineToLine, recentMedicines, requiresAcknowledgement,
} from '../lib/medicines.mjs';
import { useStore } from '../lib/store.jsx';
import { canAutoPriceConsultation, linkedConsultationInvoices } from '../lib/consultation-screen.mjs';
import { can } from '../lib/permissions.js';
import { useToast, Badge, IconButton } from './ui.jsx';
import { useKit } from './uikit/KitContext.jsx';
import { addDays, ageLabel, formatDate, formatMoney, feeForVisit, invoiceNumber, nextRxNumber, today, validateConsultation } from '../lib/logic.mjs';
import {
  FREQUENCIES, FREQUENCY_SHORTHAND, PATTERN_PRESETS, RELATIONS, RX_LANGUAGES,
  doseChoicesFor, dosePattern, durationInDays, formatDosePattern, frequencyForPattern,
  parseDosePattern, patientInstruction,
} from '../lib/rx-language.js';

const blankVitals = { temperature_c: '', pulse_bpm: '', bp_systolic: '', bp_diastolic: '', spo2: '', weight_kg: '', height_cm: '' };
const newDrug = () => ({
  drug: '', dose: '1 tablet', frequency: 'Twice a day', duration: '5 days', instructions: 'After food',
  // Empty until the doctor writes a pad pattern (1-0-1); the frequency words stand
  // until then, and typing a pattern that implies a frequency keeps the two in step.
  pattern: '',
  medicine_id: null, salt: '', form: '', schedule: null,
});
const DURATIONS = ['3 days', '5 days', '7 days', '10 days', '14 days', '1 month', '2 months'];
const DOSES = ['1 tablet', '½ tablet', '2 tablets', '5 ml', '10 ml', '1 puff', '1 capsule', '1 sachet', 'As directed'];

// Reference ranges shown next to each vital input (adult, indicative).
const VITAL_RANGE = {
  temperature_c: { label: 'normal 97–99 °F', unit: '°F' },
  pulse_bpm: { label: 'normal 60–100 bpm', unit: 'bpm' },
  bp_systolic: { label: 'normal 90–120', unit: 'mmHg' },
  bp_diastolic: { label: 'normal 60–80', unit: 'mmHg' },
  spo2: { label: 'normal 95–100 %', unit: '%' },
  weight_kg: { label: 'adult reference', unit: 'kg' },
};


export default function ConsultationForm({ onClose, appointment, patient, onSaved }) {
  const { Button, Field, Input, Select, Textarea } = useKit();
  const store = useStore();
  const toast = useToast();
  const formRef = useRef(null);
  const dirtyRef = useRef(false);
  const savingRef = useRef(false);

  const initialDraft = () => ({
    complaint: appointment?.reason ?? '',
    examination: '',
    diagnoses: '',
    advice: '',
    investigations: '',
    vitals: { ...blankVitals },
    prescription: [newDrug()],
    follow_up_on: '',
    rx_language: activePatient?.preferred_language ?? 'en',
  });
  const [localPatient, setLocalPatient] = useState(null);
  const activePatient = patient ?? localPatient;

  const [draft, setDraft] = useState(initialDraft());
  const [errors, setErrors] = useState({});
  const [historyOpen, setHistoryOpen] = useState(false);
  // Safety acknowledgements survive re-renders: keyed by the warning's stable id.
  const [acked, setAcked] = useState({});
  // A doctor sees the chart, not the counter (schema 10 denies them invoices), so
  // the form offers "Save notes" and nothing that would be refused.
  const canBill = can(store.role ?? 'owner', 'invoice:create');
  const recent = useMemo(() => recentMedicines(store.consultations, 40), [store.consultations]);
  const safety = useMemo(
    () => checkPrescriptionSafety(draft.prescription, { allergies: activePatient?.allergies }),
    [draft.prescription, activePatient],
  );
  const blockers = useMemo(() => requiresAcknowledgement(safety).filter((w) => !acked[w.id]), [safety, acked]);
  const [saving, setSaving] = useState(false);
  const [patientQuery, setPatientQuery] = useState('');
  const last = useMemo(() => {
    const list = store.consultations.filter((c) => c.patient_id === activePatient?.id).sort((a, b) => b.visited_on.localeCompare(a.visited_on));
    return list[0] ?? null;
  }, [store.consultations, activePatient]);

  const history = useMemo(() => store.consultations
    .filter((c) => c.patient_id === activePatient?.id)
    .sort((a, b) => String(b.visited_on).localeCompare(String(a.visited_on))), [store.consultations, activePatient]);

  const doctor = store.doctors.find((d) => d.id === appointment?.doctor_id) ?? store.currentStaff;
  const set = (key) => (e) => setDraft((d) => ({ ...d, [key]: e.target?.value ?? e }));
  const setVital = (key) => (e) => setDraft((d) => ({ ...d, vitals: { ...d.vitals, [key]: e.target.value } }));
  const setDrug = (index, key) => (e) => setDraft((d) => ({
    ...d,
    prescription: d.prescription.map((rx, i) => {
      if (i !== index) return rx;
      // Editing the name by hand detaches the line from the catalogue: a changed
      // drug must never keep the old drug's molecule, schedule or safety identity.
      if (key === 'drug') return { ...rx, drug: e.target.value, medicine_id: null, salt: '', form: '', schedule: null };
      // A pattern is the more specific statement, so it rewrites the words when it
      // implies them (1-0-1 → Twice a day); touching the words clears the pattern.
      if (key === 'pattern') {
        const pattern = e.target.value;
        const implied = frequencyForPattern(pattern);
        return { ...rx, pattern, ...(implied ? { frequency: implied } : {}) };
      }
      if (key === 'frequency') return { ...rx, frequency: e.target.value, pattern: '' };
      return { ...rx, [key]: e.target.value };
    }),
  }));

  // Protect both browser unload and in-app navigation (including browser Back).
  // The router blocks navigation before the consultation component unmounts.
  dirtyRef.current = JSON.stringify(initialDraft()) !== JSON.stringify(draft);
  const blocker = useBlocker(() => dirtyRef.current || savingRef.current);
  useEffect(() => {
    const onBeforeUnload = (e) => {
      if (dirtyRef.current || savingRef.current) { e.preventDefault(); e.returnValue = ''; }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);
  useEffect(() => {
    if (blocker.state !== 'blocked') return;
    if (savingRef.current) {
      window.alert('Please wait for the consultation to finish saving before leaving.');
      blocker.reset();
    } else if (window.confirm('You have unsaved consultation notes. Discard them?')) {
      blocker.proceed();
    } else {
      blocker.reset();
    }
  }, [blocker]);

  // Cmd/Ctrl + Enter saves from anywhere inside the consultation workspace.
  useEffect(() => {
    const node = formRef.current;
    if (!node) return undefined;
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        e.preventDefault();
        submit(false);
      }
    };
    node.addEventListener('keydown', onKey);
    return () => node.removeEventListener('keydown', onKey);
  }, [draft, activePatient, safety, acked]);

  async function submit(createInvoice = false) {
    if (savingRef.current) return;
    if (!activePatient) { toast.error('Choose a patient first.'); return; }
    const found = validateConsultation({ ...draft, complaint: draft.complaint });
    // A pattern the slip cannot read is a pattern the chemist cannot follow: refuse
    // it here rather than print the words and quietly drop what the doctor typed.
    const badPattern = draft.prescription.findIndex((rx) => rx.drug.trim() && rx.pattern.trim() && !parseDosePattern(rx.pattern));
    if (badPattern >= 0) {
      found.prescription = `Drug ${badPattern + 1}: write the dose pattern as 1-0-1 (morning–afternoon–night).`;
    }
    setErrors(found);
    if (Object.keys(found).length) return;
    // A high-severity finding has to be seen and accepted — never silently sent.
    if (blockers.length) {
      toast.error(`Review ${blockers.length} safety alert${blockers.length === 1 ? '' : 's'} before saving.`);
      return;
    }
    if (createInvoice && !canAutoPriceConsultation(appointment?.kind)) {
      toast.error('Save notes without billing and review the visit type and any existing invoices before billing manually.');
      return;
    }
    if (createInvoice && store.mode === 'demo' && appointment && linkedConsultationInvoices({ appointment_id: appointment.id, patient_id: activePatient.id }, store.invoices).length) {
      toast.error('An invoice is already associated with this appointment. Save notes without billing and review the existing invoice.');
      return;
    }
    savingRef.current = true;
    setSaving(true);
    try {
      const vitals = Object.fromEntries(Object.entries(draft.vitals).filter(([, v]) => v !== '' && v != null).map(([k, v]) => [k, Number(v)]));
      // Neither number is minted here any more: `rx_number` and the invoice number are allocated by the
      // database under a row lock, because a count of the rows this browser can see is not a series.
      const payload = {
        patient_id: activePatient?.id,
        doctor_id: doctor?.id,
        appointment_id: appointment?.id ?? null,
        visited_on: today(),
        complaint: draft.complaint.trim(),
        examination: draft.examination.trim(),
        diagnoses: draft.diagnoses.split(',').map((d) => d.trim()).filter(Boolean),
        advice: draft.advice.trim(),
        // Tests advised at this visit (schema 16): their own list, so the slip can
        // print them under their own heading and the next visit can read them back.
        investigations: draft.investigations.split(',').map((x) => x.trim()).filter(Boolean),
        vitals,
        prescription: draft.prescription
          .filter((rx) => rx.drug.trim())
          .map((rx) => {
            const slots = parseDosePattern(rx.pattern);
            return { ...rx, pattern: slots ? formatDosePattern(slots) : '' };
          }),
        rx_language: draft.rx_language,
        // What the safety engine said, and which findings the doctor accepted.
        rx_safety: {
          formulary: FORMULARY_VERSION,
          checked_at: new Date().toISOString(),
          warnings: safety.map(({ id, severity, title }) => ({ id, severity, title })),
          acknowledged: safety.filter((w) => acked[w.id]).map((w) => w.id),
        },
        follow_up_on: draft.follow_up_on || null,
        follow_up_done: false,
      };
      let saved;
      let raised = null;
      if (store.mode === 'live') {
        // One transaction, or none of it: the chart entry, the prescription number, the appointment
        // status, and — when the desk asked and the visit can be priced — the draft invoice. The
        // server answers with the rows it committed, and the screen shows those, not the draft.
        const answer = await store.saveConsultation(payload, {
          patientId: activePatient?.id,
          doctorId: doctor?.id,
          appointmentId: appointment?.id ?? null,
          createInvoice: createInvoice && canBill,
        });
        saved = answer.row;
        raised = answer.invoice;
        toast.success(raised
          ? `Consultation saved and invoice ${raised.number} raised.`
          : 'Consultation saved to the patient chart.');
      } else {
        // The demo workspace is fictional and has no server to confirm anything, so the local paths stay.
        saved = await store.create('consultations', {
          ...payload,
          rx_number: nextRxNumber(store.consultations),
          rx_version: 1,
        });
        if (appointment) await store.update('appointments', appointment.id, { status: 'completed' });
        if (createInvoice && canBill) {
          const fee = feeForVisit({ doctor, clinic: store.clinic, kind: appointment?.kind });
          const count = store.invoices.length + 1;
          raised = await store.create('invoices', {
            number: invoiceNumber(count, today()),
            patient_id: activePatient?.id,
            doctor_id: doctor?.id ?? null,
            appointment_id: appointment?.id ?? null,
            consultation_id: saved.id,
            issued_on: today(),
            lines: [{ service_id: 'svc-consult', name: 'Consultation', category: 'Consultation', qty: 1, rate_paise: fee, discount: 0, tax_rate: 0, total: fee }],
            subtotal_paise: fee, discount_paise: 0, tax_paise: 0, total_paise: fee, paid_paise: 0,
            method: 'cash', status: 'unpaid', notes: '',
          });
          toast.success('Consultation saved and an invoice was raised.');
        } else {
          toast.success('Consultation saved to the patient chart.');
        }
      }
      dirtyRef.current = false;
      // The caller gets both records: the chart shows the consultation, the
      // counter continues straight into collecting on the invoice it raised.
      onSaved?.(saved, raised);
    } catch (e) {
      toast.error(e.message ?? 'Could not save the consultation.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  const fee = feeForVisit({ doctor, clinic: store.clinic, kind: appointment?.kind });

  // Patient not explicitly chosen yet — show a selector instead of silently defaulting.
  const patientSelector = !patient ? (
    <Field label="Patient *">
      <Select
        value={patientQuery}
        onChange={(e) => {
          const nextId = e.target.value;
          if (nextId !== patientQuery && dirtyRef.current && !window.confirm('Changing patients will discard the unsaved consultation. Continue?')) return;
          const picked = store.patients.find((p) => p.id === nextId) ?? null;
          setPatientQuery(nextId);
          setLocalPatient(picked);
          setDraft({ ...initialDraft(), rx_language: picked?.preferred_language ?? 'en' });
          setAcked({});
          setErrors({});
        }}
        style={{ minWidth: 0 }}
      >
        <option value="">Choose a patient…</option>
        {store.patients.filter((p) => !p.archived).map((p) => <option key={p.id} value={p.id}>{p.full_name} · {p.code}</option>)}
      </Select>
    </Field>
  ) : null;

  const ageSex = activePatient ? (
    <span className="tiny muted">{ageLabel(activePatient)} · {activePatient.gender}</span>
  ) : null;
  const bloodGroup = activePatient?.blood_group ? <span className="tiny muted">Blood group {activePatient.blood_group}</span> : null;
  const allergies = activePatient?.allergies ? (
    <span className="tiny" style={{ color: 'var(--danger)', fontWeight: 600 }}>
      <ShieldAlert size={11} /> ALLERGY: {activePatient.allergies}
    </span>
  ) : null;

  return (
    <div className="page consultation-workspace" ref={formRef}>
      <header className="consultation-workspace-head">
        <Button variant="ghost" icon={ArrowLeft} onClick={onClose} type="button">Back</Button>
        <div>
          <h1>Consultation notes</h1>
          <p className="small muted">{activePatient ? `${activePatient.full_name} · ${activePatient.code}` : 'Select a patient first'}</p>
        </div>
      </header>
      <div className="consultation-workspace-body card pad stack">
      <p className="small muted">Notes are not saved as a draft. Leaving this page or closing the browser discards unsaved notes.</p>
      {canBill && !canAutoPriceConsultation(appointment?.kind) ? <p className="small muted">This visit needs manual billing review. Save notes without billing, then check the visit type and existing invoices.</p> : null}
      <div className="stack">
        {patientSelector}

        {activePatient ? (
          <div className="patient-context">
            <Badge tone="info" size="sm">Patient context</Badge>
            {ageSex} {bloodGroup} {allergies}
            {last ? (
              <span className="tiny faint ctx-last">
                <FileText size={11} /> Last visit {last.visited_on} · {(last.diagnoses ?? []).join(', ') || 'no diagnosis recorded'}
                {last.vitals?.bp_systolic ? ` · BP ${last.vitals.bp_systolic}/${last.vitals.bp_diastolic}` : ''}
              </span>
            ) : null}
            <Button
              size="sm" variant="subtle" icon={History} type="button"
              className="ctx-history"
              aria-expanded={historyOpen}
              onClick={() => setHistoryOpen((v) => !v)}
            >
              {historyOpen ? 'Hide history' : `History (${history.length})`}
            </Button>
          </div>
        ) : null}

        {historyOpen && activePatient ? (
          <section className="history-panel" aria-label="Previous patient history">
            <header className="history-head">
              <span className="label" style={{ margin: 0 }}><History size={13} /> Previous visits · {activePatient.full_name}</span>
              <span className="spacer" />
              <span className="tiny faint">{history.length} visit{history.length === 1 ? '' : 's'} on record</span>
              <button type="button" className="icon-btn plain sm" aria-label="Close history" onClick={() => setHistoryOpen(false)}>
                <X size={14} />
              </button>
            </header>
            {history.length ? (
              <div className="history-list">
                {history.map((v) => {
                  const vDate = v.visited_on;
                  const vit = v.vitals ?? {};
                  const drugs = (v.prescription ?? []).filter((r) => r?.drug);
                  const doctorName = store.doctors.find((d) => d.id === v.doctor_id)?.full_name ?? 'Doctor';
                  return (
                    <article key={v.id} className="history-visit">
                      <div className="history-visit-top">
                        <span className="strong small">{formatDate(vDate)}</span>
                        {vDate === today() ? <Badge tone="success" size="sm">Today</Badge> : null}
                        <span className="tiny faint">{doctorName}</span>
                        <span className="spacer" />
                        {v.follow_up_on ? (
                          <span className="tiny faint">
                            {v.follow_up_done ? 'Follow-up done' : `Follow-up ${formatDate(v.follow_up_on)}`}
                          </span>
                        ) : null}
                      </div>
                      {v.complaint ? <p className="history-line"><span className="history-key">Complaint</span> {v.complaint}</p> : null}
                      {(v.diagnoses ?? []).length ? (
                        <p className="history-line">
                          <span className="history-key">Diagnosis</span>
                          {(v.diagnoses ?? []).map((d) => <span key={d} className="tag">{d}</span>)}
                        </p>
                      ) : null}
                      {vit.bp_systolic || vit.pulse_bpm || vit.temperature_c || vit.spo2 || vit.weight_kg ? (
                        <p className="history-line">
                          <span className="history-key">Vitals</span>
                          <span className="tiny">
                            {[
                              vit.bp_systolic ? `BP ${vit.bp_systolic}/${vit.bp_diastolic}` : null,
                              vit.pulse_bpm ? `Pulse ${vit.pulse_bpm} bpm` : null,
                              vit.temperature_c ? `Temp ${vit.temperature_c} °F` : null,
                              vit.spo2 ? `SpO₂ ${vit.spo2}%` : null,
                              vit.weight_kg ? `Wt ${vit.weight_kg} kg` : null,
                            ].filter(Boolean).join(' · ')}
                          </span>
                        </p>
                      ) : null}
                      {drugs.length ? (
                        <p className="history-line">
                          <span className="history-key">Rx ({drugs.length})</span>
                          <span className="tiny">{drugs.map((r) => r.drug).join(' · ')}</span>
                        </p>
                      ) : null}
                      {v.examination ? <p className="history-line"><span className="history-key">Exam</span> <span className="tiny">{v.examination}</span></p> : null}
                      {v.advice ? <p className="history-line"><span className="history-key">Advice</span> <span className="tiny">{v.advice}</span></p> : null}
                    </article>
                  );
                })}
              </div>
            ) : (
              <p className="tiny faint" style={{ margin: '10px 0 2px' }}>No previous visits recorded for this patient — this is their first consultation.</p>
            )}
          </section>
        ) : null}

        <Field label="Presenting complaint *" error={errors.complaint}>
          <Textarea value={draft.complaint} onChange={set('complaint')} rows={2} placeholder="Onset, duration, severity, associated symptoms" />
        </Field>

        <div>
          <span className="label" style={{ marginBottom: 6, display: 'block' }}><HeartPulse size={13} /> Vitals</span>
          <div className="form-grid vitals-grid">
            <Field label="Temp °F" error={errors.temperature_c}>
              <div className="row wrap" style={{ gap: 6, alignItems: 'center' }}>
                <Input value={draft.vitals.temperature_c} onChange={setVital('temperature_c')} inputMode="decimal" placeholder="e.g. 98.6" />
                <span className="tiny faint">{VITAL_RANGE.temperature_c.label}</span>
              </div>
            </Field>
            <Field label="Pulse bpm" error={errors.pulse_bpm}>
              <div className="row wrap" style={{ gap: 6, alignItems: 'center' }}>
                <Input value={draft.vitals.pulse_bpm} onChange={setVital('pulse_bpm')} inputMode="numeric" placeholder="e.g. 78" />
                <span className="tiny faint">{VITAL_RANGE.pulse_bpm.label}</span>
              </div>
            </Field>
            <Field label="BP sys" error={errors.bp_systolic}>
              <div className="row wrap" style={{ gap: 6, alignItems: 'center' }}>
                <Input value={draft.vitals.bp_systolic} onChange={setVital('bp_systolic')} inputMode="numeric" placeholder="e.g. 120" />
                <span className="tiny faint">{VITAL_RANGE.bp_systolic.label}</span>
              </div>
            </Field>
            <Field label="BP dia" error={errors.bp_diastolic}>
              <div className="row wrap" style={{ gap: 6, alignItems: 'center' }}>
                <Input value={draft.vitals.bp_diastolic} onChange={setVital('bp_diastolic')} inputMode="numeric" placeholder="e.g. 80" />
                <span className="tiny faint">{VITAL_RANGE.bp_diastolic.label}</span>
              </div>
            </Field>
            <Field label="SpO₂ %" error={errors.spo2}>
              <div className="row wrap" style={{ gap: 6, alignItems: 'center' }}>
                <Input value={draft.vitals.spo2} onChange={setVital('spo2')} inputMode="numeric" placeholder="e.g. 98" />
                <span className="tiny faint">{VITAL_RANGE.spo2.label}</span>
              </div>
            </Field>
            <Field label="Weight kg" error={errors.weight_kg}>
              <div className="row wrap" style={{ gap: 6, alignItems: 'center' }}>
                <Input value={draft.vitals.weight_kg} onChange={setVital('weight_kg')} inputMode="decimal" placeholder="e.g. 64" />
                <span className="tiny faint">{VITAL_RANGE.weight_kg.label}</span>
              </div>
            </Field>
          </div>
        </div>

        <Field label="Examination findings">
          <Textarea value={draft.examination} onChange={set('examination')} rows={2} placeholder="Systemic examination, local findings" />
        </Field>

        <div className="form-grid">
          <Field label="Diagnosis / impression" hint="Comma separated"><Input value={draft.diagnoses} onChange={set('diagnoses')} placeholder="Acute pharyngitis, Vitamin D deficiency" /></Field>
          <Field label="Follow-up on" hint="Optional — leave blank if no follow-up was advised">
            <Input type="date" value={draft.follow_up_on} min={today()} onChange={set('follow_up_on')} />
          </Field>
        </div>

        <div className="form-grid">
          <Field label="Investigations advised" hint="Comma separated — printed on the slip">
            <Input
              value={draft.investigations}
              onChange={set('investigations')}
              placeholder="CBC, HbA1c, X-ray chest"
            />
          </Field>
          <Field label="Advice / plan">
            <Textarea value={draft.advice} onChange={set('advice')} rows={2} placeholder="Lifestyle, diet, red-flag instructions" />
          </Field>
        </div>

        <div>
          <div className="row wrap" style={{ marginBottom: 8, gap: 8 }}>
            <span className="label"><Pill size={13} /> Prescription</span>
            <span className="spacer" />
            <span className="row tiny muted" style={{ gap: 5 }}><Languages size={12} /> Instructions in</span>
            <Select
              aria-label="Prescription instruction language"
              value={draft.rx_language}
              onChange={(e) => setDraft((d) => ({ ...d, rx_language: e.target.value }))}
              style={{ width: 'auto', minWidth: 130 }}
            >
              {RX_LANGUAGES.map((l) => <option key={l.code} value={l.code}>{l.label} — {l.native}</option>)}
            </Select>
            <Button size="sm" variant="subtle" icon={Plus} onClick={() => setDraft((d) => ({ ...d, prescription: [...d.prescription, newDrug()] }))} type="button">Add drug</Button>
          </div>
          {errors.prescription ? (
            <p className="tiny" style={{ color: 'var(--danger)', marginBottom: 8, fontWeight: 600 }}>{errors.prescription}</p>
          ) : null}

          {/* What this clinic actually prescribes — not a generic template list. */}
          {recent.length ? (
            <div style={{ marginBottom: 8 }}>
              <span className="tiny eyebrow" style={{ marginBottom: 4, display: 'block' }}>
                <Sparkles size={10} /> Recently prescribed here
              </span>
              <div className="row wrap recent-chips" style={{ gap: 6 }}>
                {recent.slice(0, 6).map((line, i) => (
                  <Button
                    key={`${line.drug}-${i}`} size="sm" variant="subtle" type="button"
                    title={line.salt || line.drug}
                    onClick={() => setDraft((d) => ({ ...d, prescription: [...d.prescription, { ...newDrug(), ...line }] }))}
                  >
                    {line.drug}
                  </Button>
                ))}
              </div>
            </div>
          ) : null}

          {/* Safety findings sit above the drugs, where they are read before writing. */}
          {safety.length ? (
            <div className="rx-safety" role="status" aria-live="polite">
              {safety.map((w) => {
                const Icon = w.severity === 'high' ? AlertTriangle : w.severity === 'moderate' ? ShieldAlert : Info;
                const needsAck = w.severity === 'high';
                return (
                  <div key={w.id} className={`rx-safety-item ${w.severity} ${acked[w.id] ? 'acknowledged' : ''}`}>
                    <Icon size={15} className="rx-safety-icon" />
                    <div className="rx-safety-body">
                      <strong className="small">{w.title}</strong>
                      <p className="tiny" style={{ margin: '1px 0 0' }}>{w.detail}</p>
                      {needsAck ? (
                        <label className="rx-safety-ack">
                          <input
                            type="checkbox"
                            checked={Boolean(acked[w.id])}
                            onChange={(e) => setAcked((a) => ({ ...a, [w.id]: e.target.checked }))}
                          />
                          <span>I have reviewed this and want to prescribe anyway (recorded)</span>
                        </label>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : draft.prescription.some((r) => r.drug.trim()) ? (
            <div className="rx-safety-clear">
              <CheckCircle2 size={13} /> No duplicate molecules, class clashes or recorded allergies found.
            </div>
          ) : null}

          <div className="stack" style={{ gap: 8 }}>
            {draft.prescription.map((rx, i) => {
              const name = rx.drug.trim().toLowerCase();
              const duplicateDrug = Boolean(name) && draft.prescription.some((other, j) => j !== i && other.drug.trim().toLowerCase() === name);
              return (
              <div key={i} className={`card pad-sm subtle rx-line${duplicateDrug ? ' has-dup' : ''}`}>
                {/* One medicine. The head is the handle you grab to find the line again —
                    number, name, and anything that is wrong with it — and it never grows
                    with the fields below it. */}
                <div className="rx-line-head">
                  {/* The title wraps inside its own column, so a long name and a warning
                      never push the remove button onto a line of its own. */}
                  <span className="rx-line-title">
                    <span className="eyebrow">Drug {i + 1}</span>
                    {rx.drug.trim() ? <span className="rx-line-name truncate">{rx.drug}</span> : <span className="rx-line-name faint">new medicine</span>}
                    {duplicateDrug ? (
                      <span className="rx-line-flag"><AlertTriangle size={11} /> already prescribed</span>
                    ) : null}
                  </span>
                  {draft.prescription.length > 1 ? (
                    <IconButton icon={Trash2} label={`Remove drug ${i + 1}`} size={14} className="plain sm" onClick={() => setDraft((d) => ({ ...d, prescription: d.prescription.filter((_, j) => j !== i) }))} />
                  ) : null}
                </div>

                {/* Four questions, one row: what, how much, how often, how long. On a
                    phone the first stays whole, dose and duration share a row, and the
                    pattern keeps the full width because it carries two controls. */}
                <div className="rx-line-grid">
                  <Field label="Medicine" className="rx-f-med">
                    <MedicinePicker
                      value={rx.drug}
                      clinicHistory={recent}
                      // The directory (schema 14) answers once typing pauses; the
                      // catalogue above has already answered on the keystroke.
                      searchDirectory={store.searchDrugDirectory}
                      onChange={(text) => setDrug(i, 'drug')({ target: { value: text } })}
                      // Picking a medicine replaces the whole line: name, molecule,
                      // form, schedule and the dose/frequency/duration defaults.
                      onSelect={(med) => {
                        const next = medicineToLine(med);
                        if (!next) return;
                        setDraft((d) => ({
                          ...d,
                          prescription: d.prescription.map((row, j) => (j === i ? { ...row, ...next } : row)),
                        }));
                      }}
                      ariaLabel={`Medicine ${i + 1}`}
                    />
                    {rx.salt ? (
                      <span className="rx-salt-line">
                        {rx.salt}
                        {rx.schedule && SCHEDULES[rx.schedule] ? (
                          <span className={`med-schedule ${rx.schedule.toLowerCase()}`} title={SCHEDULES[rx.schedule].note}>
                            {SCHEDULES[rx.schedule].label}
                          </span>
                        ) : null}
                      </span>
                    ) : null}
                  </Field>

                  <Field label="Dose" className="rx-f-dose">
                    <Input value={rx.dose} onChange={setDrug(i, 'dose')} placeholder="1 tablet" list={`rx-doses-${i}`} />
                    <datalist id={`rx-doses-${i}`}>{DOSES.map((x) => <option key={x} value={x} />)}</datalist>
                    {/* Chips that suit the form of the drug that was picked: a syrup
                        is never "1 tablet", an inhaler is never "5 ml". */}
                    <div className="rx-chips" role="group" aria-label={`Dose for drug ${i + 1}`}>
                      {doseChoicesFor(rx.form).map((choice) => (
                        <button
                          key={choice}
                          type="button"
                          className={`rx-chip${rx.dose === choice ? ' on' : ''}`}
                          aria-pressed={rx.dose === choice}
                          onClick={() => setDrug(i, 'dose')({ target: { value: choice } })}
                        >
                          {choice}
                        </button>
                      ))}
                    </div>
                  </Field>

                  <Field
                    className="rx-f-when"
                    label={(
                      <>
                        How often
                        {FREQUENCY_SHORTHAND[FREQUENCIES.find((f) => f.value === rx.frequency)?.key] ? (
                          <span className="rx-abbrev" title="The abbreviation this frequency is written as">{FREQUENCY_SHORTHAND[FREQUENCIES.find((f) => f.value === rx.frequency)?.key]}</span>
                        ) : null}
                      </>
                    )}
                  >
                    {/* The pad, not the sentence. Morning–afternoon–night, written the
                        way it is written by hand: 1-0-1, 1-1-1, 0-0-1. The words sit
                        beside it because both answer one question — and typing wins
                        over the words whenever the two disagree. */}
                    <div className="rx-pattern-row">
                      <Input
                        value={rx.pattern}
                        onChange={setDrug(i, 'pattern')}
                        placeholder="1-0-1"
                        className="rx-pattern"
                        maxLength={9}
                        aria-label={`Dose pattern for drug ${i + 1}, morning-afternoon-night`}
                      />
                      <Select aria-label={`Frequency for drug ${i + 1}`} value={rx.frequency} onChange={setDrug(i, 'frequency')}>
                        {/* The words only. The abbreviation ("Three times a day (TDS)")
                            made the longest label 178px on a phone, where the control is
                            16px to stop iOS zooming the page — so it truncated. The
                            abbreviation now rides in the label above, live. */}
                        {FREQUENCIES.map((f) => (
                          <option key={f.value} value={f.value}>{f.value}</option>
                        ))}
                      </Select>
                    </div>
                    <div className="rx-chips" role="group" aria-label={`Dose pattern for drug ${i + 1}`}>
                      {PATTERN_PRESETS.map((p) => {
                        const on = formatDosePattern(parseDosePattern(rx.pattern) ?? []) === p.pattern;
                        return (
                          <button
                            key={p.pattern}
                            type="button"
                            className={`rx-chip mono${on ? ' on' : ''}`}
                            aria-pressed={on}
                            title={`${p.pattern} — ${p.hint}${on ? ' · tap again to clear' : ''}`}
                            onClick={() => setDrug(i, 'pattern')({ target: { value: on ? '' : p.pattern } })}
                          >
                            {p.pattern}
                          </button>
                        );
                      })}
                    </div>
                    {rx.pattern.trim() && !parseDosePattern(rx.pattern) ? (
                      <p className="tiny rx-note" style={{ color: 'var(--danger)' }}>
                        Write it as 1-0-1 — 2 to 4 numbers, 0 to 4 each, ½ allowed.
                      </p>
                    ) : rx.pattern.trim() ? null : (
                      // The hint teaches until it is used, then gets out of the way.
                      <p className="tiny faint rx-note">1-0-1 is morning · afternoon · night</p>
                    )}
                  </Field>

                  <Field label="For" className="rx-f-for">
                    <Input value={rx.duration} onChange={setDrug(i, 'duration')} placeholder="5 days" list={`rx-durations-${i}`} />
                    <datalist id={`rx-durations-${i}`}>{DURATIONS.map((x) => <option key={x} value={x} />)}</datalist>
                    <div className="rx-chips" role="group" aria-label={`Duration for drug ${i + 1}`}>
                      {['3 days', '5 days', '7 days', '10 days'].map((d) => (
                        <button
                          key={d}
                          type="button"
                          className={`rx-chip${rx.duration === d ? ' on' : ''}`}
                          aria-pressed={rx.duration === d}
                          onClick={() => setDrug(i, 'duration')({ target: { value: d } })}
                        >
                          {d.replace(' days', 'd')}
                        </button>
                      ))}
                    </div>
                  </Field>
                </div>

                {/* The tail: what it goes with, then the line read back the way it will
                    be said out loud — pattern, the words, and the date the course ends. */}
                <div className="rx-line-foot">
                  <span className="rx-foot-label">With food</span>
                  <div className="rx-chips" role="group" aria-label={`Food relation for drug ${i + 1}`}>
                    {RELATIONS.map((r) => (
                      <button
                        key={r.value}
                        type="button"
                        className={`rx-chip${rx.instructions === r.value ? ' on' : ''}`}
                        aria-pressed={rx.instructions === r.value}
                        onClick={() => setDrug(i, 'instructions')({ target: { value: rx.instructions === r.value ? '' : r.value } })}
                      >
                        {r.value}
                      </button>
                    ))}
                    <button
                      type="button"
                      className={`rx-chip${!rx.instructions ? ' on' : ''}`}
                      aria-pressed={!rx.instructions}
                      onClick={() => setDrug(i, 'instructions')({ target: { value: '' } })}
                    >
                      — none —
                    </button>
                  </div>
                  {rx.drug.trim() ? (
                    <div className="rx-sig">
                      <span className="rx-sig-pattern mono" title="Morning–afternoon–night">{dosePattern(rx) || '—'}</span>
                      <span className="rx-sig-words">{patientInstruction(rx, draft.rx_language)}</span>
                      {durationInDays(rx.duration) ? (
                        <span className="rx-sig-until">till {formatDate(addDays(today(), durationInDays(rx.duration)))}</span>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              </div>
              );
            })}
          </div>
        </div>

        <p className="tiny faint"><Stethoscope size={11} /> Saved to this patient’s chart. The printed slip shows these directions in {RX_LANGUAGES.find((l) => l.code === draft.rx_language)?.native} — medicine names stay in English for the chemist.</p>
      </div>
      </div>
      <div className="consultation-workspace-actions">
        <span className="tiny muted consultation-shortcut">⌘/Ctrl + Enter to save</span>
        <Button variant="ghost" onClick={onClose} disabled={saving} type="button">Cancel</Button>
        <Button variant="subtle" onClick={() => submit(false)} loading={saving} disabled={!activePatient} type="button">
          <Save size={14} /> Save notes
        </Button>
        {canBill ? (
          <Button variant="primary" onClick={() => submit(true)} loading={saving} disabled={!activePatient || !canAutoPriceConsultation(appointment?.kind)} title={!canAutoPriceConsultation(appointment?.kind) ? 'Save notes and review billing manually when the visit type is unavailable or needs itemized pricing.' : undefined} type="button" icon={Plus}>Save &amp; bill {formatMoney(fee)}</Button>
        ) : null}
      </div>
    </div>
  );
}
