import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Contrast and size, computed from the stylesheet instead of looked at.
 *
 * The design detector cannot see either of these: `low-contrast` and `tiny-text` are element rules
 * and need a rendered page, which is why the rendered pass is still a manual step (`DESIGN.md` §8).
 * But the board's colours are literals in one block of `src/styles.css`, and so are its font sizes,
 * so the two rules that matter most in a waiting room *can* be checked here — no browser, no
 * screenshot, just the same arithmetic a person would do with a colour picker.
 *
 * It was written after Stage D's critique measured one real failure: the idle token ("no patient in
 * the room yet") was `--wb-dim` at 50% opacity, which is 2.64:1 against the card it sits on — under
 * the 3:1 floor for large text, on the largest thing in the column, in a room where the screen is
 * read from four metres away. The fix was to drop the opacity. These tests are what stops it, or
 * its cousin at 60%, from coming back.
 */

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const CSS = readFileSync(join(root, 'src/styles.css'), 'utf8');

/* ------------------------------------------------------------- WCAG, in a page of code */

const rgb = (hex) => {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? [...h].map((c) => c + c).join('') : h;
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16) / 255);
};
const channel = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const luminance = (hex) => {
  const [r, g, b] = rgb(hex);
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
};
const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
/** A foreground at `alpha` over `background`, as the browser would paint it. */
const over = (fg, bg, alpha) => {
  const f = rgb(fg);
  const b = rgb(bg);
  return `#${f.map((c, i) => Math.round((c * alpha + b[i] * (1 - alpha)) * 255).toString(16).padStart(2, '0')).join('')}`;
};

/* ------------------------------------------------------------------ the board's block */

const boardStart = CSS.indexOf('the waiting-room board (schema 46)');
const boardEnd = CSS.indexOf('/* The desk opens the board in a dialog');
assert.ok(boardStart > 0 && boardEnd > boardStart, 'the board has its own block in the stylesheet');
const BOARD = CSS.slice(boardStart, boardEnd);

const variable = (name) => {
  const found = BOARD.match(new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{3,8})`));
  assert.ok(found, `--${name} is declared in the board's block`);
  return found[1];
};
const rule = (selector) => {
  const index = BOARD.indexOf(`${selector} {`);
  assert.ok(index > 0, `${selector} exists in the board's block`);
  return BOARD.slice(index, BOARD.indexOf('}', index));
};

const BG = variable('wb-bg');
const INK = variable('wb-ink');
const DIM = variable('wb-dim');
// The block paints a radial gradient: the light end is the worst case for light text, so every
// ratio below is computed against it, not against the flattering dark end.
const GRADIENT_LIGHT = BOARD.match(/radial-gradient\([^)]*?(#[0-9a-fA-F]{3,8})/)?.[1];
const CARD_OVER_LIGHT = over('#ffffff', GRADIENT_LIGHT ?? BG, 0.06);

test('the board is legible against the lightest part of its own background', () => {
  assert.ok(GRADIENT_LIGHT, 'the gradient still starts from a literal colour this test can read');
  const onLight = Math.min(contrast(INK, GRADIENT_LIGHT), contrast(INK, BG));
  assert.ok(onLight >= 7, `the ink is ${onLight.toFixed(2)}:1 — a waiting room reads at a distance`);
  const dimOnLight = Math.min(contrast(DIM, GRADIENT_LIGHT), contrast(DIM, BG));
  assert.ok(dimOnLight >= 4.5, `the dim text is ${dimOnLight.toFixed(2)}:1 on the lightest part of the gradient`);
  const dimOnCard = contrast(DIM, CARD_OVER_LIGHT);
  assert.ok(dimOnCard >= 4.5, `the dim text on a card is ${dimOnCard.toFixed(2)}:1`);
});

test('the biggest number on an idle card is not dimmed into the background', () => {
  const idle = rule('.waitboard-token.is-idle');
  const colour = idle.match(/color:\s*(var\(--wb-[a-z]+\)|#[0-9a-fA-F]{3,8})/)?.[1];
  assert.ok(colour, 'the idle token still names a colour');
  const value = colour.startsWith('var(') ? variable(colour.replace(/var\(--([a-z-]+)\)/, '$1')) : colour;
  const opacity = idle.match(/opacity:\s*([0-9.]+)/)?.[1];
  assert.equal(opacity, undefined,
    'the idle token is not faded: at 50% it measured 2.64:1 on a card, under the 3:1 floor for large text');
  const ratio = contrast(value, CARD_OVER_LIGHT);
  assert.ok(ratio >= 3, `the idle token is ${ratio.toFixed(2)}:1 against the card it is printed on`);
});

test('nothing on the board is set below 12.8px, and no clamp is a lie about its own range', () => {
  const sizes = [...BOARD.matchAll(/font-size:\s*(clamp\(([^)]*)\)|([0-9.]+)rem)/g)];
  assert.ok(sizes.length >= 8, 'the board still sets its sizes in this block');
  for (const [, whole, inside, plain] of sizes) {
    if (plain) {
      assert.ok(Number(plain) >= 0.8, `a board size is ${Number(plain) * 16}px, under the 12.8px floor`);
      continue;
    }
    const parts = inside.split(',').map((p) => p.trim());
    assert.equal(parts.length, 3, `clamp(${inside}) has three arguments`);
    const [lo, mid, hi] = parts;
    const loRem = lo.endsWith('rem') ? Number(lo.replace('rem', '')) : NaN;
    const hiRem = hi.endsWith('rem') ? Number(hi.replace('rem', '')) : NaN;
    assert.ok(loRem >= 0.8, `a board clamp starts at ${loRem * 16}px (${whole}) — a 390px phone takes the floor`);
    assert.ok(loRem <= hiRem, `clamp(${inside}) has a floor above its ceiling, so the floor always wins`);
    assert.ok(/\d(vw|cqw)/.test(mid), `clamp(${inside}) still scales with the screen, or with its card`);
  }
});

test('the one control on a phone-sized board is a thumb target', () => {
  const control = rule('.waitboard-full');
  const width = Number(control.match(/width:\s*([0-9]+)px/)?.[1]);
  const height = Number(control.match(/height:\s*([0-9]+)px/)?.[1]);
  assert.ok(width >= 40 && height >= 40, `the full-screen button is ${width}x${height}px`);
});

/* ------------------------------------------------------- the two screens inside the app */

test('the workspace text the booking page leans on clears 4.5:1 on its surface', () => {
  const token = (name) => {
    const found = CSS.match(new RegExp(`^\\s*--${name}:\\s*(#[0-9a-fA-F]{3,8});`, 'm'));
    assert.ok(found, `--${name} is a root token`);
    return found[1];
  };
  // `.tiny` is 12px and `.faint`/`.muted` carry most of the public page's secondary copy, so this
  // is normal-size text and the normal-size floor applies.
  for (const name of ['faint', 'muted', 'text-2', 'text']) {
    const ratio = contrast(token(name), token('surface'));
    assert.ok(ratio >= 4.5, `--${name} on --surface is ${ratio.toFixed(2)}:1`);
  }
  // `.tiny` is on the type ramp now (1.72.0/1.73.0), so resolve the token rather than reading a literal
  // that may be written either way.
  const tinyDecl = CSS.match(/^\.tiny \{ font-size: ([^;]+); \}/m)?.[1];
  assert.ok(tinyDecl, '.tiny declares a size');
  const resolved = tinyDecl.startsWith('var(--fs-')
    ? CSS.match(new RegExp(`^\\s*${tinyDecl.slice(4, -1)}:\\s*([0-9.]+)rem;`, 'm'))?.[1]
    : tinyDecl.replace('rem', '');
  assert.ok(Number(resolved) >= 0.75, `.tiny is ${Number(resolved) * 16}px`);
});

/* ---------------------------------------------------- does the number actually fit the card?
 *
 * This is the arithmetic version of the question `DESIGN-REVIEW.md` §7 left to a browser: "whether
 * four doctors at 1920x1080 keep the token above roughly 90px". The token's size is a `vw` clamp and
 * the column's width is a fraction of the same viewport, so both sides can be computed exactly — no
 * browser needed, and no guessing about a fourth column.
 *
 * It is written as a fit check rather than a "keep it above N px" check, because the number is only
 * useful if it is legible *and* inside the card. `T-1000` is the worst case this product can print.
 */

const px = (token, viewport, container = 0) => {
  const value = token.trim();
  const num = Number.parseFloat(value);
  if (value.endsWith('rem')) return num * 16;
  if (value.endsWith('vw')) return (num / 100) * viewport;
  if (value.endsWith('cqw')) return (num / 100) * container;
  return num;
};
const clampAt = (clamp, viewport, container = 0) => {
  const [lo, mid, hi] = clamp.replace(/^clamp\(|\)$/g, '').split(',').map((part) => px(part, viewport, container));
  return Math.min(Math.max(lo, mid), hi);
};
const declaration = (selector, property) => {
  const body = BOARD.slice(BOARD.indexOf(`${selector} {`));
  const found = body.slice(0, body.indexOf('}')).match(new RegExp(`${property}:\\s*([^;]+);`));
  assert.ok(found, `${selector} declares ${property}`);
  return found[1];
};
/** The last declaration wins in the cascade — that is the one a modern browser applies. */
const lastDeclaration = (selector, property) => {
  const body = BOARD.slice(BOARD.indexOf(`${selector} {`));
  const all = [...body.slice(0, body.indexOf('}')).matchAll(new RegExp(`${property}:\\s*([^;]+);`, 'g'))];
  assert.ok(all.length, `${selector} declares ${property}`);
  return all[all.length - 1][1];
};

test('the biggest number on the board fits its card at every width a clinic uses', () => {
  const layout = declaration('.waitboard', 'padding');
  const gap = declaration('.waitboard-grid', 'gap');
  const cardPadding = declaration('.waitboard-col', 'padding');
  const tokenSize = lastDeclaration('.waitboard-token', 'font-size');
  assert.match(lastDeclaration('.waitboard-col', 'container-type'), /inline-size/,
    'the card is the query container the token is sized against');
  // Six glyphs — `T-1000` — at 0.65em each in a tabular 800-weight face, padded a little for the
  // letter-spacing and the two digits either side of a thin space.
  const WIDEST = 6 * 0.65;

  const screens = [
    // viewport width, columns the grid falls back to at that width (560 and 900 are its breakpoints)
    [1920, 4], [1440, 4], [1024, 3], [768, 2], [390, 1],
  ];
  for (const [viewport, columns] of screens) {
    const shell = clampAt(layout, viewport) * 2;
    const between = clampAt(gap, viewport) * (columns - 1);
    const card = (viewport - shell - between) / columns;
    const content = card - clampAt(cardPadding, viewport) * 2;
    // The query container is the card; using its border box (bigger than its content box) keeps the
    // estimate on the generous side, so a pass here is a real pass.
    const type = clampAt(tokenSize, viewport, card);
    const width = type * WIDEST;
    assert.ok(width <= content,
      `at ${viewport}px with ${columns} doctor${columns === 1 ? '' : 's'} the token would be ${width.toFixed(0)}px wide in ${content.toFixed(0)}px of card`);
    // A television is looked at from four metres; a laptop from sixty centimetres.
    if (viewport >= 1920) {
      assert.ok(type >= 90, `on a television the token is ${type.toFixed(0)}px — it is the point of the screen`);
    }
    assert.ok(type >= 41, `at ${viewport}px the token is ${type.toFixed(0)}px`);
  }
});

test('a doctor’s degree cannot push the token down the card', () => {
  // The card is four rows — doctor, token, next, footer — and one of them is `1fr`. The name is clamped
  // to two lines on purpose; the degree under it was clamped to nothing, so at 390px a long qualification
  // grew without limit and took the space from the token. One line for the degree, two for the name.
  const docSpan = BOARD.slice(BOARD.indexOf('.waitboard-doc span {'));
  const rule = docSpan.slice(0, docSpan.indexOf('}'));
  assert.match(rule, /-webkit-line-clamp:\s*1/, 'the degree is one line');
  assert.match(rule, /line-clamp:\s*1/, 'and says so in the standard property too');
  assert.match(rule, /overflow:\s*hidden/, 'clipped, not spilling into the token row');
  const nameRule = BOARD.slice(BOARD.indexOf('.waitboard-doc-name {'));
  assert.match(nameRule.slice(0, nameRule.indexOf('}')), /-webkit-line-clamp:\s*2/, 'the name still gets two');
});
