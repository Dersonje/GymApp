// The plan-aware endpoints share weekDates() + planContext() in server/index.mjs.
// Guards: the weekly view is the Monday-to-Sunday week holding the date, a
// Sunday belongs to the week BEFORE it (not the next), every day carries a
// target, and /api/day, /api/calendar and /api/targets agree on a day's target.
//
// Boots the server on a throwaway DB (seeded by the server itself), port 8735.
// Run: node scripts/targets-week.test.mjs
import { spawn } from 'node:child_process';
import { cpSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testEnv } from './_testenv.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 8735;
const dir = mkdtempSync(join(tmpdir(), 'gym-week-'));
let server;
let fail = 0;
const check = (label, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) { fail++; console.log(`  FAIL ${label}\n       got ${JSON.stringify(got)} want ${JSON.stringify(want)}`); }
  else console.log(`  ok   ${label}`);
};
const base = `http://127.0.0.1:${PORT}`;
const get = async (p) => (await fetch(base + p)).json();

try {
  cpSync(join(ROOT, 'server'), join(dir, 'server'), { recursive: true, filter: (s) => !s.includes('node_modules') });
  symlinkSync(join(ROOT, 'server', 'node_modules'), join(dir, 'server', 'node_modules'));
  symlinkSync(join(ROOT, 'web'), join(dir, 'web'));
  server = spawn(process.execPath, ['server/index.mjs'], { cwd: dir, env: { ...testEnv({ GYM_DATA_DIR: join(dir, 'data') }), PORT: String(PORT), HTTPS_PORT: '8736', TLS_CERT: '/nonexistent' }, stdio: 'ignore' });
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(`${base}/api/settings`)).ok) break; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 100));
  }

  // a made-up body profile, so targets are computed per day rather than the flat fallback
  await fetch(base + '/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ height_cm: 170, age_years: 40, sex: 'female', body_weight_lbs: 150 }) });

  console.log('week = Monday..Sunday holding the date');
  const thu = await get('/api/targets?date=2026-12-03');
  const week = ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06'];
  check('a Thursday', thu.week.days.map((d) => d.date), week);
  check('the Monday itself', (await get('/api/targets?date=2026-11-30')).week.days.map((d) => d.date), week);
  check('a Sunday closes its week, not the next', (await get('/api/targets?date=2026-12-06')).week.days.map((d) => d.date), week);
  check('every day has a calorie target', thu.week.days.every((d) => d.calorie_target > 0), true);
  check('the week total is the sum of its days', thu.week.calorie_total, thu.week.days.reduce((a, d) => a + d.calorie_target, 0));

  console.log('the endpoints agree on a day');
  const day = await get('/api/day?date=2026-12-03');
  const cal = await get('/api/calendar?month=2026-12');
  const calDay = (cal.days ?? cal).find((d) => d.date === '2026-12-03');
  check('/api/day target = /api/targets target', day.targets?.calorie_target, thu.calorie_target);
  check('/api/calendar target = /api/targets target', calDay?.targets?.calorie_target ?? calDay?.calorie_target, thu.calorie_target);

  console.log('the shared schedule query keeps the template name (dayInfo needs it)');
  const send = (m, p, b) => fetch(base + p, { method: m, headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }).then((r) => r.json());
  const t = await send('POST', '/api/templates', { name: 'Upper B' });
  await send('PUT', '/api/schedule', [{ day_of_week: 4, kind: 'lift', template_id: t.id }]);
  check('a Thursday lift day names its template', (await get('/api/day?date=2026-12-03')).lift, { template_id: t.id, name: 'Upper B' });
  // the schedule now reaches the targets: lifting adds burn, so Thursday's target rises
  check('scheduling a lift raises that day\'s target', (await get('/api/targets?date=2026-12-03')).calorie_target > thu.calorie_target, true);
} finally {
  server?.kill();
  rmSync(dir, { recursive: true, force: true });
}
console.log(fail ? `\n${fail} FAILED` : '\nall passed');
process.exit(fail ? 1 : 0);
