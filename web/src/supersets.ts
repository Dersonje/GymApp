// Superset flow for the workout player.
//
// A template slot carries an optional `superset_group`; slots in one template
// that share a number are performed as a round: a set of A, straight into a
// set of B, THEN the rest, then back to A. Pairs are recommended, not forced:
// the player can switch the behaviour off for a session, at which point every
// slot is plain straight sets again.
//
// Only the routing lives here (where to go after a set, and whether to rest),
// so scripts/supersets.test.mjs can drive it under plain node.

export interface SupersetSlot { superset_group: number | null; rest_seconds: number }

/** Indices of every slot in idx's superset, in template order. A slot with no
 *  group, or whose group has no other member, is a group of one. */
export function groupOf(slots: SupersetSlot[], idx: number): number[] {
  const g = slots[idx]?.superset_group;
  if (g == null) return [idx];
  const members = slots.map((s, i) => (s.superset_group === g ? i : -1)).filter((i) => i >= 0);
  return members.length > 1 ? members : [idx];
}

/** Letter label for a group number (1 → A), for pills and the editor. */
export const groupLabel = (g: number | null | undefined): string =>
  g == null ? '' : String.fromCharCode(64 + Math.min(Math.max(1, g), 26));

export interface AfterLog { next: number; rest: number }

/**
 * Where the player goes after logging a set on `idx`, and how long to rest.
 *
 * `remaining(i)` is the number of unlogged sets slot i still has.
 *
 * Straight sets: stay put, rest the slot's own time as long as sets remain.
 * Superset: move to the next member (cyclically) that still has sets. Moving
 * FORWARD through the round is immediate — that is the whole point of a
 * superset. WRAPPING back to an earlier member closes the round, and the rest
 * is the longest of the group's rest times, since the round's heaviest lift
 * sets the recovery it needs. When no member has anything left, stay.
 */
export function afterLog(slots: SupersetSlot[], idx: number, remaining: (i: number) => number, supersetsOn = true): AfterLog {
  const g = supersetsOn ? groupOf(slots, idx) : [idx];
  if (g.length < 2) {
    return { next: idx, rest: remaining(idx) > 0 ? slots[idx].rest_seconds : 0 };
  }
  const at = g.indexOf(idx);
  const roundRest = Math.max(...g.map((i) => slots[i].rest_seconds));
  for (let step = 1; step <= g.length; step++) {
    const pos = (at + step) % g.length;
    const i = g[pos];
    if (remaining(i) <= 0) continue;
    return { next: i, rest: pos > at ? 0 : roundRest };
  }
  return { next: idx, rest: 0 };
}
