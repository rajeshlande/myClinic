import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import {
  ArrowLeft, Ban, CheckCircle2, Download, HandCoins, MessageSquare, Printer, ShieldCheck, Wallet, Pencil,
} from 'lucide-react';
import { useStore } from '../lib/store.jsx';
import { can } from '../lib/permissions.js';
import { useWorkspaceNavigation } from '../lib/workspace-navigation.js';
import { useToast, Badge, Button, Card, EmptyState, Field, Input, Modal } from '../components/ui.jsx';
import {
  PAYMENT_METHODS, amountInWords, downloadFile, formatDate, formatMoney, invoiceBalance, invoiceStatus, toCSV,
} from '../lib/logic.mjs';
import { DocumentHeader } from '../components/Branding.jsx';
import { DocumentFooter, PrintIdentity } from '../components/DocumentChrome.jsx';
import { safeColor } from '../lib/token-slip.mjs';
import { logoOnDocuments } from '../lib/branding.mjs';
import { UPI_APPS, invoiceUpiLink, isValidUpiId, normaliseVpa, upiPayeeName } from '../lib/upi.mjs';
import { invoiceMessage } from '../lib/messages.mjs';
import MessageSheet from '../components/MessageSheet.jsx';
import UpiQr from '../components/UpiQr.jsx';
import CollectPayment from '../components/CollectPayment.jsx';
import { paymentCoverage } from '../lib/billing-safety.mjs';
import { canOfferVoid } from '../lib/invoice-void.mjs';
import { canIssueInvoice } from '../lib/invoice-write.mjs';

/** A labelled block used across the document: uppercase eyebrow over a value. */
function DocField({ label, children, align = 'left' }) {
  return (
    <div className="doc-field" style={{ textAlign: align }}>
      <span className="doc-eyebrow">{label}</span>
      <div className="doc-field-value">{children}</div>
    </div>
  );
}

export default function InvoiceView() {
  useEffect(() => {
    document.body.dataset.printview = 'true';
    return () => { delete document.body.dataset.printview; };
  }, []);

  const { id } = useParams();
  const store = useStore();
  const navigate = useNavigate();
  const { editInvoice } = useWorkspaceNavigation();
  const toast = useToast();
  const [collectOpen, setCollectOpen] = useState(false);
  const [msgOpen, setMsgOpen] = useState(false);
  const [reverseOpen, setReverseOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [reversing, setReversing] = useState(false);
  const [voidOpen, setVoidOpen] = useState(false);
  const [voidReason, setVoidReason] = useState('');
  const [voiding, setVoiding] = useState(false);
  const [issuing, setIssuing] = useState(false);
  // Phase 5 (1.91.0): an invoice older than the window is still a real invoice — a print
  // route can be opened from a link, a bookmark or last month's WhatsApp message. Ask the
  // server for that one row before saying it does not exist.
  const [loadingOlder, setLoadingOlder] = useState(false);
  const stored = store.invoices.find((i) => i.id === id);
  useEffect(() => {
    if (stored || store.mode !== 'live') return undefined;
    let cancelled = false;
    setLoadingOlder(true);
    store.loadInvoice(id).then(() => { if (!cancelled) setLoadingOlder(false); });
    return () => { cancelled = true; };
  }, [id, stored, store.mode, store.loadInvoice]); // eslint-disable-line react-hooks/exhaustive-deps
  const invoice = stored;

  if (!invoice) {
    if (loadingOlder) return <div className="page"><Card><div className="card-body"><EmptyState icon={Printer} title="Opening the invoice" description="This bill is older than what this device holds — asking the server for it." /></div></Card></div>;
    return <div className="page"><Card><div className="card-body"><EmptyState icon={Printer} title="Invoice not found" description={store.mode === 'live' ? 'It may belong to another clinic, or the server could not be reached.' : 'It may belong to another clinic.'} action={<Button variant="primary" onClick={() => navigate('/app/billing')}>Back to billing</Button>} /></div></Card></div>;
  }

  const patient = store.patients.find((p) => p.id === invoice.patient_id);
  const doctor = store.doctors.find((d) => d.id === invoice.doctor_id);
  const clinic = store.clinic ?? {};
  const meta = invoiceStatus(invoice);
  const balance = invoiceBalance(invoice);
  const isVoid = invoice.status === 'void';
  // A draft is not a bill yet: it has no number, it is not in the day's takings, and nobody may pay it.
  const isDraft = invoice.status === 'draft';
  const settled = balance <= 0;
  const noCharge = Number(invoice.total_paise || 0) === 0;
  const needsVerification = store.mode === 'live' && (!store.online || store.usingCache);
  const coverage = paymentCoverage(invoice);
  const lineDiscounts = (invoice.lines ?? []).reduce((sum, line) => sum + Math.max(0, Number(line.discount) || 0), 0);
  const upiConfigured = isValidUpiId(clinic.upi_id);
  const showQr = store.mode !== 'demo' && !needsVerification && !isVoid && !isDraft && !settled && clinic.upi_qr_on_invoices !== false && upiConfigured;
  const upiLink = showQr ? invoiceUpiLink(invoice, clinic, balance) : null;
  const methodLabel = PAYMENT_METHODS.find((m) => m.id === invoice.method)?.label ?? invoice.method;
  const voidable = canOfferVoid(invoice);
  const issuable = canIssueInvoice(invoice, store.role);
  const isLive = store.mode === 'live';

  const printSheet = () => {
    toast.info('In print preview, select Save as PDF and check every page. Turn off browser headers and footers.');
    setTimeout(() => window.print(), 250);
  };

  const exportCsv = () => {
    const csv = toCSV(invoice.lines ?? [], [
      { label: 'Service', key: 'name' },
      { label: 'Category', key: 'category' },
      { label: 'Qty', key: 'qty' },
      { label: 'Rate', value: (l) => (Number(l.rate_paise) / 100).toFixed(2) },
      { label: 'Discount', value: (l) => (Number(l.discount || 0) / 100).toFixed(2) },
      { label: 'Total', value: (l) => (Number(l.total) / 100).toFixed(2) },
    ]);
    downloadFile(`${invoice.number.replace(/\//g, '-')}.csv`, csv);
  };

  // The bill goes to the patient on WhatsApp: number, total, what is still owed
  // and the clinic's UPI id. Built by messages.mjs so the wording lives in one
  // place and the send log records it like every other patient message.
  const message = invoiceMessage({ clinic, patient, invoice, balancePaise: balance });

  return (
    <div className="doc-page">
      {/* ------------------------------------------------------------ toolbar */}
      <div className="doc-toolbar no-print">
        <Button size="sm" variant="ghost" icon={ArrowLeft} onClick={() => navigate('/app/billing')}>Billing</Button>
        <span className="spacer" />
        <Badge tone={isDraft ? 'neutral' : meta.tone}>{isDraft ? 'Draft' : meta.label}</Badge>
        {isDraft && issuable.ok ? (
          <Button size="sm" variant="primary" icon={CheckCircle2} loading={issuing} onClick={async () => {
            setIssuing(true);
            try {
              const { invoice: after } = await store.issueInvoice(invoice.id);
              toast.success(`${after.number} issued — ${formatMoney(after.total_paise)}. It is a bill from now on, and it counts in the day.`);
            } catch (e) {
              toast.error(e.message ?? 'Could not issue the bill.');
            } finally { setIssuing(false); }
          }}>Issue bill</Button>
        ) : null}
        {can(store.role ?? 'owner', 'invoice:create') && invoice.status !== 'void' ? (
          <Button size="sm" variant="ghost" icon={Pencil} onClick={() => editInvoice(invoice.id)}>
            {isDraft ? 'Edit draft' : 'Correct bill'}
          </Button>
        ) : null}
        {!isVoid && !isDraft ? <Button size="sm" variant="ghost" icon={MessageSquare} onClick={() => setMsgOpen(true)}>WhatsApp</Button> : null}
        <Button size="sm" variant="subtle" icon={Download} onClick={exportCsv}>CSV</Button>
        <Button size="sm" variant="primary" icon={Printer} onClick={printSheet}>Print / PDF</Button>
      </div>

      {/* ------------------------------------------------------------- sheet */}
      <article className="print-sheet invoice-sheet" style={{ '--document-accent': safeColor(clinic.brand_color) }}>
        <table className="workspace-print-flow" role="presentation"><PrintIdentity clinic={clinic} title={`${isDraft ? 'Draft bill — not issued' : `Invoice ${invoice.number}`}${isVoid ? ' · VOID · DO NOT PAY' : ''}${needsVerification ? ' · CACHED COPY — VERIFY BEFORE PAYMENT' : ''}`} detail={`${patient?.full_name ?? 'Patient'} · ${formatDate(invoice.issued_on)}`} demo={store.mode === 'demo'} /><tbody><tr><td>
        <DocumentHeader
          clinic={clinic}
          logo={logoOnDocuments(clinic)}
          accent={safeColor(clinic.brand_color)}
          right={(
            <div className="doc-title-block">
              <div className="doc-kind">{isDraft ? 'Draft · not a bill yet' : Number(invoice.tax_paise || 0) > 0 ? 'Invoice · GST recorded' : 'Invoice'}</div>
              <div className="doc-number mono">{isDraft ? '— no number until issued —' : invoice.number}</div>
              <div className="doc-date">{formatDate(invoice.issued_on)}</div>
              <span className={`doc-stamp ${settled ? 'paid' : 'due'}`}>
                {isVoid ? 'Void' : isDraft ? 'Draft' : noCharge ? 'No balance due' : settled ? 'Paid in full' : meta.label}
              </span>
            </div>
          )}
        />

        {store.mode === 'demo' ? <div className="document-demo">DEMO · NOT SERVER-CONFIRMED · NOT FOR PAYMENT</div> : needsVerification ? <div className="document-demo">CACHED / OFFLINE COPY · VERIFY BEFORE PAYMENT</div> : null}
        <div className="invoice-section-title"><div><span className="doc-eyebrow">Invoice details</span><h1>Invoice</h1></div><span>Issued {formatDate(invoice.issued_on)}</span></div>

        {/* who / what — one row on paper, stacked on a phone */}
        <div className="inv-parties">
          <DocField label="Billed to">
            <strong>{patient?.full_name ?? 'Patient'}</strong>
            <span className="doc-sub">
              {patient?.code}{patient?.phone ? ` · ${patient.phone}` : ''}
              {patient?.address ? <><br />{patient.address}</> : null}
            </span>
          </DocField>
          <DocField label="Consulting doctor">
            <strong>{doctor?.full_name ?? '—'}</strong>
            <span className="doc-sub">
              {doctor?.qualification || '—'}
              {doctor?.registration_no ? <><br />Reg. {doctor.registration_no}</> : null}
            </span>
          </DocField>
          <DocField label="Payment">
            <strong>{isVoid ? 'Void' : Number(invoice.paid_paise || 0) > 0 ? `Last method: ${methodLabel}` : 'No payment recorded'}</strong>
            <span className="doc-sub">
              {isVoid ? 'Voided — no payment requested' : settled
                ? `${noCharge ? 'No balance due' : 'Settled'}${invoice.paid_on ? ` on ${formatDate(invoice.paid_on)}` : ''}`
                : `Due ${formatMoney(balance)}`}
              {invoice.payment_ref ? <><br />Ref {invoice.payment_ref}</> : null}
            </span>
          </DocField>
        </div>

        {/* ------------------------------------------------------------- lines */}
        <div className="invoice-items-heading">Products / service items</div>
        <div className="doc-table-wrap">
          <table className="doc-table">
            <thead>
              <tr>
                <th style={{ width: '46%' }}>Service</th>
                <th className="num">Qty</th>
                <th className="num">Rate</th>
                <th className="num">Disc.</th>
                <th className="num">GST</th>
                <th className="num">Amount</th>
              </tr>
            </thead>
            <tbody>
              {(invoice.lines ?? []).map((line, i) => (
                <tr key={i}>
                  <td>
                    <div className="doc-line-name">{line.name}</div>
                    <div className="doc-line-meta">{line.category}</div>
                  </td>
                  <td className="num">{line.qty}</td>
                  <td className="num">{formatMoney(line.rate_paise)}</td>
                  <td className="num">{line.discount ? formatMoney(line.discount) : '—'}</td>
                  <td className="num">{line.tax_rate ? `${line.tax_rate}%` : '—'}</td>
                  <td className="num strong">{formatMoney(line.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* phones: the same lines, stacked — a six-column table cannot be read
            on a 390px screen and horizontal scrolling inside a bill is worse
            than a taller one. */}
        <div className="doc-lines">
          {(invoice.lines ?? []).map((line, i) => (
            <div key={i} className="doc-line">
              <div className="doc-line-head">
                <span className="doc-line-name">{line.name}</span>
                <span className="doc-line-amount mono">{formatMoney(line.total)}</span>
              </div>
              <div className="doc-line-meta">
                {[
                  line.category,
                  `${line.qty} × ${formatMoney(line.rate_paise)}`,
                  line.discount ? `−${formatMoney(line.discount)}` : null,
                  line.tax_rate ? `GST ${line.tax_rate}%` : null,
                ].filter(Boolean).join(' · ')}
              </div>
            </div>
          ))}
        </div>

        {/* ------------------------------------------------- totals + payment */}
        <div className="inv-settle">
          {/* left: how to pay (only while money is owed) */}
          <div className="inv-pay">
            <div className="invoice-settle-heading">Payment details</div>
            {store.mode === 'demo' ? (
              <div className="inv-pay-note"><strong className="small">Demo only — do not pay</strong></div>
            ) : isVoid ? (
              <div className="inv-pay-note"><strong className="small">Voided invoice — do not pay</strong></div>
            ) : needsVerification ? (
              <div className="inv-pay-note"><strong className="small">Verify the latest invoice and payment status before accepting payment.</strong></div>
            ) : !settled && showQr && upiLink ? (
              <div className="inv-upi">
                <UpiQr value={upiLink} size={132} className="inv-upi-code" label={`Scan to pay ${formatMoney(balance)} to ${upiPayeeName(clinic)}`} />
                <div className="inv-upi-text">
                  <span className="doc-eyebrow">Scan to pay</span>
                  <div className="inv-upi-amount mono">{formatMoney(balance)}</div>
                  <div className="tiny">{upiPayeeName(clinic)}</div>
                  <div className="inv-vpa mono">{normaliseVpa(clinic.upi_id)}</div>
                  <div className="tiny faint">{UPI_APPS.slice(0, 4).join(' · ')}</div>
                </div>
              </div>
            ) : !settled ? (
              <div className="inv-pay-note">
                <Wallet size={15} />
                <div>
                  <strong className="small">Pay at the front desk</strong>
                  <div className="tiny faint">
                    {upiConfigured ? 'Ask the front desk to open this invoice and show the QR.' : 'Cash, card and UPI accepted at the counter.'}
                  </div>
                </div>
              </div>
            ) : (
              <div className="inv-pay-note paid">
                <CheckCircle2 size={15} />
                <div>
                  <strong className="small">{noCharge ? 'No balance due' : 'Paid in full — thank you'}</strong>
                  <div className="tiny faint">
                    {Number(invoice.paid_paise || 0) > 0 ? `Last recorded method: ${methodLabel}` : ''}{invoice.paid_on ? ` · ${formatDate(invoice.paid_on)}` : ''}{invoice.payment_ref ? ` · Ref ${invoice.payment_ref}` : ''}
                  </div>
                </div>
              </div>
            )}
            {!isVoid && coverage.consistent && coverage.events.length ? <div className="small"><strong>Tracked payments</strong>{coverage.events.map((event) => <div key={event.id}>{formatDate(event.paid_on)} · {PAYMENT_METHODS.find((m) => m.id === event.method)?.label ?? event.method} · {formatMoney(event.amount_paise)}{event.reference ? ` · Ref ${event.reference}` : ''}</div>)}</div> : null}
            {!isVoid && !coverage.complete ? <p className="tiny muted">Payment history incomplete; earlier amounts and methods require reconciliation.</p> : null}
            {invoice.notes ? <p className="inv-notes"><strong>Notes:</strong> {invoice.notes}</p> : null}
          </div>

          {/* right: the money */}
          <div className="inv-totals">
            {[
              ['Subtotal', invoice.subtotal_paise],
              ...(lineDiscounts ? [['Line discounts', -lineDiscounts]] : []),
              ...(invoice.discount_paise ? [['Bill discount', -invoice.discount_paise]] : []),
              ...(invoice.tax_paise ? [['GST', invoice.tax_paise]] : []),
            ].map(([label, value]) => (
              <div key={label} className="inv-total-row">
                <span>{label}</span>
                <span className="mono">{value < 0 ? '−' : ''}{formatMoney(Math.abs(value))}</span>
              </div>
            ))}
            <div className="inv-total-row grand">
              <span>Total</span>
              <span className="mono">{formatMoney(invoice.total_paise)}</span>
            </div>
            <div className="inv-total-row">
              <span>Paid · all methods</span>
              <span className="mono">{formatMoney(invoice.paid_paise)}</span>
            </div>
            <div className={`inv-total-row ${settled ? 'due-settled' : 'due'}`}>
              <span>{isVoid ? 'Balance' : settled ? 'Balance' : 'Balance due'}</span>
              <span className="mono">{isVoid ? '—' : formatMoney(balance)}</span>
            </div>
            <p className="inv-in-words">{amountInWords(invoice.total_paise)}</p>
          </div>
        </div>

        {/* ------------------------------------------------------------ footer */}
        <DocumentFooter clinic={clinic} reference={`Invoice ${invoice.number} · ${formatDate(invoice.issued_on)}`}
          note={store.mode === 'demo' ? 'Fictional demo invoice · not server-confirmed' : 'Computer-generated invoice · amounts in INR'} />
        </td></tr></tbody></table>
      </article>

      {/* The owner's correction. A payment is never edited or deleted: this writes a second ledger row
          naming the one it undoes, with a reason, and the bill's balance follows the ledger. */}
      <Modal
        open={reverseOpen}
        onClose={() => { setReverseOpen(false); setReason(''); }}
        title="Reverse a payment"
        sub={`${invoice.number} · ${formatMoney(invoice.paid_paise)} recorded`}
        footer={<>
          <Button variant="ghost" type="button" onClick={() => { setReverseOpen(false); setReason(''); }}>Cancel</Button>
          <Button
            variant="primary"
            loading={reversing}
            disabled={!reason.trim()}
            onClick={async () => {
              setReversing(true);
              try {
                const { invoice: after } = await store.reversePayment(invoice.id, { reason });
                toast.success(`Reversed. ${invoice.number} now shows ${formatMoney(after.paid_paise)} paid — both ledger rows are kept.`);
                setReverseOpen(false);
                setReason('');
              } catch (e) {
                toast.error(e.message ?? 'Could not reverse the payment.');
              } finally { setReversing(false); }
            }}
          >
            Reverse the last payment
          </Button>
        </>}
      >
        <Field label="Why is this being reversed? *">
          <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Wrong amount taken, paid twice, patient left…" maxLength={200} />
        </Field>
        <p className="tiny muted">
          The last payment that still stands is the one reversed. Nothing is deleted: the bill keeps both
          rows, who took each, and this reason, so the day’s cash can always be explained.
        </p>
      </Modal>

      {/* The owner's last correction: the bill should not have existed. It is not a delete and not an
          edit — the bill keeps its number and its ledger rows, and gains a reason, a person and a time.
          The database refuses it while any payment still stands, so the money comes out first. */}
      <Modal
        open={voidOpen}
        onClose={() => { setVoidOpen(false); setVoidReason(''); }}
        title="Void this bill"
        sub={`${invoice.number} · ${formatMoney(invoice.total_paise)} · ${patient?.full_name ?? 'Patient'}`}
        footer={<>
          <Button variant="ghost" type="button" onClick={() => { setVoidOpen(false); setVoidReason(''); }}>Cancel</Button>
          <Button
            variant="primary"
            loading={voiding}
            disabled={!voidReason.trim() || !voidable.ok}
            onClick={async () => {
              setVoiding(true);
              try {
                const { invoice: after, afterClose } = await store.voidInvoice(invoice.id, { reason: voidReason });
                toast.success(afterClose
                  ? `${invoice.number} is void. It belonged to a day already closed, so it is marked as voided after that close — the signed sheet is unchanged.`
                  : `${invoice.number} is void. Nothing was deleted: the bill keeps its number and its rows.`);
                setVoidOpen(false);
                setVoidReason('');
              } catch (e) {
                toast.error(e.message ?? 'Could not void the bill.');
              } finally { setVoiding(false); }
            }}
          >
            Void the bill
          </Button>
        </>}
      >
        <Field label="Why should this bill not exist? *">
          <Input value={voidReason} onChange={(e) => setVoidReason(e.target.value)} placeholder="Raised twice, wrong patient, raised on a cancelled visit…" maxLength={500} />
        </Field>
        {voidable.ok ? (
          <p className="tiny muted">
            Nothing is deleted. The bill keeps its number — it is never given to another patient — along with
            every payment row and this reason. It stops counting as billed from now on.
          </p>
        ) : (
          <p className="tiny" style={{ color: 'var(--danger, #b42318)' }}>
            {voidable.why} The owner reverses each payment with its own reason first, then the bill can be voided.
          </p>
        )}
      </Modal>

      {/* ------------------------------------------------------- on-screen actions */}
      <div className="doc-actions no-print">
        <Card className="pad" style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <span className="small muted">
            {isVoid ? 'Voided invoice' : noCharge ? 'No balance due' : settled ? 'Settled' : `${formatMoney(balance)} outstanding`} · issued {formatDate(invoice.issued_on)}
          </span>
          <span className="spacer" />
          {!settled && invoice.status !== 'void' ? (
            <Button size="sm" variant="primary" icon={HandCoins} onClick={() => setCollectOpen(true)}>Collect payment</Button>
          ) : null}
          {store.mode === 'live' && store.role === 'owner' && !isVoid && Number(invoice.paid_paise || 0) > 0 ? (
            <Button size="sm" variant="ghost" onClick={() => setReverseOpen(true)}>Reverse payment</Button>
          ) : null}
          {store.role === 'owner' && !isVoid ? (
            <Button size="sm" variant="ghost" icon={Ban} onClick={() => setVoidOpen(true)}>Void bill</Button>
          ) : null}
          <Button size="sm" variant="subtle" icon={ShieldCheck} onClick={() => navigate(`/app/patients/${invoice.patient_id}`)}>Patient chart</Button>
        </Card>
      </div>

      <MessageSheet
        open={msgOpen && !isVoid}
        onClose={() => setMsgOpen(false)}
        patient={patient}
        message={message}
      />

      <CollectPayment
        invoice={invoice}
        open={collectOpen}
        onClose={() => setCollectOpen(false)}
        onDone={() => setCollectOpen(false)}
      />
    </div>
  );
}
