// The energy model — the single source of truth for calorie and macro targets.
//
// This file is deliberately plain ESM with no imports, no DOM and no database
// access, because BOTH sides run it:
//   * the server, via server/targets.mjs (which adds the DB lookups)
//   * the browser, via web/src/energyClient.ts (which recomputes offline)
// Keeping one implementation is the point: a client-side "delta" approximation
// would drift from the server the moment either formula changed. If you edit
// the maths here, both sides move together. Types live in energy.d.mts.
//
//   TDEE = BMR x NEAT + running + lifting

export const ENERGY_DEFAULTS = {
  neat_factor: 1.15,
  goal_rate_lbs_per_week: -0.5,
  protein_g_per_kg: 2.0,
  fat_pct_kcal: 25,
  lift_minutes: 50,
  lift_met: 5.0,
  // Net cost of running, above resting metabolism, per pound per mile. The
  // familiar "~100 kcal/mile" rule is this number at ~160 lb.
  run_kcal_per_lb_mile: 0.63,
};

export const KCAL_PER_LB_FAT = 3500;
export const LB_PER_KG = 2.20462;

// Never prescribe below this share of BMR x NEAT, whatever the goal rate says.
// Without it a rest day lands ~250 kcal under a genuinely low TDEE — and the
// rest day after a 20-mile long run is when glycogen actually gets replaced.
export const FLOOR_FRACTION = 0.95;

// Turn the raw settings map (all strings, straight from /api/settings or the
// settings table) into typed numbers with defaults applied.
export function readProfile(raw) {
  const s = raw || {};
  const num = (k) => (s[k] === undefined || s[k] === null || s[k] === '' ? ENERGY_DEFAULTS[k] : Number(s[k]));
  return {
    height_cm: s.height_cm ? Number(s.height_cm) : null,
    age_years: s.age_years ? Number(s.age_years) : null,
    sex: s.sex || null,
    neat_factor: num('neat_factor'),
    goal_rate_lbs_per_week: num('goal_rate_lbs_per_week'),
    protein_g_per_kg: num('protein_g_per_kg'),
    fat_pct_kcal: num('fat_pct_kcal'),
    lift_minutes: num('lift_minutes'),
    lift_met: num('lift_met'),
    run_kcal_per_lb_mile: num('run_kcal_per_lb_mile'),
    fallback_calorie_target: Number(s.calorie_target || 2600),
    fallback_protein_target: Number(s.protein_target || 175),
    fallback_carb_target: Number(s.carb_target || 320),
    fallback_fat_target: Number(s.fat_target || 65),
    setting_weight_lbs: Number(s.body_weight_lbs || 0),
  };
}

export const hasProfile = (p) => !!(p && p.height_cm && p.age_years && p.sex);

// Gross energy expenditure for one day, before any goal adjustment.
export function dailyBurn(p, weightLbs, runMiles, isLiftDay) {
  const kg = weightLbs / LB_PER_KG;
  const bmr = 10 * kg + 6.25 * p.height_cm - 5 * p.age_years + (p.sex === 'male' ? 5 : -161);
  const neat = bmr * p.neat_factor - bmr; // the non-exercise slice, shown separately
  const run_kcal = (runMiles || 0) * weightLbs * p.run_kcal_per_lb_mile;
  // MET tables are gross; subtract 1 MET so we don't double-count resting burn.
  const lift_kcal = isLiftDay ? ((p.lift_met - 1) * 3.5 * kg / 200) * p.lift_minutes : 0;
  return { kg, bmr, neat, run_kcal, lift_kcal, tdee: bmr + neat + run_kcal + lift_kcal };
}

const r0 = (n) => Math.round(n);

// `week` is the 7 days of the training week as [{ run_miles, is_lift_day }].
// Supplying it lets the deficit come out of the WEEK rather than out of each day
// equally, so hard days keep their fuel. Omit it and the flat per-day
// adjustment is used instead.
export function computeTargets({ profile, weightLbs, runMiles = 0, isLiftDay = false, week }) {
  const p = profile;

  // Without height/age/sex there is no BMR to compute, so fall back to the
  // fixed targets rather than inventing a number.
  if (!weightLbs || !hasProfile(p)) {
    return {
      computed: false,
      reason: !weightLbs ? 'no body weight logged' : 'set height, age and sex in Settings',
      weight_lbs: weightLbs || 0,
      run_miles: runMiles,
      calorie_target: r0(p.fallback_calorie_target),
      protein_target: r0(p.fallback_protein_target),
      carb_target: r0(p.fallback_carb_target),
      fat_target: r0(p.fallback_fat_target),
    };
  }

  const { kg, bmr, neat, run_kcal, lift_kcal, tdee } = dailyBurn(p, weightLbs, runMiles, isLiftDay);
  const floor = bmr * p.neat_factor * FLOOR_FRACTION;
  const perDay = (p.goal_rate_lbs_per_week * KCAL_PER_LB_FAT) / 7;

  let calories;
  if (week && week.length) {
    const weekTdee = week.reduce(
      (a, d) => a + dailyBurn(p, weightLbs, d.run_miles || 0, !!d.is_lift_day).tdee, 0);
    const scale = weekTdee > 0 ? Math.max(0, (weekTdee + perDay * week.length) / weekTdee) : 1;
    calories = Math.max(floor, tdee * scale);
  } else {
    calories = Math.max(floor, tdee + perDay);
  }

  const protein_g = p.protein_g_per_kg * kg;
  const fat_g = (calories * (p.fat_pct_kcal / 100)) / 9;
  const carb_g = Math.max(0, (calories - protein_g * 4 - fat_g * 9) / 4);

  return {
    computed: true,
    weight_lbs: weightLbs,
    run_miles: runMiles,
    is_lift_day: isLiftDay,
    bmr: r0(bmr),
    neat: r0(neat),
    run_kcal: r0(run_kcal),
    lift_kcal: r0(lift_kcal),
    tdee: r0(tdee),
    adjustment: r0(calories - tdee),
    goal_rate_lbs_per_week: p.goal_rate_lbs_per_week,
    calorie_target: r0(calories),
    protein_target: r0(protein_g),
    carb_target: r0(carb_g),
    fat_target: r0(fat_g),
    // Echoed back so the client can recompute the whole thing itself when the
    // body weight changes while offline.
    week_context: week || null,
  };
}
