export type Range = [number, number] | null;
export interface RepClass { label: string; unit: 'reps' | 'seconds'; hyp: Range; str: Range; rationale: string; papers: string[]; instead?: string }
export interface RepRanges {
  cls: string; label: string; unit: 'reps' | 'seconds'; hyp: Range; str: Range;
  rationale: string; papers: string[]; instead: string | null; why: string | null;
}
export const CLASSES: Record<string, RepClass>;
export const REP_PAPERS: Record<string, { short: string; cite: string; url: string }>;
export const OVERRIDES: Record<string, { hyp: Range; str: Range; why: string }>;
export const CLASS_OF: Map<string, string>;
export function repRanges(id: string): RepRanges | null;
export function fmtRange(r: Range, unit?: 'reps' | 'seconds'): string | null;
