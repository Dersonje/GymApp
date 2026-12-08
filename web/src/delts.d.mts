// Types for delts.mjs — hand-written because the module is plain ESM shared
// with the Node server (see the header comment in delts.mjs).

export interface DeltHeads { front?: number; side?: number; rear?: number }

/** Head involvement for a shoulder exercise by name, or null if not one. */
export function deltHeads(name: string): DeltHeads | null;

export const DELT_MUSCLES: string[];

/**
 * Expand a shoulder credit (1.0 primary / 0.5 secondary) into per-head
 * credits keyed by map muscle name, or null when the name isn't classifiable.
 */
export function splitShoulderCredit(name: string, credit: number): Record<string, number> | null;
