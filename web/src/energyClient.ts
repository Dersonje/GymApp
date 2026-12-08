// Client-side recomputation of calorie/macro targets.
//
// The server computes targets from the body weight IT knows about. When you log
// a new weight offline — or online but the write is still sitting in the sync
// queue — that server number is stale, and reloading won't fix it because the
// server hasn't heard about the new weight yet.
//
// So we keep the pending weight locally and re-run the SAME model the server
// runs (web/src/energy.mjs — one implementation, imported by both) against the
// week's training load, which the server echoes back as `week_context`.
//
// This is self-healing: once the write syncs, the server starts returning the
// new weight, `weight_lbs` matches the pending value, and we stop overriding.

import { computeTargets, readProfile } from './energy.mjs';
import type { Settings, Targets } from './api';

const KEY = 'gym:pendingWeight';

export interface PendingWeight { date: string; lbs: number }

export function setPendingWeight(date: string, lbs: number) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ date, lbs }));
  } catch { /* private mode / storage disabled — server value just stays authoritative */ }
}

export function getPendingWeight(): PendingWeight | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as PendingWeight;
    return typeof v?.lbs === 'number' && v.lbs > 0 ? v : null;
  } catch { return null; }
}

export function clearPendingWeight() {
  try { localStorage.removeItem(KEY); } catch { /* nothing to clear */ }
}

/**
 * Returns the server's targets unchanged in the normal case. If a locally
 * logged weight hasn't reached the server yet, recomputes them locally and
 * marks the result `local: true` so the UI can say so.
 */
export function resolveTargets(
  serverTargets: Targets | null | undefined,
  settings: Settings,
): (Targets & { local?: boolean }) | null {
  const t = serverTargets ?? null;
  const pending = getPendingWeight();
  if (!t || !pending) return t;

  // Server has caught up (or never disagreed) — drop the override.
  if (Math.abs(pending.lbs - t.weight_lbs) < 0.05) {
    clearPendingWeight();
    return t;
  }
  // Nothing to recompute against: without the week's load we'd get a different
  // answer than the server, which is worse than showing a slightly stale one.
  if (!t.week_context?.length) return t;

  const profile = readProfile(settings as Record<string, string>);
  const local = computeTargets({
    profile,
    weightLbs: pending.lbs,
    runMiles: t.run_miles,
    isLiftDay: !!t.is_lift_day,
    week: t.week_context,
  });
  return { ...(local as Targets), local: true };
}
