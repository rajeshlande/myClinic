import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import {
  CalendarPlus, Download, Phone, Plus, Users, UserRound, ChevronRight, ShieldAlert, Wallet, X,
} from 'lucide-react';
import { useStore } from '../lib/store.jsx';
import { useToast, Avatar, Badge, Card, CardHead, EmptyState, SearchInput, Tabs } from '../components/ui.jsx';
import { useKit } from '../components/uikit/KitContext.jsx';
import { useWorkspaceNavigation } from '../lib/workspace-navigation.js';
import {
  ageLabel, appointmentVisitsSince, downloadFile, formatDate, formatMoney, lastAppointmentVisit, lastVisit, outstandingByPatient, patientSearch, toCSV, today, visitFrequency,
} from '../lib/logic.mjs';
import { can } from '../lib/permissions.js';
import {
  PATIENT_DATE_FIELDS, DATE_PRESETS, dateFilterActive, dateRangeLabel, filterPatientsByDate,
  isoDay, normaliseDateRange, presetRange,
} from '../lib/patient-dates.mjs';

export default function Patients() {
  const { Button, Field, Input, Select } = useKit();
  const store = useStore();
  const toast = useToast();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  // The register grows; a phone should not have to render all of it.
  const pageSize = () => (typeof window !== 'undefined' && window.matchMedia('(max-width: 700px)').matches ? 12 : 200);
  const [shown, setShown] = useState(pageSize);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState('recent');
  const [filter, setFilter] = useState('all');
  const [showArchived, setShowArchived] = useState(false);
  // Date filter: which date to read, an inclusive range, and the last preset used.
  // A filtered register can be linked to (?from=…&to=…&dateField=…); bounds are
  // sanitised so a bad link opens the unfiltered list instead of a broken input.
  const [dateField, setDateField] = useState(params.get('dateField') === 'lastVisit' ? 'lastVisit' : 'registered');
  const [fromDate, setFromDate] = useState(isoDay(params.get('from')));
  const [toDate, setToDate] = useState(isoDay(params.get('to')));
  const [preset, setPreset] = useState('');
  const { registerPatient, newAppointment } = useWorkspaceNavigation();

  useEffect(() => {
    if (params.get('new') === '1') navigate('/app/patients/new', { replace: true, state: { returnTo: '/app/patients' } });
  }, [params, navigate]);

  // The register is the front desk's screen, and the front desk may not read
  // consultation rows (schema 10) — so "last visit"/"visits" fall back to
  // completed appointments rather than silently reading "never seen".
  const canReadConsults = can(store.role ?? 'owner', 'consultation:read');
  const canReadInvoices = can(store.role ?? 'owner', 'invoice:read');
  const lastSeen = useCallback((patientId) => {
    if (canReadConsults) return lastVisit(store.consultations, patientId);
    const appointment = lastAppointmentVisit(store.appointments, patientId);
    return appointment ? { ...appointment, visited_on: appointment.scheduled_on } : null;
  }, [canReadConsults, store.consultations, store.appointments]);
  const visiblePatients = useMemo(() => store.patients.filter((p) => Boolean(p.archived) === showArchived), [store.patients, showArchived]);
  const visitCount = useCallback((patientId) => (canReadConsults
    ? visitFrequency(store.consultations, patientId)
    : appointmentVisitsSince(store.appointments, patientId)), [canReadConsults, store.consultations, store.appointments]);

  const dues = useMemo(() => outstandingByPatient(store.invoices), [store.invoices]);
  const dateRange = normaliseDateRange(fromDate, toDate);
  const datesActive = dateFilterActive(fromDate, toDate);
  // `lastSeen` already honours the front desk's consultation permission, so the
  // "Last seen" field never reads a row the role cannot see.
  const dateScoped = useMemo(
    () => filterPatientsByDate(visiblePatients, {
      field: dateField, from: dateRange.from, to: dateRange.to,
      lastVisitOf: (p) => lastSeen(p.id),
    }),
    [visiblePatients, dateField, dateRange.from, dateRange.to, lastSeen],
  );
  const searchFn = useMemo(() => patientSearch(dateScoped, query), [dateScoped, query]);
  const rows = useMemo(() => {
    let list = searchFn;
    if (filter === 'dues') list = list.filter((p) => (dues.get(p.id) ?? 0) > 0);
    if (filter === 'chronic') list = list.filter((p) => (p.tags ?? []).length > 0);
    if (filter === 'new') list = list.filter((p) => String(p.created_at).slice(0, 10) >= today().slice(0, 8) + '01');
    if (filter === 'inactive') list = list.filter((p) => {
      const lv = lastSeen(p.id);
      return !lv || lv.visited_on < today().slice(0, 8) + '01';
    });
    const withVisit = list.map((p) => ({ ...p, _last: lastSeen(p.id), _visits: visitCount(p.id) }));
    return withVisit.sort((a, b) => {
      if (sort === 'name') return a.full_name.localeCompare(b.full_name);
      if (sort === 'newest') return String(b.created_at).localeCompare(String(a.created_at));
      if (sort === 'visits') return b._visits - a._visits;
      return String(b._last?.visited_on ?? '').localeCompare(String(a._last?.visited_on ?? ''));
    });
  }, [searchFn, filter, sort, dues, store.consultations, store.appointments, lastSeen, visitCount]);

  const applyPreset = (value) => {
    setPreset(value);
    const r = presetRange(value);
    setFromDate(r.from);
    setToDate(r.to);
  };
  const clearDates = () => { setFromDate(''); setToDate(''); setPreset(''); };

  const exportCsv = () => {
    const csv = toCSV(rows, [
      { label: 'Patient ID', key: 'code' },
      { label: 'Name', key: 'full_name' },
      { label: 'Phone', key: 'phone' },
      { label: 'Gender', key: 'gender' },
      { label: 'Age', value: (p) => ageLabel(p) },
      { label: 'Blood group', key: 'blood_group' },
      { label: 'City', key: 'city' },
      { label: 'Tags', value: (p) => (p.tags ?? []).join('; ') },
      { label: 'Last visit', value: (p) => p._last?.visited_on ?? '' },
      { label: 'Visits (12 mo)', value: (p) => p._visits },
      ...(canReadInvoices ? [{ label: 'Outstanding', value: (p) => ((dues.get(p.id) ?? 0) / 100).toFixed(2) }] : []),
    ]);
    downloadFile(`myclinic-patients-${today()}.csv`, csv);
    toast.success(`${rows.length} patients exported.`);
  };

  return (
    <div className="page stack" style={{ gap: 16 }}>
      <div className="page-head">
        <div style={{ flex: 1, minWidth: 200 }}>
          <h2>Patient records</h2>
          <div className="sub">{visiblePatients.length} {showArchived ? 'archived' : 'active'} patients · searchable by name, phone or patient ID</div>
        </div>
        <Button variant="subtle" onClick={() => { setShowArchived((value) => !value); setFilter('all'); }}>{showArchived ? 'Show active patients' : 'Show archived patients'}</Button>
        <Button variant="subtle" icon={Download} onClick={exportCsv}>Export</Button>
        <Button variant="primary" icon={Plus} onClick={() => registerPatient()}>Register patient</Button>
      </div>
      <div className="row wrap page-titlebar" style={{ gap: 10 }}>
        <div style={{ flex: 1, minWidth: 220 }}><SearchInput value={query} onChange={setQuery} placeholder="Search name, phone, patient ID or condition" /></div>
        <Select value={sort} onChange={(e) => setSort(e.target.value)} style={{ maxWidth: 190 }} aria-label="Sort">
          <option value="recent">Recent visit first</option>
          <option value="name">Name A–Z</option>
          <option value="newest">Newest registrations</option>
          <option value="visits">Most visits</option>
        </Select>
      </div>

      <Tabs
        ariaLabel="Patient filters"
        value={filter} onChange={setFilter}
        tabs={[
          { value: 'all', label: 'All', count: dateScoped.length },
          { value: 'new', label: 'New this month' },
          { value: 'chronic', label: 'Chronic flags' },
          ...(canReadInvoices ? [{ value: 'dues', label: 'Has dues' }] : []),
          { value: 'inactive', label: 'Not seen recently' },
        ]}
      />

      {/* Date filter on the register. Composes with the tab, search and sort;
          the same scoped list is what Export writes to the CSV. */}
      <div className="card pad no-print" style={{ padding: 12, boxShadow: 'none' }}>
        <div className="row wrap" style={{ gap: 10, alignItems: 'flex-end' }}>
          <Field label="Date to filter">
            <Select value={dateField} onChange={(e) => setDateField(e.target.value)} aria-label="Date to filter by" style={{ minWidth: 148 }}>
              {PATIENT_DATE_FIELDS.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
            </Select>
          </Field>
          <Field label="From">
            <Input type="date" value={fromDate} max={toDate || undefined} aria-label="From date"
              onChange={(e) => { setFromDate(e.target.value); setPreset(''); }} />
          </Field>
          <Field label="To">
            <Input type="date" value={toDate} min={fromDate || undefined} aria-label="To date"
              onChange={(e) => { setToDate(e.target.value); setPreset(''); }} />
          </Field>
          <Field label="Quick range">
            <Select value={preset} onChange={(e) => applyPreset(e.target.value)} aria-label="Quick date range" style={{ minWidth: 158 }}>
              <option value="">Choose…</option>
              {DATE_PRESETS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
            </Select>
          </Field>
          {datesActive ? <Button size="sm" variant="ghost" icon={X} onClick={clearDates}>Clear dates</Button> : null}
          <span className="spacer" />
          <span className="tiny muted" role="status" aria-live="polite">
            {datesActive && !dateRange.error
              ? `${dateRangeLabel({ field: dateField, from: dateRange.from, to: dateRange.to })} · ${dateScoped.length} of ${visiblePatients.length} patients`
              : `${visiblePatients.length} patients · no date filter`}
          </span>
        </div>
        {dateRange.error ? <p className="tiny" role="alert" style={{ color: 'var(--danger)', marginTop: 8 }}>{dateRange.error}</p> : null}
      </div>

      <div className="grid two" style={{ gap: 16 }}>
        <Card style={{ gridColumn: '1 / -1' }}>
          <CardHead title={`${rows.length} patient${rows.length === 1 ? '' : 's'}`} sub={`${visiblePatients.length} ${showArchived ? 'archived' : 'active'} patients in this clinic`} icon={Users}
            action={canReadInvoices ? <Badge tone="neutral">{visiblePatients.filter((p) => (dues.get(p.id) ?? 0) > 0).length} with dues</Badge> : null} />
          <div className="card-body" style={{ paddingTop: 6 }}>
            {rows.length ? rows.slice(0, shown).map((patient) => {
              const due = dues.get(patient.id) ?? 0;
              return (
                <div key={patient.id} className="list-item patient-row" style={{ cursor: 'default' }}>
                  <button onClick={() => navigate(`/app/patients/${patient.id}`)} style={{ display: 'flex', alignItems: 'center', gap: 12, flex: 1, minWidth: 0, background: 'none', border: 0, padding: 0, cursor: 'pointer', textAlign: 'left' }}>
                    <Avatar name={patient.full_name} />
                    <span className="li-main">
                      <span className="li-title">
                        {patient.full_name}
                        {patient.archived ? <Badge tone="neutral">Archived</Badge> : null}
                        {(patient.tags ?? []).slice(0, 2).map((tag) => <span key={tag} className="tag warn">{tag}</span>)}
                        {patient.allergies ? <span className="tag" style={{ background: 'var(--danger-bg)', color: 'var(--danger)' }}><ShieldAlert size={9} /> Allergy</span> : null}
                      </span>
                      <span className="li-sub">
                        <span className="mono">{patient.code}</span>
                        <span className="sep" aria-hidden="true">·</span>
                        <span>{ageLabel(patient)}</span>
                        <span className="sep" aria-hidden="true">·</span>
                        <span>{patient.phone || 'no phone'}</span>
                        {patient._last ? <><span className="sep" aria-hidden="true">·</span><span>last seen {formatDate(patient._last.visited_on, { withYear: false })}</span></> : <><span className="sep" aria-hidden="true">·</span><span className="faint">never visited</span></>}
                      </span>
                    </span>
                    <span className="stack" style={{ alignItems: 'flex-end', gap: 3, flex: 'none' }}>
                      {canReadInvoices && due ? <Badge tone="danger"><Wallet size={10} /> {formatMoney(due)}</Badge> : <span className="tiny faint">{patient._visits} visits</span>}
                    </span>
                  </button>
                  <div className="patient-actions no-print">
                    {!patient.archived ? <Button size="sm" variant="ghost" icon={CalendarPlus} onClick={() => newAppointment({ patient_id: patient.id })}>Book</Button> : null}
                    <button className="icon-btn plain sm" aria-label="Open chart" onClick={() => navigate(`/app/patients/${patient.id}`)}><ChevronRight size={15} /></button>
                  </div>
                </div>
              );
            }) : (
              <EmptyState icon={UserRound} title="No patients match" description="Try a different search, tab or date range — or register the patient now."
                action={<Button size="sm" variant="primary" icon={Plus} onClick={() => registerPatient()}>Register patient</Button>} />
            )}
            {rows.length > shown ? (
              <div className="list-more">
                <Button variant="subtle" onClick={() => setShown((n) => n + pageSize())}>Show {Math.min(pageSize(), rows.length - shown)} more</Button>
                <span className="tiny faint">{rows.length - shown} left of {rows.length}</span>
              </div>
            ) : null}
          </div>
        </Card>
      </div>

    </div>
  );
}
