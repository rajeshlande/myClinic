/**
 * The width of an element, as a hook.
 *
 * A list decides how many of its columns fit, and that is a property of the *card it is
 * in*, not of the window: at a 1180px viewport the queue's card measured 805px while a
 * 1440px window gave the same list 1164px. Viewport media queries therefore guessed — a
 * two-column layout at 1180px collapsed the patient name column to 32px.
 *
 * Server rendering has nothing to measure: `fallback` decides and the first client
 * render corrects it.
 */
import { useEffect, useRef, useState } from 'react';

export function useElementWidth(fallback = 0) {
  const ref = useRef(null);
  const [width, setWidth] = useState(fallback);

  useEffect(() => {
    const element = ref.current;
    if (!element || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver((entries) => {
      const next = Math.round(entries[0]?.contentRect?.width ?? 0);
      if (next) setWidth(next);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return [ref, width];
}
