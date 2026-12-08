// Export / import a profile's run plan (the run_plan rows plus its anchors).
//
//   bin/gym run-plan-export [--profile <name>] [--out file.json] [--no-dates]
//   bin/gym run-plan-import <file.json> [--profile <name>] [--start YYYY-MM-DD] [--replace]
//
// Week numbers are relative: week 1 starts on the plan's start date (a Monday,
// stored as the `marathon_start_date` setting for historical reasons). Weeks past
// the last row wrap into the cycle that starts at `maintenance_cycle_start`, so
// the plan never runs out (see runForDate in server/index.mjs).
//
// Import start date: --start, else the file's start_date, else next Monday.
// A profile that already has a run plan is left alone unless --replace is
// given. Planned runs are not history (logged runs live in workouts), so
// replacing them loses nothing that was logged.
import { pathToFileURL } from 'node:url';
import { readFileSync, writeFileSync } from 'node:fs';
import { db } from '../server/db.mjs';
import { targetUser } from './_profile.mjs';

export const FORMAT = 'gymapp-run-plan/1';
const getSetting = (uid, key) => db.prepare('SELECT value FROM settings WHERE user_id = ? AND key = ?').get(uid, key)?.value ?? null;
const putSetting = db.prepare(`INSERT INTO settings (user_id, key, value) VALUES (?, ?, ?)
  ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value`);

export function exportRunPlan(db, uid, { dates = true } = {}) {
  return {
    format: FORMAT,
    ...(dates ? { start_date: getSetting(uid, 'marathon_start_date') } : {}),
    maintenance_cycle_start: Number(getSetting(uid, 'maintenance_cycle_start')) || null,
    runs: db.prepare('SELECT week, day_of_week, run_type, miles, title, description FROM run_plan WHERE user_id = ? ORDER BY week, day_of_week').all(uid),
  };
}

export function nextMonday(from = new Date()) {
  const d = new Date(Date.UTC(from.getFullYear(), from.getMonth(), from.getDate()));
  d.setUTCDate(d.getUTCDate() + (((8 - d.getUTCDay()) % 7) || 7));
  return d.toISOString().slice(0, 10);
}

export function importRunPlan(db, uid, plan, { start, replace = false } = {}) {
  if (plan?.format !== FORMAT) throw new Error(`not a ${FORMAT} file (format: ${plan?.format})`);
  const have = db.prepare('SELECT COUNT(*) c FROM run_plan WHERE user_id = ?').get(uid).c;
  if (have && !replace) throw new Error(`this profile already has a ${have}-row run plan; pass --replace to swap it`);
  const startDate = start ?? plan.start_date ?? nextMonday();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || new Date(startDate + 'T00:00:00Z').getUTCDay() !== 1) {
    throw new Error(`start date ${startDate} is not a Monday (YYYY-MM-DD)`);
  }
  for (const r of plan.runs) {
    if (r.day_of_week < 0 || r.day_of_week > 6 || r.week < 1) throw new Error(`bad row: week ${r.week} day ${r.day_of_week}`);
  }
  const ins = db.prepare('INSERT INTO run_plan (user_id, week, day_of_week, run_type, miles, title, description) VALUES (?, ?, ?, ?, ?, ?, ?)');
  db.exec('BEGIN');
  try {
    db.prepare('DELETE FROM run_plan WHERE user_id = ?').run(uid);
    for (const r of plan.runs) ins.run(uid, r.week, r.day_of_week, r.run_type, r.miles, r.title ?? '', r.description ?? '');
    putSetting.run(uid, 'marathon_start_date', startDate);
    putSetting.run(uid, 'maintenance_cycle_start', plan.maintenance_cycle_start ? String(plan.maintenance_cycle_start) : '');
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  return { rows: plan.runs.length, start: startDate };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [mode, ...rest] = process.argv.slice(2);
  const opt = (k) => (rest.includes(k) ? rest[rest.indexOf(k) + 1] : undefined);
  const user = targetUser(db);
  if (mode === 'export') {
    const json = JSON.stringify(exportRunPlan(db, user.id, { dates: !rest.includes('--no-dates') }), null, 2) + '\n';
    const out = opt('--out');
    if (out) { writeFileSync(out, json); console.error(`run plan of profile "${user.name}" written to ${out}`); } else process.stdout.write(json);
  } else if (mode === 'import' && rest[0] && !rest[0].startsWith('--')) {
    const r = importRunPlan(db, user.id, JSON.parse(readFileSync(rest[0], 'utf8')), { start: opt('--start'), replace: rest.includes('--replace') });
    console.log(`profile "${user.name}": ${r.rows} planned runs imported, week 1 starts ${r.start}`);
  } else {
    console.error('usage: run-plan.mjs export [--out f] [--no-dates] | import <file> [--start YYYY-MM-DD] [--replace]  [--profile <name>]');
    process.exit(2);
  }
}
