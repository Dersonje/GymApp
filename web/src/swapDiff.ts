// What actually changes, muscle by muscle, when you swap one exercise for
// another. The swap panel's candidate rows render this instead of a bare
// muscle list — "quadriceps, glutes" tells you what a lunge hits, but not that
// picking it over the squat drops the lower back and adds nothing for calves.
//
// Credits are the same per-exercise set credits the volume accounting uses
// everywhere else (activation.mjs): evidence-based movement profiles where one
// exists, the library's primary 1.0 / secondary 0.5 tags otherwise — with
// shoulders always resolved to the three deltoid heads, so a Military Press →
// Lateral Raise swap shows the front delt leaving and the side delt stepping
// up, not a useless "= shoulders".
//
// Only import is activation.mjs (plain ESM), so scripts/muscle-map.test.mjs can
// run this under node.

import { creditInfo, muscleCredits } from './activation.mjs';
import type { Evidence, EvidenceLine } from './activation.mjs';

/** Muscle -> set credit for one exercise (0.05 steps). */
export function exerciseCredits(name: string, primary: string[], secondary: string[]): Record<string, number> {
  return muscleCredits(name, primary, secondary);
}

export type DiffKind = 'new' | 'up' | 'same' | 'down' | 'gone';
export interface MuscleDiff { muscle: string; kind: DiffKind }

const ORDER: Record<DiffKind, number> = { new: 0, up: 1, same: 2, down: 3, gone: 4 };
export const DIFF_SYMBOL: Record<DiffKind, string> = { new: '+', up: '↑', same: '=', down: '↓', gone: '−' };

/**
 * Per-muscle verdict of candidate vs current: what it adds, emphasises more,
 * keeps, de-emphasises, or drops. Sorted gains-first so the most actionable
 * information leads the line.
 */
export function diffTargeting(cur: Record<string, number>, cand: Record<string, number>): MuscleDiff[] {
  const all = new Set([...Object.keys(cur), ...Object.keys(cand)]);
  const out: MuscleDiff[] = [];
  for (const m of all) {
    const a = cur[m] ?? 0;
    const b = cand[m] ?? 0;
    const kind: DiffKind = a === 0 ? 'new' : b === 0 ? 'gone' : b > a ? 'up' : b < a ? 'down' : 'same';
    out.push({ muscle: m, kind });
  }
  return out.sort((x, y) => ORDER[x.kind] - ORDER[y.kind] || x.muscle.localeCompare(y.muscle));
}

export interface Activation { muscle: string; score: number; measured?: boolean }
export interface ActivationCard {
  scores: Activation[]; evidence: Evidence; basis: string[]; note: string | null; noGrowthData: boolean;
  /** The two evidence categories, independently: a movement can have both, either or neither. */
  growth: EvidenceLine; emg: EvidenceLine;
  /** Supporting papers that are neither a growth nor an EMG study of the movement. */
  support: string[];
}

/**
 * The same credits as a 0-100 score for display (100 = a full direct set for
 * that muscle). Strongest first so the muscle the exercise is FOR leads.
 */
export function activationScores(name: string, primary: string[], secondary: string[]): Activation[] {
  return activationCard(name, primary, secondary).scores.map(({ muscle, score }) => ({ muscle, score }));
}

/** Scores plus where they came from, for the library detail card. */
export function activationCard(name: string, primary: string[], secondary: string[]): ActivationCard {
  const info = creditInfo(name, primary, secondary);
  const scores = Object.entries(info.credits)
    .map(([muscle, c]) => ({ muscle, score: Math.round(c * 100), measured: info.measured.includes(muscle) }))
    .sort((a, b) => b.score - a.score || a.muscle.localeCompare(b.muscle));
  return { scores, evidence: info.evidence, basis: info.basis, note: info.note, noGrowthData: info.noGrowthData,
    growth: info.growth, emg: info.emg, support: info.support };
}
