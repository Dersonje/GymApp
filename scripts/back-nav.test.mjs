// Regression test for the exercise detail page sending you to the Library index.
//
// Tapping an exercise on a session card used to land on an exercise page whose
// only way out was "‹ Library" — which dropped the workout you had selected.
// The button now names, and returns to, the page you actually came from.
//
// Run: node scripts/back-nav.test.mjs   (Node 24 strips the .ts types)
import { backTarget, initialBackState, pushHash } from '../web/src/backNav.ts';

let fail = 0;
function check(label, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fail++;
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${label.padEnd(52)} ${JSON.stringify(got)}`);
}

// A session of taps, exactly as App.tsx folds them: one pushHash per hashchange.
const walk = (start, ...hashes) => hashes.reduce(pushHash, initialBackState(start));

console.log('back target');
check('cold launch on an exercise page -> fallback',
  backTarget(initialBackState('#/library/Barbell_Squat'), '/library'),
  { pop: false, label: 'Library' });

check('Today -> exercise -> back to Today',
  backTarget(walk('#/today', '#/library/Barbell_Squat'), '/library'),
  { pop: true, label: 'Today' });

check('Calendar -> exercise -> back to Calendar',
  backTarget(walk('#/calendar/2026-10-15', '#/library/Barbell_Squat'), '/library'),
  { pop: true, label: 'Calendar' });

check('Library index -> exercise -> back to Library',
  backTarget(walk('#/library', '#/library/Barbell_Squat'), '/library'),
  { pop: true, label: 'Library' });

// Going back is itself a hashchange, so the state has to survive the round trip
// and still be right the second time through.
check('Today -> exercise -> back -> another exercise',
  backTarget(walk('#/today', '#/library/Barbell_Squat', '#/today', '#/library/Deadlift'), '/library'),
  { pop: true, label: 'Today' });

console.log('no-op changes');
// Re-tapping the tab you're already on fires nothing we should treat as a hop.
check('repeat of the current hash is not a navigation',
  backTarget(walk('#/today', '#/today', '#/library/Deadlift'), '/library'),
  { pop: true, label: 'Today' });

check('an unknown page falls back to a generic label',
  backTarget(walk('#/quokka', '#/library/Deadlift'), '/library'),
  { pop: true, label: 'Back' });

console.log(fail ? `\n${fail} FAILED` : '\nall passed');
process.exit(fail ? 1 : 0);
