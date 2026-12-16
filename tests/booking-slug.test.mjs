import test from 'node:test';
import assert from 'node:assert/strict';
import { BOOKING_HORIZON_DAYS, BOOKING_SLUG_MAX, clinicSlug } from '../src/lib/booking-slug.mjs';
import * as publicBooking from '../src/lib/public-booking.mjs';

/*
 * The slug rule, on its own (1.90.0).
 *
 * `clinicSlug` moved out of `public-booking.mjs` so that the store could reach it without pulling a 46 KB
 * module onto the critical path of every route. A move like that has one real risk — that the two copies of
 * the rule (or the re-export and the original) stop being the same function — so these assertions are about
 * identity and the three cases the database also has an opinion about, not about slugify() itself, which
 * `tests/booking-link.test.mjs` already pins to `public.clinic_slug()` in schema.sql.
 */

test('the re-export is the same function, not a copy of it', () => {
  assert.equal(publicBooking.clinicSlug, clinicSlug, 'public-booking must hand back the moved function');
  assert.equal(publicBooking.BOOKING_SLUG_MAX, BOOKING_SLUG_MAX);
  assert.equal(publicBooking.BOOKING_HORIZON_DAYS, BOOKING_HORIZON_DAYS);
});

test('the constants match what the database stores and answers', () => {
  assert.equal(BOOKING_SLUG_MAX, 40, 'clinics_slug_format in schema.sql allows 40 characters');
  assert.equal(BOOKING_HORIZON_DAYS, 14, 'the booking window the RPC enforces');
});

test('a name becomes an address, and an empty name becomes nothing at all', () => {
  assert.equal(clinicSlug('Dr Mehta Family Clinic'), 'dr-mehta-family-clinic');
  assert.equal(clinicSlug('  Dr Mehta  '), 'dr-mehta');
  assert.equal(clinicSlug(''), '', 'a clinic with no name has no address - inventing one is how the demo link leaked');
  assert.equal(clinicSlug(null), '');
  assert.equal(clinicSlug('!!!'), 'clinic', 'no ASCII letters still gets an address, because clinic_slug() mints one');
});

test('a long name is cut at the stored maximum and does not end on a dash', () => {
  const slug = clinicSlug('A'.repeat(30) + ' clinic and diagnostic centre of panvel');
  assert.equal(slug.length <= BOOKING_SLUG_MAX, true);
  assert.doesNotMatch(slug, /-$/);
});
