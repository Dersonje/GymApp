// Guards for web/src/activation.mjs — the per-set muscle credits behind the
// library's activation bars, the swap diff, the body map and volume trends.
//
// Three kinds of check: (1) hygiene — every number is a 0.05 step in (0, 1],
// every cited paper exists, and each profile's Muscle Growth and EMG status
// agrees with the kind of papers it cites; (2) the research findings the
// profiles encode stay encoded (squats ≈ no hamstrings, overhead > neutral
// triceps, standing > seated calves …); (3) against the live library — no rule
// is dead or shadowed by an earlier one, and every lift is profiled rather than
// falling back to bare tags.
//
// Run: node scripts/activation.test.mjs   (Node 24 strips the .ts types)
import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { creditInfo, PROFILE_IDS } from '../web/src/activation.mjs';
import { PAPERS } from '../web/src/muscleData.ts';
import { libraryDb } from './_testenv.mjs';

let fail = 0;
function check(label, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) { fail++; console.log(`  FAIL ${label}\n       got ${JSON.stringify(got)} want ${JSON.stringify(want)}`); }
  else console.log(`  ok   ${label}`);
}
const c = (name, m) => creditInfo(name, [], []).credits[m] ?? 0;

console.log('hygiene');
check('profile ids are unique', PROFILE_IDS.filter((id, i) => PROFILE_IDS.indexOf(id) !== i), []);
const bad = [];
const unknownPaper = [];

console.log('research findings stay encoded');
check('squat: hamstrings barely credited (Kubo 2019: no growth)', c('Barbell Squat', 'hamstrings') <= 0.15, true);
check('squat: glutes and adductors close to the quads (Kubo 2019)', c('Barbell Squat', 'glutes') >= 0.75 && c('Barbell Squat', 'adductors') >= 0.75, true);
check('hip thrust: full glute set, far less quad than a squat (Plotkin 2023)',
  c('Barbell Hip Thrust', 'glutes') === 1 && c('Barbell Hip Thrust', 'quadriceps') < c('Barbell Squat', 'quadriceps') / 2, true);
check('RDL hamstrings far above squat hamstrings', c('Romanian Deadlift', 'hamstrings') - c('Barbell Squat', 'hamstrings') >= 0.5, true);
check('overhead triceps work outranks arm-at-side (Maeo 2023)',
  c('Standing Dumbbell Triceps Extension', 'triceps') > c('EZ-Bar Skullcrusher', 'triceps'), true);
check('standing calf raise outranks seated (Kinoshita 2023)',
  c('Standing Dumbbell Calf Raise', 'calves') > c('Barbell Seated Calf Raise', 'calves'), true);
check('a row is about half a biceps set (Mannarino 2021)', [0.4, 0.45, 0.5].includes(c('Bent Over Barbell Row', 'biceps')), true);
check('chin-up biceps > pull-up biceps > row biceps (Youdas 2010)',
  c('Chin-Up', 'biceps') > c('Pullups', 'biceps') && c('Pullups', 'biceps') > c('Bent Over Barbell Row', 'biceps'), true);
check('a press is about half a side-delt set; a raise is a full one (Campos 2020)',
  c('Standing Military Press', 'side delt') === 0.5 && c('Side Lateral Raise', 'side delt') === 1, true);
check('bench barely touches the side delt (Campos: 5% MVIC)', c('Barbell Bench Press - Medium Grip', 'side delt') <= 0.1, true);
check('incline press loads the front delt more than flat (Rodríguez-Ridao 2020)',
  c('Incline Dumbbell Press', 'front delt') > c('Barbell Bench Press - Medium Grip', 'front delt'), true);
check('bench press triceps: real but partial (Ogasawara grew it; Brandão 2020 only the lateral head)', c('Barbell Bench Press - Medium Grip', 'triceps'), 0.4);
check('incline press is now growth-backed for the chest (Chaves 2020)', creditInfo('Incline Dumbbell Press', [], []).measured, ['chest']);
check('pec-deck growth backs the fly (Pinto 2025)', creditInfo('Dumbbell Flyes', [], []).evidence, 'growth');
check('sit-up credits less abs than a crunch (Escamilla 2006: hip flexors)', c('3/4 Sit-Up', 'abdominals') < c('Crunches', 'abdominals'), true);
check('band assistance does not change where a pull-up lands', creditInfo('Band Assisted Pull-Up', [], []).credits, creditInfo('Pullups', [], []).credits);
// ---- Dec 2026 literature pass ----
const info = (name) => creditInfo(name, [], []);
check('a movement can carry BOTH tags: the bench has growth studies and EMG studies of itself',
  [info('Barbell Bench Press - Medium Grip').growth.status, info('Barbell Bench Press - Medium Grip').emg.status], ['direct', 'direct']);
check('a chest-down "lateral raise" is a rear-delt raise (Reinold 2004): same credits as the bent-over raise',
  info('Lying One-Arm Lateral Raise').credits, info('Seated Bent-Over Rear Delt Raise').credits);
check('…rear delt a full set, side delt half', [c('Seated Bent-Over Rear Delt Raise', 'rear delt'), c('Seated Bent-Over Rear Delt Raise', 'side delt')], [1, 0.5]);
check('held grip grows the forearm less reliably than a wrist curl (Wong 2024 vs Andrushko 2018)',
  ['Plate Pinch', 'Dead Hang', "Farmer's Walk"].every((n) => c(n, 'forearms') <= 0.6) && c('Palms-Up Barbell Wrist Curl Over A Bench', 'forearms') === 1, true);
check('wrist-flexion curls are growth-backed; no EMG study of them exists',
  [info('Palms-Up Barbell Wrist Curl Over A Bench').growth.status, info('Palms-Up Barbell Wrist Curl Over A Bench').emg.status], ['direct', 'none']);
check('curls grow the brachioradialis too (Kobayashi 2026): more forearm credit than a neutral or reverse grip adds',
  c('Barbell Curl', 'forearms') >= 0.3 && c('Hammer Curls', 'forearms') <= c('Reverse Barbell Curl', 'forearms'), true);
check('a push-up is a full chest set (Kikuchi 2017: grew the chest like a bench)', c('Pushups', 'chest'), 1);
check('hip thrust hamstrings: measured, barely grew (Plotkin 2023)', c('Barbell Hip Thrust', 'hamstrings') <= 0.15, true);
check('RDL has its own growth trials now (Crawford 2025, Morin 2025)', [info('Romanian Deadlift').growth.status, info('Romanian Deadlift').measured], ['direct', ['hamstrings']]);
check('back extensions grew the hamstrings as much as Nordics (Bourne 2017)', c('Hyperextensions (Back Extensions)', 'hamstrings') >= 0.8, true);
check('Olympic pulls: thighs measured, did not grow (Helland 2017)', c('Power Clean', 'quadriceps') <= 0.15 && c('Power Clean', 'hamstrings') <= 0.15, true);
check('a set of jumps is not a set of squats, and never a hamstring set', c('Front Box Jump', 'quadriceps') <= 0.5 && c('Hurdle Hops', 'hamstrings') <= 0.2, true);
check('planks < crunches <= roll-outs for the abs (Takai 2017)',
  c('Plank', 'abdominals') < c('Crunches', 'abdominals') && c('Crunches', 'abdominals') <= c('Ab Roller', 'abdominals'), true);
check('lateral lunges grew the adductors more than squats did (Núñez 2018)', c('Dumbbell Lateral Lunge', 'adductors') > c('Barbell Squat', 'adductors'), true);
check('bodyweight standing abduction is lighter than side-lying (Bolgla 2005)', c('Standing Hip Abduction', 'abductors') < c('Side-Lying Hip Abduction', 'abductors'), true);
check('"Rowing Machine" is not a chin-up (the old /chin/ rule matched maCHINe)', info('Rowing Machine').profile, 'rowing-ergometer');
check('a no-load coordination drill credits nothing', info('Kneeling Arm Drill').credits, {});

console.log('library + program');
const DB = libraryDb(); // full library + programs/example.json, never an install's own data
if (!existsSync(DB)) {
  console.log('  skip (no data/gym.db)');
} else {
  const db = new DatabaseSync(DB, { readOnly: true });
  const lib = db.prepare("SELECT id, name, primary_muscles p, secondary_muscles s FROM exercises WHERE category != 'measurement'").all();
  const hit = new Set();
  for (const e of lib) {
    const info = creditInfo(e.name, JSON.parse(e.p), JSON.parse(e.s));
    if (info.profile) hit.add(info.profile);
    for (const [m, v] of Object.entries(info.credits)) {
      if (!(v > 0 && v <= 1) || Math.abs(v * 20 - Math.round(v * 20)) > 1e-9) bad.push(`${e.name}:${m}=${v}`);
    }
    for (const k of info.basis) if (!PAPERS[k]) unknownPaper.push(`${e.name}:${k}`);
  }
  check('every credit is a 0.05 step in (0, 1]', bad, []);
  check('every cited paper exists in PAPERS', [...new Set(unknownPaper)], []);
  // A tape site is a reading, not a set: "Calf girth" used to match the calf-raise
  // profile and put two calf sets on the body map for every Measurements session.
  const tape = db.prepare("SELECT name, primary_muscles p, secondary_muscles s FROM exercises WHERE category = 'measurement'").all();
  check('no tape-measurement site credits a muscle',
    tape.filter((e) => Object.keys(creditInfo(e.name, JSON.parse(e.p), JSON.parse(e.s)).credits).length).map((e) => e.name), []);
  // Each profile states where it stands on Muscle Growth and on EMG; the
  // status must agree with the KIND of papers cited under it.
  const provBad = [];
  const kindOk = { growth: ['growth', 'both'], emg: ['emg', 'both'] };
  for (const e of lib) {
    const i = creditInfo(e.name, JSON.parse(e.p), JSON.parse(e.s));
    if (!i.profile) continue;
    for (const side of ['growth', 'emg']) {
      const { status, papers } = i[side];
      if (!['direct', 'analog', 'none'].includes(status)) provBad.push(`${i.profile}: ${side} status "${status}"`);
      if (status === 'none' && papers.length) provBad.push(`${i.profile}: ${side} is "none" but cites ${papers}`);
      if (status !== 'none' && !papers.length) provBad.push(`${i.profile}: ${side} is "${status}" with no paper`);
      for (const k of papers) if (PAPERS[k] && !kindOk[side].includes(PAPERS[k].kind)) provBad.push(`${i.profile}: ${k} is a ${PAPERS[k].kind} paper cited as ${side}`);
    }
    if (i.measured.length && i.growth.status !== 'direct') provBad.push(`${i.profile}: measured muscles without a growth study of the movement`);
    if (i.measured.some((m) => !(m in i.credits))) provBad.push(`${i.profile}: measured muscle with no credit`);
    const want = i.growth.status === 'direct' ? 'growth' : i.emg.status === 'direct' ? 'emg' : 'estimate';
    if (i.evidence !== want) provBad.push(`${i.profile}: headline ${i.evidence}, expected ${want}`);
    if (i.noGrowthData !== (i.growth.status === 'none') || i.noEmgData !== (i.emg.status === 'none')) provBad.push(`${i.profile}: noGrowthData/noEmgData out of step`);
    if (i.support.some((k) => i.growth.papers.includes(k) || i.emg.papers.includes(k))) provBad.push(`${i.profile}: a paper listed twice`);
  }
  check('growth / EMG status agrees with the papers cited', [...new Set(provBad)], []);
  check('every paper has a kind', Object.entries(PAPERS).filter(([, p]) => !['growth', 'emg', 'both', 'review', 'biomech'].includes(p.kind)).map(([k]) => k), []);
  // A rule no library exercise reaches is either dead or shadowed by an earlier
  // rule — both mean the numbers someone wrote are not the numbers in use.
  const ALLOWED_UNREACHED = new Set(); // add an id here only with a reason
  check('every profile is reached by some library exercise', PROFILE_IDS.filter((id) => !hit.has(id) && !ALLOWED_UNREACHED.has(id)), []);
  const programmed = db.prepare(`
    SELECT DISTINCT e.name, e.primary_muscles p, e.secondary_muscles s FROM template_exercises te
    JOIN exercises e ON e.id = te.exercise_id
    WHERE e.category NOT IN ('measurement', 'cardio') AND e.is_cardio = 0`).all();
  check('every programmed exercise has an evidence profile (not bare tags)',
    programmed.filter((e) => !creditInfo(e.name, JSON.parse(e.p), JSON.parse(e.s)).profile).map((e) => e.name), []);
  // since the Dec 2026 pass the whole library is profiled; only cardio (not counted as sets) may fall back to tags
  const lifts = db.prepare("SELECT name, primary_muscles p, secondary_muscles s FROM exercises WHERE category NOT IN ('measurement', 'cardio') AND is_cardio = 0").all();
  check('every lift in the library has a profile (not bare tags)',
    lifts.filter((e) => !creditInfo(e.name, JSON.parse(e.p), JSON.parse(e.s)).profile).map((e) => e.name), []);
  const tally = { both: 0, growth: 0, emg: 0, neither: 0 };
  for (const e of lifts) {
    const i = creditInfo(e.name, JSON.parse(e.p), JSON.parse(e.s));
    const g = i.growth.status === 'direct', m = i.emg.status === 'direct';
    tally[g && m ? 'both' : g ? 'growth' : m ? 'emg' : 'neither']++;
  }
  console.log(`  info ${lifts.length} lifts: ${tally.both} with growth AND EMG studies of the movement, ${tally.growth} growth only, ${tally.emg} EMG only, ${tally.neither} neither`);
}

console.log(fail ? `\n${fail} FAILED` : '\nall passed');
process.exit(fail ? 1 : 0);
