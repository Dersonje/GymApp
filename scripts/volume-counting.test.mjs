// Does a TIMED set count toward training volume?
//
// It must. A 45-second loaded carry is a working set for the traps and grip in
// exactly the way the dose-response literature means it; only the stopwatch
// differs. Both volume endpoints used to require `reps IS NOT NULL`, which made
// Farmer's Walk and Dead Hang invisible and understated traps by half.
//
// The rule lives in SQL inside route handlers, so the only honest way to test it
// is to boot the server on a throwaway database and ask it. Cardio must stay
// excluded — a treadmill run is not a resistance set.
//
// Run: node scripts/volume-counting.test.mjs
import { spawn } from 'node:child_process';
import { cpSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { testEnv } from './_testenv.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 8731;
const dir = mkdtempSync(join(tmpdir(), 'gym-vol-'));
let server;
let fail = 0;

const check = (label, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) { fail++; console.log(`  FAIL ${label}\n       got ${JSON.stringify(got)} want ${JSON.stringify(want)}`); }
  else console.log(`  ok   ${label}`);
};

try {
  cpSync(join(ROOT, 'server'), join(dir, 'server'), { recursive: true, filter: (s) => !s.includes('node_modules') });
  symlinkSync(join(ROOT, 'server', 'node_modules'), join(dir, 'server', 'node_modules'));
  // server/targets.mjs imports the shared energy model out of web/src, so the
  // web tree is a runtime dependency of the server, not just a build artefact.
  symlinkSync(join(ROOT, 'web'), join(dir, 'web'));

  // db.mjs creates data/ and builds the schema from scratch on first open, so
  // booting the server is what brings the database into existence.
  const boot = spawn(process.execPath, ['server/index.mjs'], {
    cwd: dir, env: { ...testEnv({ GYM_DATA_DIR: join(dir, 'data') }), PORT: String(PORT) }, stdio: 'ignore',
  });
  server = boot;
  // wait for the schema to exist, then load fixtures into the same file
  const dbPath = join(dir, 'data', 'gym.db');
  for (let i = 0; i < 60; i++) {
    try {
      const probe = await fetch(`http://127.0.0.1:${PORT}/api/settings`);
      if (probe.ok) break;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 100));
  }

  const d = new DatabaseSync(dbPath);
  d.exec('PRAGMA foreign_keys = ON');
  const uid = d.prepare('SELECT id FROM users ORDER BY id LIMIT 1').get()?.id
    ?? d.prepare("INSERT INTO users (name) VALUES ('T') RETURNING id").get().id;

  const ex = (id, name, prim, sec, cardio) => d.prepare(`INSERT OR REPLACE INTO exercises
    (id,name,equipment,category,primary_muscles,secondary_muscles,instructions,images,is_cardio,is_custom)
    VALUES (?,?,'barbell','strength',?,?,'[]','[]',?,1)`).run(id, name, JSON.stringify(prim), JSON.stringify(sec), cardio);
  // Names must match NO profile in web/src/activation.mjs ("Test Curl" would pick
  // up the curl profile's forearm credit), so these exercise the tag fallback's
  // plain 1.0 / 0.5 — the counting rule under test, not a movement profile.
  ex('T_Carry', 'Test Timed Hold', ['traps'], ['forearms'], 0);  // timed
  ex('T_Curl', 'Test Elbow Flex', ['biceps'], [], 0);             // rep-based
  ex('T_Run', 'Test Run', ['quadriceps'], ['calves'], 1);         // cardio, timed

  const today = new Date().toISOString().slice(0, 10);
  const w = d.prepare(`INSERT INTO workouts (user_id,date,template_id,template_name,started_at,finished_at)
    VALUES (?,?,NULL,'T',datetime('now'),datetime('now')) RETURNING id`).get(uid, today).id;
  const set = (exId, n, reps, dur) => d.prepare(`INSERT INTO workout_sets
    (user_id,workout_id,exercise_id,set_number,weight_lbs,reps,duration_s) VALUES (?,?,?,?,100,?,?)`)
    .run(uid, w, exId, n, reps, dur);
  for (let i = 1; i <= 3; i++) set('T_Carry', i, null, 45);   // 3 TIMED sets
  for (let i = 1; i <= 2; i++) set('T_Curl', i, 10, null);    // 2 rep sets
  for (let i = 1; i <= 4; i++) set('T_Run', i, null, 600);    // 4 cardio sets
  d.close();

  const vol = await (await fetch(`http://127.0.0.1:${PORT}/api/trends/muscle-volume?days=7`, {
    headers: { 'X-User-Id': String(uid) } })).json();

  console.log('per-muscle volume');
  check('a timed set counts 1.0 toward its primary muscle', vol.muscles.traps, 3);
  check('a timed set counts 0.5 toward its secondary muscle', vol.muscles.forearms, 1.5);
  check('rep-based sets still count', vol.muscles.biceps, 2);
  check('cardio is still excluded (primary)', vol.muscles.quadriceps ?? 0, 0);
  check('cardio is still excluded (secondary)', vol.muscles.calves ?? 0, 0);
  check('total_sets counts timed sets but not cardio', vol.total_sets, 5);

  const weeks = await (await fetch(`http://127.0.0.1:${PORT}/api/trends/volume?weeks=2`, {
    headers: { 'X-User-Id': String(uid) } })).json();
  const wk = weeks[weeks.length - 1] || {};
  console.log('weekly chart agrees');
  // The two endpoints must never disagree: the body map sits directly above the
  // bar chart and they are read as one picture.
  check('the history chart counts the same timed sets', wk.Back, 3);       // traps -> Back
  check('the history chart counts the same half-credit', wk.Forearms, 1.5);
  check('the history chart excludes cardio too', wk.Quads ?? 0, 0);
} finally {
  if (server) server.kill();
  rmSync(dir, { recursive: true, force: true });
}

console.log(fail ? `\n${fail} FAILED` : '\nall passed');
process.exit(fail ? 1 : 0);
