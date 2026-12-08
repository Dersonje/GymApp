// Types for energy.mjs — hand-written because the module is plain ESM shared
// with the Node server (see the header comment in energy.mjs).

export interface EnergyProfile {
  height_cm: number | null;
  age_years: number | null;
  sex: string | null;
  neat_factor: number;
  goal_rate_lbs_per_week: number;
  protein_g_per_kg: number;
  fat_pct_kcal: number;
  lift_minutes: number;
  lift_met: number;
  run_kcal_per_lb_mile: number;
  fallback_calorie_target: number;
  fallback_protein_target: number;
  fallback_carb_target: number;
  fallback_fat_target: number;
  setting_weight_lbs: number;
}

export interface WeekDayLoad { run_miles: number; is_lift_day: boolean }

export interface EnergyTargets {
  computed: boolean;
  reason?: string;
  weight_lbs: number;
  run_miles: number;
  is_lift_day?: boolean;
  bmr?: number;
  neat?: number;
  run_kcal?: number;
  lift_kcal?: number;
  tdee?: number;
  adjustment?: number;
  goal_rate_lbs_per_week?: number;
  calorie_target: number;
  protein_target: number;
  carb_target: number;
  fat_target: number;
  week_context?: WeekDayLoad[] | null;
}

export declare const ENERGY_DEFAULTS: Record<string, number>;
export declare const KCAL_PER_LB_FAT: number;
export declare const LB_PER_KG: number;
export declare const FLOOR_FRACTION: number;

export declare function readProfile(raw: Record<string, string> | null | undefined): EnergyProfile;
export declare function hasProfile(p: EnergyProfile | null | undefined): boolean;
export declare function dailyBurn(
  p: EnergyProfile, weightLbs: number, runMiles: number, isLiftDay: boolean,
): { kg: number; bmr: number; neat: number; run_kcal: number; lift_kcal: number; tdee: number };
export declare function computeTargets(args: {
  profile: EnergyProfile;
  weightLbs: number;
  runMiles?: number;
  isLiftDay?: boolean;
  week?: WeekDayLoad[] | null;
}): EnergyTargets;
