import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import {
  CalendarPlus, Download, Plus, Users, UserRound, ShieldAlert, X,
} from 'lucide-react';
import { useStore } from '../lib/store.jsx';
import { useToast, Avatar, Badge, Card, CardHead, EmptyState, SearchInput, Tabs } from '../components/ui.jsx';
import { useKit } from '../components/uikit/KitContext.jsx';
import { RecordList } from '../components/lists/RecordList.jsx';
import { SORT_OPTIONS, sortRows } from '../lib/list-view.mjs';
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
    return list.map((p) => ({ ...p, _last: lastSeen(p.id), _visits: visitCount(p.id) }));
  }, [searchFn, filter, lastSeen, visitCount]);

  // One sort vocabulary for every list (src/lib/list-view.mjs). `recent` means the
  // last visit here, and `amount` is what the patient owes — both are this list's
  // version of the shared words.
  const sorted = useMemo(() => sortRows(rows, sort, {
    recent: (p) => p._last?.visited_on ?? '',
    name: (p) => p.full_name,
    visits: (p) => p._visits,
    amount: (p) => dues.get(p.id) ?? 0,
  }), [rows, sort, dues]);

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

  // Columns follow docs/LIST-VIEWS-REDESIGN-PLAN.md §4.1: the name is the row and the
  // link, the code is its sub line, visits and dues are numbers and therefore right
  // aligned. Dues only exists for a role that may read invoices — the same guard as the
  // tab, the card badge and the CSV column.
  const columns = [
    {
      // The phone is how a front desk reaches the patient, so it is never lost: when the
      // Phone column does not fit, the title carries it instead of leaving white space.
      key: 'name', header: 'Patient', priority: 1, card: 'title',
      render: (patient, context) => (
        <>
          <span>{patient.full_name}</span>
          {context?.has('phone') || !patient.phone ? null : <span className="record-sub">{patient.phone}</span>}
        </>
      ),
    },
    { key: 'code', header: 'ID', priority: 1, card: 'sub', render: (patient) => <span className="mono">{patient.code}</span> },
    {
      // One chip per row, most urgent first, with a count for the rest: three chips in
      // one cell wrapped and produced rows of 58, 61 and 84px in the same list.
      key: 'flags', header: 'Flags', priority: 1, width: 100,
      render: (patient) => {
        const chips = [];
        if (patient.allergies) chips.push({ key: 'allergy', node: <span className="tag" style={{ background: 'var(--danger-bg)', color: 'var(--danger)' }}><ShieldAlert size={9} aria-hidden="true" /> Allergy</span> });
        if (patient.archived) chips.push({ key: 'archived', node: <Badge tone="neutral">Archived</Badge> });
        for (const tag of patient.tags ?? []) chips.push({ key: tag, node: <span className="tag warn">{tag}</span> });
        if (!chips.length) return null;
        return (
          <>
            {chips[0].node}
            {chips.length > 1 ? <span className="tag faint">{`+${chips.length - 1}`}</span> : null}
          </>
        );
      },
    },
    { key: 'age', header: 'Age / sex', priority: 2, width: 96, render: (patient) => ageLabel(patient) },
    { key: 'phone', header: 'Phone', priority: 2, width: 144, render: (patient) => patient.phone || null },
    {
      key: 'lastSeen', header: 'Last seen', priority: 2, width: 116,
      render: (patient) => (patient._last ? formatDate(patient._last.visited_on, { withYear: false }) : null),
    },
    {
      // Without invoice permission the visit count is the number the desk glances at,
      // so it takes the card's title line rather than a column of its own.
      key: 'visits', header: 'Visits', priority: canReadInvoices ? 3 : 1, numeric: true, width: 72,
      card: canReadInvoices ? undefined : 'trailing',
      render: (patient) => patient._visits,
    },
    ...(canReadInvoices ? [{
      key: 'dues', header: 'Dues', priority: 1, numeric: true, width: 'var(--col-status)', card: 'trailing',
      render: (patient) => (dues.get(patient.id) ? formatMoney(dues.get(patient.id)) : null),
    }] : []),
  ];

  const sortOptions = SORT_OPTIONS.filter((option) => option.value !== 'due'
    && (option.value !== 'amount' || canReadInvoices));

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
      <div className="card pad-sm no-print">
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
            <RecordList
              label="Patients"
              columns={columns}
              rows={sorted}
              rowKey={(patient) => patient.id}
              rowLabel={(patient) => `${patient.full_name}, ${patient.code}${patient._last ? `, last seen ${formatDate(patient._last.visited_on, { withYear: false })}` : ', never visited'}`}
              href={(patient) => `/app/patients/${patient.id}`}
              sort={{ value: sort, onChange: setSort, options: sortOptions }}
              toolbar={<SearchInput value={query} onChange={setQuery} placeholder="Search name, phone, patient ID or condition" />}
              actions={(patient) => (patient.archived ? [] : [
                <Button key="book" size="sm" variant="ghost" icon={CalendarPlus} onClick={() => newAppointment({ patient_id: patient.id })}>Book</Button>,
              ])}
              empty={<EmptyState icon={UserRound} title="No patients match" description="Try a different search, tab or date range — or register the patient now."
                action={<Button size="sm" variant="primary" icon={Plus} onClick={() => registerPatient()}>Register patient</Button>} />}
            />
          </div>
        </Card>
      </div>

    </div>
  );
}
