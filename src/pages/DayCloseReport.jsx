import { useEffect, useMemo } from 'react';
import { useNavigate, useParams } from 'react-router';
import { ArrowLeft, Printer } from 'lucide-react';
import { useStore } from '../lib/store.jsx';
import { useToast, Button, Card, EmptyState } from '../components/ui.jsx';
import { DocumentHeader } from '../components/Branding.jsx';
import { DocumentFooter, PrintIdentity } from '../components/DocumentChrome.jsx';
import { safeColor } from '../lib/token-slip.mjs';
import { logoOnDocuments } from '../lib/branding.mjs';
import { formatDate, formatMoney, relativeDay, today } from '../lib/logic.mjs';
import {
  dayTotals, missedCharges, closeVariance, collectionsFor, closeFor, savedCloseView,
} from '../lib/daybook.mjs';
import { dayCloseReport, REPORT_STATE } from '../lib/day-close-report.mjs';
import { can } from '../lib/permissions.js';

/**
 * The day close, on paper.
 *
 * A route of its own, for the same reason the invoice and the prescription are: a document that
 * shares a page with a toolbar, a sidebar and a toast stack prints as a screenshot of an application.
 * `/day-close/:iso` is the sheet and nothing else, and the toolbar that navigates it is marked
 * `no-print` so the browser's own print dialog leaves it behind.
 *
 * Everything on the paper is decided by `day-close-report.mjs`; this file lays it out. The one thing
 * it adds is the sentence a person reads before signing: what this sheet is a record of, and what it
 * is not.
 */
export default function DayCloseReport() {
  const { iso: isoParam } = useParams();
  const store = useStore();
  const navigate = useNavigate();
  const toast = useToast();
  const t = today();
  const iso = /^\d{4}-\d{2}-\d{2}$/.test(String(isoParam ?? '')) ? String(isoParam) : t;

  useEffect(() => {
    document.body.dataset.printview = 'true';
    return () => { delete document.body.dataset.printview; };
  }, []);

  const clinic = store.clinic ?? {};
  const dayScope = store.dayCloseData ?? {
    appointments: [], consultations: [], invoices: [], day_closes: [], patients: [],
  };
  const closes = dayScope.day_closes ?? [];
  const close = closeFor(closes, iso);
  const canReadConsults = can(store.role ?? 'owner', 'consultation:read');

  // The same three calculations the screen makes, so the sheet and the screen cannot disagree about
  // what "the day" is. For a closed day none of them are used — the snapshot is the record.
  const totals = useMemo(() => dayTotals({
    invoices: dayScope.invoices, consultations: dayScope.consultations,
    patients: dayScope.patients, appointments: dayScope.appointments, iso,
    canSeeConsultations: canReadConsults,
  }), [dayScope, iso, canReadConsults]);

  const leaks = useMemo(() => missedCharges({
    appointments: dayScope.appointments, consultations: dayScope.consultations,
    invoices: dayScope.invoices, patients: dayScope.patients, doctors: store.doctors,
    clinic: store.clinic, iso,
  }), [dayScope, store.doctors, store.clinic, iso]);

  const money = useMemo(() => collectionsFor({ invoices: dayScope.invoices, iso }), [dayScope.invoices, iso]);
  const variance = closeVariance({ expectedPaise: totals.cash, countedPaise: null });

  // What happened after the drawer was signed. Read from the stamps the database put on the rows, so
  // a sheet reprinted next month still says what it said on the day.
  const branchOf = (row) => row.branch_id ?? null;
  const lateVoids = (store.invoices ?? []).filter((row) => row.post_close && row.voided_at
    && String(row.voided_at).slice(0, 10) === iso
    && (!store.activeBranchId || !branchOf(row) || branchOf(row) === store.activeBranchId));
  const savedView = close ? savedCloseView(close) : null;

  // The row records a staff id; a signed sheet has to name a person. Resolved here, before the
  // report is built — reading it after would be reading a `const` before it exists.
  const closedByName = close?.closed_by
    ? (store.staff ?? []).find((member) => member.id === close.closed_by)?.full_name ?? ''
    : '';

  const report = dayCloseReport({
    clinic,
    closedByName,
    branchLabel: store.dayCloseBranchLabel ?? '',
    iso,
    today: t,
    mode: store.mode ?? 'demo',
    close,
    currentTotals: totals,
    money,
    variance,
    leaks,
    collectedAfterClose: savedView?.totals?.collectedAfterClose ?? totals.collectedAfterClose ?? 0,
    lateVoids: lateVoids.length,
  });

  const moneyFmt = (paise) => formatMoney(paise ?? 0);
  const dayLabel = `${relativeDay(iso) === 'Today' ? 'Today' : formatDate(iso, { weekday: true })}`;
  const closedAt = report.closedAt
    ? new Date(report.closedAt).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })
    : '';

  const printSheet = () => {
    toast.info('In print preview, select Save as PDF and check the page. Turn off browser headers and footers.');
    setTimeout(() => window.print(), 250);
  };

  // The one state that is not a sheet: a day name that is not a day. Anything else — open, closed,
  // unavailable — still prints, because the paper has something honest to say in every one of them.
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(isoParam ?? ''))) {
    return (
      <div className="page">
        <Card><div className="card-body">
          <EmptyState
            icon={Printer} title="That is not a day"
            description="A day close sheet is printed for one date, as 2026-12-02."
            action={<Button variant="primary" onClick={() => navigate('/app/day-close')}>Back to day close</Button>}
          />
        </div></Card>
      </div>
    );
  }

  return (
    <div className="doc-page">
      <div className="doc-toolbar no-print">
        <Button size="sm" variant="ghost" icon={ArrowLeft} onClick={() => navigate('/app/day-close')}>Day close</Button>
        <span className="spacer" />
        <Button size="sm" variant="primary" icon={Printer} onClick={printSheet}>Print / PDF</Button>
      </div>

      <article className="print-sheet dayclose-sheet" style={{ '--document-accent': safeColor(clinic.brand_color) }}>
        <table className="workspace-print-flow" role="presentation">
          <PrintIdentity
            clinic={clinic}
            title={`Day close${report.record ? '' : ' — not a closed record'}`}
            detail={`${dayLabel}${report.branchLabel ? ` · ${report.branchLabel}` : ''}`}
            demo={report.demo}
          />
          <tbody><tr><td>
            <DocumentHeader
              clinic={clinic}
              logo={logoOnDocuments(clinic)}
              accent={safeColor(clinic.brand_color)}
              right={(
                <div className="doc-title-block">
                  <div className="doc-kind">Day close</div>
                  <div className="doc-date">{dayLabel}</div>
                  <div className="doc-date">{report.branchLabel || clinic.name || ''}</div>
                </div>
              )}
            />

            {/* A band, before the figures: what this sheet is. A DRAFT that looks like a record is
                the one thing paper does worse than a screen — it gets filed. */}
            {report.warnings.map((warning, index) => (
              <div key={index} className={`dcr-band ${warning.tone}`}>{warning.text}</div>
            ))}

            {report.blocked ? (
              <section className="dcr-section">
                <h3 className="dcr-h">No figures are printed on this sheet</h3>
                <p className="dcr-small">
                  The date, the branch and the reason are recorded here so the sheet can be filed
                  against the day it belongs to. The screen at <code>Day close</code> shows the same
                  sentence and offers no figures either.
                </p>
              </section>
            ) : null}

            {/* Who, where, and on what basis — before any figure. A sheet that cannot say who closed
                the day is a sheet an accountant has to telephone somebody about. */}
            <section className="dcr-section">
              <div className="dcr-facts">
                {report.facts.map((fact) => (
                  <div key={fact.label} className="dcr-fact">
                    <span className="dcr-eyebrow">{fact.label}</span>
                    <span className="dcr-fact-value">{fact.value}</span>
                  </div>
                ))}
                <div className="dcr-fact">
                  <span className="dcr-eyebrow">Closed at</span>
                  <span className="dcr-fact-value">{closedAt || (report.record ? 'time not recorded' : '—')}</span>
                </div>
              </div>
            </section>

            {report.headline.length ? (
              <section className="dcr-section">
                <div className="dcr-figures">
                  {report.headline.map((figure) => (
                    <div key={figure.label} className="dcr-figure">
                      <span className="dcr-eyebrow">{figure.label}</span>
                      <strong className="dcr-value">{moneyFmt(figure.value)}</strong>
                      <span className="dcr-hint">{figure.hint}</span>
                    </div>
                  ))}
                </div>
              </section>
            ) : null}

            {report.headline.length ? (
              <section className="dcr-section">
                <h3 className="dcr-h">Money in, by method</h3>
                {report.methods.none ? (
                  <p className="dcr-small">No payments were recorded on {formatDate(iso, { weekday: true })}.</p>
                ) : (
                  <table className="dcr-table">
                    <thead>
                      <tr><th>Method</th><th className="num">Payments</th><th className="num">Amount</th></tr>
                    </thead>
                    <tbody>
                      {report.methods.rows.map((row) => (
                        <tr key={row.label}>
                          <td>{row.label}</td>
                          <td className="num mono">{row.count}</td>
                          <td className="num mono">{moneyFmt(row.amount)}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr>
                        <th>Total</th>
                        <th className="num mono">{report.methods.total.count}</th>
                        <th className="num mono">{moneyFmt(report.methods.total.amount)}</th>
                      </tr>
                    </tfoot>
                  </table>
                )}
                <p className="dcr-fine">
                  A method total is what was recorded at the desk. It is not evidence that the money
                  reached the bank.
                </p>
              </section>
            ) : null}

            {report.cash && report.cash.state !== 'uncounted' ? (
              <section className="dcr-section">
                <h3 className="dcr-h">The drawer</h3>
                <table className="dcr-table dcr-drawer">
                  <tbody>
                    <tr><td>Cash expected from recorded payments</td><td className="num mono">{moneyFmt(report.cash.expected)}</td></tr>
                    <tr><td>Cash counted</td><td className="num mono">{moneyFmt(report.cash.counted)}</td></tr>
                    <tr className="dcr-strong">
                      <td>Difference</td>
                      <td className="num mono">{report.cash.variance > 0 ? '+' : ''}{moneyFmt(report.cash.variance)}</td>
                    </tr>
                  </tbody>
                </table>
                <p className="dcr-fine">{report.cash.label}{closedAt && report.record ? ` · closed at ${closedAt}` : ''}</p>
              </section>
            ) : report.cash ? (
              <section className="dcr-section">
                <h3 className="dcr-h">The drawer</h3>
                <p className="dcr-small">
                  Cash was not counted{report.record ? ' when this day was closed' : ' for this day'}.
                  Cash expected from recorded payments: {moneyFmt(report.cash.expected)}.
                </p>
              </section>
            ) : null}

            {report.people.length ? (
              <section className="dcr-section">
                <h3 className="dcr-h">The day at a glance</h3>
                <div className="dcr-people">
                  {report.people.map((item) => (
                    <div key={item.label} className="dcr-person">
                      <strong className="mono">{item.value}</strong>
                      <span className="dcr-hint">{item.label}</span>
                    </div>
                  ))}
                </div>
              </section>
            ) : null}

            {/* Counts, not names. This sheet leaves the desk; the people are in Billing, behind a
                sign-in, which is where a follow-up call can be made from. */}
            {report.checks ? (
              <section className="dcr-section">
                <h3 className="dcr-h">Billing checks</h3>
                {report.checks.clean ? (
                  <p className="dcr-small">No unlinked visits and no currently open bills were found for this day.</p>
                ) : (
                  <table className="dcr-table">
                    <tbody>
                      {report.checks.leaks ? (
                        <tr><td>{report.checks.leaks} visit{report.checks.leaks === 1 ? '' : 's'} without a linked invoice</td><td className="num mono">{moneyFmt(report.checks.leakValue)}</td></tr>
                      ) : null}
                      {report.checks.open ? (
                        <tr><td>Bills issued this day with money still owed</td><td className="num mono">{moneyFmt(report.checks.openValue)}</td></tr>
                      ) : null}
                      {report.checks.stale ? (
                        <tr><td>Older bills still open</td><td className="num mono">{moneyFmt(report.checks.staleValue)}</td></tr>
                      ) : null}
                    </tbody>
                  </table>
                )}
                <p className="dcr-fine">
                  Counts and amounts only. Patient names, numbers and reasons are not printed on a day
                  sheet — open Billing to act on a line.
                </p>
              </section>
            ) : null}

            {report.after.length ? (
              <section className="dcr-section">
                <h3 className="dcr-h">Since this drawer was signed</h3>
                {report.after.map((line, index) => <p key={index} className="dcr-small">{line}</p>)}
              </section>
            ) : null}

            {report.note ? (
              <section className="dcr-section">
                <h3 className="dcr-h">Note</h3>
                <p className="dcr-small dcr-note">{report.note}</p>
              </section>
            ) : null}

            <section className="dcr-sign">
              {report.signatures.map((label) => (
                <div key={label} className="dcr-sign-line">
                  <span className="dcr-sign-rule" />
                  <span className="dcr-hint">{label}</span>
                </div>
              ))}
            </section>

            <DocumentFooter
              clinic={clinic}
              reference={`Day close · ${formatDate(iso, { weekday: true })}`}
              note={report.record
                ? `Closed${closedAt ? ` at ${closedAt}` : ''} · ${report.state === REPORT_STATE.REOPENED ? 'reopened since' : 'the snapshot on this sheet is final'}`
                : 'Not closed — this sheet is a working copy.'}
              secondary={report.demo ? 'DEMO · NOT SERVER-CONFIRMED' : null}
            />
          </td></tr></tbody>
        </table>
      </article>
    </div>
  );
}
