import { useEffect, useRef } from 'react';
import { useBlocker } from 'react-router';

// Drafts remain in memory, never silently discarded on internal navigation.
export function useWorkspaceGuard(value, savingRef) {
  const initial = useRef(JSON.stringify(value));
  const bypass = useRef(false);
  const dirty = useRef(false);
  dirty.current = initial.current !== JSON.stringify(value);
  const blocker = useBlocker(() => !bypass.current && (dirty.current || savingRef.current));
  useEffect(() => {
    const before = (e) => { if (!bypass.current && (dirty.current || savingRef.current)) { e.preventDefault(); e.returnValue = ''; } };
    window.addEventListener('beforeunload', before);
    return () => window.removeEventListener('beforeunload', before);
  }, [savingRef]);
  useEffect(() => {
    if (blocker.state !== 'blocked') return;
    if (savingRef.current) { window.alert('Please wait for the save to finish before leaving.'); blocker.reset(); }
    else if (window.confirm('You have unsaved changes. Discard them?')) blocker.proceed();
    else blocker.reset();
  }, [blocker, savingRef]);
  return () => { bypass.current = true; };
}
