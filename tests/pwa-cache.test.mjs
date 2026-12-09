import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('the service worker is stamped by the build, not typed by hand', () => {
  const sw = read('public/sw.js');
  // The namespace has to change with every release, or no open tab is ever told a new build exists.
  assert.match(sw, /const BUILD_ID = '__BUILD_ID__';/);
  assert.doesNotMatch(sw, /const VERSION = '[0-9]+\.[0-9]+\.[0-9]+';/, 'a hand-typed semver here is the bug');
  assert.match(sw, /startsWith\('__'\) \? 'dev'/, 'a raw checkout must still run');

  const config = read('vite.config.js');
  assert.match(config, /name: 'myclinic:sw-version'/);
  assert.match(config, /source\.replace\("'__BUILD_ID__'", `'\$\{build\}'`\)/);
  // A stamp that silently stopped happening is worse than none: it looks like the fix is in.
  assert.match(config, /was NOT stamped/);
  assert.match(config, /swVersion\(\)\]/, 'the plugin is registered on the build');
});

test('the update check is pointed at the current version', () => {
  const pwa = read('src/lib/pwa.jsx');
  assert.match(pwa, /import \{ APP_VERSION \} from '\.\/version\.js'/);
  assert.match(pwa, /sw\.js\?v=\$\{encodeURIComponent\(APP_VERSION\)\}/);
  // The prompt only appears when a new worker installs, which only happens when the bytes change.
  assert.match(pwa, /reg\.waiting/);
  assert.match(pwa, /updatefound/);
});

test('the safety banner the shop sees comes from one place, and it is current', () => {
  const layout = read('src/components/AppLayout.jsx');
  const hits = (read('src/components/AppLayout.jsx').match(/A bill written by hand/g) ?? []).length;
  assert.equal(hits, 1, 'one sentence, one owner');
  assert.match(layout, /Editing a bill that has already been issued is disabled/);
  assert.doesNotMatch(layout, /editing or voiding an existing one/, '1.5x wording: voiding is server-confirmed now');
  assert.doesNotMatch(layout, /A bill written by hand — a new invoice/, '1.54.0 writes one; only the in-place edit refuses');
  // The other notice on the Settings screen is a different refusal and says so.
  const settings = read('src/pages/Settings.jsx');
  assert.match(settings, /Creating branches and changing staff are still paused/);
});

test('the refusals these notices describe are enforced in code, not just described', () => {
  const offline = read('src/lib/offline.js');
  assert.match(offline, /GUARDED_FINAL_TABLES = Object\.freeze\(\[[^\]]*'invoices'/);
  assert.match(offline, /GUARDED_FINAL_TABLES = Object\.freeze\(\[[^\]]*'staff'/);
  // And the database is the second lock: no seat may insert, edit or delete a bill at all.
  const sql = read('supabase/schema.sql');
  assert.match(sql, /revoke insert, update, delete on public\.invoices from anon, authenticated/);
});
