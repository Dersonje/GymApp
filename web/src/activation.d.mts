/** Headline label for a movement: the strongest kind of evidence it has. */
export type Evidence = 'growth' | 'emg' | 'estimate' | 'tags';
/**
 * How well one kind of evidence covers a movement:
 * 'direct' — a study of this movement; 'analog' — inferred from a related movement;
 * 'none' — searched for and not found; 'unprofiled' — the exercise has no profile.
 */
export type EvidenceStatus = 'direct' | 'analog' | 'none' | 'unprofiled';
export interface EvidenceLine { status: EvidenceStatus; papers: string[] }
export interface ActivationProfile {
  id: string; credits: Record<string, number>; note?: string;
  growth: { status: Exclude<EvidenceStatus, 'unprofiled'>; papers: string[]; measured?: string[] };
  emg: { status: Exclude<EvidenceStatus, 'unprofiled'>; papers: string[] };
  /** Supporting papers that are neither a growth nor an EMG study of the movement (reviews, biomechanics). */
  basis?: string[];
}
export interface CreditInfo {
  credits: Record<string, number>; evidence: Evidence; note: string | null; profile: string | null;
  /** Muscle Growth: longitudinal training studies that measured muscle size. */
  growth: EvidenceLine;
  /** EMG: studies that measured muscle activity during the movement. */
  emg: EvidenceLine;
  /** Every cited paper: growth, then EMG, then other support. */
  basis: string[];
  /** Supporting papers only (not growth, not EMG). */
  support: string[];
  /** Muscles whose size a growth study of THIS movement measured. */
  measured: string[];
  /** Searched, and no growth study of this movement (or a close relative) exists. */
  noGrowthData: boolean;
  /** Searched, and no EMG study of this movement (or a close relative) exists. */
  noEmgData: boolean;
}
export function activationProfile(name: string): ActivationProfile | null;
export function creditInfo(name: string, primary: string[], secondary: string[]): CreditInfo;
export function muscleCredits(name: string, primary: string[], secondary: string[]): Record<string, number>;
export const DIRECT_CREDIT: number;
export const PROFILE_IDS: string[];
/** Month the literature behind the growth / EMG statuses was last searched, e.g. "Dec 2026". */
export const EVIDENCE_SEARCHED: string;
