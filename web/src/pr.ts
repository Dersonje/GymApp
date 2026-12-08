// PR detection for the player. Import-free so a node test can cover it.
//
// e1RM is the same Epley the server and the trends chart use. The server sends
// the all-time best already ROUNDED (that is what the history line and the
// chart show), so the comparison has to be made on the rounded value too:
// comparing the raw new e1RM against a rounded best announced "PR — e1RM 33 lb
// (was 33)" for merely repeating the best set.

export const e1rm = (w: number, r: number): number => (r > 1 ? w * (1 + r / 30) : w);

/** The new rounded e1RM when this set beats `prior` (a rounded best, or null
 *  for no history — a first-ever session never announces a PR), else null. */
export function prCheck(prior: number | null | undefined, weight: number, reps: number): number | null {
  if (prior == null || !(weight > 0) || !(reps > 0)) return null;
  const now = Math.round(e1rm(weight, reps));
  return now > Math.round(prior) ? now : null;
}

/** Toast decision for Finish: the session is only "discarded" when nothing was
 *  logged at all — neither a row ticked in this player nor a set the workout
 *  already held when it opened (a resumed session, or sets on an exercise the
 *  template no longer lists). */
export const finishDiscards = (rowsLogged: boolean, loadedSets: number): boolean => !rowsLogged && !(loadedSets > 0);
