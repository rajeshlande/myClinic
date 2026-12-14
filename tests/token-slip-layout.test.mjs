import test from 'node:test';
import assert from 'node:assert/strict';
import { tokenSlipModel, tokenSlipSvg, SLIP_WIDTH, SLIP_HEIGHT } from '../src/lib/token-slip.mjs';

/**
 * The token slip is the one artefact in this product that leaves the building: it is printed at the desk,
 * shown at the door and sent as a PNG on WhatsApp. Its layout is a fixed 320 × 520 canvas of absolutely
 * positioned `<text>` runs, which means every collision is arithmetic — and until 1.72.0 nothing did the
 * arithmetic. `fitAttrs` was written for exactly this and is applied to some of the runs, not all.
 *
 * This file renders the slip with data chosen to be hostile (a clinic whose name is 26 wide capitals, a
 * 46-character address, a name with everything in it, a four-digit token) and checks the two things that
 * would make a printed slip wrong: text outside the canvas, and two runs trying to occupy the same place.
 */

/* Arial advance widths in thousandths of an em — the font the slip asks for. Coarse on purpose: where a
 * glyph is not in the table it is assumed wide, so the estimate errs towards reporting a collision. */
const WIDTHS = {
  ' ': 278, '.': 278, ',': 278, ':': 278, ';': 278, "'": 191, '’': 191, '!': 278, '|': 260, '-': 333,
  '—': 1000, '·': 333, '…': 1000, '₹': 556, '/': 278, '(': 333, ')': 333, '&': 667,
};
const advance = (char) => {
  if (WIDTHS[char] !== undefined) return WIDTHS[char];
  if (/[0-9]/.test(char)) return 556;
  if (/[ilI1]/.test(char)) return 222;
  if (/[fjtr]/.test(char)) return 300;
  if (/[mwMW@%]/.test(char)) return 833;
  if (/[A-Z]/.test(char)) return 700;
  if (/[a-z]/.test(char)) return 540;
  return 1000; // Devanagari, emoji, anything else: assume the widest
};
const inkWidth = (text, fontSize, tracking = 0) =>
  Array.from(text).reduce((total, char) => total + (advance(char) / 1000) * fontSize + tracking, 0);

/** Every `<text>` on the canvas, as a box. */
function boxes(svg) {
  const out = [];
  for (const match of svg.matchAll(/<text x="([-\d.]+)" y="([-\d.]+)"([^>]*)>([^<]*)<\/text>/g)) {
    const [, x, y, attrs, raw] = match;
    const text = raw.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"').replace(/&#39;/g, "'");
    const size = Number((attrs.match(/font-size="([\d.]+)"/) ?? [])[1] ?? 11);
    const anchor = (attrs.match(/text-anchor="(\w+)"/) ?? [])[1] ?? 'start';
    const tracking = Number((attrs.match(/letter-spacing="([-\d.]+)"/) ?? [])[1] ?? 0);
    const fitted = (attrs.match(/textLength="([\d.]+)"/) ?? [])[1];
    const natural = inkWidth(text, size, tracking);
    const width = fitted ? Math.min(natural, Number(fitted)) : natural;
    const left = anchor === 'end' ? Number(x) - width : anchor === 'middle' ? Number(x) - width / 2 : Number(x);
    out.push({
      text,
      // Cap height above the baseline, descender below it — generously.
      top: Number(y) - size * 0.85,
      bottom: Number(y) + size * 0.3,
      left,
      right: left + width,
      size,
    });
  }
  return out;
}

const HOSTILE = {
  clinic: {
    name: 'WWWWWWWWWWWWWWWWWWWWWWWWWW',
    address: 'Shop 4, Siddhivinayak Complex, Opposite the ST bus depot, Old Panvel, Raigad 410206',
    phone: '+91 98200 11122',
  },
  doctor: { full_name: 'Dr. Bhagyashree Deshmukh-Patil-Washington' },
  patient: { full_name: 'Kowalski-Washington Venkataraman Iyer', code: 'PNV-2026-000123' },
  appointment: { token_no: 1000, kind: 'Follow-up consultation with investigations' },
  feePaise: 12345600,
  ahead: 12,
  etaMinutes: 45,
  issuedOn: '2026-12-02',
  issuedAt: '09:05',
};

const slipped = (extra = {}) => boxes(tokenSlipSvg({ ...tokenSlipModel(HOSTILE), ...extra }));

test('nothing on the slip is printed outside the slip', () => {
  const all = slipped();
  assert.ok(all.length >= 14, 'the slip has the runs it is supposed to have');
  for (const box of all) {
    assert.ok(box.left >= 0, `"${box.text}" starts at ${box.left.toFixed(0)}px, off the left edge`);
    assert.ok(box.right <= SLIP_WIDTH, `"${box.text}" ends at ${box.right.toFixed(0)}px, past the ${SLIP_WIDTH}px edge`);
    assert.ok(box.top >= 0, `"${box.text}" starts above the top edge`);
    assert.ok(box.bottom <= SLIP_HEIGHT, `"${box.text}" runs past the ${SLIP_HEIGHT}px bottom edge`);
  }
});

test('no two things on the slip are printed on top of each other', () => {
  const all = slipped();
  for (let i = 0; i < all.length; i += 1) {
    for (let j = i + 1; j < all.length; j += 1) {
      const a = all[i];
      const b = all[j];
      const vertical = a.top < b.bottom - 1 && b.top < a.bottom - 1;
      const horizontal = a.left < b.right - 1 && b.left < a.right - 1;
      assert.equal(vertical && horizontal, false,
        `"${a.text}" (${a.left.toFixed(0)}–${a.right.toFixed(0)} × ${a.top.toFixed(0)}–${a.bottom.toFixed(0)}) `
        + `collides with "${b.text}" (${b.left.toFixed(0)}–${b.right.toFixed(0)} × ${b.top.toFixed(0)}–${b.bottom.toFixed(0)})`);
    }
  }
});

test('the clinic’s name never runs into the TOKEN label, however long the clinic is', () => {
  for (const name of ['A', 'Clinic', 'Shri Siddhivinayak Multispecialty Super Speciality Clinic & Diagnostic Centre', 'WWWWWWWWWWWWWWWWWWWWWWWWWW']) {
    const model = tokenSlipModel({ ...HOSTILE, clinic: { ...HOSTILE.clinic, name } });
    assert.ok(model.clinicName.length <= 26, `"${name}" is clipped to a length the header can hold`);
    const all = boxes(tokenSlipSvg({ ...model }));
    const label = all.find((box) => box.text === 'TOKEN');
    const upper = all.filter((box) => box.size >= 9 && box.top < 60 && box.size !== 17);
    assert.ok(label, 'the TOKEN label is on the slate');
    for (const box of upper) {
      assert.ok(box.right <= SLIP_WIDTH, `"${box.text}" ends at ${box.right.toFixed(0)}px`);
    }
  }
});

test('a name in another script is clipped by graphemes, not by code units', () => {
  // Devanagari is one grapheme per consonant cluster and many code points long, so a code-unit clip leaves
  // a dangling vowel sign; a joined emoji is one grapheme across five code points, so a code-unit clip
  // leaves half a doctor. `Intl.Segmenter` is what makes the difference, and this is the test that says so:
  // whatever survives the clip must be a whole number of the original's own graphemes.
  const graphemes = (s) => Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(s), (p) => p.segment);
  const cases = [
    ['Devanagari', 'सुनीता देशमुख मल्टीस्पेशलिटी क्लिनिक पनवेल रायगढ़ महाराष्ट्र'],
    ['joined emoji', '👩‍⚕️👨‍⚕️'.repeat(15)],
    ['mixed', 'Dr. सुनीता 👩‍⚕️ Deshmukh-Patil Clinic & Diagnostic Centre, Old Panvel'],
  ];
  for (const [label, value] of cases) {
    const model = tokenSlipModel({ clinic: { name: value }, patient: { full_name: value } });
    assert.ok(model.clinicName.endsWith('…'), `${label}: clipped with an ellipsis, not truncated silently`);
    const kept = model.clinicName.slice(0, -1).trimEnd();
    const whole = graphemes(value);
    assert.equal(kept, whole.slice(0, graphemes(kept).length).join(''),
      `${label}: what survives is whole graphemes of the original, not a prefix of its code units`);
    assert.ok(graphemes(kept).length < whole.length, `${label}: and it really was clipped`);
  }
});
