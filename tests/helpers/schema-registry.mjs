/**
 * Who shipped which schema level.
 *
 * A `schema_migrations` row records the release that **first** shipped its level, and that stays true
 * forever. A test that compared every row against the *current* `APP_VERSION` therefore said something
 * different from what its comment claimed: it asserted that every level was shipped by the release now
 * in progress, which is only ever true for the newest one. It went red on the first patch bump — the
 * release that changes no schema at all — and the tempting repair is to rewrite historical rows, which
 * would make the registry lie in order to make a gate pass.
 *
 * The rules below are what the gate should have said all along:
 *
 *   1. every recorded version is a version that exists as a released heading in CHANGELOG.md
 *      (no typos, no invented numbers, nothing "planned");
 *   2. no row claims a release in the future (`version > APP_VERSION`);
 *   3. the level this build requires (`SCHEMA_VERSION`) has a row at all, and levels are
 *      contiguous up to it, so a gap cannot hide — a build cannot demand a level that was never
 *      registered.
 *
 * Note what rule 3 does *not* say: the newest row does not have to name the current release. It
 * records the release that first shipped the level, and a later release that changes no schema
 * (1.47.1, for instance) leaves that history alone. Requiring equality here reproduced the very
 * trap this file exists to remove, one level down — it went red on the first patch bump after 29.
 */
import { compareVersions } from '../../src/lib/version.js';

/** Every `values (level, 'name', 'x.y.z', …)` registry row, in file order. */
export function registryRows(sql) {
  return [...sql.matchAll(/values \((\d+), '([a-z0-9-]+)', '(\d+\.\d+\.\d+)'/g)]
    .map((m) => ({ level: Number(m[1]), name: m[2], version: m[3] }));
}

/** Every `## [x.y.z]` heading in CHANGELOG.md — the releases that actually happened. */
export function releasedVersions(changelog) {
  return [...changelog.matchAll(/^## \[(\d+\.\d+\.\d+)\]/gm)].map((m) => m[1]);
}

export function rowFor(sql, level) {
  return registryRows(sql).find((row) => row.level === level);
}

/**
 * Problems with the registry, as sentences. Empty means sound.
 * `schemaVersion` is the level this build requires; `appVersion` is the build.
 */
export function registryProblems({ sql, changelog, schemaVersion, appVersion }) {
  const rows = registryRows(sql);
  const released = new Set(releasedVersions(changelog));
  const problems = [];

  if (!rows.length) problems.push('no registry rows found — the extraction regex no longer matches');

  for (const row of rows) {
    if (!released.has(row.version)) {
      problems.push(`§${row.level} (${row.name}) records ${row.version}, which is not a released heading in CHANGELOG.md`);
    }
    if (compareVersions(row.version, appVersion) > 0) {
      problems.push(`§${row.level} (${row.name}) records ${row.version}, which is newer than this build (${appVersion})`);
    }
  }

  // Levels before the registry existed are recorded in schema.sql's header table, not as rows, so
  // contiguity is checked from the first registered level: a gap *after* the registry starts is a
  // mistake, and so is a row above SCHEMA_VERSION.
  const levels = rows.map((row) => row.level).sort((a, b) => a - b);
  const first = levels.length ? levels[0] : 1;
  for (let n = first; n <= schemaVersion; n += 1) {
    if (!levels.includes(n)) problems.push(`schema level ${n} has no registry row (levels must be contiguous after ${first})`);
  }
  if (levels.some((n) => n > schemaVersion)) {
    problems.push(`a registry row exists above SCHEMA_VERSION (${schemaVersion}): ${levels.filter((n) => n > schemaVersion).join(', ')}`);
  }

  if (!rowFor(sql, schemaVersion)) {
    problems.push(`SCHEMA_VERSION is ${schemaVersion} but there is no §${schemaVersion} row`);
  }

  return problems;
}
