/**
 * The list gallery: one page to judge the list anatomy at every width.
 *
 * It exists so the redesign can be reviewed before any screen changes — resize the
 * window and the same data re-renders as a table, a shallower table, then cards. The
 * `shell` and `maxPriority` props force a shell regardless of viewport, which is how
 * the four shapes can be compared on one screen.
 *
 * Fictional records only, as everywhere else in the demo.
 */
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { Badge, Button, Card, CardHead, EmptyState, SearchInput } from '../components/ui.jsx';
import { RecordList } from '../components/lists/RecordList.jsx';
import { SORT_OPTIONS, sortRows } from '../lib/list-view.mjs';
import { useMediaQuery } from '../lib/use-media-query.js';

const INVOICES = [
  { id: 'i1', number: 'INV-0041', patient: 'Priya Patel', issued: '8 Nov 2026', method: 'UPI', total: '₹4,500', status: 'Paid', tone: 'success' },
  { id: 'i2', number: 'INV-0042', patient: 'Karan Chopra', issued: '8 Nov 2026', method: 'Cash', total: '₹900', status: 'Unpaid', tone: 'warn' },
  { id: 'i3', number: 'INV-0043', patient: 'Aditya Iyer', issued: '7 Nov 2026', method: 'Card', total: '₹2,250', status: 'Part paid', tone: 'info' },
  { id: 'i4', number: 'INV-0044', patient: 'Tanvi Nair', issued: '7 Nov 2026', method: 'UPI', total: '₹4,50,000', status: 'Paid', tone: 'success' },
  { id: 'i5', number: 'INV-0045', patient: 'Meera Kulkarni', issued: '6 Nov 2026', method: 'Cash', total: '₹300', status: 'Void', tone: 'neutral' },
  { id: 'i6', number: 'INV-0046', patient: 'Kavya Desai', issued: '6 Nov 2026', method: 'Insurance', total: '₹12,400', status: 'Unpaid', tone: 'warn' },
  { id: 'i7', number: 'INV-0047', patient: 'Sanjay Patel', issued: '5 Nov 2026', method: 'UPI', total: '₹1,500', status: 'Paid', tone: 'success' },
  { id: 'i8', number: 'INV-0048', patient: 'Ritu Gupta', issued: '5 Nov 2026', method: 'Cash', total: '₹200', status: 'Paid', tone: 'success' },
  { id: 'i9', number: 'INV-0049', patient: 'Imran Bose', issued: '4 Nov 2026', method: 'Card', total: '₹8,750', status: 'Part paid', tone: 'info' },
  { id: 'i10', number: 'INV-0050', patient: 'Aisha Nair', issued: '4 Nov 2026', method: 'UPI', total: '₹600', status: 'Unpaid', tone: 'warn' },
  { id: 'i11', number: 'INV-0051', patient: 'Vivek Verma', issued: '3 Nov 2026', method: 'Cash', total: '₹1,100', status: 'Paid', tone: 'success' },
  { id: 'i12', number: 'INV-0052', patient: 'Farah Verma', issued: '3 Nov 2026', method: 'UPI', total: '₹2,000', status: 'Paid', tone: 'success' },
];

const PATIENTS = [
  { id: 'p1', name: 'Priya Patel', code: 'PT-00001', age: '58 yr · F', phone: '+91 98200 11234', seen: '3 days ago', visits: 6, dues: '₹4,500' },
  { id: 'p2', name: 'Karan Chopra', code: 'PT-00002', age: '41 yr · M', phone: '+91 98200 55678', seen: 'today', visits: 2, dues: '' },
  { id: 'p3', name: 'Tanvi Nair', code: 'PT-00003', age: '17 yr · F', phone: '+91 98200 44321', seen: '1 Aug 2026', visits: 4, dues: '' },
  { id: 'p4', name: 'Meera Kulkarni', code: 'PT-00004', age: '64 yr · F', phone: '+91 98200 90011', seen: '2 Mar 2026', visits: 11, dues: '₹900' },
];

const invoiceColumns = [
  { key: 'number', header: 'Invoice', priority: 1, card: 'title', render: (row) => <span className="mono">{row.number}</span> },
  { key: 'patient', header: 'Patient', priority: 1, card: 'sub' },
  { key: 'issued', header: 'Issued', priority: 2, width: 120 },
  { key: 'method', header: 'Method', priority: 3 },
  { key: 'total', header: 'Total', priority: 1, numeric: true, width: 'var(--col-num)', card: 'trailing' },
  { key: 'status', header: 'Status', priority: 1, width: 'var(--col-status)', render: (row) => <Badge tone={row.tone}>{row.status}</Badge> },
];

const patientColumns = [
  { key: 'name', header: 'Patient', priority: 1, card: 'title' },
  { key: 'code', header: 'ID', priority: 1, card: 'sub', render: (row) => <span className="mono">{row.code}</span> },
  { key: 'age', header: 'Age / sex', priority: 2 },
  { key: 'phone', header: 'Phone', priority: 2 },
  { key: 'seen', header: 'Last seen', priority: 2 },
  { key: 'visits', header: 'Visits', priority: 3, numeric: true, width: 72 },
  { key: 'dues', header: 'Dues', priority: 1, numeric: true, width: 'var(--col-status)', card: 'trailing' },
];

export default function ListsPreview() {
  const navigate = useNavigate();
  // The forced table is a reference shape, not a responsive one: below the width where
  // six columns stop fitting it would scroll sideways inside its card, so the gallery
  // says so instead of demonstrating the thing the gate forbids.
  const roomForTable = useMediaQuery('(min-width: 880px)');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState('recent');

  const filtered = INVOICES.filter((row) => `${row.number} ${row.patient}`.toLowerCase().includes(query.toLowerCase()));
  const sorted = sortRows(filtered, sort, {
    recent: (row) => row.number,
    name: (row) => row.patient,
    amount: (row) => Number(row.total.replace(/[^\d]/g, '')),
  });

  const invoiceActions = () => [
    <Button key="collect" size="sm" variant="subtle">Collect</Button>,
    <Button key="edit" size="sm" variant="ghost">Edit</Button>,
  ];

  return (
    <div className="page stack">
      <div className="page-head">
        <div>
          <h2>List gallery</h2>
          <div className="sub">One anatomy, four widths. Review route for docs/LIST-VIEWS-REDESIGN-PLAN.md</div>
        </div>
      </div>

      <Card>
        <CardHead title="Invoices · the app's behaviour" sub="Resize the window: table → shallower table → cards. Search, sort and paging all live here." />
        <div className="card-body">
          <RecordList
            label="Invoices"
            columns={invoiceColumns}
            rows={sorted}
            href={(row) => `/app/billing`}
            rowLabel={(row) => `Invoice ${row.number}, ${row.patient}, ${row.total}, ${row.status}`}
            actions={invoiceActions}
            sort={{ value: sort, onChange: setSort, options: SORT_OPTIONS.filter((option) => option.value !== 'due') }}
            toolbar={<SearchInput value={query} onChange={setQuery} placeholder="Search invoice or patient…" />}
            empty={<EmptyState title="No invoices match" description="Clear the search to see all twelve." />}
          />
        </div>
      </Card>

      <Card>
        {roomForTable ? (
          <>
            <CardHead title="Invoices · table shell, all three priorities" sub="What a wide screen shows. Numeric column is right-aligned and tabular; status holds one column width." />
            <div className="card-body">
              <RecordList label="Invoices" columns={invoiceColumns} rows={INVOICES.slice(0, 6)} shell="table" maxPriority={3}
                href={() => '/app/billing'} rowLabel={(row) => `Invoice ${row.number}`} actions={invoiceActions} />
            </div>
          </>
        ) : (
          <>
            <CardHead title="Invoices · the table needs room" sub="Six columns do not fit a narrow card without scrolling sideways, so below 880px the card shell above is the answer. This example returns on a wider screen." />
            <div className="card-body">
              <p className="sub" style={{ margin: 0 }}>Table shell hidden at this width — 6 columns need about 800px of card.</p>
            </div>
          </>
        )}
      </Card>

      <Card>
        <CardHead title="Invoices · card shell" sub="The same column spec at 390px: title and amount on one line, then labelled fields, then the actions." />
        <div className="card-body">
          <RecordList label="Invoices" columns={invoiceColumns} rows={INVOICES.slice(0, 3)} shell="cards"
            href={() => '/app/billing'} rowLabel={(row) => `Invoice ${row.number}`} actions={invoiceActions} />
        </div>
      </Card>

      <Card>
        <CardHead title="Patients · compact density" sub="44px rows for the secondary panels. Five fields, two of them numeric." />
        <div className="card-body">
          <RecordList label="Patients" columns={patientColumns} rows={PATIENTS} density="compact"
            href={(row) => `/app/patients`} rowLabel={(row) => row.name}
            actions={() => [<Button key="book" size="sm" variant="ghost">Book</Button>]} />
        </div>
      </Card>

      <Card>
        <CardHead title="Secondary panel" sub="Capped at five rows with a way out — the Dashboard follow-ups pattern." />
        <div className="card-body">
          <RecordList
            label="Follow-ups due"
            columns={[
              { key: 'name', header: 'Patient', priority: 1, card: 'title' },
              { key: 'due', header: 'Due', priority: 1, card: 'trailing', numeric: true },
              { key: 'kind', header: 'Kind', priority: 2 },
            ]}
            rows={PATIENTS.slice(0, 3).map((row, index) => ({ ...row, due: ['Today', 'Sat 1 Aug', 'Fri 21 Aug'][index], kind: ['Recall', 'Osteoarthritis', 'Migraine'][index] }))}
            href={() => '/app/follow-ups'}
            rowLabel={(row) => `${row.name}, due ${row.due}`}
            paging={{ size: 5 }}
            actions={() => [<Button key="remind" size="sm" variant="ghost" onClick={() => navigate('/app/follow-ups')}>Remind</Button>]}
          />
        </div>
      </Card>

      <Card>
        <CardHead title="Empty and loading" sub="Every list has both. The skeleton uses the row height, so the page does not jump when data lands." />
        <div className="card-body">
          <RecordList label="Invoices" columns={invoiceColumns} rows={[]} shell="table"
            empty={<EmptyState title="No invoices here" description="Raise one from a consultation, or from Billing." action={<Button size="sm" variant="primary">New invoice</Button>} />} />
          <RecordList label="Loading invoices" columns={invoiceColumns} rows={[]} busy />
        </div>
      </Card>
    </div>
  );
}
