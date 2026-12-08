// Guards for prefilled starting weights and the RIR-gated progression.
//
// Two failure modes matter here. A baseline that's too heavy hands an untrained
// lifter a weight they'll fail or get hurt on — so the spot checks pin the big
// lifts to deliberately conservative numbers. And the progression must never
// manufacture a jump out of RIR alone, nor keep loading a bar someone is
// grinding against — the formula cases pin each branch.
//
// The coverage sweep runs the classifier over EVERY exercise in the live
// library (read-only) so a renamed or newly seeded exercise can't silently
// fall through to a nonsense default.
//
// Run: node scripts/starting-weights.test.mjs   (Node 24 strips the .ts types)
import { DatabaseSync } from 'node:sqlite';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startingWeight, progression, applyProgress, nextSet, workingWeight, workingSets } from '../web/src/startingWeights.ts';
import { plateLoad, plateLabel } from '../web/src/plates.ts';
import { readFileSync } from 'node:fs';
import { libraryDb } from './_testenv.mjs';

let fail = 0;
const check = (label, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) { fail++; console.log(`  FAIL ${label}\n       got ${JSON.stringify(got)} want ${JSON.stringify(want)}`); }
  else console.log(`  ok   ${label}`);
};

const BW = 220;
console.log('baselines (220 lb, untrained)');
check('barbell squat ~95', startingWeight('Barbell Squat', 'barbell', BW), 95);
check('deadlift ~130', startingWeight('Barbell Deadlift', 'barbell', BW), 130);
check('bench ~95', startingWeight('Barbell Bench Press - Medium Grip', 'barbell', BW), 95);
check('overhead press ~65', startingWeight('Standing Military Press', 'barbell', BW), 65);
check('RDL lighter than deadlift', startingWeight('Romanian Deadlift', 'barbell', BW) < startingWeight('Barbell Deadlift', 'barbell', BW), true);
check('incline presses lighter than flat', startingWeight('Incline Dumbbell Press', 'dumbbell', BW) < startingWeight('Dumbbell Bench Press', 'dumbbell', BW), true);
// there is no straight bar lighter than 45 — light lifts clamp UP to it
check('no light bar: a barbell curl starts at the empty bar', startingWeight('Barbell Curl', 'barbell', BW), 45);
check('the EZ bar (real equipment) keeps its own 20 lb floor', startingWeight('EZ-Bar Curl', 'e-z curl bar', BW), 35);
check('lateral raise starts tiny', startingWeight('Side Lateral Raise', 'dumbbell', BW), 5);
check('bodyweight work starts at body weight', startingWeight('Pullups', 'body only', BW), 0);
check('the hip-stability custom work starts unloaded', startingWeight('Side-Lying Hip Abduction', 'body only', BW), 0);
check('cardio machines get no suggestion', startingWeight('Treadmill Run', 'machine', BW), null);
check('an unknown barbell lift suggests the empty bar', startingWeight('Some Novel Barbell Thing', 'barbell', BW), 45);
check('weights scale with the body on file', startingWeight('Barbell Squat', 'barbell', 120) < startingWeight('Barbell Squat', 'barbell', 240), true);
check('always rounded to 5 lb', [95, 130, 65, 35].every((w) => w % 5 === 0), true);

console.log('progression (10-12 range, 5 lb steps)');
const S = (weight, reps, rir = null) => ({ set_number: 1, weight_lbs: weight, reps, rir, duration_s: null });
const run = (last, prev = null) => progression({ last, prev, repLow: 10, repHigh: 12, inc: 5, logMode: 'weight_reps' });

check('no history -> start', run([]).kind, 'start');
// the rule: RIR 2+ short of the top -> +1 rep every set;
// the top at RIR 2+ -> +1 weight step, reps back to the floor + 1
check('top of range at RIR 2 -> +1 step, reps back to floor + 1', run([S(100, 12, 2), S(100, 12, 2)]), { kind: 'up', delta: 5, avgRir: 2, reps: 11 });
check('top of range at RIR 3 -> still ONE step', run([S(100, 12, 3), S(100, 12, 3)]), { kind: 'up', delta: 5, avgRir: 3, reps: 11 });
check('above the top counts as the top', run([S(100, 13, 2), S(100, 12, 2)]).kind, 'up');
check('top of range at RIR 1 -> repeat it', run([S(100, 12, 1), S(100, 12, 1)]), { kind: 'grind', delta: 0, avgRir: 1 });
check('top of range at RIR 0 -> repeat it', run([S(100, 12, 0), S(100, 12, 0)]), { kind: 'grind', delta: 0, avgRir: 0 });
check('top of range, no RIR logged -> repeat it', run([S(100, 12), S(100, 12), S(100, 12)]), { kind: 'grind', delta: 0, avgRir: null });
check('mid-range at RIR 2 -> same weight, +1 rep', run([S(100, 10, 2), S(100, 10, 2)]), { kind: 'reps', delta: 0, avgRir: 2, reps: 11 });
check('uneven sets bump from the weakest', run([S(100, 11, 2), S(100, 10, 2)]).reps, 11);
check('the rep bump never passes the top', run([S(100, 12, 3), S(100, 11, 3)]).reps, 12);
check('mid-range at RIR 1 -> same weight, same reps', run([S(100, 10, 1), S(100, 11, 1)]), { kind: 'hold', delta: 0, avgRir: 1 });
check('mid-range, no RIR -> same weight, same reps', run([S(100, 10), S(100, 11)]), { kind: 'hold', delta: 0, avgRir: null });
// bodyweight: no load to add, so reps keep climbing
check('bodyweight mid-range at RIR 2 -> +1 rep', run([S(0, 10, 2), S(0, 10, 2)]), { kind: 'reps', delta: 0, avgRir: 2, reps: 11 });
check('bodyweight AT the top at RIR 3 -> +1 rep past the range, no +5 lb', run([S(0, 12, 3), S(0, 12, 3)]), { kind: 'reps', delta: 0, avgRir: 3, reps: 13 });
check('bodyweight logged as null weight counts too', run([S(null, 12, 2)]).reps, 13);
check('bodyweight past the top keeps going', run([S(0, 16, 2)]).reps, 17);
check('bodyweight under RIR 2 -> repeat', run([S(0, 12, 1)]).kind, 'grind');
check('bodyweight with added load -> weighted rules again', run([S(10, 12, 2), S(10, 12, 2)]).kind, 'up');
// A missed bodyweight session has no load to take off: it repeats ('hold'),
// rather than announcing a "2.5 lb step down" or a "~10% deload" of zero.
check('bodyweight under the floor, no RIR -> repeat, not a step down', run([S(0, 3), S(0, 3), S(0, 0)]), { kind: 'hold', delta: 0, avgRir: null });
check('bodyweight under the floor twice running -> still repeat, not a deload', run([S(0, 3), S(0, 2, 0)], [S(0, 3), S(0, 3)]), { kind: 'hold', delta: 0, avgRir: 0 });
check('bodyweight ground out at RIR 0 short of the top -> repeat', run([S(0, 11, 0), S(0, 10, 0)]).kind, 'hold');
check('bodyweight under the floor at RIR 2 still takes the +1 rep path', run([S(0, 8, 2), S(0, 8, 2)]), { kind: 'reps', delta: 0, avgRir: 2, reps: 9 });
check('a LOADED miss still steps down', run([S(100, 8), S(100, 8)]), { kind: 'down', delta: -5, avgRir: null });
check('a LOADED miss twice at the same weight still deloads', run([S(100, 8), S(100, 8)], [S(100, 9), S(100, 8)]).kind, 'deload');
check('bodyweight x15 @3 on 10-15 -> 16 reps, still body weight', (() => { const p = progression({ last: [S(0, 15, 3), S(0, 15, 3), S(0, 15, 3)], repLow: 10, repHigh: 15, inc: 2.5, logMode: 'weight_reps' }); return [applyProgress(0, p), p.reps]; })(), [0, 16]);
{
  // a 5-8 range walked up at 2.5 lb steps
  const r58 = (reps, rir) => progression({ last: [S(200, reps, rir), S(200, reps, rir)], repLow: 5, repHigh: 8, inc: 2.5, logMode: 'weight_reps' });
  check('5-8 walk: 5 -> 6 -> 7 -> 8 at RIR 2', [5, 6, 7].map((n) => r58(n, 2).reps), [6, 7, 8]);
  const top = r58(8, 2);
  check('5-8 walk: 8 at RIR 2 -> +2.5 lb x 6', [applyProgress(200, top), top.reps], [202.5, 6]);
}
check('one set under the floor -> -1 step', run([S(100, 10), S(100, 8)]), { kind: 'down', delta: -5, avgRir: null });
check('under the floor at RIR 1 -> still a miss', run([S(100, 9, 1), S(100, 9, 1)]).kind, 'down');
// a raised range (bench 5-8 -> 6-10) must not read last week's 5s as a failure
check('under the floor at RIR 2+ -> +1 rep from where it is, weight kept', run([S(100, 8, 2), S(100, 8, 2)]), { kind: 'reps', delta: 0, avgRir: 2, reps: 9 });
check('raised range: 200x5 @2 on a new 6-10 -> 200x6', (() => { const p = progression({ last: [S(200, 5, 2), S(200, 5, 2)], repLow: 6, repHigh: 10, inc: 2.5, logMode: 'weight_reps' }); return [applyProgress(200, p), p.reps]; })(), [200, 6]);
check('mid-range ground out at RIR 0 -> -1 step (a miss in slow motion)', run([S(100, 11, 0), S(100, 11, 0)]).kind, 'down');
check('grinding mid-range twice at the same weight -> deload', run([S(100, 11, 0)], [S(100, 11, 0)]).kind, 'deload');
check('under the floor twice at the same weight -> deload', run([S(100, 8)], [S(100, 9)]).kind, 'deload');
check('missed at a NEW weight is not a stall', run([S(105, 8)], [S(100, 8)]).kind, 'down');
check('deload lands ~10% lighter on 5s', applyProgress(100, run([S(100, 8)], [S(100, 9)])), 90);
check('deload rounds down onto the 2.5 lb grid', applyProgress(165, run([S(165, 8)], [S(165, 9)])), 147.5);
check('a step down can never go below zero', applyProgress(0, { kind: 'down', delta: -5, avgRir: null }), 0);
check('applyProgress adds the step to any weight', [140, 160, 180].map((w) => applyProgress(w, run([S(140, 12, 2), S(160, 12, 2), S(180, 12, 2)]))), [145, 165, 185]);

console.log('progression (timed holds)');
const T = (weight, secs, rir = null) => ({ set_number: 1, weight_lbs: weight, reps: null, rir, duration_s: secs });
const runT = (last) => progression({ last, prev: null, repLow: null, repHigh: null, inc: 5, logMode: 'weight_time' });
// a timed hold progresses by 5 s, never by load
check('holds at RIR 2+ -> same weight, +5 s', runT([T(40, 45, 2), T(40, 40, 2)]), { kind: 'up', delta: 0, avgRir: 2, secs: 5 });
check('short holds at RIR 2+ also move (+5 s)', runT([T(0, 20, 3)]).secs, 5);
check('RIR 0 holds -> same weight, -5 s', runT([T(40, 20, 0)]), { kind: 'down', delta: 0, avgRir: 0, secs: -5 });
check('RIR 1 -> hold', runT([T(40, 30, 1)]), { kind: 'hold', delta: 0, avgRir: 1 });
check('no RIR logged -> hold', runT([T(40, 45)]), { kind: 'hold', delta: 0, avgRir: null });
check('the load never moves on a timed hold', applyProgress(60, runT([T(60, 30, 2)])), 60);

console.log('next-session prefill per set (nextSet, what the player writes into auto rows)');
{
  const W = (n, weight_lbs, reps, duration_s = null) => ({ set_number: n, weight_lbs, reps, rir: 2, duration_s });
  const reps = { kind: 'reps', delta: 0, avgRir: 2, reps: 9 };
  check('rep bump: every set gets the target', [0, 1, 2].map((i) => nextSet([W(1, 100, 8), W(2, 100, 8), W(3, 100, 7)], i, reps)), [0, 1, 2].map(() => ({ weight: 100, reps: 9, secs: null })));
  check('hold: each set repeats its own reps', [0, 1].map((i) => nextSet([W(1, 80, 7), W(2, 80, 9)], i, { kind: 'hold', delta: 0, avgRir: null }).reps), [7, 9]);
  check('extra set past last time copies the last working set', nextSet([W(1, 100, 8)], 3, { kind: 'up', delta: 2.5, avgRir: 2, reps: 6 }), { weight: 102.5, reps: 6, secs: null });
  check('timed +5 s per set, load kept', [0, 1].map((i) => nextSet([W(1, 60, null, 30), W(2, 60, null, 45)], i, { kind: 'up', delta: 0, avgRir: 2, secs: 5 })), [{ weight: 60, reps: null, secs: 35 }, { weight: 60, reps: null, secs: 50 }]);
  check('timed -5 s never below 5 s', nextSet([W(1, 0, null, 5)], 0, { kind: 'down', delta: 0, avgRir: 0, secs: -5 }).secs, 5);
  check('timed hold repeats the time exactly (even a 0 s set)', nextSet([W(1, 0, null, 0)], 0, { kind: 'hold', delta: 0, avgRir: null }).secs, 0);
  check('no history rows -> weight 0, nothing else', nextSet([], 0, { kind: 'hold', delta: 0, avgRir: null }), { weight: 0, reps: null, secs: null });
}

console.log('working weight (what the session was really done at)');
const L = (weight_lbs, reps, rir = null) => ({ set_number: 0, weight_lbs, reps, rir, duration_s: null });
const SQ = [L(140, 8), L(180, 8), L(180, 8), L(180, 8)].map((s, i) => ({ ...s, set_number: i + 1 }));
const LU = [L(50, 10), L(25, 10), L(25, 10, 2)].map((s, i) => ({ ...s, set_number: i + 1 }));
check('feel-out first set: the working weight is the heavier one', workingWeight(SQ), 180);
check('too-heavy first set that got dropped: the lighter one', workingWeight(LU), 25);
check('tie goes to the heavier weight', workingWeight([L(140, 8), L(180, 8)]), 180);
check('body weight work is 0, not null', workingWeight([L(0, 15), L(null, 15)]), 0);
check('nothing logged', workingWeight([]), null);
check('working sets drop the ramp set', workingSets(SQ).map((s) => s.set_number), [2, 3, 4]);
// verdicts come from the working sets only (5-8 range on the squat, 10-12 on the lunge)
check('ramp set at the top of the range cannot block +1', progression({ last: [L(140, 8), L(180, 8, 2), L(180, 8, 2), L(180, 8, 2)], repLow: 5, repHigh: 8, inc: 5, logMode: 'weight_reps' }).kind, 'up');
check('an abandoned heavy set under the floor is not a miss (RIR 2 at 25s -> +1 rep)', progression({ last: [L(50, 6), L(25, 10), L(25, 10, 2)], repLow: 10, repHigh: 12, inc: 5, logMode: 'weight_reps' }).kind, 'reps');
check('a ramp set hitting the ceiling does not fake a jump', progression({ last: [L(140, 8), L(180, 6), L(180, 6), L(180, 5)], repLow: 5, repHigh: 8, inc: 5, logMode: 'weight_reps' }).kind, 'hold');
check('deload compares working weights across sessions', progression({ last: [L(140, 8), L(180, 4), L(180, 4)], prev: [L(180, 4), L(180, 4)], repLow: 5, repHigh: 8, inc: 5, logMode: 'weight_reps' }).kind, 'deload');
// a straight ramp (no weight repeated) has no working weight: its middle set
// stands in, never the single top set the lifter merely tried
const ROW = [L(100, 9), L(160, 9), L(180, 9), L(220, 6)].map((s, i) => ({ ...s, set_number: i + 1 }));
const CURL = [L(40, 10), L(80, 6), L(60, 10)].map((s, i) => ({ ...s, set_number: i + 1 }));
check('a 4-set ramp resolves to its heavier middle set', workingWeight(ROW), 180);
check('a 3-set ramp resolves to its middle set', workingWeight(CURL), 60);
check('the ramp middle, not the top set, decides the verdict (6-10 range)', progression({ last: ROW, repLow: 6, repHigh: 10, inc: 5, logMode: 'weight_reps' }).kind, 'hold');
check('a failed top set in a ramp is not a miss at the middle weight (8-12 range)', progression({ last: CURL, repLow: 8, repHigh: 12, inc: 5, logMode: 'weight_reps' }).kind, 'hold');
check('a repeated weight still wins over a ramp around it', workingWeight([L(140, 5), L(180, 5), L(200, 5), L(200, 5)]), 200);
check('a single logged set is its own working weight', workingWeight([L(220, 6)]), 220);

// One RIR is logged per exercise, after its last set. So a session that ENDS
// on its heaviest set with 2+ in reserve has shown that set can be repeated:
// it is the working weight, not the middle of the ramp or a lighter warm-up.
// (120, 140, 180x8 at 3 RIR must not prefill 140x9: backwards from a set with room.)
console.log('a session that ends on its heaviest set with reps in reserve');
{
  const N = (sets) => sets.map((s, i) => ({ ...s, set_number: i + 1 }));
  // the app writes the one RIR onto every logged set of the exercise
  const HT = N([L(120, 8, 3), L(140, 8, 3), L(180, 8, 3)]);
  check('120/140/180 x8 at 3 RIR: the working weight is 180', workingWeight(HT, 8), 180);
  check('…and only the top set is a working set', workingSets(HT, 8).map((s) => s.set_number), [3]);
  const p = progression({ last: HT, repLow: 8, repHigh: 12, inc: 2.5, logMode: 'weight_reps' });
  check('verdict is judged at 180: one more rep', [p.kind, p.reps, p.delta], ['reps', 9, 0]);
  check('next session prefills 180x9 on all three sets', [0, 1, 2].map((i) => nextSet(workingSets(HT, 8), i, p)), [0, 1, 2].map(() => ({ weight: 180, reps: 9, secs: null })));
  check('RIR exactly 2 is enough', workingWeight(N([L(120, 8, 2), L(140, 8, 2), L(180, 8, 2)]), 8), 180);
  check('a 4-set ramp does the same', workingWeight(N([L(100, 8, 2), L(160, 8, 2), L(180, 8, 2), L(220, 8, 2)]), 6), 220);
  check('top of the range on the top set with reserve: the weight goes up from there',
    (() => { const s = N([L(120, 12, 2), L(140, 12, 2), L(180, 12, 2)]); const v = progression({ last: s, repLow: 8, repHigh: 12, inc: 2.5, logMode: 'weight_reps' }); return [v.kind, nextSet(workingSets(s, 8), 0, v)]; })(),
    ['up', { weight: 182.5, reps: 9, secs: null }]);

  // everything that must still fall back to the middle of the ramp
  check('RIR 1 on the top set: it was a hard set, stay on the middle', workingWeight(N([L(120, 8, 1), L(140, 8, 1), L(180, 8, 1)]), 8), 140);
  check('RIR 0: middle', workingWeight(N([L(120, 8, 0), L(140, 8, 0), L(180, 8, 0)]), 8), 140);
  check('no RIR logged: middle (a plain ramp is untouched)', workingWeight(ROW, 6), 180);
  check('top set under the rep floor: middle, whatever the RIR', workingWeight(N([L(120, 8, 3), L(140, 8, 3), L(180, 5, 3)]), 8), 140);
  check('top set exactly on the floor counts', workingWeight(N([L(120, 10, 3), L(140, 9, 3), L(180, 8, 3)]), 8), 180);
  check('came back down after the top set: the RIR describes the lighter set', workingWeight(N([L(40, 8, 3), L(80, 8, 3), L(60, 8, 3)]), 8), 60);
  check('descending sets (drop sets): middle', workingWeight(N([L(180, 8, 3), L(140, 8, 3), L(120, 8, 3)]), 8), 140);
  check('RIR only on an earlier set, none on the top one: middle', workingWeight(N([L(120, 8, 3), L(140, 8, 3), L(180, 8)]), 8), 140);
  check('no rep floor known: reserve on the last, heaviest set still decides', workingWeight(HT), 180);
  check('a timed ramp (no reps) keeps the middle', workingWeight([
    { set_number: 1, weight_lbs: 30, reps: null, rir: 3, duration_s: 30 }, { set_number: 2, weight_lbs: 40, reps: null, rir: 3, duration_s: 30 }, { set_number: 3, weight_lbs: 50, reps: null, rir: 3, duration_s: 30 }]), 40);
  // the same holds when the lighter weight was repeated first: the RIR is
  // still about the heavier set the session ended on
  check('two at 140 then 180x8 with 3 left: 180', workingWeight(N([L(140, 8, 3), L(140, 8, 3), L(180, 8, 3)]), 8), 180);
  check('…but not without reserve: the repeated 140 stands', workingWeight(N([L(140, 8, 1), L(140, 8, 1), L(180, 8, 1)]), 8), 140);
  check('…and not when the heavy set fell under the floor', workingWeight(N([L(140, 8, 3), L(140, 8, 3), L(180, 6, 3)]), 8), 140);
  check('a heavy first set dropped for lighter ones is still the lighter weight, reserve or not', workingWeight(N([L(50, 10, 2), L(25, 10, 2), L(25, 10, 2)]), 10), 25);
  check('ending on the weight used most changes nothing', workingWeight(N([L(140, 8, 2), L(180, 8, 2), L(180, 8, 2)]), 8), 180);
  check('set order comes from set_number, not array order', workingWeight([{ ...L(180, 8, 3), set_number: 3 }, { ...L(120, 8, 3), set_number: 1 }, { ...L(140, 8, 3), set_number: 2 }], 8), 180);
}

console.log('plate math');
check('135 = one plate per side', plateLoad(135, 'barbell'), { bar: 45, perSide: [45] });
check('110 needs the 2.5s', plateLoad(110, 'barbell'), { bar: 45, perSide: [25, 5, 2.5] });
check('the empty bar announces itself', plateLabel(45, 'barbell'), 'empty bar (45 lb)');
check('no light bar: a barbell loaded under 45 has no valid load', plateLabel(30, 'barbell'), null);
check('EZ bar lifts always use the 20 lb bar', plateLoad(30, 'e-z curl bar'), { bar: 20, perSide: [5] });
check('dumbbells get no plate math', plateLabel(25, 'dumbbell'), null);
check('bodyweight gets no plate math', plateLabel(0, 'body only'), null);
check('below any bar -> null', plateLoad(15, 'barbell'), null);
// every weight the app can produce (5 lb steps) must be loadable
const unloadable = [];
for (let w = 45; w <= 400; w += 5) if (!plateLoad(w, 'barbell')) unloadable.push(w);
check('every 5 lb step from 45-400 is loadable', unloadable, []);

console.log('replay: a made-up ramped Upper A session (fixtures/upper-a-session.json) -> next-session prefill');
{
  const fx = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'upper-a-session.json'), 'utf8'));
  {
    const slots = fx.slots;
    const prefill = {};
    for (const sl of slots) {
      const last = fx.sets.filter((x) => x.exercise_id === sl.exercise_id).sort((a, b) => a.set_number - b.set_number)
        .map(({ set_number, weight_lbs, reps, rir, duration_s }) => ({ set_number, weight_lbs, reps, rir, duration_s }));
      if (!last.length) continue;
      const p = progression({ last, prev: null, repLow: sl.rep_low, repHigh: sl.rep_high, inc: 5, logMode: sl.log_mode });
      const work = workingSets(last);
      // nextSet is exactly what Player.tsx prefills each auto row with
      prefill[sl.exercise_id] = Array.from({ length: sl.target_sets }, (_, i) => nextSet(work, i, p).weight);
    }
    check('bench: 100/120/140/140 x6 -> four at 140 (hold, floor of 6-10)', prefill['Barbell_Bench_Press_-_Medium_Grip'], [140, 140, 140, 140]);
    check('row: 80/100/120/140 ramp -> four at 120, not 140', prefill.Bent_Over_Barbell_Row, [120, 120, 120, 120]);
    // a top-of-range session with no RIR logged repeats rather than jumping
    check('lateral raise: 20s x20 on all four, no RIR -> repeat 20s', prefill.Side_Lateral_Raise, [20, 20, 20, 20]);
    // the session logged an upright row where the plan now has a rear-delt raise
    check('rear-delt raise holds the old upright-row slot -> no prefill from this session', prefill['Seated_Bent-Over_Rear_Delt_Raise'], undefined);
    check('curl: 40/80/60 -> three at 60, not 65', prefill.Barbell_Curl, [60, 60, 60]);
    check('triceps: 20 then 30/30 x11 -> three at 30', prefill.Standing_Dumbbell_Triceps_Extension, [30, 30, 30]);
    check('wrist curl: 50 x14 -> hold 50', prefill['Palms-Up_Barbell_Wrist_Curl_Over_A_Bench'], [50, 50, 50]);
    check('lateral lunge: 20s x9 -> hold 20s', prefill.Custom_Dumbbell_Lateral_Lunge, [20, 20, 20]);
    // a timed hold progresses by time, not load: the 70s stay
    check('farmer\'s walk: 60/70/70 x40 s at RIR 2 -> stays 70s (+5 s instead)', prefill.Farmers_Walk, [70, 70, 70]);
    check('standing hip abduction was skipped -> no prefill from this session', prefill.Custom_Standing_Hip_Abduction, undefined);
  }
}

console.log('coverage: every library exercise');
const db = new DatabaseSync(libraryDb(), { readOnly: true });
const exs = db.prepare('SELECT name, equipment, is_cardio, category FROM exercises').all();
const bad = [];
for (const e of exs) {
  const w = startingWeight(e.name, e.equipment, BW);
  if (e.is_cardio) continue;                                       // player never asks
  if (e.category === 'measurement') continue;                      // a tape site has no load
  if (w == null && e.equipment !== 'machine') bad.push(`${e.name}: null`);
  else if (w != null && (w < 0 || w % 5 !== 0)) bad.push(`${e.name}: ${w}`);
  else if ((e.equipment === 'barbell') && w < 45) bad.push(`${e.name}: ${w} under the empty bar`);
  else if (e.equipment === 'body only' && w !== 0) bad.push(`${e.name}: ${w} but bodyweight`);
}
check(`${exs.length} exercises all yield a sane prefill`, bad, []);
// the heaviest suggestion anywhere should still be a conservative first session
const heaviest = Math.max(...exs.filter((e) => !e.is_cardio).map((e) => startingWeight(e.name, e.equipment, BW) ?? 0));
check('nothing suggests more than 0.6x body weight', heaviest <= BW * 0.6, true);

console.log(fail ? `\n${fail} FAILED` : '\nall passed');
process.exit(fail ? 1 : 0);
