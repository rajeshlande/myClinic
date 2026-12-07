import test from 'node:test';
import assert from 'node:assert/strict';
import { UI_FLAG_KEY, resolveUiPilot, uiPilotFromHash } from '../src/lib/ui-flag.mjs';

const memory = (initial = {}) => {
  const data = { ...initial };
  return {
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => { data[k] = String(v); },
    removeItem: (k) => { delete data[k]; },
    dump: () => ({ ...data }),
  };
};

test('the pilot is off unless somebody asks for it', () => {
  assert.equal(resolveUiPilot('', memory()), false);
  assert.equal(resolveUiPilot('#/app/settings', memory()), false);
  assert.equal(resolveUiPilot('#/app/settings?ui=other', memory()), false);
});

test('?ui=boardui turns it on and is remembered for the session', () => {
  const storage = memory();
  assert.equal(resolveUiPilot('#/app/settings?ui=boardui', storage), true);
  assert.equal(resolveUiPilot('#/app/dashboard', storage), true, 'navigation keeps the choice');
  assert.equal(storage.dump()[UI_FLAG_KEY], 'boardui');
});

test('?ui=classic turns it back off and forgets it', () => {
  const storage = memory({ [UI_FLAG_KEY]: 'boardui' });
  assert.equal(resolveUiPilot('#/app/settings?ui=classic', storage), false);
  assert.equal(storage.dump()[UI_FLAG_KEY], undefined);
});

test('a browser refusing localStorage does not turn the pilot on', () => {
  const hostile = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); }, removeItem() { throw new Error('denied'); } };
  assert.equal(resolveUiPilot('#/app/settings?ui=boardui', hostile), true, 'an explicit request still counts');
  assert.equal(resolveUiPilot('#/app/settings', hostile), false);
});

test('the hash parser reads only the query after the route', () => {
  assert.equal(uiPilotFromHash('#/app/settings?ui=boardui'), 'boardui');
  assert.equal(uiPilotFromHash('#/app/settings'), null);
  assert.equal(uiPilotFromHash(undefined), null);
});
