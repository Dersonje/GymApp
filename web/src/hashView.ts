// Which day or month a page is showing lives in the URL, not in component state
// alone. App remounts the active page whenever background revalidation brings in
// fresher data (the dataV key in App.tsx), and a remount re-seeds the page from
// today — snapping you back mid-browse. It bit hardest on FUTURE months: a month
// you haven't opened yet isn't in the offline mirror, so its very first fetch
// always counts as "changed" and so always fired the remount.
//
// Used by both the Calendar (month or day) and the Food tab (day).
//
// Kept here as pure functions of the hash string rather than reading `location`,
// so the remount behaviour can actually be tested.

const VIEW_RE = /^(\d{4})-(\d{2})(?:-\d{2})?$/;

export interface CalendarView { y: number; m: number; sel: string }

/**
 * Parse `#/calendar/2027-11` or `#/calendar/2027-11-06`.
 * `sel` is '' for a month-only hash — i.e. no day selected.
 */
export function readHashView(hash: string): CalendarView | null {
  const seg = hash.replace(/^#\/?/, '').split('/')[1] || '';
  const mt = VIEW_RE.exec(seg);
  return mt ? { y: Number(mt[1]), m: Number(mt[2]), sel: seg.length === 10 ? seg : '' } : null;
}

/**
 * The hash segment for the current view. A selection outside the displayed month
 * is dropped, otherwise stepping to another month would write the old month's
 * date and a later remount would jump back to it.
 */
export function viewSegment(y: number, m: number, sel: string): string {
  const mm = `${y}-${String(m).padStart(2, '0')}`;
  return sel.startsWith(mm) ? sel : mm;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Parse a day-only view hash such as `#/nutrition/2026-08-24`. */
export function readHashDate(hash: string): string | null {
  const seg = hash.replace(/^#\/?/, '').split('/')[1] || '';
  return DATE_RE.test(seg) ? seg : null;
}

/** The page segment of the hash, e.g. 'nutrition' for `#/nutrition/2026-08-24`. */
export function hashPage(hash: string): string {
  return hash.replace(/^#\/?/, '').split('/')[0];
}
