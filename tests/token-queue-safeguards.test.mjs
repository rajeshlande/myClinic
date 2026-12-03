import test from 'node:test';
import assert from 'node:assert/strict';
import { queueBoard, waitedMinutes, averageWait } from '../src/lib/queue.mjs';
import { appointmentInvoiceState, isPriorityToken, withLateNote, isArrivedLate } from '../src/lib/token-policy.mjs';
const day='2026-12-02';
const doctors=[{id:'d1',role:'doctor'},{id:'d2',role:'doctor'}];
const row=(id,doctor,status,token,extras={})=>({id,doctor_id:doctor,patient_id:`p${id}`,scheduled_on:day,scheduled_at:'09:00',status,token_no:token,...extras});

test('doctor filter scopes every summary and booked patients are not counted as waiting', () => {
  const list=[row('a','d1','checked-in',1),row('b','d1','booked',2),row('c','d2','completed',1)];
  const board=queueBoard({appointments:list,doctors,iso:day,doctorId:'d1'});
  assert.equal(board.totals.issued,2);assert.equal(board.totals.waiting,1);assert.equal(board.totals.done,0);assert.equal(board.totals.notArrived,1);
  assert.deepEqual(board.rows[0].waiting.map(a=>a.id),['a']);assert.deepEqual(board.rows[0].booked.map(a=>a.id),['b']);
});

test('priority is explicitly marked, not automatically reordered', () => {
  const a=row('a','d1','checked-in',1), b=row('b','d1','checked-in',2,{notes:'Priority token'});
  assert.equal(isPriorityToken(b),true);assert.equal(isPriorityToken(a),false);
  assert.equal(queueBoard({appointments:[a,b],doctors,iso:day}).rows[0].next.id,'a');
});

test('full notes are retained and no late status is claimed without a marker', () => {
  assert.throws(()=>withLateNote('x'.repeat(1000),'12:00'),/note is full/);
  assert.equal(isArrivedLate({notes:withLateNote('notes','12:00')}),true);
});

test('unknown arrival and call timestamps never yield fabricated waiting times', () => {
  const appt=row('a','d1','completed',1);
  assert.equal(waitedMinutes(appt),null);assert.equal(averageWait([], [appt], day),null);
  const timed={...appt, checked_in_at:'2026-12-02T09:00:00Z',called_at:'2026-12-02T09:20:00Z'};
  assert.equal(averageWait([], [timed], day),20);
});

test('billing uses exact association and fails closed for multiple or ambiguous legacy invoices', () => {
  const appt=row('a','d1','completed',1);
  const exact={id:'i1',appointment_id:'a',patient_id:'pa',issued_on:day,status:'unpaid'};
  assert.equal(appointmentInvoiceState(appt,[]).kind,'none');
  assert.equal(appointmentInvoiceState(appt,[exact]).invoice.id,'i1');
  assert.equal(appointmentInvoiceState(appt,[exact,{...exact,id:'i2'}]).kind,'ambiguous');
  assert.equal(appointmentInvoiceState(appt,[{...exact,appointment_id:'other'}]).kind,'ambiguous');
  assert.equal(appointmentInvoiceState(appt,[{...exact,appointment_id:null,issued_on:'2026-11-01'}]).kind,'ambiguous');
  assert.equal(appointmentInvoiceState(appt,[{...exact,status:'void'}]).kind,'none');
  assert.equal(appointmentInvoiceState(appt,[{...exact,patient_id:'wrong'}]).kind,'ambiguous');
});
