// Tape measurements run through the ordinary workout machinery — so the things
// that can quietly go wrong are the ordinary machinery mis-counting them: a
// reading showing up as lifting volume, a tape session being charted as a
// training session, or a reading not coming back for the next prefill.
//
// Boots the server on a throwaway database (the empty-finish.test.mjs pattern),
// installs the sites into it and asks the API.
//
// Run: node scripts/measurements.test.mjs
import { spawn } from 'node:child_process';
import { cpSync, mkdtempSync, rmSync, symlinkSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { installMeasurements, SITES } from './_measurements.mjs';
import { testEnv } from './_testenv.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 8733;
const dir = mkdtempSync(join(tmpdir(), 'gym-tape-'));
let server;
let fail = 0;
const check = (label, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) { fail++; console.log(`  FAIL ${label}\n       got ${JSON.stringify(got)} want ${JSON.stringify(want)}`); }
  else console.log(`  ok   ${label}`);
};
const base = `http://127.0.0.1:${PORT}`;
const call = async (method, path, body) => {
  const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const boot = async () => {
  server = spawn(process.execPath, ['server/index.mjs'], { cwd: dir, env: { ...testEnv({ GYM_DATA_DIR: join(dir, 'data') }), PORT: String(PORT) }, stdio: 'ignore' });
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(`${base}/api/settings`)).ok) return; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server did not come up');
};

try {
  cpSync(join(ROOT, 'server'), join(dir, 'server'), { recursive: true, filter: (s) => !s.includes('node_modules') });
  symlinkSync(join(ROOT, 'server', 'node_modules'), join(dir, 'server', 'node_modules'));
  symlinkSync(join(ROOT, 'web'), join(dir, 'web'));
  // first boot creates the schema (incl. the measure_in column) and the profile
  await boot();
  server.kill();
  await new Promise((r) => setTimeout(r, 300));

  console.log('install');
  const db = new DatabaseSync(join(dir, 'data', 'gym.db'));
  // a lift to contrast against, so the volume check has something to count
  db.prepare(`INSERT OR IGNORE INTO exercises (id, name, equipment, category, primary_muscles, secondary_muscles, is_cardio, is_custom)
    VALUES ('Barbell_Curl', 'Barbell Curl', 'barbell', 'strength', '["biceps"]', '["forearms"]', 0, 0)`).run();
  const uid = db.prepare('SELECT id FROM users ORDER BY id LIMIT 1').get().id;
  const first = installMeasurements(db, uid, join(dir, 'data', 'exercise-images'));
  check('ten sites added, template created', [first.added, first.created], [SITES.length, true]);
  const again = installMeasurements(db, uid, join(dir, 'data', 'exercise-images'));
  check('re-run adds nothing', [again.added, again.created, again.templateId], [0, false, first.templateId]);
  const imgOf = (id) => JSON.parse(db.prepare('SELECT images FROM exercises WHERE id = ?').get(id).images);
  check('every site has one content-hashed diagram on disk', SITES.map((s) => imgOf(s.id).length === 1 && /^Custom_Tape_\w+\/[0-9a-f]{8}\.svg$/.test(imgOf(s.id)[0]) && existsSync(join(dir, 'data', 'exercise-images', imgOf(s.id)[0]))), SITES.map(() => true));
  check('sites carry no muscles', db.prepare(`SELECT COUNT(*) c FROM exercises WHERE category = 'measurement' AND (primary_muscles != '[]' OR secondary_muscles != '[]')`).get().c, 0);
  const slots = db.prepare('SELECT exercise_id, target_sets, log_mode, rest_seconds FROM template_exercises WHERE template_id = ? ORDER BY position').all(first.templateId);
  check('slots are measure-mode, no rest, sides as sets', slots.map((s) => [s.log_mode, s.rest_seconds]), SITES.map(() => ['measure', 0]));
  check('bilateral sites log two sets', slots.map((s) => s.target_sets), SITES.map((s) => s.sides));
  db.close();
  await boot();

  console.log('a tape session');
  const tpl = (await call('GET', `/api/templates/${first.templateId}`)).body;
  check('template serves the diagram', tpl.exercises[0].images.length === 1 && tpl.exercises[0].images[0].startsWith('Custom_Tape_Neck/'), true);
  const w1 = (await call('POST', '/api/workouts', { date: '2026-10-01', template_id: first.templateId })).body;
  const set = await call('POST', `/api/workouts/${w1.id}/sets`, { exercise_id: 'Custom_Tape_Forearm', set_number: 1, measure_in: 9.5 });
  check('reading stored in inches', [set.status, set.body?.measure_in, set.body?.weight_lbs, set.body?.reps], [200, 9.5, null, null]);
  await call('POST', `/api/workouts/${w1.id}/sets`, { exercise_id: 'Custom_Tape_Forearm', set_number: 2, measure_in: 9.75 });
  await call('POST', `/api/workouts/${w1.id}/sets`, { exercise_id: 'Custom_Tape_Waist', set_number: 1, measure_in: 30 });
  // re-logging a side overwrites, like any set
  await call('POST', `/api/workouts/${w1.id}/sets`, { exercise_id: 'Custom_Tape_Waist', set_number: 1, measure_in: 30.25 });
  await call('PUT', `/api/workouts/${w1.id}`, { finished: true });
  const w2 = (await call('POST', '/api/workouts', { date: '2026-10-29', template_id: first.templateId })).body;
  await call('POST', `/api/workouts/${w2.id}/sets`, { exercise_id: 'Custom_Tape_Forearm', set_number: 1, measure_in: 9.625 });
  await call('POST', `/api/workouts/${w2.id}/sets`, { exercise_id: 'Custom_Tape_Forearm', set_number: 2, measure_in: 9.875 });
  await call('PUT', `/api/workouts/${w2.id}`, { finished: true });
  // and a real lift the same month
  const lift = (await call('POST', '/api/workouts', { date: '2026-10-28', template_id: first.templateId + 100 })).body;
  for (let i = 1; i <= 3; i++) await call('POST', `/api/workouts/${lift.id}/sets`, { exercise_id: 'Barbell_Curl', set_number: i, weight_lbs: 50, reps: 12 });
  await call('PUT', `/api/workouts/${lift.id}`, { finished: true });

  const hist = (await call('GET', '/api/exercise-history/Custom_Tape_Forearm')).body;
  check('history returns the latest readings per side for the prefill', hist.last_sets.map((s) => [s.set_number, s.measure_in]), [[1, 9.625], [2, 9.875]]);
  check('no PR best for a tape site (nothing to e1RM)', hist.best, null);

  const meas = (await call('GET', '/api/trends/measurements')).body;
  check('two sites charted', meas.map((m) => [m.exercise_id, m.sides]).sort(), [['Custom_Tape_Forearm', 2], ['Custom_Tape_Waist', 1]]);
  const fa = meas.find((m) => m.exercise_id === 'Custom_Tape_Forearm');
  check('forearm: left/right per date, oldest first', fa.points, [{ date: '2026-10-01', left: 9.5, right: 9.75 }, { date: '2026-10-29', left: 9.625, right: 9.875 }]);
  check('waist: the overwritten reading, single side', meas.find((m) => m.exercise_id === 'Custom_Tape_Waist').points, [{ date: '2026-10-01', left: 30.25 }]);

  const vol = (await call('GET', '/api/trends/volume?weeks=52')).body;
  check('weekly volume sees only the curl', vol.map((w) => Object.keys(w).filter((k) => k !== 'week').sort()), [['Biceps', 'Forearms']]);
  const mv = (await call('GET', '/api/trends/muscle-volume?days=365')).body;
  check('body map has no tape in it', Object.keys(mv.muscles || mv).filter((k) => /tape|neck|waist/i.test(k)), []);

  const dur = (await call('GET', '/api/trends/duration?weeks=52')).body;
  check('duration trend: the lift only, with its counts', dur.map((d) => [d.id, d.sets, d.exercises, typeof d.minutes]), [[lift.id, 3, 1, 'number']]);

  console.log('empty tape session is discarded like any other');
  const w3 = (await call('POST', '/api/workouts', { date: '2026-10-30', template_id: first.templateId })).body;
  check('finish with no readings deletes it', (await call('PUT', `/api/workouts/${w3.id}`, { finished: true })).body?.deleted, true);
} finally {
  server?.kill();
  rmSync(dir, { recursive: true, force: true });
}
console.log(fail ? `\n${fail} FAILED` : '\nall passed');
process.exit(fail ? 1 : 0);
