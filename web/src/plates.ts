// Plate math: what to actually put on the bar.
//
// The steppers say 135 lb; at the rack you still do "(135 - 45) / 2" in your
// head while someone waits for the squat rack. This answers it directly.
//
// Assumes a standard home pair inventory — 45/35/25/10/5/2.5 — which can
// compose any per-side load in 2.5 lb steps, i.e. any total in 5 lb steps.
// Weights move in the weight_increment setting (2.5 lb), so a total like
// 127.5 has no plate answer and shows no plate line (add 1.25s to INVENTORY
// if they exist).
//
// Bar weight: a 'barbell' lift always means the 45 lb olympic bar. No
// lighter straight bar is assumed, so anything under 45 lb simply cannot be loaded
// and gets no plate line. The EZ curl bar counts as 20.
//
// Import-free so scripts/starting-weights.test.mjs can run it under node.

const INVENTORY = [45, 35, 25, 10, 5, 2.5];

export interface PlateLoad { bar: number; perSide: number[] }

/**
 * How to load `total` lb for an exercise, or null when plate math does not
 * apply: dumbbell/bodyweight/machine work, or a load no bar+plates can make.
 */
export function plateLoad(total: number, equipment: string | null): PlateLoad | null {
  if (equipment !== 'barbell' && equipment !== 'e-z curl bar') return null;
  const bar = equipment === 'e-z curl bar' ? 20 : 45;
  if (total < bar) return null;
  let perSide = (total - bar) / 2;
  const out: number[] = [];
  for (const p of INVENTORY) {
    while (perSide >= p - 1e-9) { out.push(p); perSide -= p; }
  }
  if (perSide > 1e-9) return null; // not composable from the inventory
  return { bar, perSide: out };
}

/** One-line human form: "bar + 45 + 2.5 / side" or "empty bar (45 lb)". */
export function plateLabel(total: number, equipment: string | null): string | null {
  const l = plateLoad(total, equipment);
  if (!l) return null;
  const barTxt = l.bar === 45 ? 'bar' : `${l.bar} lb bar`;
  if (!l.perSide.length) return `empty ${l.bar === 45 ? 'bar (45 lb)' : `${l.bar} lb bar`}`;
  return `${barTxt} + ${l.perSide.join(' + ')} / side`;
}
