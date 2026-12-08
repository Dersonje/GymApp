// An RIR the player shows as picked must reach the database.
//
// The bug (a whole session could lose every RIR): the player sent
// the selected RIR only WITH the next set logged, then cleared it. Picking it
// after an exercise's last set — the natural "one RIR for the group" move —
// left it highlighted on screen and saved nowhere. The player now writes a
// tap straight onto every set already logged (re-POSTs: the sets endpoint
// upserts on workout + exercise + set_number) and every later set carries it.
// This replays that exact traffic against a throwaway server and reads back
// both the workout and the exercise history the "Last time" line renders.
//
// Run: node scripts/rir-save.test.mjs
import { spawn } from 'node:child_process';
import { cpSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { groupRir } from '../web/src/workoutReview.ts';
import { testEnv } from './_testenv.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 8734;
const dir = mkdtempSync(join(tmpdir(), 'gym-rir-'));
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
const EX = 'Bent_Over_Barbell_Row';
// what Player.postSet sends for a weight×reps row
const post = (wid, n, rir) => call('POST', `/api/workouts/${wid}/sets`, { exercise_id: EX, set_number: n, rir, weight_lbs: 100, reps: 10 });
const rirsOf = async (wid) => (await call('GET', `/api/workouts/${wid}`)).body.sets
  .filter((s) => s.exercise_id === EX).sort((a, b) => a.set_number - b.set_number).map((s) => s.rir);

try {
  cpSync(join(ROOT, 'server'), join(dir, 'server'), { recursive: true, filter: (s) => !s.includes('node_modules') });
  symlinkSync(join(ROOT, 'server', 'node_modules'), join(dir, 'server', 'node_modules'));
  symlinkSync(join(ROOT, 'web'), join(dir, 'web'));
  server = spawn(process.execPath, ['server/index.mjs'], { cwd: dir, env: { ...testEnv({ GYM_DATA_DIR: join(dir, 'data') }), PORT: String(PORT) }, stdio: 'ignore' });
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(`${base}/api/settings`)).ok) break; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 100));
  }

  console.log('RIR tapped after the last set (the original loss)');
  const w = (await call('POST', '/api/workouts', { date: '2026-12-01' })).body;
  for (const n of [1, 2, 3]) await post(w.id, n, null);
  check('sets in, no RIR yet', await rirsOf(w.id), [null, null, null]);
  await Promise.all([1, 2, 3].map((n) => post(w.id, n, 2)));   // the tap
  check('the tap lands on every logged set', await rirsOf(w.id), [2, 2, 2]);
  await Promise.all([1, 2, 3].map((n) => post(w.id, n, 1)));   // change of mind
  check('a changed value replaces it', await rirsOf(w.id), [1, 1, 1]);
  const sets = (await call('GET', `/api/workouts/${w.id}`)).body.sets;
  check('the amend did not duplicate sets', sets.filter((s) => s.exercise_id === EX).length, 3);
  check('weights and reps survive the amend', sets.filter((s) => s.exercise_id === EX).map((s) => [s.weight_lbs, s.reps]), [[100, 10], [100, 10], [100, 10]]);
  await call('PUT', `/api/workouts/${w.id}`, { finished: true });
  const h = (await call('GET', `/api/exercise-history/${EX}`)).body;
  check('"Last time" reads it back as one group RIR', groupRir(h.last_sets), 1);

  console.log('RIR picked mid-exercise, exercise cut short');
  const w2 = (await call('POST', '/api/workouts', { date: '2026-12-02' })).body;
  await post(w2.id, 1, null);
  await post(w2.id, 1, 3);                                       // tap after set 1
  await post(w2.id, 2, 3);                                       // set 2 carries it
  check('saved even though set 3 never came', await rirsOf(w2.id), [3, 3]);
} finally {
  server?.kill();
  rmSync(dir, { recursive: true, force: true });
}
console.log(fail ? `\n${fail} FAILED` : '\nall passed');
process.exit(fail ? 1 : 0);
