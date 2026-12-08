// Guards for the superset routing the workout player follows after each set.
//
// The thing that must never happen is the player quietly resting between the
// two halves of a superset (that is just straight sets with extra steps), or
// skipping the rest after a round. The cases pin both directions, the uneven
// set-count case, and the per-session off switch.
//
// Run: node scripts/supersets.test.mjs   (Node 24 strips the .ts types)
import { afterLog, groupOf, groupLabel } from '../web/src/supersets.ts';

let fail = 0;
const check = (label, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) { fail++; console.log(`  FAIL ${label}\n       got ${JSON.stringify(got)} want ${JSON.stringify(want)}`); }
  else console.log(`  ok   ${label}`);
};

const slot = (superset_group, rest_seconds) => ({ superset_group, rest_seconds });
// Upper A shape: bench ⇆ row (A), lateral raise alone, curl ⇆ triceps (B)
const T = [slot(1, 90), slot(1, 150), slot(null, 90), slot(2, 90), slot(2, 90)];
const left = (counts) => (i) => counts[i];

console.log('groups');
check('members in template order', groupOf(T, 1), [0, 1]);
check('ungrouped slot is a group of one', groupOf(T, 2), [2]);
check('a lone group number is a group of one', groupOf([slot(3, 60), slot(null, 60)], 0), [0]);
check('labels', [groupLabel(1), groupLabel(2), groupLabel(null)], ['A', 'B', '']);

console.log('straight sets');
check('rest between sets', afterLog(T, 2, left([0, 0, 2, 0, 0])), { next: 2, rest: 90 });
check('no rest after the last set', afterLog(T, 2, left([0, 0, 0, 0, 0])), { next: 2, rest: 0 });

console.log('supersets');
check('A → B straight away, no rest', afterLog(T, 0, left([3, 4, 0, 0, 0])), { next: 1, rest: 0 });
check('B → A closes the round: rest the longer of the two', afterLog(T, 1, left([3, 3, 0, 0, 0])), { next: 0, rest: 150 });
check('partner finished: stay, keep resting', afterLog(T, 1, left([0, 2, 0, 0, 0])), { next: 1, rest: 150 });
check('A has sets left but B does not: A rests as a round', afterLog(T, 0, left([2, 0, 0, 0, 0])), { next: 0, rest: 150 });
check('everything logged: stay, no rest', afterLog(T, 1, left([0, 0, 0, 0, 0])), { next: 1, rest: 0 });
check('other group is untouched by this one', afterLog(T, 3, left([3, 3, 0, 2, 3])), { next: 4, rest: 0 });
check('switched off for the session: plain straight sets', afterLog(T, 0, left([3, 4, 0, 0, 0]), false), { next: 0, rest: 90 });

const TRI = [slot(1, 60), slot(1, 60), slot(1, 120)];
check('tri-set runs forward', afterLog(TRI, 1, left([2, 2, 3])), { next: 2, rest: 0 });
check('tri-set wraps with the longest rest', afterLog(TRI, 2, left([2, 2, 2])), { next: 0, rest: 120 });
check('tri-set skips a finished middle member', afterLog(TRI, 0, left([2, 0, 2])), { next: 2, rest: 0 });

console.log(fail ? `\n${fail} FAILED` : '\nall passed');
process.exit(fail ? 1 : 0);
