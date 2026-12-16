/**
 * The store's context object, and the hook that reads it — and nothing else (1.93.0).
 *
 * WHY THIS FILE EXISTS. `store.jsx` is the data layer: 62 KB of source that builds indexes over
 * patients, appointments, invoices and the day book, plus the offline mirror and the confirmed-write
 * gateway behind it. For a year it was imported statically by `App.jsx`, which meant **every visitor to
 * the marketing page downloaded and evaluated it** — a page that has no clinic, no patients and no
 * session, paying for the machinery that reads them. Measured before this split: the entry chunk was
 * 77.0 KB gzipped and the marketing page's LCP was 3.1 s.
 *
 * Two things are needed to boot the shell, and neither is the data layer:
 *
 *   the context object  — so a screen can ask for the store once it is inside the boundary
 *   `useStore()`        — so the read happens in one place, with one error message
 *
 * Both fit in a file with no imports but React, and that is the point: importing this cannot pull the
 * data layer in. The provider itself is reached through `src/lib/store-shell.jsx`, which `App.jsx`
 * imports **dynamically** and only for a route that has a clinic in it.
 *
 * The mistake this shape prevents: a component that renders on the public pages importing `useStore`
 * from `store.jsx` (as `RequireCapability` did) silently puts the whole data layer back on the boot
 * path, and nothing fails — the bundle just gets bigger. `tests/store-boot.test.mjs` asserts that
 * nothing the entry chunk reaches imports `store.jsx` statically, so that mistake is a red gate.
 */
import { createContext, useContext } from 'react';

export const StoreContext = createContext(null);

/** The store, or a sentence that says why there isn't one. Never null-by-accident. */
export function useStore() {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error('useStore must be used inside <StoreProvider>');
  return ctx;
}
