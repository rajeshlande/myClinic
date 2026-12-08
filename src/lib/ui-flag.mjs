/**
 * BoardUI pilot flag.
 *
 * Screen migrations land one at a time behind `?ui=boardui`, so a regression can
 * be switched off in the address bar without a redeploy. The choice is
 * remembered per browser so navigation inside the app keeps it; `?ui=classic`
 * clears it. Nothing here is read by production defaults: no flag, no change.
 */
export const UI_FLAG_KEY = 'myclinic.ui.pilot';

/** Read the flag from a hash-router URL ("#/app/settings?ui=boardui"). */
export function uiPilotFromHash(hash) {
  const query = String(hash ?? '').split('?')[1] ?? '';
  return new URLSearchParams(query).get('ui');
}

/** Resolve the pilot flag and persist an explicit choice. */
export function resolveUiPilot(hash, storage) {
  const asked = uiPilotFromHash(hash);
  if (asked === 'boardui') {
    try { storage.setItem(UI_FLAG_KEY, 'boardui'); } catch { /* private mode: the flag only has to survive this visit */ }
    return true;
  }
  if (asked === 'classic') {
    try { storage.removeItem(UI_FLAG_KEY); } catch { /* private mode: the flag only has to survive this visit */ }
    return false;
  }
  try { return storage.getItem(UI_FLAG_KEY) === 'boardui'; } catch { return false; }
}
