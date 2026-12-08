// The top-left button on a detail page should return to the page you were just
// on, not to a page hard-coded at build time. Opening an exercise from the
// session card on Today and landing on the Library index throws away the
// workout you had picked — the one thing you wanted to come back to.
//
// history.length can't tell an in-app hop from a cold launch, so we track the
// hash ourselves. Only real hashchanges count: the Calendar mirrors its month
// into the URL with replaceState, which fires nothing, so browsing months
// never becomes something to "go back" to.
//
// Pure folds over a BackState, kept apart from the listener so they can be
// tested (scripts/back-nav.test.mjs).

const PAGE_LABELS: Record<string, string> = {
  today: 'Today', calendar: 'Calendar', trends: 'Trends', nutrition: 'Food',
  library: 'Library', program: 'Program', settings: 'Settings', player: 'Workout',
};

export interface BackState {
  /** Hash we were on before the current one; null until the first navigation. */
  prev: string | null;
  cur: string;
}

export const initialBackState = (hash: string): BackState => ({ prev: null, cur: hash });

/** Fold one hashchange in. A repeat of the current hash isn't a navigation. */
export function pushHash(st: BackState, hash: string): BackState {
  return hash === st.cur ? st : { prev: st.cur, cur: hash };
}

// navigate() takes '/library' while location.hash reads '#/library'; both name
// the same page. Spelled out rather than borrowed from hashView so this module
// stays import-free and the test can load it straight under node.
const pageOf = (h: string) => h.replace(/^#/, '').replace(/^\//, '').split('/')[0];

/**
 * What the back button should do and say. `pop` walks the history back one
 * entry — every in-app hash change pushed one. With no recorded previous hash
 * the view was opened cold, so we send them to `fallback` instead.
 */
export function backTarget(st: BackState, fallback: string): { pop: boolean; label: string } {
  const prev = st.prev && st.prev !== st.cur ? st.prev : null;
  return { pop: prev !== null, label: PAGE_LABELS[pageOf(prev ?? fallback)] ?? 'Back' };
}
