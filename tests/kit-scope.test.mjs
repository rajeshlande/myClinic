import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/**
 * A component that renders `<Button>` without Button in scope is a crash, not a bug
 * report: React throws `ReferenceError: Button is not defined` at render time, the error
 * boundary replaces the page with "myClinic crashed", and no unit test notices because
 * nothing renders the page.
 *
 * That is exactly what had happened to five workspace screens — the component was split
 * into a wrapper and a `…Content` component, the JSX moved into the inner one, and
 * `const { Button } = useKit()` stayed behind in the outer one. Saving a consultation,
 * opening an old appointment's edit link, and every invoice/patient/token workspace
 * crashed on the way in.
 *
 * This file reads the source the same way the compiler would, and fails when a function
 * that renders a kit component does not ask the kit for it.
 */

const KIT_PARTS = ['Button', 'Field', 'Input', 'Select', 'Textarea'];

const files = [];
for (const dir of ['src/pages', 'src/components']) collect(dir);
function collect(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) collect(path);
    else if (entry.name.endsWith('.jsx')) files.push(path);
  }
}

/** Every top-level `function Name(...) {` block in a file, by name. */
function functionsIn(source) {
  const starts = [...source.matchAll(/^(?:export default )?function ([A-Z]\w*)\(/gm)];
  return starts.map((match, index) => ({
    name: match[1],
    body: source.slice(match.index, index + 1 < starts.length ? starts[index + 1].index : source.length),
  }));
}

test('every kit component a file renders is in scope where it is rendered', () => {
  const offenders = [];
  for (const path of files) {
    const source = readFileSync(path, 'utf8');
    const importsFromKit = /import\s*\{[^}]*\b(?:Button|Field|Input|Select|Textarea)\b[^}]*\}\s*from/.test(source);
    if (importsFromKit) continue; // an explicit import is in scope for the whole module
    for (const { name, body } of functionsIn(source)) {
      for (const part of KIT_PARTS) {
        if (!new RegExp(`<${part}[\\s/>]`).test(body)) continue;
        if (body.includes('useKit()')) continue;
        offenders.push(`${path} → ${name} renders <${part}> without useKit()`);
      }
    }
  }
  assert.deepEqual(offenders, [], offenders.join('\n'));
});
