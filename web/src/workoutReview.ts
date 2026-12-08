// What a logged session actually was, lined up against the plan it came from.
//
// A session can diverge from its template without ever touching it: the player
// swaps exercises per session, and sets simply don't get logged for an exercise
// that was skipped. So reviewing a trained day needs three things the template
// alone can't give — the exercises that were really selected, every set's real
// weight, and the planned work that never happened.
//
// Import-free (the energy.mjs / plates.ts pattern) so Node can run it straight
// from scripts/workout-review.test.mjs with no build step. The interfaces are
// structural subsets of api.ts's WorkoutSet and TemplateExercise.

export interface ReviewSet {
  exercise_id: string; set_number: number;
  weight_lbs: number | null; reps: number | null; rir: number | null;
  duration_s: number | null; distance_m: number | null;
  /** a tape reading in inches (Measurements session); null on every lift */
  measure_in?: number | null;
  exercise_name?: string;
}
export interface PlanExercise {
  exercise_id: string; exercise_name: string;
  target_sets: number; rep_low: number | null; rep_high: number | null;
  log_mode: string;
}
export interface PerfGroup {
  id: string; name: string; sets: ReviewSet[];
  /** the planned slot this exercise filled, or null when it wasn't in the plan */
  plan: PlanExercise | null;
}

export const MILE_M = 1609.34;

/** Run-type icon for a plan day (Today + Calendar). */
export const RUN_ICONS: Record<string, string> = { easy: '🏃', tempo: '⚡', intervals: '⚡', long: '🛣️', race: '🏁' };

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

/** The plan's prescription for one exercise, e.g. "3×8–12". */
export function planTarget(e: PlanExercise): string {
  if (e.rep_low != null) return `${e.target_sets}×${e.rep_low}–${e.rep_high}`;
  if (e.log_mode === 'measure') return e.target_sets === 2 ? 'L + R' : '1 reading';
  return e.log_mode === 'weight_time' ? `${e.target_sets}× timed` : 'cardio';
}

/**
 * Group a session's sets by exercise, in the order they were logged, and name
 * what the plan says about each. `missed` is the planned work with no sets.
 */
export function performed(sets: ReviewSet[], planned: PlanExercise[] | null) {
  const order: string[] = [];
  const by = new Map<string, ReviewSet[]>();
  for (const s of sets) {
    if (!by.has(s.exercise_id)) { by.set(s.exercise_id, []); order.push(s.exercise_id); }
    by.get(s.exercise_id)!.push(s);
  }
  const groups: PerfGroup[] = order.map((id) => {
    const grouped = by.get(id)!.slice().sort((a, b) => a.set_number - b.set_number);
    return {
      id,
      // A set logged offline carries no joined name; the id still reads.
      name: grouped[0].exercise_name || id.replace(/_/g, ' '),
      sets: grouped,
      plan: planned?.find((e) => e.exercise_id === id) ?? null,
    };
  });
  return { groups, missed: (planned ?? []).filter((e) => !by.has(e.exercise_id)) };
}

/** Tonnage. Timed and distance sets carry no reps, so they add nothing here. */
export const volumeOf = (sets: ReviewSet[]) =>
  sets.reduce((a, s) => a + (s.weight_lbs ?? 0) * (s.reps ?? 0), 0);

/**
 * One set, split so the load can be styled apart from its RIR annotation.
 * A lift with nothing on the bar reads as plain reps rather than "0×10".
 */
export function setText(s: ReviewSet): string {
  if (s.measure_in != null) return `${s.measure_in} in`;
  if (s.reps != null) return s.weight_lbs ? `${s.weight_lbs}×${s.reps}` : `${s.reps} reps`;
  if (s.distance_m) return `${miles(s.distance_m)} mi · ${Math.round((s.duration_s ?? 0) / 60)} min`;
  if (s.duration_s != null) return `${s.weight_lbs ? `${s.weight_lbs}×` : ''}${s.duration_s}s`;
  return '—';
}

// metres -> miles to one decimal, the way every run distance is shown
const miles = (m: number) => Math.round((m / MILE_M) * 10) / 10;

/** The ONE RIR a set group carries. The player writes the same value onto
 *  every set of the group; older sessions logged it per set, and there the
 *  latest set's value stands for the group (where it ran closest to failure). */
export function groupRir(sets: Pick<ReviewSet, 'set_number' | 'rir'>[]): number | null {
  let best: { n: number; rir: number } | null = null;
  for (const s of sets) if (s.rir != null && (!best || s.set_number > best.n)) best = { n: s.set_number, rir: s.rir };
  return best ? best.rir : null;
}

/** The player's history lines: one per past session (newest first), its sets
 *  as the calendar writes them plus the group's one RIR. `sets` is the
 *  exercise-history `recent` list — newest session first, sets in order.
 *  `lr` labels a bilateral tape site's readings L / R; `rir` says the
 *  exercise takes an RIR, so a session without one says so. */
export function historyLines(
  sets: (ReviewSet & { workout_id: number; date: string })[],
  opts: { lr?: boolean; rir?: boolean; max?: number } = {},
): { date: string; text: string }[] {
  const by = new Map<number, typeof sets>();
  for (const s of sets) {
    if (!by.has(s.workout_id)) by.set(s.workout_id, []);
    by.get(s.workout_id)!.push(s);
  }
  return [...by.values()].slice(0, opts.max ?? 5).map((g) => {
    const body = g.map((s, k) =>
      s.measure_in != null ? `${opts.lr ? (k === 0 ? 'L ' : k === 1 ? 'R ' : '') : ''}${s.measure_in} in` : setText(s),
    ).join(', ');
    const r = groupRir(g);
    return { date: g[0].date, text: body + (opts.rir ? (r != null ? ` · ${r} RIR` : ' · RIR not logged') : '') };
  });
}

/** The per-exercise numbers worth re-reading weeks later. */
export function exSummary(sets: ReviewSet[]): string | null {
  const tape = sets.filter((s) => s.measure_in != null);
  if (tape.length) {
    // a bilateral site reads "L 10.5 · R 10.25 in"; a single site just "30 in"
    if (tape.length === 1) return `${tape[0].measure_in} in`;
    return tape.map((s) => `${s.set_number === 1 ? 'L' : s.set_number === 2 ? 'R' : s.set_number} ${s.measure_in}`).join(' · ') + ' in';
  }
  const lifts = sets.filter((s) => s.reps != null);
  if (lifts.length) {
    const vol = volumeOf(lifts);
    const top = Math.max(...lifts.map((s) => s.weight_lbs ?? 0));
    return plural(lifts.length, 'set')
      + (top ? ` · top ${top} lb` : '')
      + (vol ? ` · ${vol.toLocaleString()} lb volume` : '')
      + rirTail(sets);
  }
  const dist = sets.reduce((a, s) => a + (s.distance_m ?? 0), 0);
  const secs = sets.reduce((a, s) => a + (s.duration_s ?? 0), 0);
  if (dist) return `${miles(dist)} mi · ${Math.round(secs / 60)} min`;
  if (secs) return `${plural(sets.length, 'set')} · ${secs}s total${rirTail(sets)}`;
  return null;
}

// the group's one RIR, after the numbers; nothing when none was logged
const rirTail = (sets: ReviewSet[]) => {
  const r = groupRir(sets);
  return r != null ? ` · ${r} RIR` : '';
};

/** The session's own one-liner: how much of it there was, and how much it was. */
export function sessionSummary(sets: ReviewSet[], exercises: number, finished: boolean): string {
  const vol = volumeOf(sets);
  return `${finished ? '✅ Done' : '⏸ In progress'} · ${plural(exercises, 'exercise')} · ${plural(sets.length, 'set')}`
    + (vol ? ` · ${vol.toLocaleString()} lb lifted` : '');
}
