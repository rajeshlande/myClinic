import test from 'node:test';
import assert from 'node:assert/strict';
import { ACCENTS, contrastInk, applyAccent, readAccent } from '../src/lib/theme.js';

function luminance(hex) {
  const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}

test('solid accent fills and hover states have readable foregrounds for every palette', () => {
  for (const accent of ACCENTS) for (const mode of ['light', 'dark']) {
    for (const step of [500, mode === 'dark' ? 400 : 600]) {
      const fill = accent[mode][step];
      const a = luminance(fill);
      const b = luminance(contrastInk(fill));
      assert.ok((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) >= 4.5, `${accent.id} ${mode} ${step}`);
    }
  }
});

test('applying an invalid accent falls back consistently to teal', () => {
  const vars = {};
  globalThis.document = { documentElement: { style: { setProperty: (name, value) => { vars[name] = value; } }, dataset: {} } };
  try {
    assert.equal(applyAccent('not-an-accent', 'dark').id, 'teal');
    assert.equal(vars['--brand-on-fill'], contrastInk(ACCENTS.find((a) => a.id === 'teal').dark[500]));
    assert.equal(vars['--brand-on-hover'], contrastInk(ACCENTS.find((a) => a.id === 'teal').dark[400]));
  } finally { delete globalThis.document; }
});

test('default accent is clinic teal and saved choices are respected', () => {
  globalThis.localStorage = { getItem: () => null };
  try {
    assert.equal(readAccent(), 'teal');
    globalThis.localStorage.getItem = () => 'indigo';
    assert.equal(readAccent(), 'indigo');
    globalThis.localStorage.getItem = () => 'invalid';
    assert.equal(readAccent(), 'teal');
  } finally { delete globalThis.localStorage; }
});

test('muted and faint text remain readable on the standard light surfaces', async () => {
  const { readFile } = await import('node:fs/promises');
  const css = await readFile(new URL('../src/styles.css', import.meta.url), 'utf8');
  const root = css.slice(0, css.indexOf(":root[data-theme='dark']"));
  const token = (name) => {
    const match = root.match(new RegExp(`--${name}:\\s*(#[0-9a-f]{6})\\s*;`, 'i'));
    assert.ok(match, `missing ${name}`);
    return match[1];
  };
  for (const text of ['muted', 'faint']) for (const surface of ['surface', 'surface-2', 'surface-3']) {
    const a = luminance(token(text));
    const b = luminance(token(surface));
    assert.ok((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) >= 4.5, `${text} on ${surface}`);
  }
});

test('chart series contrast with their surfaces across all accents', () => {
  const contrast = (a, b) => (Math.max(luminance(a), luminance(b)) + 0.05) / (Math.min(luminance(a), luminance(b)) + 0.05);
  for (const accent of ACCENTS) {
    assert.ok(contrast(accent.light[500], '#ffffff') >= 3, `${accent.id} light`);
    assert.ok(contrast(accent.dark[500], '#171d20') >= 3, `${accent.id} dark`);
  }
});

test('status text remains legible against its status surface', async () => {
  const { readFile } = await import('node:fs/promises');
  const css = await readFile(new URL('../src/styles.css', import.meta.url), 'utf8');
  const [light, rest] = css.split(":root[data-theme='dark']");
  const dark = rest.slice(0, rest.indexOf('/* The marketing'));
  const contrast = (a, b) => (Math.max(luminance(a), luminance(b)) + 0.05) / (Math.min(luminance(a), luminance(b)) + 0.05);
  for (const [mode, section] of [['light', light], ['dark', dark]]) {
    const token = (name) => section.match(new RegExp(`--${name}:\\s*(#[0-9a-f]{6})\\s*;`, 'i'))?.[1];
    for (const name of ['success', 'warn', 'danger', 'info']) {
      assert.ok(token(name) && token(`${name}-bg`), `${mode} ${name} tokens`);
      assert.ok(contrast(token(name), token(`${name}-bg`)) >= 4.5, `${mode} ${name}`);
    }
  }
});
