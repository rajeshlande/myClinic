import { useId, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Check, Ticket, UserPlus } from 'lucide-react';
import { useStore } from '../lib/store.jsx';
import { useToast, Avatar, Badge, Segmented } from './ui.jsx';
import { useKit } from './uikit/KitContext.jsx';
import {
  APPOINTMENT_TYPES, feeForVisit, formatMoney, nextTokenNo, patientSearch, tokenLabel, today,
} from '../lib/logic.mjs';
import { canMessage, tokenMessage } from '../lib/messages.mjs';
import { tokenSlipModel } from '../lib/token-slip.mjs';
import { tokenIssueCheck, tokensForPatientOnDay, arrivalPatch } from '../lib/token-policy.mjs';
import { ExistingTokenPanel } from './TokenAttendance.jsx';
import { downloadSlip, printTokenSlip } from '../lib/token-slip-image.js';
import { TokenIssuedPanel, TokenSlipPrintPortal } from './TokenSlip.jsx';
import MessageSheet from './MessageSheet.jsx';
import { useWorkspaceGuard } from '../lib/use-workspace-guard.js';

/** Local HH:MM, passed into the pure attendance rules so they never read a clock. */
function hhmm(now = new Date()) {
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}

/**
 * Front-desk token issue. One screen: pick patient (or register), pick doctor,
 * pick visit type → the next token number is reserved, shown on a redesigned
 * slip, printed, or sent on WhatsApp with the slip image attached.
 */
export default function TokenForm({ onClose, defaults = {}, onNext, onRegister, baseline }) {
  const { Button, Field, Input, Select, Textarea } = useKit();
  const store = useStore();
  const toast = useToast();
  const patientSearchId = useId();
  // A click can come from a board a few seconds old, or from a second desk: the
  // one-token-per-day decision is re-taken from the freshest store at click time.
  const storeRef = useRef(store);
  storeRef.current = store;
  const doctors = store.doctors.filter((d) => d.active !== false);
  const [patientId, setPatientId] = useState(defaults.patient_id ?? '');
  const [doctorId, setDoctorId] = useState(defaults.doctor_id ?? doctors[0]?.id ?? '');
  const [kind, setKind] = useState(defaults.kind ?? 'New consultation');
  const [reason, setReason] = useState(defaults.reason ?? '');
  const [query, setQuery] = useState('');
  const [priority, setPriority] = useState(defaults.priority ?? 'normal');
  const [saving, setSaving] = useState(false);
  const [issued, setIssued] = useState(null);
  const [msgOpen, setMsgOpen] = useState(false);

  const savingRef = useRef(false);
  const currentDraft = { patientId, doctorId, kind, reason, priority };
  const initialDraft = useRef(baseline ?? currentDraft);
  const allowLeave = useWorkspaceGuard(currentDraft, savingRef, { clean: Boolean(issued), initialValue: initialDraft.current });

  const doctor = doctors.find((d) => d.id === doctorId);
  const patient = store.patients.find((p) => p.id === patientId);
  const makeCheck = (source) => tokenIssueCheck({
    appointments: source.appointments, patientId, iso: today(),
    patientName: source.patients.find((x) => x.id === patientId)?.full_name ?? 'This patient',
    doctorName: source.doctors.find((x) => x.id === tokensForPatientOnDay(source.appointments, patientId, today())[0]?.doctor_id)?.full_name ?? '',
  });
  const check = makeCheck(store);
  const token = nextTokenNo(store.appointments, doctorId, today());
  const dayCount = store.appointments.filter((a) => a.scheduled_on === today() && a.doctor_id === doctorId && a.token_no).length;
  const waitingCount = store.appointments.filter((a) => a.scheduled_on === today() && a.doctor_id === doctorId && a.status === 'checked-in' && a.token_no).length;
  const fee = kind === 'Follow-up' ? (doctor?.follow_up_fee_paise ?? store.clinic?.follow_up_fee_paise ?? 0) : (doctor?.fee_paise ?? store.clinic?.consultation_fee_paise ?? 0);

  const matches = useMemo(() => {
    const q = query.trim();
    const active = store.patients.filter((p) => !p.archived);
    if (!q) return active.slice(0, 5);
    return patientSearch(active, q).slice(0, 6);
  }, [store.patients, query]);

  // Everything the issued state needs is captured at issue time, so "Next
  // patient" clearing the form cannot change the slip or the message behind it.
  const issuedModel = useMemo(() => (issued ? tokenSlipModel({
    clinic: store.clinic, doctor: issued.doctor, patient: issued.patient,
    appointment: issued.record, token: issued.token, feePaise: issued.fee,
    ahead: null, etaMinutes: null,
    issuedOn: issued.issuedOn, issuedAt: issued.issuedAt, kind: issued.kind,
  }) : null), [issued, store.clinic]);

  const issuedMessage = useMemo(() => (issued ? tokenMessage({
    clinic: store.clinic, doctor: issued.doctor, patient: issued.patient,
    appointment: issued.record, ahead: null,
    etaMinutes: null,
    at: '',
    withSlip: true,
  }) : null), [issued, store.clinic]);

  async function issue() {
    if (savingRef.current) return;
    if (!patientId || !patient) { toast.error('Choose or register a patient first.'); return; }
    if (!doctorId || !doctor) { toast.error('Choose an available doctor this token is for.'); return; }
    const freshCheck = makeCheck(storeRef.current);
    if (!freshCheck.ok) { toast.error(freshCheck.reason || 'Could not issue the token.'); return; }
    savingRef.current = true;
    setSaving(true);
    try {
      // No number is computed here, and none is sent: the database allocates it under a row lock and
      // answers with the row it committed (`issue_token_confirmed`, schema 30). The answer can also
      // be the number this patient already holds today — then nothing is printed and the desk is
      // told, instead of handing out a second slip for one consultation.
      const { existing, row: record } = await store.issueToken({
        patientId, doctorId, kind, reason, priority,
        durationMinutes: doctor?.slot_minutes ?? store.clinic?.slot_minutes ?? 15,
      });
      const issuedAt = String(record.scheduled_at ?? '').slice(0, 5);
      setIssued({
        record, token: record.token_no, patient, doctor, fee, kind, existing: Boolean(existing),
        issuedOn: record.scheduled_on ?? today(), issuedAt,
      });
      if (existing) {
        toast.error(`${patient?.full_name ?? 'This patient'} already has token ${tokenLabel(record.token_no)} today — no second token was issued.`);
        return;
      }
      toast.success(`Token ${tokenLabel(record.token_no)} issued to ${patient?.full_name ?? 'patient'}.`);
    } catch (e) {
      toast.error(e.message ?? 'Could not issue the token.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  /** The issued state is driven by one captured record, so "use the existing
   *  number" and "arrived late" can show/print/WhatsApp that very same token. */
  function showExisting(record) {
    const recordDoctor = storeRef.current.doctors.find((d) => d.id === record.doctor_id);
    const recordPatient = storeRef.current.patients.find((p) => p.id === record.patient_id);
    if (!recordDoctor || !recordPatient) { toast.error('The existing token’s patient or doctor is unavailable. Review it before printing.'); return; }
    const priceable = ['New consultation', 'Follow-up', 'Teleconsultation'].includes(record.kind);
    const recordFee = priceable ? feeForVisit({ doctor: recordDoctor, clinic: storeRef.current.clinic, kind: record.kind }) : null;
    setIssued({
      record, token: record.token_no, patient: recordPatient, doctor: recordDoctor, fee: recordFee,
      kind: record.kind, existing: true,
      issuedOn: record.scheduled_on ?? today(),
      issuedAt: String(record.scheduled_at ?? '').slice(0, 5),
    });
  }

  async function applyAttendance(appt, forceLate = false) {
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    const now = new Date();
    try {
      const patch = arrivalPatch(appt, {
        at: hhmm(now), nowMinutes: now.getHours() * 60 + now.getMinutes(), forceLate,
      });
      await store.update('appointments', appt.id, patch);
      showExisting({ ...appt, ...patch });
      toast.success(forceLate || patch.notes.includes('Arrived late')
        ? `${tokenLabel(appt.token_no)} is back in the queue — marked arrived late.`
        : `${tokenLabel(appt.token_no)} is at the desk.`);
    } catch (e) {
      toast.error(e.message ?? 'Could not update this token.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  async function downloadImage() {
    if (!issuedModel) return;
    try {
      const name = await downloadSlip(issuedModel);
      toast.success(`${name} downloaded — attach it in WhatsApp.`);
    } catch (e) {
      toast.error(e.message ?? 'Could not make the slip image.');
    }
  }

  const waitingLabel = `${waitingCount} checked-in patient${waitingCount === 1 ? '' : 's'} waiting; position and wait time are not confirmed`;

  return (
    <>
      <div className="page consultation-workspace">
        <header className="consultation-workspace-head">
          <Button variant="ghost" icon={ArrowLeft} onClick={onClose} type="button">Back</Button>
          <div><h1>{issued ? (issued.existing ? 'Existing token' : 'Token issued') : 'Issue a token'}</h1><p className="small muted">{issued ? 'Hand this slip to the patient — or send it on WhatsApp' : 'Walk-ins and booked patients both get a number at the desk'}</p></div>
        </header>
        <div className="consultation-workspace-body card pad stack" inert={saving}>
        {issued ? (
          <TokenIssuedPanel
            model={issuedModel}
            consent={canMessage(issued.patient)}
            onWhatsapp={() => setMsgOpen(true)}
            onPrint={printTokenSlip}
            onDownload={downloadImage}
          />
        ) : (
          <div className="stack">
            <Field label="Patient *" htmlFor={patient ? undefined : patientSearchId}>
              {patient ? (
                <div className="appt" style={{ background: 'var(--surface-2)' }}>
                  <Avatar name={patient.full_name} />
                  <div className="who">
                    <b>{patient.full_name}</b>
                    <span className="tiny muted">{patient.code} · {patient.phone || 'no phone'}</span>
                  </div>
                  {check.existing ? <Badge tone="warn">{tokenLabel(check.existing.token_no)} today</Badge> : null}
                  <Button size="sm" variant="ghost" onClick={() => setPatientId('')}>Change</Button>
                </div>
              ) : (
                <>
                  <Input id={patientSearchId} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Phone number, name or patient ID" autoFocus />
                  <div className="stack" style={{ gap: 2, maxHeight: 190, overflowY: 'auto', marginTop: 4 }}>
                    {matches.map((p) => (
                      <button key={p.id} type="button" className="list-item" onClick={() => setPatientId(p.id)}>
                        <Avatar name={p.full_name} size="sm" />
                        <span className="li-main">
                          <span className="li-title">{p.full_name}</span>
                          <span className="li-sub">{p.code} · {p.phone || 'no phone'}</span>
                        </span>
                      </button>
                    ))}
                    <button type="button" className="list-item" onClick={() => { if (savingRef.current) return; allowLeave(); onRegister({ patient_id: patientId, doctor_id: doctorId, kind, reason, priority }, initialDraft.current); }}>
                      <span className="kpi-icon" style={{ width: 30, height: 30 }}><UserPlus size={14} /></span>
                      <span className="li-main">
                        <span className="li-title">Register a new patient</span>
                        <span className="li-sub">Creates the chart and returns here</span>
                      </span>
                    </button>
                  </div>
                </>
              )}
            </Field>

            {check.code === 'duplicate' ? (
              <ExistingTokenPanel
                check={check}
                onUse={showExisting}
                onArrived={(appt) => applyAttendance(appt)}
                onArrivedLate={(appt) => applyAttendance(appt, true)}
              />
            ) : null}

            <div className="form-grid">
              <Field label="Doctor *">
                <Select value={doctorId} onChange={(e) => setDoctorId(e.target.value)}>
                  {doctors.map((d) => <option key={d.id} value={d.id}>{d.full_name} — {d.specialty}</option>)}
                </Select>
              </Field>
              <Field label="Visit type">
                <Select value={kind} onChange={(e) => setKind(e.target.value)}>
                  {APPOINTMENT_TYPES.map((t) => <option key={t}>{t}</option>)}
                </Select>
              </Field>
              <Field label="Priority" hint="Flag for staff review; does not change call order or establish medical priority" className="span-2">
                <Segmented value={priority} onChange={setPriority} ariaLabel="Priority" options={[{ value: 'normal', label: 'Normal' }, { value: 'urgent', label: 'Urgent / senior citizen' }]} />
              </Field>
              <Field label="Reason (optional)" className="span-2">
                <Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} placeholder="Fever since 2 days · BP review · report follow-up" />
              </Field>
            </div>

            <div className="card pad" style={{ background: 'var(--surface-2)' }}>
              <div className="row wrap" style={{ gap: 14 }}>
                <div>
                  <span className="eyebrow">{store.mode === 'live' ? 'No token assigned' : 'Next token'}</span>
                  <div style={{ fontFamily: 'var(--font-display)', fontSize: '1.7rem', fontWeight: 800, lineHeight: 1.1 }}>{store.mode === 'live' ? '—' : tokenLabel(token)}</div>
                </div>
                <div className="stack" style={{ gap: 2 }}>
                  <span className="tiny muted">{doctor?.full_name}</span>
                  <span className="tiny muted">{waitingLabel}</span>
                  <span className="tiny faint">{dayCount} token{dayCount === 1 ? '' : 's'} issued today · fee {formatMoney(fee)}</span>
                </div>
                <span className="spacer" />
                <Badge tone={waitingCount > 5 ? 'warn' : 'success'}>{waitingCount ? `${waitingCount} checked in` : 'No checked-in patients'}</Badge>
              </div>
            </div>
          </div>
        )}
        </div>
        <div className="consultation-workspace-actions">
          {issued ? <>
            <Button variant="ghost" onClick={onClose}>Done</Button>
            <Button variant="primary" icon={Ticket} onClick={() => onNext({ doctor_id: doctorId, kind, priority: 'normal' })}>Next patient</Button>
          </> : <>
            <Button variant="ghost" onClick={onClose} disabled={saving}>Cancel</Button>
            <Button variant="primary" icon={Check} onClick={issue} loading={saving} disabled={!patientId || check.code === 'duplicate'} title={check.code === 'duplicate' ? check.reason : ''}>Issue {store.mode === 'live' ? 'token' : tokenLabel(token)}</Button>
          </>}
        </div>
      </div>

      {issued ? <TokenSlipPrintPortal model={issuedModel} /> : null}

      <MessageSheet
        open={msgOpen}
        onClose={() => setMsgOpen(false)}
        patient={issued?.patient}
        message={issuedMessage}
        slip={issuedModel}
      />

    </>
  );
}
