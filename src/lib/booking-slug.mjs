/**
 * The clinic's address, in one small module (1.90.0).
 *
 * WHY THIS FILE EXISTS. `clinicSlug()` — and the two constants it needs — used to live in
 * `public-booking.mjs`, a 46 KB module that carries the patient booking flow, the demo workspace
 * bridge, the slot engine's glue and the booking RPC calls. `store.jsx` needs exactly one of those
 * things: the slug. Because `store.jsx` is on the critical path of **every** route, that single import
 * pulled the whole module — and 37 KB of gzipped JavaScript — into the download for a visitor reading
 * the marketing page. Splitting the routes (1.90.0) could not remove it while the edge existed.
 *
 * So the slug rule lives here, `public-booking.mjs` re-exports it for its own callers, and the eager
 * graph now reaches 1 KB instead of 46 KB. Nothing about the rule changed: it is the same function,
 * moved, and `tests/booking-link.test.mjs` still pins it to `public.clinic_slug()` in schema.sql.
 */
import { slugify } from './logic.mjs';

/** How far ahead a patient may book, in days. The database enforces the same window. */
export const BOOKING_HORIZON_DAYS = 14;
/** Longest address the database will store (`clinics_slug_format`). */
export const BOOKING_SLUG_MAX = 40;

/**
 * The one rule a clinic name (or what an owner types) becomes in a URL.
 *
 * It mirrors `public.clinic_slug()` in schema.sql, and `tests/booking-link.test.mjs` pins both to the
 * same examples: a link shown in Settings has to be the link the database answers on, so the two rules
 * cannot be allowed to drift.
 *
 * Deliberately returns '' rather than a made-up slug. A clinic with no address is a clinic whose link
 * does not work yet, and pretending otherwise is how the booking page came to hand out a link to the
 * demo clinic.
 */
export function clinicSlug(value = '') {
  const raw = String(value ?? '').trim();
  const slug = slugify(raw).slice(0, BOOKING_SLUG_MAX).replace(/-+$/, '');
  // A name with no ASCII letters still gets an address, because the database mints one anyway
  // (`clinic_slug()` falls back to the literal 'clinic'). Nothing at all is different: that is a clinic
  // with no address, and saying so is the point.
  return slug || (raw ? 'clinic' : '');
}
