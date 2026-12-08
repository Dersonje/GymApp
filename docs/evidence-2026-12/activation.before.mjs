// Per-exercise muscle credit: how much ONE working set counts toward each
// muscle's weekly hypertrophy volume.
//
// Lives in web/src (like energy.mjs / delts.mjs) because BOTH sides need it:
// the server sums it into the body map and volume charts, the browser shows it
// as the library's activation bars and the swap panel's diffs. Plain ESM, one
// import, so node and Vite each load it as-is; types in activation.d.mts.
//
// WHAT A NUMBER MEANS: 1.00 = a full direct set for that muscle; 0.50 = the set
// counts as half a set. The 1.0 / 0.5 direct / indirect split is the fractional
// counting Pelland et al. (Sports Med 2025) found fit the dose-response data
// best, and it is still what an exercise with no profile below falls back to
// (primary tags 1.0, secondary tags 0.5, shoulders split by delt head).
//
// WHERE THE PROFILE NUMBERS COME FROM, in order of trust:
//   'growth'   — a longitudinal trial measured growth of that muscle from this
//                movement (MRI / ultrasound). E.g. Kubo 2019: full squats grew
//                quads, adductors and glute max, NOT the hamstrings, so a squat
//                credits hamstrings 0.10 rather than the tag-based 0.50.
//   'emg'      — normalized EMG (%MVIC) ratios between muscles, converted to a
//                set fraction. EMG amplitude is not growth (hip thrusts out-EMG
//                squats on the glutes, yet grow them about equally — Plotkin
//                2023), so these are capped well below 1 for assisting muscles.
//   'estimate' — biomechanics + analogy to a measured movement. No study.
// Values are in 0.05 steps. That is finer than most of the evidence: treat the
// second digit as a ranking between exercises, not as a measured quantity.
//
// Rules are ordered; first match on the exercise NAME wins. Specific names come
// before general ones ("Incline Bench Pull" is a row, not an incline press).

import { splitShoulderCredit } from './delts.mjs';

/**
 * `measured`: the muscles whose credit rests on a growth study of THIS movement
 * (the rest of a 'growth' profile is EMG or estimate). `noGrowthData`: searched
 * for growth studies of this movement (2026-12) and found none.
 * @type {Array<[RegExp, {id: string, credits: Record<string, number>, evidence: 'growth'|'emg'|'estimate', basis: string[], note?: string, measured?: string[], noGrowthData?: boolean}]>}
 */
const RULES = [
  // ---------------- shoulders: raises, rear delts, upright rows ----------------
  [/rear delt row/i, { id: 'rear-delt-row', evidence: 'estimate', basis: ['lehman2004'],
    credits: { 'rear delt': 1, 'middle back': 0.7, lats: 0.3, traps: 0.3, biceps: 0.3, forearms: 0.15 } }],
  [/rear delt|rear lateral|reverse fl(y|ies)|sled reverse flye/i, { id: 'rear-delt-raise', evidence: 'estimate', basis: ['campos2020'],
    note: 'Rear head has the largest shoulder-extension moment arm; the mid-back retracts the scapula through every rep.',
    credits: { 'rear delt': 1, 'middle back': 0.35, 'side delt': 0.2, traps: 0.15 } }],
  [/upright[\w\s-]*row/i, { id: 'upright-row', noGrowthData: true, evidence: 'emg', basis: ['mcallister2013'],
    credits: { 'side delt': 0.75, traps: 0.6, 'front delt': 0.4, biceps: 0.2, forearms: 0.1 } }],
  // Prone on a bench the arm rises in the scapular-to-horizontal-abduction
  // plane, which shifts work toward the rear head compared with standing.
  [/lying one-arm lateral raise/i, { id: 'lying-lateral-raise', evidence: 'estimate', basis: ['campos2020', 'larsen2025'],
    credits: { 'side delt': 1, 'rear delt': 0.35, 'front delt': 0.1, traps: 0.15 } }],
  [/side lateral|side laterals|lateral raise|one-arm side laterals|power partials|^dumbbell raise$|alternating deltoid raise/i,
    { id: 'lateral-raise', measured: ['side delt'], evidence: 'growth', basis: ['larsen2025', 'campos2020'],
      note: 'Larsen 2025 grew the lateral head 3.3–4.6% in 8 weeks from raises alone. Campos measured front 21% / side 30% / rear 24% MVIC, discounted here because EMG overstates the helpers.',
      credits: { 'side delt': 1, 'front delt': 0.25, 'rear delt': 0.25, traps: 0.15 } }],
  [/scaption/i, { id: 'scaption', evidence: 'estimate', basis: ['campos2020'],
    credits: { 'side delt': 0.85, 'front delt': 0.6, traps: 0.15 } }],
  [/front[\w\s-]*raise|front delt raise|front plate raise|raise over head|single dumbbell raise/i,
    { id: 'front-raise', evidence: 'estimate', basis: ['campos2020'],
      credits: { 'front delt': 1, 'side delt': 0.3, chest: 0.15, traps: 0.1 } }],
  [/external rotation|cuban press/i, { id: 'external-rotation', evidence: 'estimate', basis: [],
    credits: { 'rear delt': 0.6, 'middle back': 0.2 } }],
  [/middle back shrug|scapular pull/i, { id: 'scapular-retraction', evidence: 'estimate', basis: [],
    credits: { 'middle back': 0.8, traps: 0.4, lats: 0.2 } }],
  [/shrug/i, { id: 'shrug', evidence: 'estimate', basis: [],
    credits: { traps: 1, forearms: 0.25 } }],

  // ---------------- triceps (before presses: "Tate Press", "JM Press") ----------------
  // Arm hanging behind the torso: short triceps, least stretch of the family.
  [/tricep[\w\s-]*kickback|bent-over (one|two)-arm dumbbell triceps/i, { id: 'kickback', evidence: 'estimate', basis: ['maeo2023'],
    credits: { triceps: 0.8, 'rear delt': 0.1 } }],
  // Overhead: Maeo 2023 measured ~1.4x the triceps growth (long head +28.5% vs
  // +19.6%) for overhead over neutral-arm extensions.
  [/overhead[\w\s-]*triceps|seated triceps press|standing dumbbell triceps extension|towel triceps|one-arm (dumbbell )?triceps extension|sled overhead triceps/i,
    { id: 'overhead-triceps', measured: ['triceps'], evidence: 'growth', basis: ['maeo2023'],
      credits: { triceps: 1 } }],
  [/skull ?crusher|triceps? extension|lying triceps press|triceps press to chin|chain handle extension|tate press|jm press|body tricep press/i,
    { id: 'triceps-extension', measured: ['triceps'], evidence: 'growth', basis: ['maeo2023'],
      note: 'Arm in front of the body: still a direct triceps set, discounted slightly against overhead work (Maeo 2023).',
      credits: { triceps: 0.9 } }],

  // ---------------- horizontal pressing ----------------
  [/close[\s-]?grip[\w\s-]*(bench|press)|reverse triceps bench press|push-ups? - close|close-grip push|close triceps/i,
    { id: 'close-grip-press', evidence: 'estimate', basis: ['ogasawara2013'],
      credits: { triceps: 0.85, chest: 0.7, 'front delt': 0.45, 'side delt': 0.05 } }],
  [/dips? - triceps|bench dips|weighted bench dip/i, { id: 'triceps-dip', evidence: 'estimate', basis: [],
    credits: { triceps: 1, 'front delt': 0.35, chest: 0.3 } }],
  [/dips? - chest|parallel bar dip|ring dips/i, { id: 'chest-dip', evidence: 'estimate', basis: [],
    credits: { chest: 0.9, triceps: 0.8, 'front delt': 0.45 } }],
  [/(fly|flye|flyes)\b|iron cross|crucifix|svend press|chest squeeze/i,
    { id: 'fly', measured: ['chest'], evidence: 'growth', basis: ['pinto2025', 'campos2020'],
      note: 'Pec-deck flyes alone grew both the upper and lower pec ~17–21% in 12 weeks (Pinto 2025) — a full chest set. Front-delt credit is EMG: 19% MVIC on a dumbbell fly (Campos 2020).',
      credits: { chest: 1, 'front delt': 0.35, biceps: 0.05 } }],
  [/incline[\w\s-]*(bench press|dumbbell press|db bench|dumbbell bench|press - medium)|hammer grip incline/i,
    { id: 'incline-press', measured: ['chest'], evidence: 'growth', basis: ['chaves2020', 'rodriguezridao2020', 'campos2020'],
      note: 'Incline training grew the upper pec more than flat pressing (Chaves 2020) — a full chest set. The front-delt and triceps numbers are still EMG: the front delt works harder as the bench rises (Rodríguez-Ridao 2020).',
      credits: { chest: 1, 'front delt': 0.65, triceps: 0.5, 'side delt': 0.1 } }],
  [/decline[\w\s-]*(bench|press)/i, { id: 'decline-press', evidence: 'estimate', basis: ['campos2020'],
    credits: { chest: 1, triceps: 0.5, 'front delt': 0.3 } }],
  [/handstand push/i, { id: 'handstand-push-up', evidence: 'estimate', basis: ['campos2020'],
    credits: { 'front delt': 1, triceps: 0.6, 'side delt': 0.45, traps: 0.25, chest: 0.1 } }],
  [/push[\s-]?ups?|pushups|clock push|body-up/i, { id: 'push-up', evidence: 'estimate', basis: ['campos2020'],
    credits: { chest: 0.85, triceps: 0.6, 'front delt': 0.5, abdominals: 0.15 } }],
  [/bench press|floor press|board press|pin press|chain press|guillotine|neck press|dumbbell bench/i,
    { id: 'bench-press', measured: ['chest', 'triceps'], evidence: 'growth', basis: ['ogasawara2013', 'ogasawara2012', 'brandao2020', 'campos2020'],
      note: 'Triceps growth from bench alone is mixed: Ogasawara found it, Brandão 2020 found only the lateral head grew (the long head needed isolation work) — so 0.4, not 0.5. Delts on a bench are EMG: front 21% / side 5% / rear 4% MVIC (Campos 2020).',
      credits: { chest: 1, triceps: 0.4, 'front delt': 0.5, 'side delt': 0.05 } }],

  // ---------------- overhead pressing ----------------
  [/behind (the )?neck|bradford/i, { id: 'press-behind-neck', noGrowthData: true, evidence: 'emg', basis: ['coratella2022', 'campos2020'],
    note: 'Pressing from behind the head shifts work toward the lateral and rear heads (Coratella 2022).',
    credits: { 'front delt': 0.85, 'side delt': 0.65, triceps: 0.5, 'rear delt': 0.2, traps: 0.25 } }],
  [/arnold/i, { id: 'arnold-press', evidence: 'estimate', basis: ['campos2020'],
    credits: { 'front delt': 1, 'side delt': 0.55, triceps: 0.4, traps: 0.2 } }],
  [/military press|shoulder press|overhead press|dumbbell press|palms?-in[\w\s-]*press|palm-in[\w\s-]*press|see-saw press|anti-gravity press|log lift|circus bell|clean and press|squat jerk|jammer/i,
    { id: 'overhead-press', noGrowthData: true, evidence: 'emg', basis: ['campos2020', 'coratella2022'],
      note: 'Shoulder press: front 33% / side 28% / rear 11% MVIC (Campos 2020) — a real side-delt stimulus, about half a raise.',
      credits: { 'front delt': 1, 'side delt': 0.5, triceps: 0.5, traps: 0.25, 'rear delt': 0.1, abdominals: 0.1 } }],

  // ---------------- vertical pulling ----------------
  // Chin-ups out-activate pull-ups on biceps (Youdas 2010); pulldown-style work
  // grew the elbow flexors about as much as curls in untrained men (Gentil 2015),
  // so a vertical pull's biceps credit sits above a row's.
  [/chin|gironda/i, { id: 'chin-up', measured: ['biceps'], evidence: 'growth', basis: ['youdas2010', 'gentil2015'],
    credits: { lats: 1, biceps: 0.65, 'middle back': 0.4, forearms: 0.3, 'rear delt': 0.15, abdominals: 0.1 } }],
  [/pull[\s-]?ups?|pullup|pulldown|muscle up|rope climb/i, { id: 'pull-up', measured: ['biceps'], evidence: 'growth', basis: ['youdas2010', 'gentil2015'],
    note: 'Band assistance changes the load, not where it goes: a set taken near failure is credited the same.',
    credits: { lats: 1, biceps: 0.5, 'middle back': 0.45, forearms: 0.3, 'rear delt': 0.2, traps: 0.1, abdominals: 0.1 } }],
  [/pullover/i, { id: 'pullover', noGrowthData: true, evidence: 'emg', basis: ['marchetti2011'],
    note: 'Marchetti 2011 found more pec than lat EMG in the pullover.',
    credits: { chest: 0.55, lats: 0.5, triceps: 0.3, 'front delt': 0.1 } }],
  [/dead hang/i, { id: 'dead-hang', evidence: 'estimate', basis: [],
    note: 'A passive hang is a timed grip set; the lats are stretched, not contracting.',
    credits: { forearms: 0.6, lats: 0.1 } }],

  // ---------------- horizontal pulling ----------------
  // Mannarino 2021: a dumbbell row grew the elbow flexors 5.2% vs 11.1% for
  // curls — biceps ~0.45-0.5 of a direct set.
  // Chest on a bench: the lower back has nothing to hold.
  [/lying cambered[\w\s-]*row|incline bench pull|bench mid rows|dumbbell incline row/i, { id: 'supported-row', measured: ['biceps'], evidence: 'growth', basis: ['mannarino2021', 'lehman2004'],
    credits: { 'middle back': 1, lats: 0.8, biceps: 0.45, 'rear delt': 0.45, traps: 0.3, forearms: 0.2 } }],
  [/one-arm dumbbell row|one-arm long bar row/i, { id: 'one-arm-row', measured: ['biceps'], evidence: 'growth', basis: ['mannarino2021', 'lehman2004'],
    credits: { lats: 0.9, 'middle back': 0.9, biceps: 0.5, 'rear delt': 0.35, traps: 0.25, forearms: 0.2 } }],
  [/inverted row|suspended row|bodyweight mid row/i, { id: 'inverted-row', measured: ['biceps'], evidence: 'growth', basis: ['mannarino2021', 'lehman2004'],
    credits: { 'middle back': 1, lats: 0.7, biceps: 0.5, 'rear delt': 0.4, traps: 0.25, forearms: 0.2, abdominals: 0.1 } }],
  [/\brows?\b|bench pull|mid rows|t-bar/i, { id: 'bent-over-row', measured: ['biceps'], evidence: 'growth', basis: ['mannarino2021', 'lehman2004'],
    note: 'Lehman 2004: rows lead on mid-trap/rhomboid activity. Lower back works isometrically to hold the hinge.',
    credits: { 'middle back': 1, lats: 0.8, biceps: 0.45, 'rear delt': 0.45, traps: 0.3, 'lower back': 0.4, forearms: 0.25 } }],

  // ---------------- arms: curls, forearms ----------------
  [/wrist curl|finger curls|wrist roller|wrist rotations|plate pinch|hand squeeze|pronation|supination/i,
    { id: 'forearm-isolation', evidence: 'estimate', basis: [],
      credits: { forearms: 1 } }],
  [/hamstring curl|leg curl/i, { id: 'seated-leg-curl', measured: ['hamstrings'], evidence: 'growth', basis: ['maeo2021'],
    note: 'Seated curls grew the hamstrings more than prone (14% vs 9%, Maeo 2021).',
    credits: { hamstrings: 1, calves: 0.1 } }],
  [/reverse[\w\s-]*curl|zottman|reverse plate curls/i, { id: 'reverse-curl', noGrowthData: true, evidence: 'emg', basis: ['kleiber2015'],
    note: 'A pronated grip moves work onto the brachioradialis; biceps brachii activity drops.',
    credits: { biceps: 0.7, forearms: 0.6 } }],
  [/hammer[\w\s-]*curl/i, { id: 'hammer-curl', noGrowthData: true, evidence: 'emg', basis: ['kleiber2015'],
    note: 'Elbow flexion is still the job (brachialis + brachioradialis are counted under biceps here), with more forearm than a supinated curl.',
    credits: { biceps: 0.9, forearms: 0.45 } }],
  [/curl/i, { id: 'curl', measured: ['biceps'], evidence: 'growth', basis: ['mannarino2021', 'pedrosa2023'],
    credits: { biceps: 1, forearms: 0.2 } }],

  // ---------------- calves ----------------
  // Kinoshita 2023: standing raises grew the triceps surae 5.6% vs 2.1% seated.
  [/seated[\w\s-]*calf|calf[\w\s-]*seated/i, { id: 'seated-calf', measured: ['calves'], evidence: 'growth', basis: ['kinoshita2023'],
    credits: { calves: 0.4 } }],
  // not the tape site "Calf girth": a measurement is not a set for the calves
  [/calf(?!\s+girth)/i, { id: 'standing-calf', measured: ['calves'], evidence: 'growth', basis: ['kinoshita2023', 'kassiano2024'],
    credits: { calves: 1 } }],

  // ---------------- hinges and hip ----------------
  [/romanian|stiff[\s-]?leg(ged)? (barbell |dumbbell )?deadlift/i, { id: 'romanian-deadlift', measured: ['hamstrings'], evidence: 'growth', basis: ['bourne2017', 'mcallister2014'],
    note: 'Hip-extension training grows the long hamstrings (Bourne 2017). Adductor magnus is a hip extensor too.',
    credits: { hamstrings: 0.85, glutes: 0.55, adductors: 0.45, 'lower back': 0.45, forearms: 0.25, traps: 0.15 } }],
  [/good morning/i, { id: 'good-morning', noGrowthData: true, evidence: 'emg', basis: ['mcallister2014'],
    credits: { hamstrings: 0.7, 'lower back': 0.6, glutes: 0.45, adductors: 0.35 } }],
  [/sumo deadlift/i, { id: 'sumo-deadlift', noGrowthData: true, evidence: 'emg', basis: ['escamilla2002'],
    credits: { glutes: 0.65, adductors: 0.6, quadriceps: 0.5, hamstrings: 0.45, 'lower back': 0.6, traps: 0.35, forearms: 0.35, lats: 0.2 } }],
  [/trap bar deadlift/i, { id: 'trap-bar-deadlift', evidence: 'estimate', basis: ['escamilla2002'],
    credits: { quadriceps: 0.6, glutes: 0.6, hamstrings: 0.4, adductors: 0.45, 'lower back': 0.55, traps: 0.4, forearms: 0.35 } }],
  [/rack pull/i, { id: 'rack-pull', evidence: 'estimate', basis: [],
    credits: { 'lower back': 0.7, traps: 0.55, glutes: 0.5, hamstrings: 0.35, forearms: 0.4, lats: 0.25, 'middle back': 0.25 } }],
  [/deadlift/i, { id: 'deadlift', noGrowthData: true, evidence: 'emg', basis: ['mcallister2014', 'escamilla2002'],
    note: 'Erectors work isometrically under the heaviest load in the program; hamstrings and glutes share hip extension with the adductor magnus.',
    credits: { 'lower back': 0.7, glutes: 0.6, hamstrings: 0.5, adductors: 0.5, quadriceps: 0.35, traps: 0.35, forearms: 0.35, lats: 0.2, 'middle back': 0.2 } }],
  [/hip thrust|glute bridge|butt lift|bridge\)/i, { id: 'hip-thrust', measured: ['glutes', 'quadriceps', 'adductors'], evidence: 'growth', basis: ['plotkin2023', 'contreras2015'],
    note: 'Plotkin 2023: hip thrusts grew the glutes as much as squats, but the thighs far less.',
    credits: { glutes: 1, hamstrings: 0.2, adductors: 0.25, quadriceps: 0.15 } }],
  [/glute[\s-]?ham|nordic|hamstring slides|prone manual hamstring/i, { id: 'knee-flexion-bw', measured: ['hamstrings'], evidence: 'growth', basis: ['bourne2017'],
    credits: { hamstrings: 1, calves: 0.1, glutes: 0.15 } }],
  [/hyperextension|back extension/i, { id: 'back-extension', measured: ['hamstrings'], evidence: 'growth', basis: ['bourne2017'],
    credits: { 'lower back': 0.8, hamstrings: 0.55, glutes: 0.5, adductors: 0.2 } }],
  [/glute kickback/i, { id: 'glute-kickback', evidence: 'estimate', basis: [],
    credits: { glutes: 0.9, hamstrings: 0.3 } }],
  [/hip abduction|clam/i, { id: 'hip-abduction', evidence: 'estimate', basis: [],
    note: 'The library’s “abductors” are glute med / min and TFL; “glutes” means glute max.',
    credits: { abductors: 1, glutes: 0.3 } }],
  [/hip adduction|copenhagen/i, { id: 'hip-adduction', evidence: 'estimate', basis: [],
    credits: { adductors: 1, abdominals: 0.3 } }],

  // ---------------- knee-dominant ----------------
  // Lateral/Cossack: the working leg's quads and glutes move the load; the
  // adductors of the straight leg are loaded long, and adductor magnus extends
  // the hip of the bent one. No study isolates these — estimate.
  // Kneeling: the knees never bend through range, so it is a hip-extension set.
  [/kneeling squat/i, { id: 'kneeling-squat', evidence: 'estimate', basis: [],
    credits: { glutes: 0.9, adductors: 0.4, hamstrings: 0.2, 'lower back': 0.3 } }],
  [/lateral lunge|side split squat|cossack/i, { id: 'lateral-lunge', evidence: 'estimate', basis: ['kubo2019'],
    credits: { quadriceps: 0.8, adductors: 0.75, glutes: 0.6, hamstrings: 0.1 } }],
  [/sissy squat/i, { id: 'sissy-squat', evidence: 'estimate', basis: [],
    credits: { quadriceps: 1 } }],
  [/lunge|split squat|step[\s-]?ups?|step-up/i, { id: 'lunge', evidence: 'estimate', basis: ['kubo2019'],
    note: 'Per leg, a split stance is a squat with more hip flexion on the front side. No growth study separates the muscles.',
    credits: { quadriceps: 1, glutes: 0.7, adductors: 0.45, hamstrings: 0.15, calves: 0.05 } }],
  [/plie|wide stance[\w\s-]*squat/i, { id: 'wide-squat', evidence: 'estimate', basis: ['kubo2019'],
    credits: { quadriceps: 0.9, adductors: 0.9, glutes: 0.85, hamstrings: 0.1, 'lower back': 0.3 } }],
  [/front[\w\s-]*squat|zercher|goblet/i, { id: 'front-squat', evidence: 'estimate', basis: ['kubo2019'],
    credits: { quadriceps: 1, glutes: 0.7, adductors: 0.65, abdominals: 0.2, 'lower back': 0.25, hamstrings: 0.1 } }],
  // Kubo 2019 (MRI, 10 wk): full squats grew knee extensors, adductors (+6.2%)
  // and glute max (+6.7%) — the glutes and adductors as much as the quads — and
  // did NOT grow the hamstrings. Plotkin 2023 confirms the glute side.
  [/squat/i, { id: 'squat', measured: ['quadriceps', 'glutes', 'adductors', 'hamstrings'], evidence: 'growth', basis: ['kubo2019', 'plotkin2023'],
    note: 'Kubo 2019: full squats grew quads, adductors and glute max — but not the hamstrings.',
    credits: { quadriceps: 1, glutes: 0.85, adductors: 0.8, 'lower back': 0.3, hamstrings: 0.1, abdominals: 0.1 } }],

  // ---------------- core ----------------
  [/roll ?out|ab roller|fallout/i, { id: 'rollout', evidence: 'estimate', basis: ['escamilla2006'],
    credits: { abdominals: 0.9, lats: 0.2, triceps: 0.1 } }],
  [/hanging leg raise|hanging pike|knee\/hip raise|leg raise|leg lift|leg pull-in|leg tucks|reverse crunch|flutter|bent-knee hip raise|toes to bar/i,
    { id: 'leg-raise', noGrowthData: true, evidence: 'emg', basis: ['escamilla2006'],
      credits: { abdominals: 0.8, forearms: 0.15 } }],
  [/crunch|jackknife|elbow to knee|otis|frog sit|tuck crunch/i, { id: 'crunch', noGrowthData: true, evidence: 'emg', basis: ['escamilla2006'],
    credits: { abdominals: 1 } }],
  [/sit-?ups?/i, { id: 'sit-up', noGrowthData: true, evidence: 'emg', basis: ['escamilla2006'],
    note: 'Past the crunch range the hip flexors take over (Escamilla 2006); the abs get most but not all of the set.',
    credits: { abdominals: 0.85 } }],
  [/side bend|russian twist|seated barbell twist|plate twist|wipers|heel touch/i, { id: 'oblique', evidence: 'estimate', basis: [],
    credits: { abdominals: 0.7 } }],
  [/plank|side bridge|dead bug|cocoons/i, { id: 'plank', evidence: 'estimate', basis: [],
    credits: { abdominals: 0.45 } }],

  // ---------------- neck, carries ----------------
  [/neck (exercise|resistance)|head harness/i, { id: 'neck', evidence: 'estimate', basis: [],
    credits: { neck: 1 } }],
  [/farmer|yoke walk|rickshaw carry/i, { id: 'loaded-carry', evidence: 'estimate', basis: [],
    note: 'A timed carry is a grip-and-trap set; the trunk and legs brace rather than move a load through range.',
    credits: { forearms: 0.8, traps: 0.6, abdominals: 0.3, 'lower back': 0.25, glutes: 0.1, quadriceps: 0.1, calves: 0.1 } }],
];

const round05 = (x) => Math.round(x * 20) / 20;

/** The evidence-backed profile for an exercise, or null if none applies. */
export function activationProfile(name) {
  for (const [re, p] of RULES) if (re.test(name)) return p;
  return null;
}

/**
 * Muscle -> set credit for one exercise, plus where the numbers came from.
 * A profile wins; otherwise the library tags are used (1.0 / 0.5, shoulders
 * split by delt head) and the result says so.
 */
export function creditInfo(name, primary, secondary) {
  const p = activationProfile(name);
  if (p) {
    const credits = {};
    for (const [m, c] of Object.entries(p.credits)) if (c > 0) credits[m] = round05(c);
    return { credits, evidence: p.evidence, basis: p.basis, note: p.note ?? null, profile: p.id,
      measured: (p.measured ?? []).filter((m) => m in credits), noGrowthData: !!p.noGrowthData };
  }
  const credits = {};
  const add = (m, c) => {
    if (m === 'shoulders') {
      const split = splitShoulderCredit(name, c);
      if (split) {
        for (const [h, v] of Object.entries(split)) credits[h] = Math.max(credits[h] ?? 0, v);
        return;
      }
    }
    credits[m] = Math.max(credits[m] ?? 0, c);
  };
  for (const m of primary) add(m, 1);
  for (const m of secondary) add(m, 0.5);
  return { credits, evidence: 'tags', basis: ['pelland2025'], note: null, profile: null, measured: [], noGrowthData: false };
}

/** Just the muscle -> credit map. */
export function muscleCredits(name, primary, secondary) {
  return creditInfo(name, primary, secondary).credits;
}

/** A credit at or above this is direct work for that muscle (a raise for the side delt, not a press). */
export const DIRECT_CREDIT = 0.75;

/** Every profile id, in rule order — lets the tests prove no rule is shadowed. */
export const PROFILE_IDS = RULES.map(([, p]) => p.id);
