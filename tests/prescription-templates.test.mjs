import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_PRESCRIPTION_TEMPLATE, PRESCRIPTION_TEMPLATES, PRESCRIPTION_TEMPLATE_KEY,
  readPrescriptionTemplate, savePrescriptionTemplate, validPrescriptionTemplate,
} from '../src/lib/prescription-templates.mjs';

function memoryStore(initial = {}) {
  const values = { ...initial };
  return { getItem: (key) => values[key] ?? null, setItem: (key, value) => { values[key] = value; }, values };
}

test('prescription PDF template preference is validated and contains no clinical data', () => {
  assert.deepEqual(PRESCRIPTION_TEMPLATES.map((x) => x.id), ['pad', 'clean', 'classic']);
  const store = memoryStore();
  assert.equal(readPrescriptionTemplate(store), DEFAULT_PRESCRIPTION_TEMPLATE);
  for (const { id } of PRESCRIPTION_TEMPLATES) {
    assert.equal(validPrescriptionTemplate(id), true);
    assert.equal(savePrescriptionTemplate(id, store), true);
    assert.equal(readPrescriptionTemplate(store), id);
  }
  assert.deepEqual(Object.keys(store.values), [PRESCRIPTION_TEMPLATE_KEY]);
  assert.equal(savePrescriptionTemplate('arbitrary', store), false);
  assert.equal(readPrescriptionTemplate(memoryStore({ [PRESCRIPTION_TEMPLATE_KEY]: 'bad' })), DEFAULT_PRESCRIPTION_TEMPLATE);
});

test('unavailable browser storage falls back safely without blocking template selection', () => {
  const blocked = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
  assert.equal(readPrescriptionTemplate(blocked), DEFAULT_PRESCRIPTION_TEMPLATE);
  assert.equal(savePrescriptionTemplate('clean', blocked), false);
  assert.equal(readPrescriptionTemplate(), DEFAULT_PRESCRIPTION_TEMPLATE);
});
