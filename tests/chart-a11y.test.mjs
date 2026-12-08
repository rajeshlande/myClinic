import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from './helpers/vite-server.mjs';

const server = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' });
after(async () => { await server.close(); });
const { TrendChart, Donut, Columns, WeekStrip } = await server.ssrLoadModule('/src/components/Charts.jsx');
const el = React.createElement;

test('trend chart provides its two complete series in a named data table', () => {
  const html = renderToStaticMarkup(el(TrendChart, { series: [{ month: '2026-12', label: 'Dec', collected: 123450, billed: 250000 }] }));
  assert.match(html, /aria-label="Collected and billed trend chart\. Data table follows\."/);
  assert.match(html, /<caption>Collected and billed trend by month<\/caption>/);
  assert.match(html, /<th scope="row">Dec 2026<\/th>/);
  assert.ok(html.includes('₹1,234.50') && html.includes('₹2,500'));
});

test('trend chart respects a supplied formatter in its data table', () => {
  const html = renderToStaticMarkup(el(TrendChart, { series: [{ label: 'Dec', collected: 3 }], secondaryKey: null, format: (n) => `${n} visits` }));
  assert.match(html, /<td>3 visits<\/td>/);
});

test('trend chart handles a single series and an empty dataset', () => {
  const html = renderToStaticMarkup(el(TrendChart, { series: [], secondaryKey: null }));
  assert.match(html, /No data for this period/);
  assert.doesNotMatch(html, /<th scope="col">Billed<\/th>/);
  assert.doesNotMatch(html, /d=" L/);
  assert.match(html, /<title>No data for this period\.<\/title>/);
});

test('donut and footfall include nonvisual context for the visible summaries', () => {
  const donut = renderToStaticMarkup(el(Donut, { items: [{ label: 'Cash', value: 100 }], centerValue: '₹1', centerLabel: 'collected' }));
  assert.match(donut, /Distribution chart\. collected: ₹1; breakdown follows\./);
  const columns = renderToStaticMarkup(el(Columns, { series: [{ month: '2026-12', label: 'Dec', visits: 3 }] }));
  assert.match(columns, /aria-label="Dec 2026: 3 visits"/);
});

test('week strip exposes full dates, zero counts and today status', () => {
  const html = renderToStaticMarkup(el(WeekStrip, { days: [{ label: 'T', dateLabel: 'Tuesday, 1 Dec', value: 0, today: true }] }));
  assert.match(html, /aria-label="Tuesday, 1 Dec: 0 booked appointments, today"/);
});
