// How long a lifting session should take, for the home page.
//
// Two sources, blended:
//
//   1. PLAN — built from the template alone: every set's working time, the rest
//      the player will actually hand out (replayed through the same superset
//      routing the player uses, so a superset's rest falls once per round), and
//      a fixed allowance for setting up each exercise.
//   2. HISTORY — how long this session really took, averaged over its most
//      recent finished runs.
//
// A session nobody has done yet is all plan. Each finished run moves a tenth of
// the weight onto history, so the tenth run makes the estimate entirely the
// average of the last ten; from then on the oldest run rolls out as a new one
// comes in.
//
// One correction keeps history honest when the template is edited or a session
// was cut short: a past run is scaled by (plan now) / (plan for the sets that
// run actually logged). A run that did exactly today's template is scaled by 1
// — its real time, untouched — so with an unchanged template the history term
// is the plain average of real session times.
//
// Pure (no fetch, no DOM) so scripts/session-time.test.mjs can drive it.

import { afterLog, groupOf } from './supersets.ts';

export interface TimeSlot {
  exercise_id: string;
  target_sets: number;
  rep_low: number | null;
  rep_high: number | null;
  rest_seconds: number;
  log_mode: string;
  superset_group: number | null;
}

/** One finished run of a template: wall clock Start to Finish, and how many
 *  sets of each exercise it logged. */
export interface PastSession {
  seconds: number | null;
  sets: Record<string, number>;
}

// --- the plan model -------------------------------------------------------
/** Seconds under the bar per rep, lowering included. */
export const SEC_PER_REP = 4;
/** A timed hold or carry with no target yet (dead hang, farmer's walk). */
export const TIMED_SET_S = 40;
/** A cardio finisher logged as time + distance. */
export const CARDIO_SET_S = 480;
/** One tape reading. */
export const MEASURE_SET_S = 60;
/** Per set, on top of the work: getting into position once the rest timer
 *  ends, and logging the set afterwards. */
export const SET_OVERHEAD_S = 25;
/** Per exercise: walking to the station, loading it, a feeler set. */
export const SETUP_S = 120;
/** What an exercise that is no longer in the template is assumed to have been
 *  (a swap, or a slot since replaced), when pricing a past run. */
const EXTRA_SLOT = { rep_low: 8, rep_high: 12, rest_seconds: 90, log_mode: 'weight_reps', superset_group: null };

// --- which past runs count --------------------------------------------------
/** Runs that move the weight from plan to history, and the size of the average. */
export const HISTORY_SESSIONS = 10;
/** Under this many sets, or open this long, it was not a session: a stray tap
 *  on Start, or a Finish that happened the next morning. Shared with the
 *  duration chart on Trends. */
export const MIN_SESSION_SETS = 3;
export const MAX_SESSION_S = 6 * 3600;
/** A run that covered less than this share of today's plan is left out — a
 *  session abandoned a third of the way in says little about the whole one. */
export const MIN_COVERAGE = 0.5;

function workSeconds(s: Pick<TimeSlot, 'rep_low' | 'rep_high' | 'log_mode'>): number {
  if (s.log_mode === 'measure') return MEASURE_SET_S;
  if (s.log_mode === 'time_distance') return CARDIO_SET_S;
  if (s.log_mode === 'weight_time') return TIMED_SET_S;
  const lo = s.rep_low ?? 10;
  const hi = s.rep_high ?? lo;
  return ((lo + hi) / 2) * SEC_PER_REP;
}

/** Seconds to perform `sets[i]` sets of each slot, in template order. */
export function modelSeconds(slots: TimeSlot[], sets: number[]): number {
  let total = 0;
  const seen = new Set<number>();
  for (let idx = 0; idx < slots.length; idx++) {
    if (seen.has(idx)) continue;
    const g = groupOf(slots, idx);
    g.forEach((i) => seen.add(i));
    const left = new Map(g.map((i) => [i, Math.max(0, Math.floor(sets[i] ?? 0))]));
    for (const i of g) {
      const n = left.get(i)!;
      // a measurement is a reading, not a station to set up
      if (n > 0) total += (slots[i].log_mode === 'measure' ? 0 : SETUP_S) + n * (workSeconds(slots[i]) + (slots[i].log_mode === 'measure' ? 0 : SET_OVERHEAD_S));
    }
    // Rests: log the group's sets the way the player routes them and add up
    // what it would put on the timer.
    let at = g.find((i) => left.get(i)! > 0);
    while (at !== undefined) {
      left.set(at, left.get(at)! - 1);
      const r = afterLog(slots, at, (i) => left.get(i) ?? 0);
      total += r.rest;
      at = (left.get(r.next) ?? 0) > 0 ? r.next : undefined;
    }
  }
  return total;
}

/** The plan: every slot at its target sets. */
export function plannedSeconds(slots: TimeSlot[]): number {
  return modelSeconds(slots, slots.map((s) => s.target_sets));
}

/** What the model makes of a past run: today's slots at the sets that run
 *  logged, plus anything it logged that the template no longer holds. */
export function loggedSeconds(slots: TimeSlot[], logged: Record<string, number>): number {
  const rest = { ...logged };
  const sets = slots.map((s) => {
    const n = rest[s.exercise_id] ?? 0;
    delete rest[s.exercise_id];           // an exercise listed twice is counted once
    return n;
  });
  const extras: TimeSlot[] = Object.keys(rest).map((id) => ({ ...EXTRA_SLOT, exercise_id: id, target_sets: rest[id] }));
  return modelSeconds([...slots, ...extras], [...sets, ...extras.map((e) => e.target_sets)]);
}

export interface TimeEstimate {
  /** The blended estimate. */
  seconds: number;
  /** From the template alone. */
  planned_s: number;
  /** Average of the counted runs (each scaled to today's plan); null with none. */
  history_s: number | null;
  /** Runs counted, 0..HISTORY_SESSIONS. */
  sessions: number;
  /** Share of the estimate that is history: sessions / HISTORY_SESSIONS. */
  weight: number;
}

/**
 * Blend the plan with this template's past runs. `past` is NEWEST FIRST.
 */
export function estimateSession(slots: TimeSlot[], past: PastSession[] = []): TimeEstimate {
  const planned_s = plannedSeconds(slots);
  const scaled: number[] = [];
  for (const p of past) {
    if (scaled.length >= HISTORY_SESSIONS) break;
    if (p.seconds == null || !(p.seconds > 0) || p.seconds > MAX_SESSION_S) continue;
    if (Object.values(p.sets).reduce((a, n) => a + n, 0) < MIN_SESSION_SETS) continue;
    const did = loggedSeconds(slots, p.sets);
    if (!(did > 0) || !(planned_s > 0) || did < planned_s * MIN_COVERAGE) continue;
    scaled.push(p.seconds * (planned_s / did));
  }
  const sessions = scaled.length;
  const weight = Math.min(sessions, HISTORY_SESSIONS) / HISTORY_SESSIONS;
  const history_s = sessions ? scaled.reduce((a, b) => a + b, 0) / sessions : null;
  const seconds = history_s == null ? planned_s : (1 - weight) * planned_s + weight * history_s;
  return { seconds, planned_s, history_s, sessions, weight };
}

/** "~75 min", to the nearest five — it is an estimate, not a stopwatch. */
export function estimateLabel(seconds: number): string {
  return `~${Math.max(5, Math.round(seconds / 300) * 5)} min`;
}

/** One line on where the number comes from, for the tooltip. */
export function estimateBasis(e: TimeEstimate): string {
  if (e.sessions === 0) return 'Estimated from sets and rest times. Your own session times take over across the first 10 sessions.';
  if (e.sessions >= HISTORY_SESSIONS) return `Average of your last ${HISTORY_SESSIONS} sessions.`;
  return `${Math.round(e.weight * 100)}% your average over ${e.sessions} session${e.sessions === 1 ? '' : 's'}, ${Math.round((1 - e.weight) * 100)}% sets and rest times.`;
}
