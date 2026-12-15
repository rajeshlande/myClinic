import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import {
  AlertTriangle, ArrowRight, Banknote, CalendarDays, CheckCircle2, ClipboardCopy,
  CreditCard, Download, IndianRupee, Lock, LockOpen, Printer, Receipt, RotateCcw, Sun,
  TrendingUp, Users, Wallet,
} from 'lucide-react';
import { useStore } from '../lib/store.jsx';
import { useToast, Badge, Card, CardHead, EmptyState, Kpi, StatRow } from '../components/ui.jsx';
import { PanelList } from '../components/lists/PanelList.jsx';
import { useKit } from '../components/uikit/KitContext.jsx';
import { RecordList } from '../components/lists/RecordList.jsx';
import {
  closeFor, closeSnapshot, closeSummary, closeVariance, collectionsFor, dayTotals,
  isClosed, missedCharges, savedCloseView,
} from '../lib/daybook.mjs';
import {
  downloadFile, formatDate, formatMoney, moneyToPaise, paiseToInput, relativeDay, toCSV, today,
} from '../lib/logic.mjs';
import { can } from '../lib/permissions.js';

const amount = (paise) => formatMoney(paise);

export default function DayClose() {
  const { Button, Field, Input, Textarea } = useKit();
  const store = useStore();
  const toast = useToast();
  const navigate = useNavigate();
  const t = today();
  const [iso, setIso] = useState(t);
  const [counted, setCounted] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  // A cash drawer is one physical branch, even when an owner's lists are
  // showing all branches together. The store scopes this page to the real
  // active branch; patients remain shared clinic records.
  const dayScope = store.dayCloseData ?? {
    appointments: [], consultations: [], invoices: [], day_closes: [], patients: [],
  };
  const dayCloses = dayScope.day_closes ?? [];
  const canClose = can(store.role ?? 'owner', 'day:close');

  const canReadConsults = can(store.role ?? 'owner', 'consultation:read');
  const currentTotals = useMemo(() => dayTotals({
    invoices: dayScope.invoices, consultations: dayScope.consultations,
    patients: dayScope.patients, appointments: dayScope.appointments, iso,
    canSeeConsultations: canReadConsults,
  }), [dayScope, iso, canReadConsults]);

  const leaks = useMemo(() => missedCharges({
    appointments: dayScope.appointments, consultations: dayScope.consultations,
    invoices: dayScope.invoices, patients: dayScope.patients, doctors: store.doctors,
    clinic: store.clinic, iso,
  }), [dayScope, store.doctors, store.clinic, iso]);

  const existing = closeFor(dayCloses, iso);
  const closed = isClosed(existing);

  // A day that has been closed shows what was closed, not what the numbers are
  // now — the snapshot is the record.
  useEffect(() => {
    if (existing) {
      setCounted(existing.counted_cash_paise === null || existing.counted_cash_paise === undefined
        ? '' : paiseToInput(existing.counted_cash_paise));
      setNote(existing.note ?? '');
    } else {
      setCounted('');
      setNote('');
    }
  }, [iso, existing?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const cashInput = (() => {
    if (String(counted).trim() === '') return { value: null, error: '' };
    try { return { value: moneyToPaise(counted), error: '' }; }
    catch { return { value: null, error: 'Enter a valid cash amount with up to two decimal places, or leave it blank.' }; }
  })();
  const countedPaise = cashInput.value;
  const currentMoney = collectionsFor({ invoices: dayScope.invoices, iso });
  const saved = closed ? savedCloseView(existing) : null;
  const totals = saved?.totals ?? currentTotals;
  const money = saved?.money ?? currentMoney;
  const variance = saved?.variance ?? closeVariance({ expectedPaise: currentTotals.cash, countedPaise });
  const sheetNote = closed ? saved?.note ?? '' : note;
  const historicalOpen = iso < t && !closed;
  // Bills from this day that were voided after its drawer was signed. This is a read of the stamps the
  // database put on the rows (`post_close`, `voided_at`), not a second attempt at the sheet's figures.
  const branchOf = (row) => row.branch_id ?? null;
  const lateVoids = (store.invoices ?? []).filter((row) => row.post_close && row.voided_at
    && String(row.voided_at).slice(0, 10) === iso
    && (!store.activeBranchId || !branchOf(row) || branchOf(row) === store.activeBranchId));
  const canShare = store.mode !== 'live' && !historicalOpen && (closed ? Boolean(saved?.verifiedFormat) : money.complete);

  async function closeDay() {
    if (historicalOpen) { toast.error('A historical day cannot be closed from current records; its as-of history is unavailable.'); return; }
    if (cashInput.error) { toast.error(cashInput.error); return; }
    if (!canClose) { toast.error('Only the clinic owner or the front desk can close a day.'); return; }
    if (store.mode === 'live') {
      // The database computes the sheet from the payment ledger; the desk sends only what it counted.
      setBusy(true);
      try {
        const closed = await store.closeDay({
          branchId: store.activeBranchId ?? null,
          closedOn: iso,
          countedCashPaise: countedPaise,
          note,
        });
        toast.success(`${formatDate(iso, { weekday: true })} closed — ${amount(closed?.totals?.collected ?? 0)} collected, computed by the database.`);
      } catch (e) {
        toast.error(e.message ?? 'Could not close the day.');
      } finally {
        setBusy(false);
      }
      return;
    }
    if (!money.complete) { toast.error('Day close is unavailable until payment history is complete.'); return; }
    setBusy(true);
    const snapshot = closeSnapshot({
      totals, variance, note, closedBy: store.currentStaff?.id ?? null,
    });
    try {
      if (existing) {
        await store.update('day_closes', existing.id, {
          ...snapshot, status: 'closed', closed_at: new Date().toISOString(),
        });
        toast.success(`${formatDate(iso, { weekday: true })} updated.`);
      } else {
        await store.create('day_closes', {
          closed_on: iso, ...snapshot, status: 'closed',
          closed_at: new Date().toISOString(),
        });
        toast.success(`${formatDate(iso, { weekday: true })} closed — ${amount(totals.collected)} collected.`);
      }
    } catch (e) {
      toast.error(e.message ?? 'Could not close the day.');
    } finally {
      setBusy(false);
    }
  }

  async function reopenDay() {
    if (iso < t) { toast.error('Historical reopens are unavailable until as-of accounting is supported.'); return; }
    if (!existing || store.mode === 'live') { toast.error('Live day close is temporarily unavailable.'); return; }
    setBusy(true);
    try {
      // Local demo history is informational, not tamper-proof or server audit.
      const history = Array.isArray(existing.demo_close_history) ? existing.demo_close_history : [];
      await store.update('day_closes', existing.id, {
        status: 'reopened',
        demo_close_history: [...history, {
          totals: existing.totals, expected_cash_paise: existing.expected_cash_paise,
          counted_cash_paise: existing.counted_cash_paise, variance_paise: existing.variance_paise,
          note: existing.note, closed_by: existing.closed_by, closed_at: existing.closed_at,
          reopened_at: new Date().toISOString(), reopened_by: store.currentStaff?.id ?? null,
        }],
      });
      toast.success('Reopened — close it again when the drawer is right.');
    } catch (e) {
      toast.error(e.message ?? 'Could not reopen the day.');
    } finally {
      setBusy(false);
    }
  }

  function copySummary() {
    const text = closeSummary({ clinic: store.clinic, totals, variance, note: sheetNote, closedAt: closed ? existing?.closed_at : null });
    navigator.clipboard?.writeText(text)
      .then(() => toast.success('Day sheet copied — paste it into the clinic group.'))
      .catch(() => toast.error('Clipboard blocked by the browser.'));
  }

  function exportSheet() {
    const rows = totals.byMethod.rows.map((r) => ({ ...r }));
    const csv = toCSV(rows, [
      { label: 'Method', key: 'label' },
      { label: 'Payments', key: 'count' },
      { label: 'Amount', value: (r) => (r.amount / 100).toFixed(2) },
    ]);
    const footer = [
      '',
      `Day,${iso}`,
      `Visits,${totals.visits}`,
      `New patients (clinic-wide),${totals.newPatients}`,
      `Billed,${(totals.billed / 100).toFixed(2)}`,
      `Collected,${(totals.collected / 100).toFixed(2)}`,
      `Cash expected,${(variance.expected / 100).toFixed(2)}`,
      `Cash counted,${variance.counted === null ? '' : (variance.counted / 100).toFixed(2)}`,
      `Variance,${variance.variance === null ? '' : (variance.variance / 100).toFixed(2)}`,
      `Taken after close,${(Number(totals.collectedAfterClose || 0) / 100).toFixed(2)}`,
      `Bills voided after close,${lateVoids.length}`,
      `Note,${toCSV([{ note: sheetNote }], [{ label: 'Note', key: 'note' }]).split('\n').slice(1).join('\n')}`,
    ].join('\n');
    downloadFile(`myclinic-day-close-${iso}.csv`, `${csv}\n${footer}`);
    toast.success('Day sheet exported.');
  }

  // §4.1: What · Detail · Amount · Severity. The severity is the same tone the old dot
  // carried, said in words so it survives a screen reader and a monochrome print.
  const severity = (item) => {
    if (item.type === 'seen-not-billed' || item.type === 'visit-not-billed') return { label: 'Unbilled', tone: 'danger' };
    if (item.type === 'stale-dues') return { label: 'Older bill', tone: 'neutral' };
    if (item.type === 'partial') return { label: 'Part paid', tone: 'warn' };
    return { label: 'Unpaid', tone: 'danger' };
  };

  const leakColumns = [
    {
      key: 'what', header: 'What', priority: 1, card: 'title',
      render: (item) => (
        <>
          <span>{item.patient_name}</span>
          <span className="record-sub">{item.label}</span>
        </>
      ),
    },
    { key: 'detail', header: 'Detail', priority: 2, render: (item) => <span className="record-ellipsis">{item.hint}</span> },
    { key: 'amount', header: 'Amount', priority: 1, numeric: true, width: 110, card: 'trailing', render: (item) => amount(item.amount) },
    { key: 'severity', header: 'Severity', priority: 1, width: 112, render: (item) => <Badge tone={severity(item).tone}>{severity(item).label}</Badge> },
  ];

  const Action = ({ item }) => (
    <Button
      size="sm" variant="subtle" icon={ArrowRight}
      onClick={() => {
        if (item.invoice_id) navigate(`/invoice/${encodeURIComponent(item.invoice_id)}`);
        else if (item.action === 'review') navigate('/app/billing');
        else navigate(`/app/billing/new?patient=${encodeURIComponent(item.patient_id)}&appointment=${encodeURIComponent(item.appointment_id)}`, { state: { returnTo: '/app/day-close' } });
      }}
    >
      {item.action === 'collect' ? 'Collect' : item.action === 'review' ? 'Review' : 'Bill'}
    </Button>
  );

  // Do not present client-calculated numbers as final live accounting.
  if (store.mode === 'live') return (
    <div className="page stack"><h2>Day close</h2><Card className="pad"><p role="alert">Live day close, figures, copy and export are unavailable until accounting is server-confirmed. No final numbers are shown.</p></Card></div>
  );

  // An incomplete/corrupt legacy close must not silently borrow current figures.
  if (closed && !saved) return (
    <div className="page stack" style={{ gap: 16 }}>
      <div className="page-head"><h2>Day close</h2>
        <Field label="Day" className="day-picker"><Input type="date" value={iso} max={t} onChange={(e) => setIso(e.target.value || t)} aria-label="Day to close" /></Field>
      </div>
      <Card className="pad"><p role="alert">This closed day's saved snapshot is incomplete or inconsistent. Its figures cannot be displayed or exported safely. Review the original records; no current figures have been substituted.</p>
        <Button variant="subtle" icon={RotateCcw} loading={busy} disabled={!canClose || store.mode === 'live' || iso < t} onClick={reopenDay}>Reopen the day</Button>
      </Card>
    </div>
  );

  // Money in: a summary table small enough to never page, with a total row of its own.
  const methodColumns = [
    { key: 'method', header: 'Method', priority: 1, card: 'title', render: (row) => <strong>{row.label}</strong> },
    { key: 'payments', header: 'Payments', priority: 1, numeric: true, width: 110, render: (row) => <span className="mono">{row.count}</span> },
    { key: 'amount', header: 'Amount', priority: 1, numeric: true, width: 'var(--col-num)', card: 'trailing', render: (row) => <span className="mono">{amount(row.amount)}</span> },
  ];

  return (
    <div className="page stack" style={{ gap: 16 }}>
      <div className="page-head">
        <div style={{ flex: 1, minWidth: 220 }}>
          <h2>Day close</h2>
          <div className="sub">
            {store.dayCloseBranchLabel ? `${store.dayCloseBranchLabel} · ` : ''}
            {relativeDay(iso) === 'Today' ? 'Today' : formatDate(iso, { weekday: true })} ·{' '}
            {closed ? `closed at ${new Date(existing.closed_at).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}` : 'counting the drawer'}
          </div>
        </div>
        <Field label="Day" className="day-picker">
          <Input type="date" value={iso} max={t} onChange={(e) => setIso(e.target.value || t)} aria-label="Day to close" />
        </Field>
        <Button variant="subtle" icon={ClipboardCopy} onClick={copySummary} disabled={!canShare}>Copy sheet</Button>
        <Button variant="subtle" icon={Download} onClick={exportSheet} disabled={!canShare}>Export</Button>
        {/* The same sheet on paper: a route of its own, so it prints alone. Disabled on the same terms
            as copy and export — a historical open day is a reconstruction, and paper makes it look
            like a record. */}
        <Button variant="primary" icon={Printer} onClick={() => navigate(`/day-close/${iso}`)} disabled={!canShare}>Print sheet</Button>
      </div>

      {store.mode === 'live' && store.schemaReady === false ? (
        <Card className="pad" style={{ borderColor: 'var(--warn, #b45309)' }}>
          <div className="row" style={{ gap: 9, alignItems: 'flex-start' }}>
            <AlertTriangle size={16} style={{ marginTop: 2, color: 'var(--warn, #b45309)' }} />
            <div>
              <strong className="small">The database is one migration behind.</strong>
              <p className="tiny muted" style={{ margin: '3px 0 0' }}>
                Day close and the reminder log need schema 7. Run <code>supabase/schema.sql</code> in the
                Supabase SQL editor — it is additive and safe to re-run. Everything else keeps working meanwhile.
              </p>
            </div>
          </div>
        </Card>
      ) : null}

      {closed && iso < t ? <Card className="pad"><p className="small">Historical reopen is disabled until as-of accounting is supported.</p></Card> : null}
      {historicalOpen ? <Card className="pad"><p role="alert">Historical figures are reconstructed from current records, not an as-of-day ledger. Later payments, changes or voids can affect them. Closing, copying and export are disabled for this open historical day.</p></Card> : null}
      {closed && !saved.verifiedFormat ? <Card className="pad"><p role="alert">Legacy snapshot: its original payment-history completeness cannot be verified. Review the original records; copy and export are disabled.</p></Card> : null}
      {/* The live-refusal sentence that used to sit here went in 1.52.0, when close_day() took over. What is
          left is the one real caveat: a workspace whose payment history is incomplete cannot be reconciled. */}
      {!money.complete ? <Card className="pad"><p role="alert" className="small">Payment history is incomplete. Figures below include tracked payments only and cannot be used for reconciliation.</p></Card> : null}
      {closed && (Number(totals.collectedAfterClose || 0) > 0 || lateVoids.length > 0) ? (
        <Card className="pad">
          <p className="small" style={{ margin: 0 }}>
            <strong>Since this drawer was signed.</strong>{' '}
            {Number(totals.collectedAfterClose || 0) > 0
              ? `${amount(totals.collectedAfterClose)} was taken after the close — it is counted on its own line, not folded into the figures above. `
              : ''}
            {lateVoids.length > 0
              ? `${lateVoids.length} bill${lateVoids.length === 1 ? '' : 's'} from this day ${lateVoids.length === 1 ? 'was' : 'were'} voided after the close — the signed sheet is unchanged; the void is recorded against the bill.`
              : ''}
          </p>
        </Card>
      ) : null}
      <div className="grid kpis kpi-compactable">
        <Kpi label={money.complete ? 'Collected' : 'Tracked payments'} value={amount(totals.collected)} icon={IndianRupee} meta={`${money.count} payments · ${money.average ? `${amount(money.average)} average` : 'none yet'}`} accent />
        <Kpi label={money.complete ? 'Cash in drawer' : 'Tracked cash'} value={amount(totals.cash)} icon={Banknote} meta={variance.state === 'uncounted' ? 'not counted yet' : variance.label} />
        <Kpi label="Billed" value={amount(totals.billed)} icon={Receipt} meta={`${totals.invoices} invoices`} />
        {saved?.ledger ? null : (
          <Kpi label={closed ? "Dues at close" : "Current dues (not as-of day)"} value={amount(totals.dues)} icon={Wallet} meta={`${totals.duesCount} open bills · ${amount(totals.balanceToday)} on bills issued ${relativeDay(iso) === 'Today' ? 'today' : 'on selected day'}`} />
        )}
      </div>

      <div className="split">
        <div className="stack" style={{ gap: 16 }}>
          <Card>
            <CardHead
              title="Money in" icon={CreditCard}
              sub={`Payments recorded on ${formatDate(iso, { weekday: true })} — including part payments on older bills`}
              action={<Badge tone={money.total ? 'success' : 'neutral'}>{amount(money.total)}</Badge>}
            />
            <div className="card-body" style={{ paddingTop: 6 }}>
              {money.used.length ? (
                <>
                <RecordList
                  label={`Payments by method · ${formatDate(iso, { withYear: false })}`}
                  columns={methodColumns}
                  rows={money.rows}
                  rowKey={(row) => row.method}
                  paging={false}
                  density="compact"
                  foot={{ method: <strong>Total</strong>, payments: <strong>{money.count}</strong>, amount: <strong>{amount(money.total)}</strong> }}
                />
                <p className="tiny faint" style={{ margin: '8px 0 0' }}>
                  {closed ? 'Payment method totals saved at close.' : 'Tracked payments count on the recorded payment date, including payments on older bills.'}
                </p>
                </>
              ) : (
                <EmptyState
                  icon={IndianRupee} title="No money recorded for this day"
                  description="Invoices raised and payments collected appear here as the desk records them."
                />
              )}
            </div>
          </Card>

          <Card>
            <CardHead
              title="Billing checks" icon={AlertTriangle}
              sub={closed ? 'Current checks — not part of the saved close; records may have changed' : 'Potential unlinked visits and current open balances — review before billing'}
              action={<Badge tone={leaks.clean ? 'success' : 'danger'}>{leaks.items.length ? `${leaks.items.length} to fix` : 'Nothing open'}</Badge>}
            />
            <div className="card-body" style={{ paddingTop: 6 }}>
              {leaks.items.length ? (
                <>
                  {leaks.totals.leaks ? (
                    <div className="notice warn leak-summary">
                      <strong className="small">{leaks.totals.leaks} visit{leaks.totals.leaks === 1 ? '' : 's'} without a linked invoice</strong>
                      <span className="tiny">Estimated {amount(leaks.totals.leakValue)} — check existing invoices, including other branches, before billing; a match may already exist.</span>
                    </div>
                  ) : null}
                  <PanelList
                    label="Billing checks"
                    columns={leakColumns}
                    rows={leaks.items}
                    cap={6}
                    rowKey={(item) => item.key}
                    rowLabel={(item) => `Open ${item.patient_name}`}
                    href={(item) => (item.invoice_id ? `/invoice/${encodeURIComponent(item.invoice_id)}` : null)}
                    actions={(item) => [<Action key="open" item={item} />]}
                    empty={<p className="small muted">Nothing open on this day.</p>}
                  />
                  {/* The panel caps at six; the rest of the older bills live in Billing. */}
                  {leaks.totals.staleCount > leaks.staleDues.length ? (
                    <div className="record-foot">
                      <span className="tiny muted">Older open bills</span>
                      <Button size="sm" variant="subtle" onClick={() => navigate('/app/billing')}>
                        {leaks.totals.staleCount - leaks.staleDues.length} more · {amount(leaks.totals.staleValue)} in Billing
                      </Button>
                    </div>
                  ) : null}
                </>
              ) : (
                <EmptyState
                  icon={CheckCircle2}
                  title={currentTotals.visits || currentTotals.invoices ? 'No billing checks found' : `Nothing to fix on ${formatDate(iso, { withYear: false })}`}
                  description={currentTotals.visits || currentTotals.invoices
                    ? 'No unlinked visits or currently open bills were found for this day. Older open bills may also appear.'
                    : 'No visits, no bills and nothing owed from this day. Older currently open bills may also appear.'}
                />
              )}
            </div>
          </Card>
        </div>

        <div className="stack" style={{ gap: 16 }}>
          <Card>
            <CardHead
              title={closed ? 'Closed' : 'Reconcile & close'} icon={closed ? Lock : LockOpen}
              sub={closed ? 'The snapshot below is what was closed. Reopen to amend it.' : 'Count the cash, note the difference, close the day'}
              action={closed ? <Badge tone="success">Closed</Badge> : existing ? <Badge tone="warn">Reopened</Badge> : null}
            />
            <div className="card-body stack" style={{ gap: 12 }}>
              <StatRow items={[
                { label: money.complete ? 'Cash expected' : 'Tracked cash only', value: amount(variance.expected) },
                { label: 'Cash counted', value: variance.counted === null ? '—' : amount(variance.counted) },
                { label: 'Difference', value: variance.variance === null ? '—' : `${variance.variance > 0 ? '+' : ''}${amount(variance.variance)}` },
              ]} />

              {closed ? (
                <div className="notice success">
                  <strong className="small">Closed {relativeDay(iso) === 'Today' ? 'today' : 'that day'} at {new Date(existing.closed_at).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}</strong>
                  <span className="tiny">
                    {existing.counted_cash_paise === null
                      ? 'Cash was not counted.'
                      : `Cash counted ${amount(existing.counted_cash_paise)} against ${amount(existing.expected_cash_paise)} expected — ${closeVariance({ expectedPaise: existing.expected_cash_paise, countedPaise: existing.counted_cash_paise }).label}.`}
                  </span>
                  {existing.note ? <span className="tiny muted">“{existing.note}”</span> : null}
                  <span className="tiny faint">
                    {amount(existing.totals?.collected ?? 0)} collected · {existing.totals?.visits ?? 0} visits ·{' '}
                    {existing.totals?.invoices ?? 0} invoices
                  </span>
                </div>
              ) : null}

              {Array.isArray(existing?.demo_close_history) && existing.demo_close_history.length ? (
                <details><summary>Previous demo closes ({existing.demo_close_history.length})</summary>
                  <p className="tiny muted">Local demo history only; not a tamper-proof audit trail.</p>
                  {existing.demo_close_history.map((entry, index) => <p className="tiny" key={index}>
                    Closed {entry.closed_at || 'unknown time'} by {entry.closed_by || 'unknown'}; reopened {entry.reopened_at || 'unknown time'} by {entry.reopened_by || 'unknown'} · collected {entry.totals?.collected == null ? 'unknown' : amount(entry.totals.collected)} · expected {entry.expected_cash_paise == null ? 'unknown' : amount(entry.expected_cash_paise)} · counted {entry.counted_cash_paise == null ? 'not counted' : amount(entry.counted_cash_paise)} · difference {entry.variance_paise == null ? 'unknown' : amount(entry.variance_paise)}{entry.note ? ` · Note: ${entry.note}` : ''}
                  </p>)}
                </details>
              ) : null}
              {!closed ? (
                <>
                  <Field label="Cash counted in the drawer" hint={money.complete ? `Expected ${amount(variance.expected)}. Leave blank if you are not counting today.` : 'Expected cash is unknown until payment history is reconciled.'}>
                    <div className="row" style={{ gap: 8 }}>
                      <Input
                        inputMode="decimal" placeholder="0"
                        value={counted} onChange={(e) => setCounted(e.target.value)}
                        aria-label="Cash counted" aria-invalid={Boolean(cashInput.error)} aria-describedby={cashInput.error ? "cash-count-error" : undefined}
                      />
                      <Button
                        variant="ghost" size="sm" type="button"
                        disabled={!money.complete}
                        onClick={() => setCounted(paiseToInput(variance.expected))}
                      >
                        Same as expected
                      </Button>
                    </div>
                  </Field>
                  {cashInput.error ? <p id="cash-count-error" role="alert" className="small">{cashInput.error}</p> : null}
                  <div className={`variance-chip ${variance.state}`}>
                    <span className="tiny">{cashInput.error ? 'Invalid cash amount' : variance.state === 'uncounted' ? 'Cash not counted' : variance.label}</span>
                    {variance.variance !== null ? (
                      <strong className="mono small">{variance.variance > 0 ? '+' : ''}{amount(variance.variance)}</strong>
                    ) : null}
                  </div>
                  <Field label="Note for the day" hint="Shown on the closed sheet — for example a late card settlement.">
                    <Textarea rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional" />
                  </Field>
                  <Button variant="primary" block icon={CheckCircle2} loading={busy} disabled={!canClose || store.mode === 'live' || historicalOpen || !money.complete || Boolean(cashInput.error)} onClick={closeDay}>
                    {existing ? 'Update the close' : `Close ${relativeDay(iso) === 'Today' ? 'today' : formatDate(iso, { withYear: false })}`}
                  </Button>
                  {!canClose ? <p className="tiny faint">Only the owner can close the day.</p> : null}
                  <p className="tiny faint" style={{ margin: 0 }}>
                    Closing stores a snapshot: these figures stay as they are even after tomorrow's invoices arrive.
                  </p>
                </>
              ) : (
                <Button variant="subtle" block icon={RotateCcw} loading={busy} disabled={!canClose || store.mode === 'live' || iso < t} onClick={reopenDay}>
                  Reopen the day
                </Button>
              )}
            </div>
          </Card>

          <Card>
            <CardHead title="The day at a glance" icon={CalendarDays} sub="People through the door" />
            <div className="card-body" style={{ paddingTop: 6 }}>
              <div className="day-figures">
                <Figure icon={Users} label="Visits" value={totals.visits} />
                <Figure icon={Sun} label="New patients (clinic-wide)" value={totals.newPatients} />
                <Figure icon={CalendarDays} label="Appointments" value={totals.appointments} />
                <Figure icon={TrendingUp} label="No shows" value={totals.noShows} />
              </div>
              <p className="tiny muted" style={{ marginTop: 10 }}>
                {totals.seen} of {totals.appointments} appointments were completed
                {totals.cancelled ? `, ${totals.cancelled} cancelled` : ''}. Average payment{' '}
                {money.average ? amount(money.average) : '—'}.
              </p>
            </div>
          </Card>

          <Card>
            <CardHead title="Non-cash methods" icon={Banknote} sub="Recorded methods, not evidence of bank settlement" />
            <div className="card-body" style={{ paddingTop: 6 }}>
              {money.used.length ? money.used.filter((r) => r.method !== 'cash').length ? (
                money.used.filter((r) => r.method !== 'cash').map((row) => (
                  <div key={row.method} className="row small" style={{ padding: '5px 0', justifyContent: 'space-between' }}>
                    <span className="muted">{row.label} recorded</span>
                    <span className="mono">{amount(row.amount)}</span>
                  </div>
                ))
              ) : <p className="small muted">Everything came in as cash today.</p> : <p className="small muted">Nothing collected yet.</p>}
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}

function Figure({ icon: Icon, label, value }) {
  return (
    <div className="day-figure">
      <span className="kpi-icon"><Icon size={14} /></span>
      <strong className="mono">{value}</strong>
      <span className="tiny muted">{label}</span>
    </div>
  );
}
