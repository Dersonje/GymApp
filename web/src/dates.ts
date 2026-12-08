// A Date as the LOCAL calendar day, YYYY-MM-DD — what every date in the app
// (log days, the calendar, ?date= queries) means. Not toISOString(), which is
// the UTC day and flips early for anyone west of Greenwich in the evening.
// Import-free so offline.ts (which api.ts imports) can use it without a cycle.
export const localDate = (d: Date = new Date()): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
