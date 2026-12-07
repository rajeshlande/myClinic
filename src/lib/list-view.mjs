/**
 * Paging and ordering for every record list.
 *
 * Pure, so the rules can be tested without a browser: one page size for the whole
 * app (the four thresholds it replaces were 200, 80, 12 and 6), one sort vocabulary,
 * and a footer line that says where you are in the list.
 *
 * The design record is docs/LIST-VIEWS-REDESIGN-PLAN.md.
 */

/** One page size for every list, everywhere. Coarse pointers get fewer rows. */
export const PAGE_SIZE = 20;
export const PAGE_SIZE_COARSE = 10;

export function pageSize(coarse = false) {
  return coarse ? PAGE_SIZE_COARSE : PAGE_SIZE;
}

/**
 * The only sort orders a list may offer. A screen uses the ones its data supports —
 * it does not invent a fifth wording.
 */
export const SORT_OPTIONS = Object.freeze([
  { value: 'recent', label: 'Most recent first' },
  { value: 'name', label: 'Name A–Z' },
  { value: 'amount', label: 'Largest amount first' },
  { value: 'due', label: 'Due soonest' },
  // Not a fifth wording: the two lists that carry a visit count (Patients now,
  // Consultations in Phase 3) need to be able to say so in the same vocabulary.
  { value: 'visits', label: 'Most visits first' },
]);

/**
 * Which orders read largest-first. Numbers already compare that way; strings compare
 * with numeric collation, so PT-2 comes before PT-10, and the direction has to be
 * stated. "Most recent first" was sorting oldest-first in every list that had it —
 * an ISO date is a string, and a string comparator sorts ascending.
 */
const DESCENDING = new Set(['recent', 'amount', 'visits']);

/**
 * Strings sort with numeric collation so PT-2 comes before PT-10; numbers sort largest
 * first in a descending order. Missing values sink to the bottom in either direction
 * rather than pretending to be zero.
 */
function compareValues(a, b, descending = false) {
  if (a === b) return 0;
  if (a === null || a === undefined || a === '') return 1;
  if (b === null || b === undefined || b === '') return -1;
  const order = typeof a === 'number' && typeof b === 'number'
    ? a - b
    : String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
  return descending ? -order : order;
}

/**
 * `accessors` maps a SORT_OPTIONS value to a reader: `{ name: (row) => row.full_name }`.
 * A sort the accessors do not know leaves the rows exactly as the page gave them —
 * silently reordering would hide a typo.
 */
export function sortRows(rows, sort, accessors = {}) {
  const read = accessors[sort];
  if (!read) return rows;
  const descending = DESCENDING.has(sort);
  return rows
    .map((row, index) => ({ row, index }))
    .sort((left, right) => compareValues(read(left.row), read(right.row), descending) || left.index - right.index)
    .map(({ row }) => row);
}

/**
 * What the footer says, and whether "Show more" belongs there. `shown` is clamped, so
 * a list that shrinks under a filter cannot claim to show rows it no longer has.
 */
export function pageWindow(shown, total) {
  const count = Math.max(0, Math.min(Number(shown) || 0, Number(total) || 0));
  const more = Math.max(0, (Number(total) || 0) - count);
  return {
    from: count === 0 ? 0 : 1,
    to: count,
    more,
    hasMore: more > 0,
    label: total === 0 ? 'No results' : count >= total ? `${total} of ${total}` : `1–${count} of ${total}`,
  };
}
