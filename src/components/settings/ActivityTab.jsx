import { useEffect, useMemo, useState } from 'react';
import { Download, History, RefreshCw, ShieldCheck } from 'lucide-react';
import { Badge, Card, CardHead, EmptyState, useToast } from '../ui.jsx';
import { useKit } from '../uikit/KitContext.jsx';
import { downloadFile, toCSV, today } from '../../lib/logic.mjs';
import {
  AUDIT_CSV_COLUMNS, auditActionLabel, auditChangeSummary, auditTableLabel,
  isAuditLive, loadAuditTrail,
} from '../../lib/audit.mjs';

/**
 * Settings → Activity log. The owner's view of `audit_events` (schema 26).
 *
 * Deliberately a read-only list: the log is append-only in the database, and a screen that
 * offered to edit it would be lying. The one action is Export, which is the "exportable to
 * the owner" half of SEC-03 — a log you cannot take to a lawyer is a log for a dashboard.
 */
export default function ActivityTab({ clinicId }) {
  const { Button } = useKit();
  const toast = useToast();
  const live = isAuditLive();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(live);
  const [error, setError] = useState('');

  const load = async () => {
    if (!live) return;
    setLoading(true);
    setError('');
    try {
      const result = await loadAuditTrail(clinicId, 200);
      setRows(result.rows);
    } catch (e) {
      setError(e.message ?? 'Could not read the activity log.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [clinicId, live]);

  const counts = useMemo(() => {
    const by = { view: 0, change: 0 };
    for (const row of rows) {
      if (row.action === 'view') by.view += 1; else by.change += 1;
    }
    return by;
  }, [rows]);

  function exportCsv() {
    if (!rows.length) return;
    const csv = toCSV(rows, AUDIT_CSV_COLUMNS);
    downloadFile(`audit-log-${today()}.csv`, csv);
    toast.success(`${rows.length} entries exported.`);
  }

  return (
    <div className="stack" style={{ gap: 16 }}>
      <Card>
        <CardHead
          title="Activity log"
          sub={live
            ? 'Who created, changed or opened a record — newest first. Entries can never be edited or deleted.'
            : 'Recorded on the clinic database, so this panel fills itself on a live clinic.'}
          action={live ? (
            <div className="row" style={{ gap: 8 }}>
              <Button size="sm" variant="ghost" icon={RefreshCw} onClick={load} loading={loading}>Refresh</Button>
              <Button size="sm" variant="subtle" icon={Download} onClick={exportCsv} disabled={!rows.length}>Export CSV</Button>
            </div>
          ) : null}
        />
        <div className="card-pad stack" style={{ gap: 12 }}>
          <div className="row wrap" style={{ gap: 8 }}>
            <Badge tone="neutral"><ShieldCheck size={12} /> Append-only</Badge>
            <Badge tone="neutral"><History size={12} /> {rows.length} entries</Badge>
            {rows.length ? <Badge tone="neutral">{counts.view} chart opens · {counts.change} changes</Badge> : null}
          </div>

          {!live ? (
            <EmptyState
              icon={History}
              title="Nothing to show in the demo"
              description="The demo workspace keeps everything in this browser, with no server to attribute anything to. On a live clinic every create, change and chart open lands here with the seat that did it."
            />
          ) : loading ? (
            <div className="row" style={{ gap: 8 }}><span className="spinner" aria-hidden="true" /><span className="small muted">Reading the log…</span></div>
          ) : error ? (
            <p className="small danger" style={{ margin: 0 }} role="alert">{error}</p>
          ) : rows.length === 0 ? (
            <EmptyState
              icon={History}
              title="No activity yet"
              description="Once this clinic starts recording — a patient registered, a fee changed, a chart opened — it appears here."
            />
          ) : (
            <ul className="stack" style={{ gap: 0, margin: 0, padding: 0, listStyle: 'none' }}>
              {rows.map((row) => (
                <li
                  key={row.id}
                  className="row"
                  style={{ gap: 10, padding: '10px 0', borderBottom: '1px solid var(--border-subtle, var(--border))', alignItems: 'flex-start' }}
                >
                  <span className="kpi-icon" aria-hidden="true"><History size={14} /></span>
                  <div className="grow" style={{ minWidth: 0 }}>
                    <div className="row wrap" style={{ gap: 6, alignItems: 'baseline' }}>
                      <strong className="small">{row.actor || 'Someone'}</strong>
                      <span className="tiny faint">{row.actor_role || 'unknown seat'}</span>
                      <span className="tiny faint">·</span>
                      <span className="tiny muted">{auditActionLabel(row.action)}</span>
                      <span className="tiny muted">{auditTableLabel(row.table)}</span>
                    </div>
                    <p className="tiny muted" style={{ margin: '2px 0 0' }}>{auditChangeSummary(row)}</p>
                  </div>
                  <time className="tiny faint" dateTime={row.at} style={{ whiteSpace: 'nowrap' }}>
                    {row.at ? new Date(row.at).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''}
                  </time>
                </li>
              ))}
            </ul>
          )}
        </div>
      </Card>

      <Card>
        <CardHead title="What is recorded — and what is not" />
        <div className="card-pad stack" style={{ gap: 8 }}>
          <p className="small muted" style={{ margin: 0 }}>
            Every create, change and delete on patients, appointments, consultations,
            invoices, staff and the clinic itself is recorded with the seat that made it,
            plus each time a chart is opened.
          </p>
          <p className="small muted" style={{ margin: 0 }}>
            Clinical text is deliberately <strong>not</strong> copied into this log: a change
            to allergies or a consultation note is recorded as “allergies” or “notes” with
            who changed it and when, while the value stays in the record it belongs to.
            Amounts, statuses, roles and archive changes keep their values, because those
            are the ones a dispute turns on.
          </p>
        </div>
      </Card>
    </div>
  );
}
