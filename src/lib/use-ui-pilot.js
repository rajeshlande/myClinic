/**
 * Reads the UI pilot flag for the current route.
 *
 * `resolveUiPilot` in `ui-flag.mjs` is the pure part (parse, persist, default off);
 * this hook adds the two things a page needs: it reads once on mount and then again
 * on every hash change, so `?ui=classic` turns the pilot off without a reload.
 */
import { useEffect, useState } from 'react';
import { resolveUiPilot } from './ui-flag.mjs';

const read = () => resolveUiPilot(window.location.hash, window.localStorage);

export function useUiPilot() {
  const [pilot, setPilot] = useState(read);
  useEffect(() => {
    const onHashChange = () => setPilot(read());
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);
  return pilot;
}
