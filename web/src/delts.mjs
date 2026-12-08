// Splitting "shoulders" into the three deltoid heads.
//
// Lives in web/src (like energy.mjs) because BOTH sides need it: the server
// expands volume credits per head, and the browser shows per-head targeting
// diffs in the player's swap panel. Plain ESM, no imports, so node and Vite
// each load it as-is; types in delts.d.mts.
//
// free-exercise-db tags every shoulder exercise with the single muscle
// "shoulders", which makes the three heads indistinguishable — you cannot tell
// a program that presses constantly from one that does lateral raises, and the
// body map reads the sum as one number. The heads are trained by different
// exercises and respond differently, so the sum hides the thing you actually
// want to know.
//
// WHAT THE WEIGHTS MEAN: a rule returns how much each head is involved relative
// to the exercise's own shoulder credit (1.0 primary / 0.5 secondary). An
// overhead press at {front: 1, side: 0.5} therefore gives a primary-tagged set
// 1.0 front and 0.5 side — the same shape as the primary/secondary weighting
// used everywhere else.
//
// WHERE THE WEIGHTS COME FROM: Campos et al. 2020 (J Hum Kinet 75:5-14) measured
// all three heads across four lifts at 60% 1RM. Shoulder press: anterior 33.3%
// MVIC, medial 27.9%, posterior 11.4% — i.e. pressing overhead is very nearly a
// medial-delt exercise too, hence side 0.5 rather than 0. Bench press: anterior
// 21.4% but medial 5.0% and posterior 3.5%, so horizontal pressing is credited
// to the front only.
//
// The classification is MECHANICAL, not EMG-weighted: an exercise is credited to
// the head(s) it is performed to train. Campos also found the lateral raise
// lighting up anterior (21.2%) and posterior (24%) nearly as much as medial
// (30.3%), but that is one 13-person acute EMG study, EMG is not hypertrophy,
// and crediting every lateral raise to all three heads would destroy the
// distinction this module exists to draw. Intent is the more honest signal.

/** Ordered; first match wins. Tested against every shoulder-tagged exercise. */
const RULES = [
  // --- posterior: anything named for the rear head, plus rotator work ---
  [/rear delt|rear lateral|rear.*raise|reverse fly|external rotation/i, { rear: 1 }],
  // Cuban press is an external rotation that finishes overhead
  [/cuban press/i, { rear: 1, front: 0.5 }],

  // --- upright row: a lateral-delt movement that the front head shares ---
  [/upright[\w\s-]*row/i, { side: 1, front: 0.5 }],   // "Upright Barbell Row" too

  // --- medial: the raise family performed out to the side ---
  [/side lateral|side laterals|lateral raise|one-arm lateral|deltoid raise|crucifix|iron cross|power partials|straight raises/i, { side: 1 }],
  // scaption is the scapular plane — between a lateral and a front raise
  [/scaption/i, { side: 1, front: 0.5 }],

  // an arcing raise from the hips to overhead — anterior-led, medial along the way
  [/around the world|car drivers/i, { front: 1, side: 0.5 }],

  // --- anterior: raises to the front, and scapular raises on an incline ---
  [/front .*raise|front delt|raise over head|incline shoulder raise|front raise/i, { front: 1 }],

  // Two generically-named lifts the dataset's own instructions disambiguate:
  // "Dumbbell Raise" is performed out to the side ("use your side shoulders"),
  // while "Single Dumbbell Raise" goes up the front with both hands on one bell.
  // Placed after the front-raise rule so "Front Two-Dumbbell Raise" is long gone.
  [/single dumbbell raise/i, { front: 1 }],
  [/^dumbbell raise$/i, { side: 1 }],

  // Triceps work that lists shoulders: the delts hold position, they don't press.
  // Ahead of the overhead rule so an overhead extension isn't credited side-delt.
  [/tricep|skull/i, { front: 1 }],

  // --- anterior + medial: pressing overhead ---
  [/shoulder press|military|overhead press|press behind neck|bradford|arnold|handstand|clean and press|log lift|circus bell|jerk|see-saw press|anti-gravity press|jammer|overhead|palms?-in.*press|palm-in.*press|alternating dumbbell press|standing dumbbell press|seated dumbbell press|dumbbell one-arm shoulder press/i,
    { front: 1, side: 0.5 }],

  // --- anterior only: horizontal pressing (medial ~5% MVIC on bench) ---
  [/bench press|push-?up|push up|dip|floor press|chain press|board press|pin press|neck press|svend|tate press|jm press|guillotine|flyes|fly\b|press sit-up|drop push|chest squeeze/i, { front: 1 }],

  // --- posterior: horizontal and vertical pulling ---
  [/row|pull[\s-]?ups?|pullup|chin|pulldown|muscle up|rope climb|pullover|bench pull/i, { rear: 1 }],

  // --- carries, swings, drags and odd objects: shoulder flexion/holding ---
  [/carry|walk|drag|swing|sledgehammer|battling rope|keg|sandbag|tire flip|stairs|conan|wheel|spell caster|landmine 180|clean\b|snatch|arm drill/i, { front: 1 }],
  // NB: no /bell\b/ here — it matches "Barbell", which would sweep up any
  // barbell lift that reached this far. "Circus Bell" is caught overhead, above.

  // --- bracing/core work that merely lists shoulders ---
  [/roller|rollout|fallout|plank|bridge|climber|crawl|wiper|otis|jump|hang/i, { front: 1 }],

  // Any press left over is some horizontal or close-grip variant, all anterior.
  // Last rule on purpose: everything with a head-specific name is already gone.
  [/press|thrust|bench|crusher/i, { front: 1 }],
];

/**
 * Head involvement for an exercise, or null when no rule matches.
 * Null is deliberately not a silent default — callers surface it, because an
 * unclassified shoulder exercise silently vanishing from the map is exactly the
 * failure this module was written to end.
 */
export function deltHeads(name) {
  for (const [re, heads] of RULES) if (re.test(name)) return heads;
  return null;
}

export const DELT_MUSCLES = ['front delt', 'side delt', 'rear delt'];
const KEY = { front: 'front delt', side: 'side delt', rear: 'rear delt' };

/**
 * Expand a shoulder credit into per-head credits.
 * `credit` is the exercise's own shoulder weighting (1.0 primary, 0.5 secondary).
 */
export function splitShoulderCredit(name, credit) {
  const heads = deltHeads(name);
  if (!heads) return null;
  const out = {};
  for (const [h, w] of Object.entries(heads)) out[KEY[h]] = credit * w;
  return out;
}
