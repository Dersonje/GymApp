// Guards for the suggested hypertrophy / strength rep ranges (web/src/repRanges.mjs).
//
// Every trainable library exercise must carry a suggestion, every range must
// be programmable with the player's double progression (low < high, a few reps
// wide), the classes must keep their evidence-driven ORDER (heavy compounds
// lower, small isolation higher, strength below hypertrophy), and every cited
// paper must exist and link to a DOI.
//
// Run: node scripts/rep-ranges.test.mjs
import { DatabaseSync } from 'node:sqlite';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CLASSES, CLASS_OF, OVERRIDES, REP_PAPERS, fmtRange, repRanges } from '../web/src/repRanges.mjs';
import { libraryDb } from './_testenv.mjs';

let fail = 0;
const check = (label, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) { fail++; console.log(`  FAIL ${label}\n       got ${JSON.stringify(got)} want ${JSON.stringify(want)}`); }
  else console.log(`  ok   ${label}`);
};

console.log('ranges are programmable');
const bad = [];
const allRanges = [
  ...Object.entries(CLASSES).flatMap(([k, c]) => [[`${k}.hyp`, c.hyp], [`${k}.str`, c.str]]),
  ...Object.entries(OVERRIDES).flatMap(([k, o]) => [[`${k}.hyp`, o.hyp], [`${k}.str`, o.str]]),
];
for (const [k, r] of allRanges) {
  if (r == null) continue;
  if (!(Array.isArray(r) && r.length === 2 && Number.isInteger(r[0]) && Number.isInteger(r[1]) && r[0] >= 1 && r[0] < r[1])) bad.push(k);
}
check('every range is [low < high], whole numbers', bad, []);
check('a class missing either range says what to do instead', Object.entries(CLASSES).filter(([, c]) => (!c.hyp || !c.str) && !c.instead).map(([k]) => k), []);
check('strength sits at or below hypertrophy', Object.entries(CLASSES).filter(([, c]) => c.hyp && c.str && c.str[0] > c.hyp[0]).map(([k]) => k), []);

console.log('evidence-driven ordering');
const H = (k) => CLASSES[k].hyp;
check('heavy squat/deadlift tops out lower than isolation', H('lift_heavy_lower')[1] < H('iso_shoulder_small')[1], true);
check('small shoulder isolation is the highest rep lift class', H('iso_shoulder_small')[0] >= Math.max(...['lift_heavy_lower', 'lift_press_compound', 'iso_arm'].map((k) => H(k)[0])), true);
check('strength on heavy compounds is low reps (<=6)', ['lift_heavy_lower', 'lift_press_compound'].map((k) => CLASSES[k].str[1] <= 6), [true, true]);
check('timed holds are in seconds', CLASSES.timed_hold.unit, 'seconds');
check('plyometrics are not rep-range work', [CLASSES.plyometric.hyp, CLASSES.plyometric.str], [null, null]);

console.log('citations');
const cited = new Set(Object.values(CLASSES).flatMap((c) => c.papers));
check('every cited key exists', [...cited].filter((k) => !REP_PAPERS[k]), []);
check('every paper links to a DOI', Object.entries(REP_PAPERS).filter(([, p]) => !/^https:\/\/doi\.org\/10\.\d+\//.test(p.url)).map(([k]) => k), []);
check('every class cites something', Object.entries(CLASSES).filter(([, c]) => !c.papers.length).map(([k]) => k), []);

console.log('library coverage');
const db = new DatabaseSync(libraryDb(), { readOnly: true }); // full library + programs/example.json
const lib = db.prepare("SELECT id, name, category, is_cardio FROM exercises WHERE category NOT IN ('measurement', 'cardio') AND is_cardio = 0").all();
check('every trainable library exercise has a suggestion', lib.filter((e) => !repRanges(e.id)).map((e) => e.id), []);
check('no suggestion for an id the library lacks', [...CLASS_OF.keys()].filter((id) => !lib.some((e) => e.id === id)), []);
check('every override is a classified exercise', Object.keys(OVERRIDES).filter((id) => !CLASS_OF.has(id)), []);
check('tape sites and cardio get none', ['Custom_Tape_Waist', 'Custom_Rowing_Machine'].map((id) => repRanges(id)), [null, null]);
const programmed = db.prepare(`SELECT DISTINCT te.exercise_id id FROM template_exercises te JOIN exercises e ON e.id = te.exercise_id
  WHERE e.category NOT IN ('measurement', 'cardio') AND e.is_cardio = 0`).all();
check('every programmed exercise has a suggestion', programmed.filter((r) => !repRanges(r.id)).map((r) => r.id), []);

console.log('spot checks');
check('bench press', fmtRange(repRanges('Barbell_Bench_Press_-_Medium_Grip').hyp), '6–10');
check('side lateral raise', fmtRange(repRanges('Side_Lateral_Raise').hyp), '12–20');
check('dumbbell squat override beats its class', repRanges('Dumbbell_Squat').hyp, [8, 12]);
check('farmer\'s walk in seconds', fmtRange(repRanges('Farmers_Walk').hyp, 'seconds'), '30–60 s');

console.log(fail ? `\n${fail} FAILED` : '\nall passed');
process.exit(fail ? 1 : 0);
