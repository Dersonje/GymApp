// Starting weights and set-to-set progression.
//
// Two jobs, one file, because they answer the same question at different points
// in an exercise's life: "what weight should already be in the steppers when I
// open this exercise?"
//
// 1. NO HISTORY — a conservative first-session weight for an untrained lifter of
//    the user's size. Anchored on published untrained strength standards
//    (ExRx/Lon Kilgore untrained 1RM tables), then scaled DOWN to a working
//    weight: a first session should be ~65-70% of an untrained 1RM, done for
//    reps with form left over. Everything is expressed as a fraction of body
//    weight so it tracks the logged weight on file rather than a fixed table,
//    and rounding is always DOWNWARD to the next 5 lb — when unsure, lighter.
//    Movements are classified by name the way delts.mjs classifies
//    heads; the equipment column picks which fraction applies (dumbbell
//    numbers are per hand).
//
// 2. HISTORY — automatic double progression, gated by Reps In Reserve
//    (range 5-8 as the example):
//      · a session at RIR 2+ short of the top -> same weight, ONE more rep
//        on every set (lowest working set + 1: 5 -> 6 -> 7 -> 8)
//      · every set at the top at RIR 2+ -> +1 weight step, reps back to the
//        bottom of the range + 1 (8 -> +2.5 lb x 6)
//      · RIR under 2, or not logged -> same weight, same reps (at the top:
//        repeat it until it goes at 2+)
//      · BODYWEIGHT (no load on any working set) has no weight to add, so at
//        RIR 2+ the reps keep climbing one per session, past the top of the
//        range too. Logging added load switches it
//        back to the weighted rules above. A bodyweight session that misses
//        simply repeats: the step-down and deload below need a load to act on.
//      · any set under the rep floor WITHOUT reps to spare (RIR under 2 or
//        not logged), or every set ground out at RIR 0 short of the top
//        -> -1 step. Under the floor at RIR 2+ is a choice, not a failure
//        (a range that was raised, a set cut short): it takes the +1 rep
//        path from where it is, so a range change never costs weight.
//      · that twice running at the same weight -> ~10% deload, floored to
//        the 2.5 lb grid, the classic stall reset
//    Timed holds/carries (log_mode weight_time) progress the HOLD, not the
//    load: RIR 2+ -> +5 s on every set, RIR 0 ->
//    -5 s, the weight stays where it is unless changed by hand.
//    Both the verdict and the prefill look at the session's WORKING weight
//    (workingWeight: the weight most sets were done at), so a feel-out first
//    set or a too-heavy first set that got dropped is neither carried forward
//    as next week's set 1 nor allowed to decide the verdict. A straight ramp
//    where no weight repeats (100, 160, 180, 220) has no such weight; its
//    middle set stands in, never its top set.
//
// Import-free so scripts/starting-weights.test.mjs can run it under node.

/** Stand-in while a profile has no body weight. A light guess keeps first weights light. */
export const DEFAULT_BODY_WEIGHT_LBS = 150;

const floor5 = (n: number) => Math.floor(n / 5) * 5;
// Progression moves in the user's 2.5 lb step, so a deload lands on that grid too.
const floor2_5 = (n: number) => Math.floor(n / 2.5) * 2.5;

// Fractions of body weight. `bar` is total bar weight, `db` one dumbbell,
// `other` whatever single implement the exercise loads. First match wins —
// specific movements before the generic word they contain (wrist curl before
// curl, seated calf before calf, incline press before press).
type Frac = { bar?: number; db?: number; other?: number };
const RULES: [RegExp, Frac][] = [
  [/wrist curl/i, { bar: 0.12, db: 0.05 }],
  [/upright[\w\s-]*row/i, { bar: 0.25, db: 0.08 }],
  [/shrug/i, { bar: 0.55, db: 0.22 }],
  [/romanian|stiff-?leg|straight-leg deadlift/i, { bar: 0.45, db: 0.15 }],
  [/deadlift/i, { bar: 0.6, db: 0.15 }],
  [/good morning/i, { bar: 0.25 }],
  [/hip thrust|glute bridge/i, { bar: 0.45 }],
  [/front squat|overhead squat|zercher/i, { bar: 0.35 }],
  [/split squat|lunge|step[\s-]?up/i, { bar: 0.3, db: 0.1 }],  // "Step Ups", "Step-up", "Stepup"
  [/cossack/i, { db: 0.08 }],
  [/squat/i, { bar: 0.45, db: 0.1 }],
  [/incline[\w\s-]*press/i, { bar: 0.38, db: 0.12 }],
  [/(bench|floor|board|pin|chain|neck) press|guillotine/i, { bar: 0.45, db: 0.14 }],
  [/(shoulder|military|arnold|overhead|push|see-saw|bradford) press|press behind neck/i, { bar: 0.3, db: 0.11 }],
  [/clean|snatch|jerk/i, { bar: 0.3 }],
  [/pullover/i, { bar: 0.12, db: 0.12 }],
  // every raise family: laterals, front raises, rear delt work
  [/lateral raise|side lateral|rear delt|front[\w\s-]*raise|deltoid raise|scaption|reverse fly/i, { bar: 0.15, db: 0.04, other: 0.05 }],
  [/fly|flye/i, { db: 0.08 }],
  [/triceps|skull crusher|kickback/i, { bar: 0.15, db: 0.07 }],
  [/curl/i, { bar: 0.18, db: 0.07 }],
  [/seated[\w\s-]*calf|calf[\w\s-]*seated/i, { bar: 0.35, db: 0.2 }],
  [/calf/i, { bar: 0.45, db: 0.15, other: 0.3 }],
  [/farmer|carry|suitcase|walk\b/i, { db: 0.25, other: 0.25 }],
  [/row/i, { bar: 0.4, db: 0.15 }],
];

/**
 * First-session weight for an exercise with no logged history.
 * null  -> no meaningful suggestion (machines: the two cardio entries).
 * 0     -> start with body weight alone (all body-only work).
 * n > 0 -> load this much: total bar weight, or one dumbbell.
 */
export function startingWeight(name: string, equipment: string | null, bodyWeightLbs = DEFAULT_BODY_WEIGHT_LBS): number | null {
  const kind = equipment === 'barbell' || equipment === 'e-z curl bar' ? 'bar'
    : equipment === 'dumbbell' ? 'db'
    : equipment === 'machine' ? null
    : equipment === 'other' ? 'other'
    : 'body'; // 'body only', null, 'None'
  if (kind === null) return null;
  if (kind === 'body') return 0;
  const bw = bodyWeightLbs > 0 ? bodyWeightLbs : DEFAULT_BODY_WEIGHT_LBS;
  for (const [re, f] of RULES) {
    if (!re.test(name)) continue;
    const frac = kind === 'bar' ? f.bar : kind === 'db' ? f.db : f.other ?? f.db;
    if (frac == null) break; // matched a rule authored for other equipment
    const v = floor5(frac * bw);
    // The only straight bar is the 45 lb olympic bar, so no barbell lift can
    // start below the empty bar — light movements (curls, wrist work) clamp up
    // to it. The EZ curl bar is real equipment here and floors at its own 20.
    if (kind === 'bar') return Math.max(equipment === 'e-z curl bar' ? 20 : 45, v);
    return Math.max(5, v);
  }
  // unmatched: an empty bar, a light pair of dumbbells, or nothing at all
  return kind === 'bar' ? (equipment === 'e-z curl bar' ? 20 : 45) : kind === 'db' ? 10 : 0;
}

export interface LoggedSet {
  set_number: number;
  weight_lbs: number | null;
  reps: number | null;
  rir: number | null;
  duration_s: number | null;
}

export type ProgressKind =
  | 'start'   // no history: the row holds the untrained baseline
  | 'up'      // +1 step: top of range everywhere at RIR 2+, reps reset low
  | 'reps'    // same weight, one more rep: short of the top at RIR 2+
  | 'grind'   // top of range but under RIR 2 (or none logged) — repeat it
  | 'hold'    // short of the top under RIR 2 (or none logged): repeat it
  | 'down'    // fell under the rep floor: one step back
  | 'deload'; // two straight sessions stuck under the floor: ~10% off

/** `delta` is the weight change. `reps`, when set, is next session's rep
 *  target for EVERY set (absent: each set repeats its own last count).
 *  `secs` is the change to every timed set's hold. */
export interface Progress { kind: ProgressKind; delta: number; avgRir: number | null; reps?: number; secs?: number }

/** How far a timed hold moves per progression step. */
export const SECS_STEP = 5;

/** The RIR a session must reach before the reps — or, at the top, the weight — go up. */
export const BUMP_RIR = 2;

const avgOf = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

/**
 * The weight a session was really done at: the one used by the most sets,
 * heavier on a tie. A feel-out first set (140 before three at 180) and an
 * abandoned heavier first set (50s dropped to 25s) both resolve to the weight
 * the lifter settled on, so neither comes back as a prefill next time and
 * neither decides the progression verdict. A ramp with no repeated weight
 * resolves to its middle set. null when nothing was logged.
 *
 * One case overrides the count: a session that ENDS on its heaviest set with
 * reps in reserve. Only one RIR is logged per exercise, after its last set, so
 * a 2+ there describes that set and nothing lighter: 120, 140, 180x8 "with 3
 * left" is a lifter who could plainly repeat 180, and prefilling 140 sends them
 * backwards. The heaviest set has to be the last one logged (a session that
 * came back down ended on a lighter set, and the RIR is about that one) and
 * inside the rep range — `repLow` is the slot's rep floor, when it has one.
 */
export function workingWeight(sets: LoggedSet[], repLow: number | null = null): number | null {
  const logged = sets.filter((s) => !(s.weight_lbs == null && s.reps == null && s.duration_s == null));
  if (!logged.length) return null;
  const n = new Map<number, number>();
  for (const s of logged) {
    const w = s.weight_lbs ?? 0;
    n.set(w, (n.get(w) ?? 0) + 1);
  }
  const ws = [...n.keys()].sort((a, b) => a - b);
  const top = ws[ws.length - 1];
  const final = logged.reduce((a, s) => (s.set_number >= a.set_number ? s : a));
  if ((final.weight_lbs ?? 0) === top && final.rir != null && final.rir >= BUMP_RIR
    && final.reps != null && (repLow == null || final.reps >= repLow)) return top;

  let best = ws[0];
  for (const [w, c] of n) if (c > n.get(best)! || (c === n.get(best) && w > best)) best = w;
  // No weight used twice means the session was one long ramp (100, 160,
  // 180, 220): without reserve logged on it, the top set is the one the
  // lifter TRIED, not one they showed they could repeat, and carrying it into
  // every set next week schedules a miss. The middle of the ramp (heavier
  // middle on an even count) is where the reps were still in range after the
  // warm-up sets.
  if (n.get(best) === 1 && n.size > 1) return ws[Math.floor(ws.length / 2)];
  return best;
}

/** Only the sets done at the session's working weight. */
export function workingSets(sets: LoggedSet[], repLow: number | null = null): LoggedSet[] {
  const w = workingWeight(sets, repLow);
  return w == null ? sets : sets.filter((s) => (s.weight_lbs ?? 0) === w);
}

export function progression(opts: {
  last: LoggedSet[]; prev?: LoggedSet[] | null;
  repLow: number | null; repHigh: number | null;
  inc: number; logMode: string;
}): Progress {
  const { repLow, repHigh, inc, logMode } = opts;
  if (!opts.last?.length) return { kind: 'start', delta: 0, avgRir: null };
  // judge the working sets only: a ramp set or an abandoned heavier set is
  // neither a hit nor a miss at the weight that matters
  const last = workingSets(opts.last, repLow);
  const prev = opts.prev?.length ? workingSets(opts.prev, repLow) : opts.prev;
  const avgRir = avgOf(last.map((s) => s.rir).filter((r): r is number => r != null));

  if (logMode === 'weight_time') {
    // the hold moves, the load doesn't: reps-in-reserve says how much longer
    // (or shorter) every set can go next time
    if (avgRir === 0) return { kind: 'down', delta: 0, avgRir, secs: -SECS_STEP };
    if (avgRir != null && avgRir >= BUMP_RIR) return { kind: 'up', delta: 0, avgRir, secs: SECS_STEP };
    return { kind: 'hold', delta: 0, avgRir };
  }

  const reps = last.map((s) => s.reps).filter((r): r is number => r != null);
  if (!reps.length) return { kind: 'hold', delta: 0, avgRir };

  // A session "missed" if it fell under the rep floor — or if every logged set
  // was ground out at RIR 0 while still short of the ceiling: failing at 6 of
  // 5-8 is a miss in slow motion, and holding there just schedules another one.
  // (RIR 0 AT the ceiling is different: the range was completed — hold.)
  const sessionMissed = (sets: LoggedSet[]) => {
    const rs = sets.map((x) => x.reps).filter((r): r is number => r != null);
    if (!rs.length) return false;
    const a = avgOf(sets.map((x) => x.rir).filter((r): r is number => r != null));
    const spare = a != null && a >= BUMP_RIR;
    if (repLow != null && rs.some((r) => r < repLow)) return !spare;
    const top = repHigh != null && rs.every((r) => r >= repHigh);
    return a === 0 && !top;
  };

  // no load on any working set: there is nothing to step down or deload
  const bodyweight = last.every((s) => !s.weight_lbs);

  if (sessionMissed(last)) {
    // A missed bodyweight session just repeats. 'down'/'deload' would leave
    // the prefill at body weight anyway, while telling the lifter the weight
    // had been "stepped down 2.5 lb" or "deloaded ~10%".
    if (bodyweight) return { kind: 'hold', delta: 0, avgRir };
    const top = Math.max(...last.map((s) => s.weight_lbs ?? 0));
    const prevTop = prev?.length ? Math.max(...prev.map((s) => s.weight_lbs ?? 0)) : null;
    if (prevTop === top && sessionMissed(prev!)) return { kind: 'deload', delta: 0, avgRir };
    return { kind: 'down', delta: -inc, avgRir };
  }
  const hitTop = repHigh != null && reps.every((r) => r >= repHigh);
  // under RIR 2 — or no RIR at all — nothing moves: the same session again
  if (repHigh == null || avgRir == null || avgRir < BUMP_RIR) return { kind: hitTop ? 'grind' : 'hold', delta: 0, avgRir };
  // bodyweight: no load to add, so the reps just keep going up
  if (bodyweight) return { kind: 'reps', delta: 0, avgRir, reps: Math.min(...reps) + 1 };
  // the whole range done with reps to spare: next weight, back near the bottom
  if (hitTop) {
    const reset = repLow != null ? Math.min(repHigh, repLow + 1) : undefined;
    return reset != null ? { kind: 'up', delta: inc, avgRir, reps: reset } : { kind: 'up', delta: inc, avgRir };
  }
  // reps to spare short of the top: one more rep, every set, from the weakest
  return { kind: 'reps', delta: 0, avgRir, reps: Math.min(repHigh, Math.min(...reps) + 1) };
}

/** The weight a set should prefill to, given what the same set was last time. */
export function applyProgress(lastWeight: number, p: Progress): number {
  if (p.kind === 'deload') return Math.max(0, floor2_5(lastWeight * 0.9));
  return Math.max(0, lastWeight + p.delta);
}

/**
 * What set `i` (0-based) of the next session prefills to: the working set
 * with the same number (else the last working set), moved by the verdict.
 * Weight steps by `delta`; reps take the verdict's target or repeat; a timed
 * hold moves by `secs`, never below one step. null = keep the row's value.
 */
export function nextSet(work: LoggedSet[], i: number, p: Progress): { weight: number; reps: number | null; secs: number | null } {
  const last = work.find((s) => s.set_number === i + 1) ?? work[work.length - 1];
  const d = last?.duration_s;
  return {
    weight: applyProgress(last?.weight_lbs ?? 0, p),
    reps: p.reps ?? last?.reps ?? null,
    secs: d == null ? null : p.secs ? Math.max(SECS_STEP, d + p.secs) : d,
  };
}
