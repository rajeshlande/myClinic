import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from './helpers/vite-server.mjs';

// Load JSX the same way as the application, without adding a browser test dependency.
const server = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' });
after(async () => { await server.close(); });
const { Field, Input, Select, Segmented, Tabs } = await server.ssrLoadModule('/src/components/ui.jsx');
const el = React.createElement;

test('Field associates a single input and hint with its visible label', () => {
  const html = renderToStaticMarkup(el(Field, { label: 'Clinic name', hint: 'Required' }, el(Input, { readOnly: true })));
  const id = html.match(/<label for="([^"]+)">/)?.[1];
  assert.ok(id);
  assert.ok(html.includes(`id="${id}"`));
  assert.ok(html.includes(`aria-describedby="${id}-message"`));
  assert.ok(html.includes(`id="${id}-message"`));
});

test('Field retains explicit identifiers, descriptions and error state', () => {
  const html = renderToStaticMarkup(el(Field, { label: 'Type', htmlFor: 'clinic-type', error: 'Choose a type' },
    el(Select, { 'aria-describedby': 'other-help' }, el('option', null, 'Clinic'))));
  assert.match(html, /<label for="clinic-type">/);
  assert.match(html, /<select[^>]*id="clinic-type"/);
  assert.match(html, /aria-describedby="other-help [^"]+-message"/);
  assert.match(html, /aria-invalid="true"/);
});

test('Field does not assign a control id to composite children', () => {
  const html = renderToStaticMarkup(el(Field, { label: 'Colour' }, el('div', null, el('button', { type: 'button' }, 'Teal'))));
  assert.match(html, /<label>Colour<\/label>/);
  assert.doesNotMatch(html, /<button[^>]+id=/);
});


test('Field allows a composite control to reference its announced error', () => {
  const html = renderToStaticMarkup(el(Field, { label: 'Patient', htmlFor: 'patient-search', error: 'Choose a patient', messageId: 'patient-error' },
    el('div', null, el(Input, { id: 'patient-search', 'aria-describedby': 'patient-error', 'aria-invalid': true }))));
  assert.match(html, /<label for="patient-search">/);
  assert.match(html, /aria-describedby="patient-error"/);
  assert.match(html, /id="patient-error" class="err" role="alert"/);
});

test('tab groups are named and expose only the selected tab to the Tab key', () => {
  for (const [Component, itemProp] of [[Segmented, 'options'], [Tabs, 'tabs']]) {
    const html = renderToStaticMarkup(el(Component, { ariaLabel: 'View', value: 'day', onChange: () => {}, [itemProp]: [
      { value: 'day', label: 'Day' }, { value: 'week', label: 'Week' },
    ] }));
    assert.match(html, /role="tablist" aria-label="View"/);
    assert.match(html, /tabindex="0" aria-selected="true"/);
    assert.match(html, /tabindex="-1" aria-selected="false"/);
  }
});
