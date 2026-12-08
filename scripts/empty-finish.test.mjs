// Finishing a session with no logged sets must DELETE it, not save it.
//
// An accidental tap on Start followed by Finish was leaving empty "finished"
// workouts in the calendar and the history list. The rule lives in the PUT
// handler, so the test boots the server on a throwaway database and asks it.
//
// Run: node scripts/empty-finish.test.mjs
import { spawn } from 'node:child_process';
import { cpSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testEnv } from './_testenv.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 8732;
const dir = mkdtempSync(join(tmpdir(), 'gym-finish-'));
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

try {
  cpSync(join(ROOT, 'server'), join(dir, 'server'), { recursive: true, filter: (s) => !s.includes('node_modules') });
  symlinkSync(join(ROOT, 'server', 'node_modules'), join(dir, 'server', 'node_modules'));
  symlinkSync(join(ROOT, 'web'), join(dir, 'web'));
  server = spawn(process.execPath, ['server/index.mjs'], { cwd: dir, env: { ...testEnv({ GYM_DATA_DIR: join(dir, 'data') }), PORT: String(PORT) }, stdio: 'ignore' });
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(`${base}/api/settings`)).ok) break; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 100));
  }

  console.log('empty session');
  const empty = (await call('POST', '/api/workouts', { date: '2026-10-27' })).body;
  const fin = await call('PUT', `/api/workouts/${empty.id}`, { finished: true });
  check('finish answers ok with deleted flag', [fin.status, fin.body?.deleted], [200, true]);
  check('the workout is gone', (await call('GET', `/api/workouts/${empty.id}`)).status, 404);

  console.log('session with a set');
  const real = (await call('POST', '/api/workouts', { date: '2026-10-28' })).body;
  const set = await call('POST', `/api/workouts/${real.id}/sets`, { exercise_id: 'Barbell_Squat', set_number: 1, weight_lbs: 100, reps: 10, rir: 2 });
  check('set logged', set.status, 200);
  const fin2 = await call('PUT', `/api/workouts/${real.id}`, { finished: true });
  check('finish keeps it', [fin2.status, fin2.body?.deleted ?? null, !!fin2.body?.finished_at], [200, null, true]);
  check('still readable', (await call('GET', `/api/workouts/${real.id}`)).status, 200);

  console.log('notes-only save on an empty session (not finishing) is left alone');
  const draft = (await call('POST', '/api/workouts', { date: '2026-10-29' })).body;
  const note = await call('PUT', `/api/workouts/${draft.id}`, { notes: 'hi' });
  check('unfinished empty session survives a notes save', [note.status, note.body?.deleted ?? null], [200, null]);
} finally {
  server?.kill();
  rmSync(dir, { recursive: true, force: true });
}
console.log(fail ? `\n${fail} FAILED` : '\nall passed');
process.exit(fail ? 1 : 0);
