/**
 * About & version.
 *
 * v1.35.5 stripped this tab to a single line, because the clinic asked for a single line. Two facts
 * have been added back since, and only because they answer the two questions a support call starts
 * with now that writes go through the database:
 *
 *   · which schema the **server** reports — the app can be newer than the database, and when it is,
 *     `upsert_patient()` does not exist and every patient save fails;
 *   · whether a patient record can be written at all — a lapsed licence refuses writes for a reason
 *     that has nothing to do with the database.
 *
 * A third fact arrived in 1.92.1 and it is the last line on the tab: this device's own speed — p75 of
 * LCP, INP and CLS over the page loads it has kept. It is measured locally by `src/lib/vitals.mjs`, capped
 * and pruned on write, and **transmitted nowhere**; the button beside it hands it over, and the second
 * button forgets it. The line exists because "the app is slow" is the report a support call cannot check
 * and this one can: `docs/PERFORMANCE.md` says what to do with the number once it is read.
 *
 * The first two are reads, and neither can fail on purpose. The schema comes from `app_schema_version()`; the
 * patient line is derived from that version plus the store's own licence gate. It used to call
 * `upsert_patient()` with a null request id and read the refusal, which put a real 400 in the browser
 * console on the one page meant to reassure — 1.48.1 removed it after an owner read that 400 as a
 * failed patient save and reported it as one.
 *
 * Deliberately absent, as before: the schema tile, build tile, Recent problems, release notes, the
 * role matrix and the version buttons. Permissions are still enforced by Postgres; this is a display.
 */

import { useEffect, useState } from 'react';
import { APP_VERSION, BUILD, SCHEMA_VERSION, schemaStatus } from '../../lib/version.js';
import { useStore } from '../../lib/store.jsx';
import { getSupabase, supabaseConfigured } from '../../lib/supabase.js';
import { diagnosticText, patientWriteLine, schemaLine } from '../../lib/diagnostics.mjs';
import { clearVitals, exportVitals, readVitals, summarise, vitalsLine } from '../../lib/vitals.mjs';
import MiniStat from './MiniStat.jsx';

// The stylesheet names these `.sync-stat.success` / `.warn` / `.danger`.
const toneClass = { ok: 'success', warn: 'warn', bad: 'danger' };

export default function AboutTab({}) {
  const store = useStore();
  const [schema, setSchema] = useState({ state: 'unknown', server: null, client: SCHEMA_VERSION });
  const [copied, setCopied] = useState(false);
  // What this device has measured about itself. Read once on mount, and re-read after the two buttons —
  // no polling and no store: the buffer changes when a page load writes it, or when somebody presses one
  // of them.
  const [measured, setMeasured] = useState(() => summarise(readVitals()));
  const [exported, setExported] = useState('');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!supabaseConfigured) return;
      const supabase = await getSupabase();
      if (!supabase) return;
      try {
        const { data, error } = await supabase.rpc('app_schema_version');
        if (cancelled) return;
        if (!error && data != null) setSchema(schemaStatus(Number(data)));
      } catch {
        // The read failed, and the schema line already falls back to "not reachable" — this
        // catches a thrown client, not a silently missing version.
      }

    })();
    return () => { cancelled = true; };
  }, []);

  const schemaInfo = schemaLine(schema);
  // No probe: whether the function exists is what the schema version already says, and whether the
  // licence permits a write is what the store already knows. This page must not raise an error.
  const patientInfo = patientWriteLine({
    server: schema.server, client: schema.client, writable: store?.writable, license: store?.license,
  });
  const vitalsInfo = vitalsLine(measured);
  const line = diagnosticText({
    appVersion: APP_VERSION, buildId: BUILD?.id, schema: schemaInfo, patient: patientInfo, vitals: vitalsInfo,
  });

  async function copy() {
    try {
      await navigator.clipboard.writeText(line);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch { setCopied(false); }
  }

  // The export is the clipboard, deliberately: the payload is one small JSON object, the phone is already
  // holding it, and a download prompt on a clinic's browser is a dialog somebody has to explain. What is
  // copied is the buffer itself — days, route patterns and three numbers per page load, nothing else.
  async function copyVitals() {
    try {
      await navigator.clipboard.writeText(JSON.stringify(exportVitals({ app: APP_VERSION }), null, 1));
      setExported('Copied');
      setTimeout(() => setExported(''), 2000);
    } catch { setExported('Could not copy'); }
  }

  function forget() {
    clearVitals();
    setMeasured(summarise([]));
    setExported('Cleared');
    setTimeout(() => setExported(''), 2000);
  }

  return (
    <div className="stack">
      <MiniStat label="App version" value={`v${APP_VERSION}`} tone="brand" />
      <div className={`card pad-sm subtle sync-stat ${toneClass[schemaInfo.tone] ?? ''}`}>
        <span className="tiny muted">Database</span>
        <div className="small strong" style={{ marginTop: 3 }}>{schemaInfo.text}</div>
      </div>
      <div className={`card pad-sm subtle sync-stat ${toneClass[patientInfo.tone] ?? ''}`}>
        <span className="tiny muted">Patient records</span>
        <div className="small strong" style={{ marginTop: 3 }}>{patientInfo.text}</div>
      </div>
      <div className={`card pad-sm subtle sync-stat ${toneClass[vitalsInfo.tone] ?? ''}`}>
        <span className="tiny muted">Speed on this device</span>
        <div className="small strong" style={{ marginTop: 3 }}>{vitalsInfo.text.replace(/^Speed: /, '')}</div>
        <div className="row" style={{ gap: 8, alignItems: 'center', flexWrap: 'wrap', marginTop: 6 }}>
          <button type="button" className="btn subtle" onClick={copyVitals}>Copy measurements</button>
          <button type="button" className="btn subtle" onClick={forget}>Clear</button>
          {exported ? <span className="tiny muted">{exported}</span> : null}
        </div>
        <span className="tiny faint">
          Measured on this device and kept on it — nothing is sent anywhere. Copy it when a screen feels slow.
        </span>
      </div>
      <div className="row" style={{ gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <button type="button" className="btn subtle" onClick={copy}>{copied ? 'Copied' : 'Copy diagnostics'}</button>
        <span className="tiny faint">No clinic name, patient or email is included.</span>
      </div>
    </div>
  );
}
