import { useMemo, useRef, useState } from 'react';
import { ArrowLeft, Plus, Trash2, Receipt } from 'lucide-react';
import { useStore } from '../lib/store.jsx';
import { appointmentInvoiceState } from '../lib/token-policy.mjs';
import { paymentCoverage, validateInvoiceDraft } from '../lib/billing-safety.mjs';
import { canAutoPriceConsultation } from '../lib/consultation-screen.mjs';
import { canEditInvoice } from '../lib/invoice-write.mjs';
import { useWorkspaceGuard } from '../lib/use-workspace-guard.js';
import { useToast, Avatar, Badge, IconButton } from './ui.jsx';
import { useKit } from './uikit/KitContext.jsx';
import {
  DEFAULT_SERVICES, PAYMENT_METHODS, computeInvoice, formatMoney, moneyToPaise, nextId,
  paiseToInput, today,
} from '../lib/logic.mjs';

export default function InvoiceForm({ onClose, invoice, patient: presetPatient, appointment, onCreated }) {
  const { Button, Field, Input, Select } = useKit();
  const store = useStore();
  const toast = useToast();
  const catalogue = [...DEFAULT_SERVICES, ...(store.serviceCatalogue ?? [])];
  const [patientId, setPatientId] = useState(presetPatient?.id ?? invoice?.patient_id ?? '');
  const [doctorId, setDoctorId] = useState(appointment?.doctor_id ?? invoice?.doctor_id ?? store.doctors[0]?.id ?? '');
  const [issuedOn, setIssuedOn] = useState(invoice?.issued_on ?? today());
  const [method, setMethod] = useState(invoice?.method ?? 'cash');
  const [notes, setNotes] = useState(invoice?.notes ?? '');
  const [payNow, setPayNow] = useState(false);
  const [paymentRef, setPaymentRef] = useState('');
  const rateEdited = useRef(false);
  const [partial, setPartial] = useState('');
  const [discount, setDiscount] = useState(invoice ? paiseToInput(invoice.discount_paise) : '0');
  const [lines, setLines] = useState(() => {
    if (invoice?.lines?.length) return invoice.lines.map((l) => ({ ...l, rate: paiseToInput(l.rate_paise), discount: paiseToInput(l.discount ?? 0) }));
    const doctor = store.doctors.find((d) => d.id === doctorId);
    const fee = appointment && !canAutoPriceConsultation(appointment.kind) ? null
      : appointment?.kind === 'Follow-up'
        ? doctor?.follow_up_fee_paise ?? store.clinic?.follow_up_fee_paise ?? 25000
        : doctor?.fee_paise ?? store.clinic?.consultation_fee_paise ?? 50000;
    return [{ service_id: 'svc-consult', name: 'Consultation', category: 'Consultation', qty: 1, rate: fee == null ? '' : paiseToInput(fee), discount: '0', tax_rate: 0 }];
  });
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const allowLeave = useWorkspaceGuard({ patientId, doctorId, issuedOn, method, notes, payNow, partial, paymentRef, discount, lines }, savingRef);

  const patient = store.patients.find((p) => p.id === patientId);
  const nextNumber = invoice?.number ?? (store.mode === 'demo' ? store.demoInvoiceNumber(issuedOn) : '');

  const totals = useMemo(() => {
    let mapped;
    try {
      mapped = lines.map((l) => ({
        ...l,
        rate_paise: moneyToPaise(l.rate || 0),
        discount: moneyToPaise(l.discount || 0),
        qty: Number(l.qty) || 1,
      }));
    } catch { mapped = []; }
    const computed = computeInvoice({
      lines: mapped,
      discount: (() => { try { return moneyToPaise(discount || 0); } catch { return 0; } })(),
      gst_enabled: store.clinic?.gst_enabled ?? true,
      paid: 0,
    });
    return computed;
  }, [lines, discount, store.clinic]);

  const paidAmount = payNow ? (() => { try { return moneyToPaise(partial); } catch { return 0; } })() : 0;
  const formError = validateInvoiceDraft({ lines, billDiscount: discount, issuedOn, gstEnabled: store.clinic?.gst_enabled ?? true, payNow: !invoice && payNow, partial, method, existingPaid: invoice?.paid_paise ?? 0 })
    || (!invoice && payNow && paidAmount > totals.total ? 'The payment cannot exceed the invoice total. Enter the actual amount applied.' : '')
    || (!invoice && store.mode === 'demo' && !nextNumber ? 'Could not safely assign a demo invoice number.' : '');

  const setLine = (index, key) => (e) => {
    const value = e.target?.value ?? e;
    if (index === 0 && key === 'rate') rateEdited.current = true;
    setLines((prev) => prev.map((l, i) => (i === index ? { ...l, [key]: value } : l)));
  };

  function pickService(index, serviceId) {
    const service = catalogue.find((s) => s.id === serviceId);
    if (!service) return;
    if (index === 0) rateEdited.current = true;
    setLines((prev) => prev.map((l, i) => (i === index ? { ...l, service_id: service.id, name: service.name, category: service.category, rate: paiseToInput(service.price_paise) } : l)));
  }

  async function submit(issueNow = true) {
    if (savingRef.current) return;
    if (!patientId || !patient) { toast.error('Choose an available patient for this invoice.'); return; }
    if (formError) { toast.error(formError); return; }
    const error = validateInvoiceDraft({ lines, billDiscount: discount, issuedOn, gstEnabled: store.clinic?.gst_enabled ?? true, payNow: !invoice && payNow, partial, method, existingPaid: invoice?.paid_paise ?? 0 });
    if (error) { toast.error(error); return; }
    if (!totals.total) { toast.error('Add at least one charge.'); return; }
    if (!invoice && payNow && paidAmount > totals.total) { toast.error('The payment cannot exceed the invoice total. Enter the actual amount applied.'); return; }
    if (invoice && !paymentCoverage(invoice).consistent) { toast.error('Payment history is inconsistent. Review this invoice before editing.'); return; }
    if (!invoice && appointment && appointmentInvoiceState(appointment, store.invoices).kind !== 'none') { toast.error('An existing or ambiguous invoice needs review before billing this appointment.'); return; }
    if (invoice && totals.total < floorPaise) { toast.error(`This bill would come to ${formatMoney(totals.total)} but ${formatMoney(floorPaise)} has already been taken. Reverse a payment first, or raise the total.`); return; }
    savingRef.current = true;
    setSaving(true);
    try {
      if (store.mode === 'live') {
        // The database prices the lines, decides the totals and allocates the number. The screen sends what
        // it knows: who, when, what was charged, and whether this bill is being handed over now or saved to
        // finish later.
        const { invoice: written, draft } = await store.saveInvoice({
          invoiceId: invoice?.id ?? null,
          patientId,
          doctorId,
          appointmentId: appointment?.id ?? invoice?.appointment_id ?? null,
          issuedOn,
          lines: totals.rows.map((r) => ({
            service_id: r.service_id, name: r.name, category: r.category,
            qty: Number(r.qty) || 1, rate_paise: r.rate_paise, discount: r.discountPaise, tax_rate: r.tax_rate ?? 0,
          })),
          discountPaise: totals.billDiscount,
          notes,
          issue: issueNow,
        });
        allowLeave();
        toast.success(draft
          ? 'Draft saved — it has no bill number and is not counted in the day until you issue it.'
          : invoice
            ? `Corrected — ${written.number} now reads ${formatMoney(written.total_paise)}, and ${formatMoney(written.paid_paise)} of it is paid per the ledger.`
            : `Invoice ${written.number} saved — ${formatMoney(written.total_paise)}.`);
        onCreated?.(written);
        return;
      }
      const payload = {
        number: invoice?.number ?? (store.mode === 'demo' ? store.demoInvoiceNumber(issuedOn) : ''),
        patient_id: patientId,
        doctor_id: doctorId || null,
        appointment_id: appointment?.id ?? invoice?.appointment_id ?? null,
        issued_on: issuedOn,
        lines: totals.rows.map((r) => ({ service_id: r.service_id, name: r.name, category: r.category, qty: Number(r.qty) || 1, rate_paise: r.rate_paise, discount: r.discountPaise, tax_rate: r.tax_rate ?? 0, total: r.total })),
        subtotal_paise: totals.subtotal,
        discount_paise: totals.billDiscount,
        tax_paise: totals.tax,
        total_paise: totals.total,
        paid_paise: invoice ? Number(invoice.paid_paise || 0) : Math.min(paidAmount, totals.total),
        method: invoice && Number(invoice.paid_paise || 0) > 0 ? invoice.method : method,
        ...(!invoice && store.mode === 'demo' ? {
          payment_events: payNow ? [{ id: nextId('payment'), amount_paise: paidAmount, method, paid_on: today(), reference: paymentRef.trim() }] : [],
          paid_on: payNow ? today() : null, payment_ref: payNow ? paymentRef.trim() : '',
        } : {}),
        status: (invoice ? Number(invoice.paid_paise || 0) : paidAmount) >= totals.total ? 'paid' : (invoice ? Number(invoice.paid_paise || 0) : paidAmount) > 0 ? 'partial' : 'unpaid',
        notes: notes.trim(),
      };
      let saved;
      if (invoice) {
        // Never write the payment amount during an edit: payments are recorded by
        // Collect payment, and may have changed while this screen was open.
        const { paid_paise: _paid, ...editPayload } = payload;
        await store.update('invoices', invoice.id, editPayload);
        saved = { ...invoice, ...editPayload };
        toast.success('Invoice updated.');
      } else {
        saved = await store.create('invoices', payload);
        toast.success(`Invoice ${saved.number} saved.`);
      }
      allowLeave();
      onCreated?.(saved);
    } catch (e) {
      toast.error(e.message ?? 'Could not save the invoice.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  // Editing an issued bill is slice 2. The screen says so before a single field is touched, rather than
  // letting somebody retype a whole bill and be refused at the end.
  const editCheck = invoice && store.mode === 'live' ? canEditInvoice(invoice, store.role) : { ok: true, why: '' };
  // Correcting an issued bill: what has already been taken is the floor, because the database refuses a bill
  // that owes less than it has been paid.
  const floorPaise = editCheck.floorPaise ?? 0;
  if (!editCheck.ok) {
    return (
      <div className="page">
        <header className="consultation-workspace-head">
          <Button variant="ghost" icon={ArrowLeft} onClick={onClose} type="button">Back</Button>
          <div><h1>{invoice.number}</h1><p className="small muted">This bill cannot be edited.</p></div>
        </header>
        <div className="card pad stack">
          <p role="alert" className="small">{editCheck.why}</p>
          <p className="tiny muted">A bill is a document: its lines are what the patient was told. Correcting it means voiding it — the row stays, with a reason — and raising a new one.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="page consultation-workspace">
      <header className="consultation-workspace-head">
        <Button variant="ghost" icon={ArrowLeft} onClick={onClose} type="button">Back</Button>
        <div><h1>{invoice ? `Correct ${invoice.number}` : 'New invoice'}</h1><p className="small muted">{invoice?.status === 'draft' ? 'Draft — no number until issued' : invoice ? nextNumber : store.mode === 'live' ? 'The number is allocated by the database when you issue it' : nextNumber} · GST {store.clinic?.gst_enabled ? 'enabled' : 'off'} · all amounts in INR</p></div>
      </header>
      <div className="consultation-workspace-body card pad stack">
      {floorPaise > 0 ? (
        <p className="small muted" role="status">
          {formatMoney(floorPaise)} has already been taken against this bill. The total cannot come to less than
          that — reverse a payment first if it must. What is paid is re-derived by the database from the ledger,
          not retyped here.
        </p>
      ) : null}
      {appointment && !canAutoPriceConsultation(appointment.kind) ? <p className="small muted">Review and enter charges for this appointment type; no fee was guessed.</p> : null}
      <div className="stack">
        <div className="form-grid">
          <Field label="Patient *">
            {patient ? (
              <div className="appt" style={{ background: 'var(--surface-2)' }}>
                <Avatar name={patient.full_name} />
                <div className="who"><b>{patient.full_name}</b><span className="tiny muted">{patient.code} · {patient.phone || 'no phone'}</span></div>
                {!presetPatient ? <Button size="sm" variant="ghost" onClick={() => setPatientId('')}>Change</Button> : null}
              </div>
            ) : (
              <Select aria-label="Patient" value={patientId} onChange={(e) => setPatientId(e.target.value)}>
                <option value="">Select a patient…</option>
                {store.patients.filter((p) => !p.archived).map((p) => <option key={p.id} value={p.id}>{p.full_name} — {p.code}</option>)}
              </Select>
            )}
          </Field>
          <Field label="Treating doctor">
            <Select value={doctorId} disabled={Boolean(appointment)} onChange={(e) => {
              const id = e.target.value; setDoctorId(id);
              if (!invoice && !rateEdited.current) {
                const selected = store.doctors.find((d) => d.id === id);
                const fee = selected?.fee_paise;
                setLines((prev) => prev.map((line, i) => i === 0 && line.service_id === 'svc-consult' ? { ...line, rate: fee == null ? '' : paiseToInput(fee) } : line));
              }
            }}>
              <option value="">Unassigned</option>
              {store.doctors.map((d) => <option key={d.id} value={d.id}>{d.full_name}</option>)}
            </Select>
          </Field>
          <Field label="Invoice date"><Input type="date" value={issuedOn} onChange={(e) => setIssuedOn(e.target.value)} /></Field>
          <Field label="Payment method">
            <Select value={method} disabled={Boolean(invoice && Number(invoice.paid_paise || 0) > 0)} onChange={(e) => setMethod(e.target.value)}>{PAYMENT_METHODS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</Select>
          </Field>
        </div>

        <div>
          <div className="row" style={{ marginBottom: 8 }}>
            <span className="label">Charges</span>
            <span className="spacer" />
            <Button size="sm" variant="subtle" icon={Plus} type="button" onClick={() => setLines((prev) => [...prev, { service_id: '', name: '', category: 'Consultation', qty: 1, rate: '', discount: '0', tax_rate: 0 }])}>Add charge</Button>
          </div>
          <div className="stack" style={{ gap: 8 }}>
            {lines.map((line, i) => (
              <div key={i} className="card pad-sm subtle">
                <div className="row" style={{ marginBottom: 8 }}>
                  <span className="tiny eyebrow">Charge {i + 1}</span>
                  <span className="spacer" />
                  {lines.length > 1 ? <IconButton icon={Trash2} label="Remove charge" size={14} className="plain sm" onClick={() => setLines((prev) => prev.filter((_, j) => j !== i))} /> : null}
                </div>
                <div className="form-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))' }}>
                  <Field label="Service" className="span-2">
                    <Select value={line.service_id} onChange={(e) => pickService(i, e.target.value)}>
                      <option value="">Custom charge</option>
                      {catalogue.map((s) => <option key={s.id} value={s.id}>{s.name} — {formatMoney(s.price_paise)}</option>)}
                    </Select>
                  </Field>
                  <Field label="Description"><Input value={line.name} onChange={setLine(i, 'name')} placeholder="Consultation" /></Field>
                  <Field label="Qty"><Input type="number" min="1" value={line.qty} onChange={setLine(i, 'qty')} inputMode="numeric" /></Field>
                  <Field label="Rate ₹"><Input value={line.rate} onChange={setLine(i, 'rate')} inputMode="decimal" placeholder="500" /></Field>
                  <Field label="Discount ₹"><Input value={line.discount} onChange={setLine(i, 'discount')} inputMode="decimal" placeholder="0" /></Field>
                  <Field label="GST %">
                    <Select value={line.tax_rate ?? 0} onChange={setLine(i, 'tax_rate')}>
                      {[0, 5, 12, 18].map((r) => <option key={r} value={r}>{r}%</option>)}
                    </Select>
                  </Field>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="form-grid">
          <Field label="Bill discount ₹" hint="Applied after line discounts"><Input value={discount} onChange={(e) => setDiscount(e.target.value)} inputMode="decimal" /></Field>
          <Field label="Notes"><Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Insurance claim no., reference" /></Field>
        </div>

        <div className="card pad" style={{ background: 'var(--surface-2)' }}>
          {formError ? <p role="alert" className="small" style={{ color: 'var(--danger)' }}>{formError}</p> : null}
          {!formError ? <div className="stack" style={{ gap: 6 }}>
            <div className="row small"><span className="muted">Subtotal</span><span className="spacer" /><span className="mono">{formatMoney(totals.subtotal)}</span></div>
            {totals.lineDiscount + totals.billDiscount ? <div className="row small"><span className="muted">Discount</span><span className="spacer" /><span className="mono">−{formatMoney(totals.lineDiscount + totals.billDiscount)}</span></div> : null}
            {totals.tax ? <div className="row small"><span className="muted">GST</span><span className="spacer" /><span className="mono">{formatMoney(totals.tax)}</span></div> : null}
            <div className="row" style={{ borderTop: '1px solid var(--border)', paddingTop: 7 }}>
              <span className="strong">Total payable</span>
              <span className="spacer" />
              <span className="strong mono" style={{ fontSize: '1.1rem' }}>{formatMoney(totals.total)}</span>
            </div>
          </div> : null}
          {invoice ? <p className="small muted">Previously recorded payment: {formatMoney(Number(invoice.paid_paise || 0))}. Use Collect payment to record additional payments.</p> : <div className="row wrap" style={{ marginTop: 12, gap: 10 }}>
            <label className="check"><input type="checkbox" checked={payNow} onChange={(e) => setPayNow(e.target.checked)} /> Record a payment now</label>
            {payNow ? (
              <div className="row" style={{ gap: 6, flex: 1, minWidth: 180 }}>
                <span className="tiny muted">Amount ₹</span>
                <Input aria-label="Payment amount received" value={partial} onChange={(e) => setPartial(e.target.value)} placeholder="Enter amount" inputMode="decimal" style={{ maxWidth: 130 }} />
                <Badge tone={paidAmount > totals.total ? 'danger' : paidAmount === totals.total && paidAmount > 0 ? 'success' : 'warn'}>{paidAmount > totals.total ? 'Exceeds total' : paidAmount === totals.total && paidAmount > 0 ? 'Paid in full' : `Balance ${formatMoney(Math.max(0, totals.total - paidAmount))}`}</Badge>
              </div>
            ) : <Badge tone="danger">Unpaid · added to dues</Badge>}
          </div>}
          {!invoice && payNow ? <Field label="Payment reference (optional)"><Input value={paymentRef} onChange={(e) => setPaymentRef(e.target.value)} maxLength={60} /></Field> : null}
        </div>
      </div>
      </div>
      <div className="consultation-workspace-actions">
        <Button variant="ghost" onClick={onClose} disabled={saving} type="button">Cancel</Button>
        {store.mode === 'live' && !invoice && store.role !== 'doctor' ? (
          <Button variant="subtle" onClick={() => submit(false)} disabled={Boolean(formError) || saving} type="button">Save as draft</Button>
        ) : null}
        <Button variant="primary" onClick={() => submit(true)} loading={saving} disabled={Boolean(formError)} type="button" icon={Receipt}>{invoice ? (invoice.status === 'draft' ? 'Save draft' : 'Save correction') : formError ? 'Review invoice' : `Save & issue · ${formatMoney(totals.total)}`}</Button>
      </div>
    </div>
  );
}
