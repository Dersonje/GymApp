// Guards for the Calendar's trained-day review (web/src/workoutReview.ts).
//
// The point of that view is that a day already trained stops showing the
// generic template and shows what was actually done instead. Three things can
// quietly make it lie: an exercise the player SWAPPED in must not be mistaken
// for the planned one it replaced; planned work with no sets must be called
// out rather than silently vanishing with the template; and every set's real
// weight has to survive grouping — including the odd shapes (bodyweight sets
// with no load, timed holds, a cardio set logged as distance + duration).
//
// The last block replays a made-up session with skipped, swapped and ramped
// work, so a shape the small cases above don't cover can't slip through.
//
// Run: node scripts/workout-review.test.mjs   (Node 24 strips the .ts types)
import { DatabaseSync } from 'node:sqlite';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import {
  exSummary, groupRir, historyLines, performed, planTarget, sessionSummary, setText, volumeOf,
} from '../web/src/workoutReview.ts';

let fail = 0;
const check = (label, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) { fail++; console.log(`  FAIL ${label}\n       got ${JSON.stringify(got)}\n      want ${JSON.stringify(want)}`); }
  else console.log(`  ok   ${label}`);
};

const set = (o) => ({
  exercise_id: 'X', set_number: 1, weight_lbs: null, reps: null, rir: null,
  duration_s: null, distance_m: null, ...o,
});
const plan = (o) => ({
  exercise_id: 'X', exercise_name: 'X', target_sets: 3, rep_low: 8, rep_high: 12,
  log_mode: 'weight_reps', ...o,
});

console.log('one set, read back');
check('loaded lift', setText(set({ weight_lbs: 100, reps: 10 })), '100×10');
check('RIR never rides on a set (it is the group\'s, in the summary)', setText(set({ weight_lbs: 100, reps: 8, rir: 2 })), '100×8');
check('tape reading', setText(set({ measure_in: 10.25 })), '10.25 in');

console.log('a Measurements session reads as girths, not lifts');
const tape = [set({ exercise_id: 'T', set_number: 1, measure_in: 10.5 }), set({ exercise_id: 'T', set_number: 2, measure_in: 10.25 })];
check('bilateral site summary', exSummary(tape), 'L 10.5 · R 10.25 in');
check('single site summary', exSummary([set({ exercise_id: 'W', measure_in: 30 })]), '30 in');
check('no tonnage from inches', volumeOf(tape), 0);
check('plan label, two sides', planTarget(plan({ rep_low: null, rep_high: null, log_mode: 'measure', target_sets: 2 })), 'L + R');
check('plan label, one side', planTarget(plan({ rep_low: null, rep_high: null, log_mode: 'measure', target_sets: 1 })), '1 reading');
check('session line carries no "lifted"', sessionSummary(tape, 1, true), '✅ Done · 1 exercise · 2 sets');
check('RIR 0 on a set changes nothing either', setText(set({ weight_lbs: 90, reps: 6, rir: 0 })), '90×6');
// "0×12" would read as a weight of zero; a bodyweight set has no load at all.
check('bodyweight set', setText(set({ weight_lbs: 0, reps: 12 })), '12 reps');
check('loaded hold', setText(set({ weight_lbs: 40, duration_s: 45 })), '40×45s');
check('unloaded hold', setText(set({ duration_s: 60 })), '60s');
check('cardio', setText(set({ distance_m: 8208, duration_s: 3000 })), '5.1 mi · 50 min');
check('nothing logged', setText(set({})), '—');

console.log('\nper-exercise totals');
check('top set + tonnage', exSummary([
  set({ weight_lbs: 100, reps: 10 }), set({ weight_lbs: 120, reps: 8 }), set({ weight_lbs: 120, reps: 6 }),
]), '3 sets · top 120 lb · 2,680 lb volume');
check('one RIR for the group, after the volume', exSummary([
  set({ weight_lbs: 120, reps: 10, rir: 3, set_number: 1 }), set({ weight_lbs: 120, reps: 10, rir: 3, set_number: 2 }),
]), '2 sets · top 120 lb · 2,400 lb volume · 3 RIR');
check('timed holds carry it too', exSummary([set({ weight_lbs: 40, duration_s: 30, rir: 2 })]), '1 set · 30s total · 2 RIR');
check('no RIR logged, no RIR shown', exSummary([set({ weight_lbs: 100, reps: 5 })]), '1 set · top 100 lb · 500 lb volume');
check('one set stays singular', exSummary([set({ weight_lbs: 100, reps: 5 })]), '1 set · top 100 lb · 500 lb volume');
check('bodyweight has no tonnage', exSummary([set({ weight_lbs: 0, reps: 12 }), set({ weight_lbs: 0, reps: 10 })]), '2 sets');
check('timed holds total', exSummary([set({ duration_s: 45 }), set({ duration_s: 40 })]), '2 sets · 85s total');
check('cardio reads as the run', exSummary([set({ distance_m: 8208, duration_s: 3000 })]), '5.1 mi · 50 min');
check('no data, no line', exSummary([set({})]), null);

console.log('\none RIR per set group (player "Last time" line)');
check('only the last set carries it', groupRir([set({ set_number: 1 }), set({ set_number: 2 }), set({ set_number: 3, rir: 2 })]), 2);
check('none logged -> null', groupRir([set({ set_number: 1 }), set({ set_number: 2 })]), null);
check('RIR 0 is a value, not missing', groupRir([set({ set_number: 1 }), set({ set_number: 2, rir: 0 })]), 0);
check('old per-set data: the latest set wins', groupRir([set({ set_number: 2, rir: 1 }), set({ set_number: 1, rir: 3 })]), 1);
check('a gap after it still finds it', groupRir([set({ set_number: 1, rir: 2 }), set({ set_number: 2 })]), 2);

console.log('\nplayer history lines (last N sessions)');
{
  const hs = (wid, date, n, o) => set({ workout_id: wid, date, set_number: n, ...o });
  const recent = [
    hs(9, '2026-12-08', 1, { weight_lbs: 120, reps: 10, rir: 2 }), hs(9, '2026-12-08', 2, { weight_lbs: 120, reps: 10, rir: 2 }),
    hs(8, '2026-12-01', 1, { weight_lbs: 120, reps: 9 }), hs(8, '2026-12-01', 2, { weight_lbs: 120, reps: 9 }),
    ...[7, 6, 5, 4].map((w, k) => hs(w, `2026-11-0${k + 1}`, 1, { weight_lbs: 100, reps: 10, rir: 1 })),
  ];
  const lines = historyLines(recent, { rir: true });
  check('five sessions, newest first', lines.map((l) => l.date), ['2026-12-08', '2026-12-01', '2026-11-01', '2026-11-02', '2026-11-03']);
  check('sets + one group RIR', lines[0].text, '120×10, 120×10 · 2 RIR');
  check('a session without RIR says so', lines[1].text, '120×9, 120×9 · RIR not logged');
  check('no RIR suffix where RIR does not apply', historyLines(recent.slice(0, 2)).map((l) => l.text), ['120×10, 120×10']);
  check('bodyweight reads as reps', historyLines([hs(1, 'd', 1, { weight_lbs: 0, reps: 15 })]).map((l) => l.text), ['15 reps']);
  check('timed hold', historyLines([hs(1, 'd', 1, { weight_lbs: 40, duration_s: 30, rir: 2 })], { rir: true }).map((l) => l.text), ['40×30s · 2 RIR']);
  check('tape site L / R', historyLines([hs(1, 'd', 1, { measure_in: 10.5 }), hs(1, 'd', 2, { measure_in: 10.25 })], { lr: true }).map((l) => l.text), ['L 10.5 in, R 10.25 in']);
}

console.log('\nplan prescriptions');
check('rep range', planTarget(plan({})), '3×8–12');
check('timed', planTarget(plan({ rep_low: null, rep_high: null, log_mode: 'weight_time' })), '3× timed');
check('cardio', planTarget(plan({ rep_low: null, rep_high: null, log_mode: 'time_distance' })), 'cardio');

console.log('\na session against its plan');
{
  const planned = [
    plan({ exercise_id: 'Bench', exercise_name: 'Bench Press' }),
    plan({ exercise_id: 'Row', exercise_name: 'Barbell Row' }),
    plan({ exercise_id: 'Press', exercise_name: 'Military Press' }),
  ];
  // Logged out of plan order, Press swapped for Lateral Raise, Row skipped.
  const sets = [
    set({ exercise_id: 'Lateral', exercise_name: 'Lateral Raise', set_number: 2, weight_lbs: 30, reps: 10 }),
    set({ exercise_id: 'Lateral', exercise_name: 'Lateral Raise', set_number: 1, weight_lbs: 30, reps: 10 }),
    set({ exercise_id: 'Bench', exercise_name: 'Bench Press', set_number: 1, weight_lbs: 100, reps: 10 }),
  ];
  const { groups, missed } = performed(sets, planned);
  check('groups follow logging order', groups.map((g) => g.id), ['Lateral', 'Bench']);
  check('sets inside a group follow set_number', groups[0].sets.map((s) => s.set_number), [1, 2]);
  check('swapped-in exercise has no plan slot', groups[0].plan, null);
  check('planned exercise keeps its slot', groups[1].plan?.exercise_id, 'Bench');
  check('skipped work is named', missed.map((e) => e.exercise_id), ['Row', 'Press']);
  check('session line', sessionSummary(sets, groups.length, true), '✅ Done · 2 exercises · 3 sets · 1,600 lb lifted');
  check('unfinished session line', sessionSummary(sets, groups.length, false), '⏸ In progress · 2 exercises · 3 sets · 1,600 lb lifted');
}
{
  // No plan to compare against (a run, or an off-template session): every
  // logged exercise still groups, and nothing is reported as skipped.
  const { groups, missed } = performed([set({ exercise_id: 'Run', distance_m: 8208, duration_s: 3000 })], null);
  check('planless session groups', groups.length, 1);
  check('planless session misses nothing', missed, []);
  // A set logged offline has no joined exercise_name — the id has to do.
  check('offline set falls back to the id', performed([set({ exercise_id: 'Standing_Military_Press' })], null).groups[0].name, 'Standing Military Press');
}

console.log('\nreplay of a made-up session (fixtures/upper-a-session.json)');
{
  const fx = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'upper-a-session.json'), 'utf8'));
  const w = { date: '(fixture)', template_name: 'Upper A', finished_at: fx.finished ? 'yes' : null };
  {
    const sets = fx.sets;
    const planned = fx.slots;
    const { groups, missed } = performed(sets, planned);
    check('every set lands in exactly one group', groups.reduce((a, g) => a + g.sets.length, 0), sets.length);
    check('every group is named', groups.every((g) => !!g.name), true);
    // The real property behind the name: the join into the library resolved
    // when the fixture was taken, so no row has to fall back to its raw id.
    check('every exercise resolved in the library', sets.every((s) => !!s.exercise_name), true);
    check('every set renders', groups.every((g) => g.sets.every((s) => setText(s) !== '—')), true);
    check('tonnage matches the raw rows', volumeOf(sets),
      sets.reduce((a, s) => a + (s.weight_lbs ?? 0) * (s.reps ?? 0), 0));
    console.log(`\n  --- ${w.date} ${w.template_name ?? 'activity'} as the day card renders it ---`);
    console.log('  ' + sessionSummary(sets, groups.length, !!w.finished_at));
    for (const g of groups) {
      const tag = planned && !g.plan ? (missed.length ? '  [⇄ swapped in]' : '  [+ added]') : '';
      console.log(`  ${g.name}${tag}${g.plan ? `  (plan ${planTarget(g.plan)})` : ''}`);
      console.log(`    ${g.sets.map((s) => setText(s)).join('  ')}`);
      if (exSummary(g.sets)) console.log(`    ${exSummary(g.sets)}`);
    }
    if (missed.length) console.log(`  Planned, not logged: ${missed.map((e) => `${e.exercise_name} (${planTarget(e)})`).join(' · ')}`);
  }
}

console.log(fail ? `\n${fail} FAILED` : '\nall passed');
process.exit(fail ? 1 : 0);
