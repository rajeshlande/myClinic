/**
 * `matchMedia` as a hook.
 *
 * The list shells switch on this: a real `<table>` while there is room for columns,
 * a real `<ul>` of cards when there is not. Two shells rather than CSS that turns a
 * table into blocks, because `display` overrides on table elements are exactly where
 * screen-reader table navigation stops being dependable.
 *
 * Server rendering (the tests) has no window: the fallback decides, and the first
 * client render corrects it.
 */
import { useEffect, useState } from 'react';

export function useMediaQuery(query, fallback = false) {
  const [matches, setMatches] = useState(() => (
    typeof window === 'undefined' || typeof window.matchMedia !== 'function'
      ? fallback
      : window.matchMedia(query).matches
  ));

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const list = window.matchMedia(query);
    const onChange = (event) => setMatches(event.matches);
    setMatches(list.matches);
    // Safari before 14 needs addListener; it is still in the supported range for iOS 13.
    if (list.addEventListener) list.addEventListener('change', onChange);
    else list.addListener(onChange);
    return () => {
      if (list.removeEventListener) list.removeEventListener('change', onChange);
      else list.removeListener(onChange);
    };
  }, [query]);

  return matches;
}
