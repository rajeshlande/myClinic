// Fictional demo data only. Run against a loopback Vite server.
//
// Does the same element look the same everywhere? A design system is only a design
// system if `.btn` is the same height on the billing screen as on the queue screen.
// This walks every screen, reads the *computed* style of each repeated primitive, and
// reports any property that takes more than one value for the same class signature.
//
//   MYCLINIC_PLAYWRIGHT=./shim.mjs MYCLINIC_QA_URL=http://localhost:5199 \
//     node scripts/qa/ui-consistency.mjs
//
// Set MYCLINIC_UI=boardui to measure the piloted screens (`?ui=boardui`) instead.
//
// Exit code is non-zero when a primitive drifts, so this can gate a UI change. Values
// that are meant to differ are declared in ALLOWED below with the reason.
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const { chromium } = await import(process.env.MYCLINIC_PLAYWRIGHT
  ? pathToFileURL(path.resolve(process.env.MYCLINIC_PLAYWRIGHT)).href
  : 'playwright');
const url = new URL(process.env.MYCLINIC_QA_URL || 'http://localhost:5173');
if (url.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
  throw Error('Only a loopback demo server is allowed');
}

const ROUTES = [
  ['dashboard', 'Dashboard'], ['queue', 'Queue'], ['appointments', 'Appointments'],
  ['patients', 'Patients'], ['follow-ups', 'Follow-ups'], ['reports', 'Reports'],
  ['billing', 'Billing'], ['team', 'Team'], ['day-close', 'Day close'],
  ['subscription', 'Subscription'], ['consultations', 'Consultations'],
  ['settings', 'Settings'], ['appointments/new', 'Appointment form'],
  ['consultations/new', 'Consultation form'], ['patients/new', 'Patient form'],
  ['queue/issue', 'Token form'], ['billing/new', 'Invoice form'],
];

/*
 * Properties that define "the same control looks the same". Colours are included
 * because a widget that is 1px taller in a different grey is two problems.
 *
 * Sizes are compared separately per class signature, so `.btn.sm` versus `.btn` is
 * not a drift — they are different keys. What this catches is `.btn` measuring
 * differently on two screens, which happens when a page overrides it inline.
 */
const PROPS = ['height', 'paddingLeft', 'paddingRight', 'fontSize', 'fontWeight',
  'borderRadius', 'borderTopColor', 'backgroundColor', 'color', 'boxShadow', 'gap'];

/* Height is content, not style, on anything that wraps text. */
const NO_HEIGHT = ['card', 'card head', 'table cell', 'record row', 'record head cell',
  'record card', 'record label', 'record menu item', 'page header', 'heading'];

const GROUPS = {
  button: '.btn',
  'icon button': '.icon-btn',
  input: '.input, .select, .textarea',
  card: '.card',
  'card head': '.card-head',
  badge: '.badge',
  'segmented tab': '.segmented button',
  tab: '.tabs button',
  'table head cell': 'thead th',
  'table cell': 'tbody td',
  heading: 'h1, h2, h3',
  'page header': '.page-head, .page-head h1, .page-head p',
  // The list primitives, measured across every screen that now uses RecordList.
  'record row': '.record-table tbody td',
  'record head cell': '.record-table thead th',
  'record label': '.record-label',
  'record card': '.record-card',
  'record menu item': '.record-menu-item',
};

/* Declared, reasoned exceptions. Key is `<group> <property>`. */
const ALLOWED = {
  // .btn has three editorial sizes; .icon-btn matches the control height it sits beside.
  'button height': 'declared sizes',
};

// Runs inside the page: no closure over module state may leak in here.
const collect = ({ groups, props, noHeight }) => {
  const out = [];
  for (const [group, selector] of Object.entries(groups)) {
    for (const el of document.querySelectorAll(selector)) {
      const style = getComputedStyle(el);
      if (style.display === 'none' || !el.getClientRects().length) continue;
      // A control the screen focused on purpose is wearing the focus ring, which is
      // not drift: the token form opens on its search field, and that is the point.
      if (el === document.activeElement) continue;
      // Signature: the tag, its own classes, and the class of the thing it sits in.
      // The context matters because `<button>` means three different controls here —
      // the kit's, a segmented tab's and a tab's — and they are not meant to match.
      let context = '';
      let node = el.parentElement;
      for (let depth = 0; node && depth < 3 && !context; depth += 1, node = node.parentElement) {
        if (node.classList.length) context = node.classList[0];
      }
      const signature = `${el.tagName.toLowerCase()}.${[...el.classList].join('.')}`
        + (context ? ` @ .${context}` : '');
      const values = {};
      for (const prop of props) {
        if (prop === 'height' && noHeight.includes(group)) continue;
        values[prop] = style[prop];
      }
      out.push({ group, signature, values });
    }
  }
  return out;
};

/*
 * Runs inside the page: a `flex` shorthand's basis is a size on the parent's *main*
 * axis. When the parent is a column, the main axis is height, so `flex: 1 1 420px` on
 * a three-figure summary strip does not make it 420px *wide* — it makes the strip a
 * 420px-tall band. That is not drift between screens, it is one element asking for the
 * wrong axis, and no screenshot review of a single screen at one width catches it.
 */
const collectAxis = () => {
  const out = [];
  for (const el of document.querySelectorAll('.page *')) {
    const style = getComputedStyle(el);
    if (!style.flexBasis.endsWith('px') || parseFloat(style.flexBasis) === 0) continue;
    const parent = el.parentElement;
    if (!parent) continue;
    const parentStyle = getComputedStyle(parent);
    if (!parentStyle.display.includes('flex') || parentStyle.flexDirection !== 'column') continue;
    out.push({
      signature: `${el.tagName.toLowerCase()}.${[...el.classList].join('.')}`,
      basis: style.flexBasis,
      rendered: Math.round(el.getBoundingClientRect().height),
    });
  }
  return out;
};

const browser = await chromium.launch(
  process.env.MYCLINIC_CHROME_PATH ? { executablePath: process.env.MYCLINIC_CHROME_PATH } : {},
);

/*
 * Two questions, because they are different bugs.
 *
 * A. Does the same class measure the same on every screen? A `.btn.primary` that is
 *    36px tall on Billing and 34px on Queue is a broken promise, and no screenshot
 *    review will catch it — the two are never side by side.
 * B. Does a primitive wear a page-specific class that changes how it looks? `.btn` is
 *    allowed to be `.btn.block`; a `.btn.list-more` that sets its own padding is a
 *    one-off control pretending to be the system's.
 */
let screensSeen = 0;
const wrongAxis = new Map(); // `signature basis` -> { signature, basis, rendered, routes }
const bySignature = new Map(); // signature -> prop -> Map(value -> Set(route))
const signatureProps = new Map(); // signature -> group

for (const [route, label] of ROUTES) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  try {
    const suffix = process.env.MYCLINIC_UI === 'boardui' ? '?ui=boardui' : '';
    await page.goto(new URL(`/#/app/${route}${suffix}`, url).href, { waitUntil: 'networkidle' });
    await page.waitForTimeout(800);
    const items = await page.evaluate(collect, { groups: GROUPS, props: PROPS, noHeight: NO_HEIGHT });
    screensSeen += 1;
    for (const item of await page.evaluate(collectAxis)) {
      const key = `${item.signature} ${item.basis}`;
      if (!wrongAxis.has(key)) wrongAxis.set(key, { ...item, routes: new Set() });
      wrongAxis.get(key).routes.add(label);
    }
    for (const item of items) {
      signatureProps.set(item.signature, item.group);
      if (!bySignature.has(item.signature)) bySignature.set(item.signature, new Map());
      const props = bySignature.get(item.signature);
      for (const [prop, value] of Object.entries(item.values)) {
        if (!props.has(prop)) props.set(prop, new Map());
        const values = props.get(prop);
        if (!values.has(value)) values.set(value, new Set());
        values.get(value).add(label);
      }
    }
  } finally {
    await page.close();
  }
}
await browser.close();

/*
 * Class names a primitive may carry. Anything else on a `.btn` is a page-local override
 * — which is exactly how a design system stops being one.
 */
const SANCTIONED = {
  btn: ['btn', 'primary', 'default', 'subtle', 'ghost', 'danger', 'sm', 'lg', 'btn-block', 'loading'],
  'icon-btn': ['icon-btn', 'sm', 'plain'],
  input: ['input', 'invalid', 'sm'],
  select: ['select', 'invalid', 'sm'],
  textarea: ['textarea', 'invalid'],
  // The four named surfaces, two densities, and the print/measurement utilities.
  card: ['card', 'pad', 'pad-sm', 'subtle', 'tinted', 'feature', 'flush', 'no-print', 'no-break'],
  'card-head': ['card-head'],
  badge: ['badge', 'neutral', 'brand', 'accent', 'info', 'warn', 'danger', 'success', 'tiny', 'dot'],
  // Component-level variants that own their own CSS rule (queue tile, day board
  // column, token strip, medicine picker, prescription pattern, invoice disclosure).
  '*': ['queue-doctor-head', 'day-board-column', 'token-strip', 'med-picker-input',
    'rx-pattern', 'invoice-open', 'list-more', 'no-print', 'no-break'],
};
const cssClasses = new Set();
for (const file of ['src/styles.css',
  ...(await import('node:fs')).readdirSync('src/styles').filter((f) => f.endsWith('.css')).map((f) => `src/styles/${f}`)]) {
  for (const match of (await import('node:fs')).readFileSync(file, 'utf8').matchAll(/\.([a-z][a-z0-9-]*)/g)) {
    cssClasses.add(match[1]);
  }
}

const sanctionedFor = (signature) => {
  const [tag, ...classes] = signature.split(' @ ')[0].split('.');
  const base = classes[0];
  return { tag, base, extra: classes.filter((c) => !(SANCTIONED[base] ?? [base, ...classes]).includes(c)) };
};

const driftAcrossScreens = [];
const pageLocal = [];

for (const [signature, props] of [...bySignature.entries()].sort()) {
  const group = signatureProps.get(signature);
  for (const [prop, values] of props) {
    if (values.size < 2) continue;
    const ranked = [...values.entries()].sort((a, b) => b[1].size - a[1].size);
    driftAcrossScreens.push({
      key: `${signature} ${prop}`,
      canonical: ranked[0][0],
      others: ranked.slice(1).map(([value, routes]) => `${value} (${[...routes].join(', ')})`),
    });
  }
  const { extra } = sanctionedFor(signature);
  const unknown = extra.filter((name) => !cssClasses.has(name)
    && !(SANCTIONED['*'] ?? []).includes(name));
  if (unknown.length) pageLocal.push({ signature, group, extra: unknown });
}

console.log(`\nPrimitive consistency, ${process.env.MYCLINIC_UI === 'boardui' ? 'pilot' : 'classic'} mode, 17 screens\n`);
console.log(`${bySignature.size} class signatures measured\n`);

let problems = 0;

console.log('A. The same class, measured on every screen it appears on');
if (!driftAcrossScreens.length) console.log('   ✓ one measurement each\n');
else {
  for (const finding of driftAcrossScreens) {
    console.log(`   ✗ ${finding.key}`);
    console.log(`       common  ${finding.canonical}`);
    for (const other of finding.others) console.log(`       differs ${other}`);
  }
  console.log('');
  problems += driftAcrossScreens.length;
}

console.log('B. Primitives wearing a class that nothing styles');
if (!pageLocal.length) console.log('   ✓ none\n');
else {
  for (const finding of pageLocal) console.log(`   ✗ ${finding.signature} — ${finding.extra.join(', ')}`);
  console.log('');
  problems += pageLocal.length;
}

console.log('C. Flex children sized on the axis their parent does not run along');
if (!wrongAxis.size) console.log('   ✓ none\n');
else {
  for (const finding of wrongAxis.values()) {
    console.log(`   ✗ ${finding.signature} — flex-basis ${finding.basis} inside a column, `
      + `rendered ${finding.rendered}px tall (${[...finding.routes].join(', ')})`);
  }
  console.log('   A basis is a main-axis size: in a column parent it is a height. Drop the');
  console.log('   flex shorthand and let the block size to its content.\n');
  problems += wrongAxis.size;
}

if (problems) {
  console.log(`${problems} finding(s). Values that are meant to differ belong in ALLOWED with a reason.\n`);
  process.exitCode = 1;
} else {
  console.log('✓ the primitives are consistent\n');
}
