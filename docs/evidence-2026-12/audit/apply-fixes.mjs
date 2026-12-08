// Applies the accepted findings of the 2026-12-07 card / profile / citation audit.
// Text edits on activation.mjs, muscleData.ts, repRanges.mjs. Idempotent-ish: run once.
import fs from 'node:fs';
const W = new URL('../../../web/src/', import.meta.url).pathname;
let A = fs.readFileSync(W + 'activation.mjs', 'utf8');
let M = fs.readFileSync(W + 'muscleData.ts', 'utf8');
let R = fs.readFileSync(W + 'repRanges.mjs', 'utf8');
const q = (s) => "'" + s.replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'";
const log = [];
function edit(id, fn) {
  const i = A.indexOf(`id: '${id}'`); if (i < 0) throw new Error('no profile ' + id);
  const e = A.indexOf('}]', i) + 2; const before = A.slice(i, e); const after = fn(before);
  if (before === after) throw new Error('no-op on ' + id);
  A = A.slice(0, i) + after + A.slice(e);
}
const listRe = (f) => new RegExp(`${f}: \\{ status: '(\\w+)', papers: \\[([^\\]]*)\\]`);
const parse = (s) => s.split(',').map((x) => x.trim().replace(/'/g, '')).filter(Boolean);
const fmt = (a) => a.map((x) => `'${x}'`).join(', ');
function papers(id, f, fn, status) {
  edit(id, (b) => b.replace(listRe(f), (_, st, l) => `${f}: { status: '${status ?? st}', papers: [${fmt(fn(parse(l)))}]`));
  log.push(`${id}.${f}${status ? ' -> ' + status : ''}`);
}
const drop = (...ks) => (l) => l.filter((k) => !ks.includes(k));
function basis(id, fn) {
  edit(id, (b) => {
    const m = b.match(/basis: \[([^\]]*)\],?\n\s*/);
    const cur = m ? parse(m[1]) : [], nxt = fn(cur);
    if (m) return nxt.length ? b.replace(m[0], m[0].replace(/\[[^\]]*\]/, `[${fmt(nxt)}]`)) : b.replace(m[0], '');
    return b.replace(/(emg: \{[^}]*\},?)(\s*)/, (_, e, ws) => `${e}${ws}basis: [${fmt(nxt)}],${ws}`);
  });
}
function credit(id, mus, v) {
  edit(id, (b) => b.replace(new RegExp(`(${mus.includes(' ') ? `'${mus}'` : mus}: )[0-9.]+`), `$1${v}`));
  log.push(`${id} ${mus}=${v}`);
}
function note(id, text) {
  edit(id, (b) => /note: '/.test(b)
    ? b.replace(/note: '((?:[^'\\]|\\.)*)'/, () => `note: ${q(text)}`)
    : b.replace(/\s*\}\s*\}\]$/, (t) => ` },\n    note: ${q(text)} }]`));
}

// ---------- citation audit: off-movement papers out of direct lines ----------
for (const id of ['vertical-jump', 'hop', 'single-leg-hop']) papers(id, 'growth', drop('kubo2007'));
basis('hop', (b) => [...b, 'kubo2007']);
papers('vertical-jump', 'growth', drop('monti2020', 'earp2015', 'blazevich2003'));
papers('lunge', 'growth', drop('kubo2019'));
papers('squat', 'growth', drop('kinoshita2026'));
papers('seated-leg-curl', 'growth', drop('kassiano2025'));
papers('grip-hold', 'growth', drop('farthing2005'));
papers('plank', 'emg', drop('escamilla2010'));
papers('scapular-retraction', 'emg', drop('park2013'));
papers('wrist-flexion-curl', 'growth', drop('matsuse2011'));
papers('deadlift', 'emg', drop('mcallister2014'));
papers('incline-press', 'emg', drop('campos2020'));
papers('press-behind-neck', 'emg', drop('campos2020'));
papers('close-grip-press', 'emg', drop('cogley2005', 'intziegianni2026'));
papers('overhead-triceps', 'emg', drop('davidson2010'));
papers('muscle-up', 'emg', drop('dinunzio2019'));
papers('v-up', 'emg', drop('escamilla2006b', 'kim2016'));
papers('leg-extension', 'emg', drop('cerny1995'));
papers('seated-calf', 'emg', drop('hebertlosier2012'));
papers('crunch', 'emg', drop('workman2008'));
papers('superman', 'emg', drop('calatayud2019'));
papers('hammer-curl', 'emg', drop('chen2026'));
papers('reverse-curl', 'emg', drop('chen2026'));
papers('lying-lateral-raise', 'emg', (l) => l, 'analog'); // prone horizontal abduction, not a side-lying raise
basis('straight-arm-pulldown', drop('difonza2026'));
for (const id of ['lunge', 'hip-adduction']) basis(id, drop('collings2026'));
basis('olympic-pull', drop('ramirezcampillo2022'));
// ---------- profile audit ----------
credit('suspended-push-up', 'abdominals', 0.7);
credit('vertical-jump', 'calves', 0.15);
credit('hop', 'calves', 0.15);
credit('close-grip-press', 'triceps', 0.5);
credit('chest-dip', 'triceps', 0.6);
papers('flexed-arm-hang', 'emg', drop('koukoubis1995'));
basis('flexed-arm-hang', (b) => [...b, 'koukoubis1995']);
papers('curl-to-press', 'growth', () => ['mannarino2021', 'pedrosa2023', 'kobayashi2026']);
const N = {
  'dead-hang': 'A timed grip hold: the finger flexors run near two-thirds of maximum (Koukoubis 1995). No trial has measured forearm growth from hanging itself, so a hang counts 0.6 of a set.',
  rollout: 'A wheeled roll-out programme thickened the rectus abdominis in athletes where plank work did not (Takai 2017), and roll-outs top abdominal EMG rankings. Lats and triceps hold the arms overhead.',
  oblique: 'Side bends load the obliques through lateral flexion. No study has tested them; the nearest analog is side-plank EMG, where the obliques work hard (Kinney 2020). Counted below a crunch for the whole abdominal wall.',
  plank: 'Planks are a weak growth stimulus: six months of plank work grew the abdominals no more than soccer alone (Hoshikawa 2013), and bodyweight core work grew the internal oblique but not the rectus abdominis (Takai 2017). Useful for bracing; counts about a third of an ab set.',
  'leg-press': 'A 12-week MRI trial found the leg press grew the vasti about as much as knee extensions, plus the glute max (+15%) and adductor magnus, but barely the rectus femoris (Kinoshita 2026). Pair it with leg extensions.',
  'push-up': 'Push-ups taken close to failure grew the chest and triceps just like a load-matched light bench press (Kikuchi 2017). Hands-elevated versions are lighter, so take them nearer failure.',
  'overhead-press': 'EMG only: the front delt does most of the work, the side delt about half. Standing dumbbell pressing gave the highest delt activity; seated cut it (Saeterbakken 2013).',
  'back-extension': 'Bourne 2017: 10 weeks of 45° back extensions grew the biceps femoris long head more than Nordics did. The glutes do much of the work; the lower back holds the spine.',
  'back-lever': 'No study has measured the back lever. A straight-arm hold with the shoulders stretched behind you; by analogy it strains the biceps, chest and front delts most. Credits are estimates, kept low because it is a static skill.',
  'med-ball-throw': 'Explosive throws recruit the front delt, chest and upper trap (Cordasco 1996) but sets are short and light, so each counts as a fraction of a set.',
  'hip-adduction': 'The Copenhagen adduction is among the highest-intensity adductor exercises tested (Serner 2014) and grew adductor thickness ~18% in 8 weeks. The abs and glutes work, but only lightly.',
  'reverse-curl': 'Palms-up gave 19% more biceps activity than palms-down (Coratella 2023), so a reverse curl moves a lighter load with the brachioradialis carrying a bigger share; its own activity is not higher. The wrist extensors also hold the wrist straight.',
  'press-behind-neck': 'EMG only: pressing from behind the head shifts work from the front delt and chest toward the rear delt, upper traps and triceps (Coratella 2022; Padovan 2026).',
  'seated-calf': 'Knee bent at 90 degrees, the gastrocnemius is much less active (EMG −35%) and barely grows; this is a soleus exercise and counts as under half a calf set.',
  'flexed-arm-hang': 'A held top position of a chin-up. A static hold in the shortened position is a weaker stimulus than moving reps, so it counts below a chin-up.',
  'scapular-protraction': 'Lifting the shoulder blades off the bench with straight arms trains the serratus anterior, which the app does not track, so it counts for little volume.',
  lunge: 'Lunges grew the quads (including rectus femoris) as much as a leg press. Per leg, split squats load the hip extensors more than back squats.',
  'side-bridge': 'Side planks hit the obliques hard (Kinney 2020: internal oblique 107% MVC) with little hip-flexor work, but the rectus abdominis did not grow from plank programmes.',
  neck: 'Direct neck work is required: 12 weeks of head extensions grew the neck extensors about 24% (MRI), while the whole-body programme of squats, deadlifts and rows grew the neck not at all (Conley 1997).',
  'straight-arm-pulldown': 'No study has measured growth from it. EMG of the related pullover shows chest and lats share the work; a straight-arm pulldown is assumed to lean toward the lats. That split is an estimate.',
  planche: 'Straight-arm leaning holds load the front delts and chest, then the abs, triceps and biceps. The ring-gymnast EMG study (Rosaci 2025) reports no amplitudes, so the credits are estimates. No hypertrophy study exists, so a set counts less than a push-up. Frog stand and lean are easier versions.',
  hop: 'Quick, low hops are mostly ankle work with a light quad stimulus. Plyometric training did not grow the calves (Fouré 2011, 2012), so they count little. Hurdle hops do not count as a hamstring set.',
  'vertical-jump': 'Jumps build the quads, but a set of 5–10 jumps is far less work than a set of squats, so it counts about half a quad set. Plyometric trials did not grow the calves, so they count little.',
  'front-hold-carry': 'A front-hold carry. Carries load the trunk hard (McGill 2009), but no study has measured growth, so the limb credits are estimates and kept low.',
  'arnold-press': 'No study has measured the Arnold press. Credits are estimated from overhead-press EMG.',
  'rack-pull': 'No study has measured the rack pull. Credits are estimated from the deadlift: the short range drops the quads and leans on the upper back and grip.',
  scaption: 'No study has measured scaption directly. Credits are estimated from lateral- and front-raise EMG: raising in the scapular plane splits the work between the side and front delts.',
  'kneeling-squat': 'No study has measured the kneeling squat. Credits are estimated from the hip thrust and squat: with the knees down it is almost all hip extension.',
  'handstand-push-up': 'No study has measured the handstand push-up. Credits are estimated from overhead-press EMG.',
  'rear-delt-row': 'No growth study. The EMG comes from ordinary rows (Padovan 2026, Lehman 2004); the shift toward the rear delt with a wide, high elbow path is an estimate.',
};
for (const [id, t] of Object.entries(N)) { note(id, t); }
log.push(`${Object.keys(N).length} notes`);

// ---------- card audit: routing ----------
const REGEX_DROP = [['Flutter Kicks|', ''], ['Flat Bench Lying Leg Raise|Leg Lift|', 'Flat Bench Lying Leg Raise|'], ['|Smith Machine Hip Raise', ''], ['Crab Toe Touch|', ''], ['|Barbell Snatch Balance', '']];
for (const [a, b] of REGEX_DROP) { if (!A.includes(a)) throw new Error('missing ' + a); A = A.replace(a, b); }
const ROUTES = `  // ---- audit 2026-12-07: exact-name corrections (card text describes a different movement) ----
  [/^Flutter Kicks$/i, 'superman'],
  [/^Leg Lift$/i, 'glute-kickback'],
  [/^Smith Machine Hip Raise$/i, 'lying-leg-raise'],
  [/^Bent Over Low-Pulley Side Lateral$/i, 'rear-delt-raise'],
  [/^(?:Cable Russian Twists|Cable Stability Ball Russian Twist|Medicine Ball Russian Twist)$/i, 'trunk-rotation'],
  [/^Crab Toe Touch$/i, 'moving-plank'],
  [/^Barbell Snatch Balance$/i, 'squat'],
`;
const anchor = '  // ---------------- library expansion (2026-12-07): routed by exact name ----------------\n';
A = A.replace(anchor, anchor + ROUTES);

// ---------- muscleData.ts findings ----------
function paper(key, fn) {
  const i = M.indexOf(`\n  ${key}: {`); if (i < 0) throw new Error('no paper ' + key);
  const e = M.indexOf('\n  },', i); const b = M.slice(i, e); const a = fn(b);
  if (a === b) throw new Error('no-op paper ' + key); M = M.slice(0, i) + a + M.slice(e);
}
const finding = (key, t) => paper(key, (b) => b.replace(/finding: '((?:[^'\\]|\\.)*)'/, () => `finding: ${q(t)}`));
const F = {
  kubo2007: 'Within-subject, 12 weeks: one leg did hopping and drop jumps (40% 1RM), the other heavy calf raises (80% 1RM). Plyometrics raised jump heights and joint stiffness, weights raised tendon stiffness. No muscle size was measured.',
  acsm2026: 'Overview of 137 systematic reviews (>30,000 people): hypertrophy was enhanced by higher volumes (≥10 sets per muscle per week) and by eccentric overload; few other prescription variables mattered.',
  escamilla2002: 'Sumo deadlifts used more vastus medialis/lateralis and tibialis anterior; conventional deadlifts used more medial gastrocnemius (13 football players, 12RM).',
  li2025: '8 weeks of lat pull-down-only training did not change flexed arm circumference (full text: training-alone group 27.59 to 27.29 cm; no main effect of time). Girth only, but a null result for elbow-flexor size from a vertical pull.',
  kassiano2024: '12 calf sets a week gave about 1.7× the calf thickness gain of 6 (+12.0% vs +6.9%); 9 sets did not differ significantly from either. Untrained women, 6 weeks.',
  andersen2014b: '10 weeks of specific strength training in women with trapezius myalgia raised force more than general fitness training or no training, with muscle-fibre hypertrophy and more capillaries.',
  takai2017: 'Collegiate soccer players trained twice a week for 10 weeks. A wheeled-platform programme (8–14 exercises) grew both rectus abdominis and internal oblique thickness; four bodyweight core exercises done to failure grew the internal oblique but not the rectus abdominis.',
  rabello2024: 'Review of resistance-exercise EMG: lateral raises ranked high for the middle deltoid; for the posterior deltoid, pull-ups and inverted rows ranked highest. It gives no direct support for rear-delt raises.',
  mckenzie2022: 'Bench dips mainly target the triceps (peak 0.83, 1.04 and 1.05 mV for bench, bar and ring dips). Bar dips gave higher peak activations than bench dips, and ring dips were similar to bar dips.',
  phillips2025: 'In drop jumps, isometric MVIC underestimated peak EMG by 71–140% (rectus femoris, vastus medialis, gastrocnemii, tibialis anterior, gluteus maximus), so %MVIC values from jumps can exceed 100%.',
  gu2025: 'Vertical hops had the greatest knee flexion angle; backward hops had the greatest knee moment.',
  kleiber2015: 'Brachioradialis contribution differed significantly with a pronated grip versus supinated or neutral; biceps activity did not change with hand position.',
  saeterbakken2021: 'Wide grip lowered triceps activity vs medium and narrow; medium gave more anterior deltoid than narrow; biceps rose with grip width; other muscles were similar.',
  garciacarrillo2023: 'Upper-body plyometrics had a moderate effect on upper-limb muscle volume (ES 0.64); overall GRADE certainty for physical-fitness outcomes was low or very low.',
  mcallister2014: 'Compared the leg curl, good morning, glute-ham raise and Romanian deadlift (85% 1RM, 12 men); hamstring activity was highest in the RDL and glute-ham raise.',
  wilson2019: 'Untrained men trained 6 weeks, twice a week, with a squat, deadlift or hip thrust as their only lower-body exercise: rectus femoris thickness and pennation angle rose overall.',
  bourne2017: 'MRI, 10 weeks: hip-extension training grew the biceps femoris long head more than Nordics did; both exercises grew the semitendinosus similarly.',
  krauseneto2025: 'Meta-analysis of 12 studies: resistance training has a moderate effect on glute max hypertrophy (SMD 0.71). Many exercises can grow it (hip thrust, squats, leg press, kneeling hip extension); the hip thrust is favoured when the glutes are the priority.',
  heaselgrave2019: 'Trained men did 9, 18 or 27 weekly biceps sets for 6 weeks: all groups grew (4.3%, 9.5%, 5.4%) with no significant group differences, so 9 sets sufficed, though effect sizes favoured 18–27.',
  plotkin2023: '9-week volume-matched trial in untrained people: glute growth was similar for hip thrusts and squats; quadriceps and adductors grew more with squats.',
  wong2025: 'Re-analysis of the 179-person handgrip trial: the blood-flow-restriction group had a significant muscle-thickness change (P=0.018), and thickness change did not mediate strength gains.',
  paoli2016: 'Healthy young novices trained 8 weeks on a normal or high-protein diet: whole-muscle latissimus dorsi CSA rose on MRI. The abstract does not name the exercises.',
  fischer2025: 'Prone barbell row range of motion had a medium, inconsistent effect: lat excitation was higher in the upper-half range and mid-trapezius peak was lower; rear delt and biceps did not differ.',
  escamilla2006: 'Across abdominal exercises, the bent-knee sit-up was among those with the highest rectus femoris activity.',
  schoenfeld2017: 'Meta-analysis of 15 studies: each extra weekly set was associated with ~0.37% more muscle growth (P=0.002); the <5, 5–9 and 10+ set categories showed only a trend.',
  pedrosa2023: 'In young women, preacher curls in the initial (lengthened, 0–68°) range grew biceps CSA more than the final range at the distal site (70% of humerus length); the 50% site and summed CSA did not differ significantly.',
  coratella2023: 'Ten bodybuilders curled at 8-RM with supinated, pronated and neutral grips. In the lifting phase the supinated grip gave the highest biceps excitation (+19% vs pronated, +12% vs neutral).',
  coratella2020: 'The frontal raise mainly activated the anterior deltoid and pectoralis major; the neutral lateral raise gave more medial deltoid than external-rotation, flexed-elbow and frontal variants.',
  andersen2026: 'Advanced climbers trained the finger flexors twice weekly for 5 weeks (high load, or low-load blood-flow restriction); forearm circumference rose 0.6 cm and 0.8 cm. Pilot, girth only.',
  mannarino2021: 'Elbow flexors grew 11.1% from one-arm dumbbell curls vs 5.2% from one-arm dumbbell rows over 8 weeks (10 untrained men, within-subject).',
  contreras2015: 'Hip thrusts produced roughly double the glute EMG of back squats at 10RM in trained women (e.g. upper glute max 69.5% vs 29.4%).',
  kotarsky2018: 'Over 4 weeks neither push-up nor bench press training significantly changed muscle thickness, though 1RM and push-up progression rose.',
  ferreruris2023: 'Maximal dead-hangs in 25 climbers: the sloper grip drew more FDS and FCR activity (and took the most load) than the crimp or slope grips.',
};
for (const [k, t] of Object.entries(F)) finding(k, t);
paper('kubo2007', (b) => b.replace("kind: 'growth'", "kind: 'biomech'"));
log.push(`${Object.keys(F).length} findings`);

// ---------- repRanges.mjs ----------
function cls(name, fn) {
  const i = R.indexOf(`"${name}": {`); const e = R.indexOf('\n  }', i);
  const b = R.slice(i, e); const a = fn(b); if (a === b) throw new Error('no-op class ' + name);
  R = R.slice(0, i) + a + R.slice(e);
}
const setPapers = (name, fn) => cls(name, (b) => b.replace(/"papers": \[([^\]]*)\]/s, (_, l) => {
  const cur = l.split(',').map((x) => x.trim().replace(/"/g, '')).filter(Boolean);
  return `"papers": ${JSON.stringify([...new Set(fn(cur))])}`;
}));
const setRat = (name, from, to) => cls(name, (b) => { if (!b.includes(from)) throw new Error(name + ' rationale'); return b.replace(from, to); });
setPapers('lift_press_compound', (l) => l.map((k) => (k === 'zourdos2016' ? 'halperin2022' : k)));
setRat('lift_press_compound', 'RIR is judged well at lower reps', 'reps-in-reserve estimates are more accurate with heavier loads (Halperin 2022)');
setPapers('lift_hinge_accessory', drop('schoenfeld2016', 'helms2016'));
setPapers('lift_pull_compound', drop('helms2016'));
setPapers('lift_unilateral_lower', drop('schoenfeld2016'));
setPapers('iso_chest_back', drop('schoenfeld2016'));
setPapers('lift_heavy_lower', (l) => [...l, 'grgic2022']);
setPapers('timed_hold', drop('lopez2021'));
setRat('iso_shoulder_small', 'Evidence says light loads near failure build muscle as well as heavy ones.', 'Loads from about 40% 1RM up, taken near failure, built muscle about as well as heavy ones (20% lagged).');
setRat('machine_compound', 'the evidence supports hypertrophy across the entire load range', 'loads from about 40% 1RM up give similar growth near failure');
// class moves (majority-vote mistakes)
const MOVES = {
  iso_lower: ['Band_Hip_Adductions', 'Cable_Hip_Adduction', 'OED_machine-hip-adduction', 'OED_side-lying-hip-adduction', 'Thigh_Adductor'],
  lift_unilateral_lower: ['OED_dumbbell-pistol-squat', 'Kettlebell_Pistol_Squat'],
  bodyweight_compound: ['OED_suspension-pistol-squat', 'OED_stability-ball-wall-squat', 'OED_bosu-ball-squat'],
};
const mStart = R.indexOf('const MEMBERS_2026_12');
let mem = R.slice(mStart);
for (const [to, ids] of Object.entries(MOVES)) for (const id of ids) {
  const re = new RegExp(`\\n\\s*"${id}",?(?=\\n)`);
  if (!re.test(mem)) throw new Error('member ' + id);
  mem = mem.replace(re, '');
  mem = mem.replace(new RegExp(`("${to}": \\[)`), `$1\n    "${id}",`);
}
mem = mem.replace(/,(\n\s*\])/g, '$1'); // trailing commas left by removing a last element
R = R.slice(0, mStart) + mem;
log.push('rep moves ' + Object.values(MOVES).flat().length);

fs.writeFileSync(W + 'activation.mjs', A);
fs.writeFileSync(W + 'muscleData.ts', M);
fs.writeFileSync(W + 'repRanges.mjs', R);
console.log(log.join('\n'));
