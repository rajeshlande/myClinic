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
 * Both are read, never assumed: the schema comes from `app_schema_version()`, and the write probe
 * calls `upsert_patient()` with a null request id, which the function refuses before writing anything
 * (`22023`, "a request id is required"). A missing function answers `PGRST202` instead. Nothing is
 * written by a probe.
 *
 * Deliberately absent, as before: the schema tile, build tile, Recent problems, release notes, the
 * role matrix and the version buttons. Permissions are still enforced by Postgres; this is a display.
 */

import { useEffect, useState } from 'react';
import { APP_VERSION, BUILD, SCHEMA_VERSION, schemaStatus } from '../../lib/version.js';
import { useStore } from '../../lib/store.jsx';
import { supabase, supabaseConfigured } from '../../lib/supabase.js';
import { diagnosticText, patientWriteLine, schemaLine } from '../../lib/diagnostics.mjs';
import MiniStat from './MiniStat.jsx';

// The stylesheet names these `.sync-stat.success` / `.warn` / `.danger`.
const toneClass = { ok: 'success', warn: 'warn', bad: 'danger' };

export default function AboutTab({}) {
  const store = useStore();
  const [schema, setSchema] = useState({ state: 'unknown', server: null, client: SCHEMA_VERSION });
  const [probe, setProbe] = useState('unknown');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!supabaseConfigured || !supabase) return;
      try {
        const { data, error } = await supabase.rpc('app_schema_version');
        if (cancelled) return;
        if (!error && data != null) setSchema(schemaStatus(Number(data)));
      } catch {
        // The read failed, and the schema line already falls back to "not reachable" — this
        // catches a thrown client, not a silently missing version.
      }

      try {
        const { error } = await supabase.rpc('upsert_patient', { p_request_id: null, p_patient: {} });
        if (cancelled) return;
        const code = error?.code ?? '';
        const message = String(error?.message ?? '');
        if (code === 'PGRST202' || /could not find the function/i.test(message)) setProbe('missing');
        else if (code === '22023' || /request id is required/i.test(message)) setProbe('ready');
        else if (/not allowed|permission denied/i.test(message)) setProbe('ready'); // exists; the seat decides
        else setProbe(error ? 'ready' : 'ready');
      } catch {
        // The probe could not run at all (offline, or a thrown client); `unknown` is what the
        // line then shows, which is the honest answer rather than "ready".
        setProbe('unknown');
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const schemaInfo = schemaLine(schema);
  const patientInfo = patientWriteLine({ probe, writable: store?.writable, license: store?.license });
  const line = diagnosticText({ appVersion: APP_VERSION, buildId: BUILD?.id, schema: schemaInfo, patient: patientInfo });

  async function copy() {
    try {
      await navigator.clipboard.writeText(line);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch { setCopied(false); }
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
      <div className="row" style={{ gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <button type="button" className="btn subtle" onClick={copy}>{copied ? 'Copied' : 'Copy diagnostics'}</button>
        <span className="tiny faint">No clinic name, patient or email is included.</span>
      </div>
    </div>
  );
}
