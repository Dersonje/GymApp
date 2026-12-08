// Plain-language summary of the profile's run plan for the Settings page.
// Import-free (the plates.ts / workoutReview.ts pattern) so scripts/plan-summary.test.mjs
// can run it under node. Everything comes from the run_plan rows and the
// plan's start date: nothing about any particular race is written into the app.

export type PlanRow = { week: number; day_of_week: number; run_type: string; miles: number; title: string };
export type RunPlan = { start_date: string | null; maintenance_cycle_start: number | null; plan: PlanRow[] };
export type PlanSummary = {
  weeks: number;
  start: string | null;
  races: { title: string; week: number; date: string | null; miles: number }[];
  peakWeek: { week: number; miles: number } | null;
  loop: { from: number; to: number; miles: number[] } | null;
};

const DAY = 86400e3;

/** Date (YYYY-MM-DD) of a plan row: Monday of its week plus the day offset (Sunday ends the week). */
export function rowDate(start: string, week: number, dow: number): string {
  const d = new Date(start + 'T00:00:00Z');
  const t = d.getTime() + ((week - 1) * 7 + ((dow + 6) % 7)) * DAY;
  return new Date(t).toISOString().slice(0, 10);
}

export function summarizePlan(p: RunPlan | null | undefined): PlanSummary | null {
  const rows = p?.plan ?? [];
  if (!rows.length) return null;
  const start = p?.start_date || null;
  const byWeek = new Map<number, number>();
  for (const r of rows) byWeek.set(r.week, (byWeek.get(r.week) ?? 0) + (Number(r.miles) || 0));
  const weeks = Math.max(...byWeek.keys());
  let peakWeek: PlanSummary['peakWeek'] = null;
  for (const [week, miles] of byWeek) if (!peakWeek || miles > peakWeek.miles) peakWeek = { week, miles: Math.round(miles * 10) / 10 };
  const races = rows.filter((r) => r.run_type === 'race').sort((a, b) => a.week - b.week || a.day_of_week - b.day_of_week)
    .map((r) => ({ title: r.title || 'Race', week: r.week, date: start ? rowDate(start, r.week, r.day_of_week) : null, miles: r.miles }));
  const from = p?.maintenance_cycle_start ?? null;
  const loop = from && from <= weeks
    ? { from, to: weeks, miles: Array.from({ length: weeks - from + 1 }, (_, i) => Math.round((byWeek.get(from + i) ?? 0) * 10) / 10) }
    : null;
  return { weeks, start, races, peakWeek, loop };
}
