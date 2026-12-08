// Server correctness fixes, end to end against a throwaway database:
//
//   - "today" is the client's local day (X-Client-Date), not the server's UTC day
//   - POST /api/food-log and /api/foods are idempotent when given a client_id
//   - offline sessions keep their real started_at / finished_at
//   - PUT /api/templates/:id and PUT /api/schedule are all-or-nothing
//   - finishing an already-finished workout keeps its finished_at
//   - tape-measurement rows don't count as sessions/sets on the body map
//   - the oldest weekly-volume bucket is a whole Mon-Sun week
//   - the default profile is resolved per request (survives deleting profile 1)
//   - /api/export honours ?user=<id>
//   - malformed input is a 400 JSON error, never a 500 with a stack trace
//
// Each area runs in its own profile so their fixtures can't bleed into each
// other. GYMAPP_SERVER_SRC=<dir> runs the same assertions against another copy
// of server/ (e.g. a pre-fix snapshot, to see them fail).
//
// Run: node scripts/server-fixes.test.mjs
import { spawn } from 'node:child_process';
import { cpSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { testEnv } from './_testenv.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = process.env.GYMAPP_SERVER_SRC || join(ROOT, 'server');
const PORT = 8738;
const BASE = `http://127.0.0.1:${PORT}`;
const dir = mkdtempSync(join(tmpdir(), 'gym-fixes-'));
let server;
let fail = 0;

const check = (label, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) { fail++; console.log(`  FAIL ${label}\n       got ${JSON.stringify(got)} want ${JSON.stringify(want)}`); }
  else console.log(`  ok   ${label}`);
};

const addDays = (ds, n) => new Date(Date.parse(ds + 'T00:00:00Z') + n * 86400e3).toISOString().slice(0, 10);
const dow = (ds) => new Date(ds + 'T00:00:00Z').getUTCDay();
const mondayOf = (ds) => addDays(ds, -((dow(ds) + 6) % 7));
const sqlStamp = (ms) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ');

async function call(method, path, { uid, date, body, raw, headers = {} } = {}) {
  const h = { ...headers };
  if (uid != null) h['X-User-Id'] = String(uid);
  if (date) h['X-Client-Date'] = date;
  if (body !== undefined || raw !== undefined) h['Content-Type'] = 'application/json';
  const r = await fetch(BASE + path, { method, headers: h, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) });
  const text = await r.text();
  let json;
  try { json = JSON.parse(text); } catch { json = undefined; }
  return { status: r.status, json, text, headers: r.headers };
}
const get = (path, opts) => call('GET', path, opts);

try {
  cpSync(SRC, join(dir, 'server'), { recursive: true, filter: (s) => !s.includes('node_modules') });
  symlinkSync(join(ROOT, 'server', 'node_modules'), join(dir, 'server', 'node_modules'));
  // server/targets.mjs imports the shared energy model out of web/src.
  symlinkSync(join(ROOT, 'web'), join(dir, 'web'));

  server = spawn(process.execPath, ['server/index.mjs'], {
    cwd: dir, env: { ...testEnv({ GYM_DATA_DIR: join(dir, 'data') }), PORT: String(PORT), HTTPS_PORT: '8739', NODE_ENV: '' }, stdio: 'ignore',
  });
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(`${BASE}/api/settings`)).ok) break; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 100));
  }

  // Profiles: the boot-created one (lowest id) plus one per test area.
  const mk = async (name) => (await call('POST', '/api/users', { body: { name } })).json.id;
  const P = {};
  for (const n of ['today', 'idem', 'offline', 'atomic', 'refinish', 'measure', 'weekly', 'second']) P[n] = await mk(`T-${n}`);

  const dbPath = join(dir, 'data', 'gym.db');
  const d = new DatabaseSync(dbPath);
  d.exec('PRAGMA foreign_keys = ON');
  const ex = (id, name, prim, sec, category = 'strength') => d.prepare(`INSERT OR REPLACE INTO exercises
    (id,name,equipment,category,primary_muscles,secondary_muscles,instructions,images,is_cardio,is_custom)
    VALUES (?,?,'barbell',?,?,?,'[]','[]',0,1)`).run(id, name, category, JSON.stringify(prim), JSON.stringify(sec));
  // Names chosen to match no movement profile in web/src/activation.mjs.
  ex('T_Flex', 'Test Elbow Flex', ['biceps'], []);
  ex('T_Knee', 'Test Knee Extend', ['quadriceps'], []);
  ex('T_Tape', 'Test Tape Site', [], [], 'measurement');
  // a real tape-site name: "calf" matches the calf-raise profile in activation.mjs
  ex('T_TapeCalf', 'Calf girth', [], [], 'measurement');
  const workout = (uid, date, { template_id = null, started = null, finished = 'now' } = {}) => d.prepare(`
    INSERT INTO workouts (user_id,date,template_id,template_name,started_at,finished_at)
    VALUES (?,?,?,'T',COALESCE(?,datetime('now')),CASE WHEN ? = 'now' THEN datetime('now') ELSE ? END) RETURNING id`)
    .get(uid, date, template_id, started, finished, finished).id;
  const sets = (uid, wid, exId, n) => {
    for (let i = 1; i <= n; i++) d.prepare(`INSERT INTO workout_sets (user_id,workout_id,exercise_id,set_number,weight_lbs,reps)
      VALUES (?,?,?,?,100,10)`).run(uid, wid, exId, i);
  };

  const S = new Date().toISOString().slice(0, 10);   // the server's UTC day
  const C = addDays(S, -1);                           // the client's local day: the evening case

  // ---------------------------------------------------------------- bug 3
  console.log('X-Client-Date drives "today"');
  {
    const uid = P.today;
    sets(uid, workout(uid, addDays(C, -6)), 'T_Flex', 3);            // inside C's 7-day window, outside S's
    d.prepare('INSERT INTO food_log (user_id,date,name,calories) VALUES (?,?,?,500)').run(uid, addDays(C, -60), 'old');
    const tid = d.prepare("INSERT INTO session_templates (user_id,name) VALUES (?, 'Lift') RETURNING id").get(uid).id;
    sets(uid, workout(uid, addDays(C, -7), { template_id: tid }), 'T_Flex', 1);

    const mv = (await get('/api/trends/muscle-volume?days=7', { uid, date: C })).json;
    check('muscle-volume window ends on the client day', [mv.since, mv.until], [addDays(C, -6), C]);
    check('muscle-volume counts the session on the client window\'s first day', mv.sessions, 1);
    const mvNo = (await get('/api/trends/muscle-volume?days=7', { uid })).json;
    check('no header: window is the server UTC day, as before', [mvNo.since, mvNo.until], [addDays(S, -6), S]);
    const mvFar = (await get('/api/trends/muscle-volume?days=7', { uid, date: addDays(S, -5) })).json;
    check('a header more than 2 days off is ignored', mvFar.until, S);
    const mvBad = (await get('/api/trends/muscle-volume?days=7', { uid, date: '2026-02-30' })).json;
    check('a header that is not a real date is ignored', mvBad.until, S);

    check('/api/day defaults to the client day', (await get('/api/day', { uid, date: C })).json.date, C);
    check('/api/targets defaults to the client day', (await get('/api/targets', { uid, date: C })).json.date, C);
    check('/api/food-log defaults to the client day', (await get('/api/food-log', { uid, date: C })).json.date, C);
    check('/api/calendar defaults to the client month', (await get('/api/calendar', { uid, date: C })).json.month, C.slice(0, 7));
    const nut = (await get('/api/trends/nutrition?days=60', { uid, date: C })).json;
    check('nutrition window starts days before the client day', nut.map((r) => r.date), [addDays(C, -60)]);
    const dur = (await get('/api/trends/duration?weeks=1', { uid, date: C })).json;
    check('duration window starts weeks*7 before the client day', dur.map((r) => r.date), [addDays(C, -7)]);
    const volC = (await get('/api/trends/volume?weeks=1', { uid, date: C })).json;
    check('weekly volume window is anchored on the client day', volC.some((w) => w.week === mondayOf(addDays(C, -7))), true);
  }

  // ---------------------------------------------------------------- bug 4
  console.log('idempotent POSTs');
  {
    const uid = P.idem;
    const entry = { date: S, name: 'Gardettos', servings: 1, calories: 150, protein_g: 3, carbs_g: 20, fat_g: 6, client_id: 'log-1' };
    const a = await call('POST', '/api/food-log', { uid, body: entry });
    const b = await call('POST', '/api/food-log', { uid, body: entry });
    check('a replayed food-log POST returns the original response', b.text, a.text);
    const log = (await get(`/api/food-log?date=${S}`, { uid })).json;
    check('...and is not merged in a second time', log.entries.map((e) => [e.servings, e.calories]), [[1, 150]]);
    await call('POST', '/api/food-log', { uid, body: { ...entry, client_id: 'log-2' } });
    check('a new client_id still merges', (await get(`/api/food-log?date=${S}`, { uid })).json.entries.map((e) => e.servings), [2]);
    const { client_id: _, ...plain } = entry;
    await call('POST', '/api/food-log', { uid, body: plain });
    await call('POST', '/api/food-log', { uid, body: plain });
    check('without client_id it merges every time, as before', (await get(`/api/food-log?date=${S}`, { uid })).json.entries.map((e) => e.servings), [4]);

    const food = { name: 'Oats', calories: 150, client_id: 'food-1' };
    const f1 = await call('POST', '/api/foods', { uid, body: food });
    const f2 = await call('POST', '/api/foods', { uid, body: food });
    check('a replayed foods POST returns the same row', f2.json.id, f1.json.id);
    check('...and inserts only one food', (await get('/api/foods', { uid })).json.length, 1);
    check('client_id is scoped to the profile', (await call('POST', '/api/foods', { uid: P.today, body: food })).json.user_id, P.today);
    check('an over-long client_id is a 400', (await call('POST', '/api/foods', { uid, body: { ...food, client_id: 'x'.repeat(65) } })).status, 400);
    check('client_id is not stored on the food row', 'client_id' in f1.json, false);
    // the phone edited the queued food while its first send was in doubt
    const edited = { ...food, name: 'Steel-cut oats', calories: 170, protein_g: 6 };
    const f3 = await call('POST', '/api/foods', { uid, body: edited });
    check('a replay that carries an edit updates the row it created', [f3.json.id, f3.json.name, f3.json.calories, f3.json.protein_g], [f1.json.id, 'Steel-cut oats', 170, 6]);
    check('...still one food, holding the edit', (await get('/api/foods', { uid })).json.map((f) => f.name), ['Steel-cut oats']);
    check('...and replaying the edit again changes nothing', (await call('POST', '/api/foods', { uid, body: edited })).text, f3.text);
  }

  // ---------------------------------------------------------------- bug 6 + 9
  console.log('offline session timestamps');
  {
    const uid = P.offline;
    const tid = (await call('POST', '/api/templates', { uid, body: { name: 'Push' } })).json.id;
    const t0 = Date.now() - 50 * 60e3;
    const w = (await call('POST', '/api/workouts', { uid, body: { date: S, template_id: tid, started_at: new Date(t0).toISOString() } })).json;
    check('started_at from the client is kept', w.started_at, sqlStamp(t0));
    const again = (await call('POST', '/api/workouts', { uid, body: { date: S, template_id: tid, started_at: new Date().toISOString() } })).json;
    check('resuming does not move started_at', [again.resumed, again.started_at], [true, sqlStamp(t0)]);
    await call('POST', `/api/workouts/${w.id}/sets`, { uid, body: { exercise_id: 'T_Flex', set_number: 1, weight_lbs: 50, reps: 10 } });
    const t1 = t0 + 45 * 60e3;
    const fin = (await call('PUT', `/api/workouts/${w.id}`, { uid, body: { finished: true, finished_at: new Date(t1).toISOString() } })).json;
    check('finished_at from the client is kept', fin.finished_at, sqlStamp(t1));
    const durRow = (await get('/api/trends/duration?weeks=1', { uid })).json.find((r) => r.id === w.id);
    check('the session duration is the real 45 minutes', durRow?.minutes, 45);

    // bug 9: Finish again (e.g. a replayed request) keeps finished_at, updates notes
    const re = (await call('PUT', `/api/workouts/${w.id}`, { uid, body: { finished: true, notes: 'later' } })).json;
    check('re-finishing keeps finished_at', [re.finished_at, re.notes], [sqlStamp(t1), 'later']);

    // implausible client stamps fall back to now
    const near = (s) => Math.abs(Date.parse(s.replace(' ', 'T') + 'Z') - Date.now()) < 60e3;
    const tid2 = (await call('POST', '/api/templates', { uid, body: { name: 'Pull' } })).json.id;
    const fut = (await call('POST', '/api/workouts', { uid, body: { date: S, template_id: tid2, started_at: new Date(Date.now() + 3600e3).toISOString() } })).json;
    check('a started_at in the future falls back to now', near(fut.started_at), true);
    await call('POST', `/api/workouts/${fut.id}/sets`, { uid, body: { exercise_id: 'T_Flex', set_number: 1, weight_lbs: 50, reps: 10 } });
    const early = (await call('PUT', `/api/workouts/${fut.id}`, { uid, body: { finished: true, finished_at: new Date(Date.now() - 3600e3).toISOString() } })).json;
    check('a finished_at before started_at falls back to now', near(early.finished_at), true);
    const old = (await call('POST', '/api/workouts', { uid, body: { date: S, template_id: null, started_at: new Date(Date.now() - 90 * 86400e3).toISOString() } })).json;
    check('a started_at older than 60 days falls back to now', near(old.started_at), true);
    const junk = (await call('POST', '/api/workouts', { uid, body: { date: addDays(S, -1), template_id: null, started_at: 'yesterday' } })).json;
    check('an unparseable started_at falls back to now', near(junk.started_at), true);
  }

  // ---------------------------------------------------------------- bug 7
  console.log('atomic template + schedule writes');
  {
    const uid = P.atomic;
    const tid = (await call('POST', '/api/templates', { uid, body: { name: 'Legs' } })).json.id;
    await call('PUT', `/api/templates/${tid}`, { uid, body: { exercises: [{ exercise_id: 'T_Knee' }, { exercise_id: 'T_Flex' }] } });
    const bad = await call('PUT', `/api/templates/${tid}`, { uid, body: { name: 'Renamed', exercises: [{ exercise_id: 'T_Flex' }, { exercise_id: 'Nope_Exercise' }] } });
    check('an unknown exercise_id is a 400 naming it', [bad.status, /Nope_Exercise/.test(bad.json?.error ?? '')], [400, true]);
    const t = (await get(`/api/templates/${tid}`, { uid })).json;
    check('...and the template is untouched', [t.name, t.exercises.map((e) => e.exercise_id)], ['Legs', ['T_Knee', 'T_Flex']]);

    const before = (await get('/api/schedule', { uid })).json.map((r) => [r.day_of_week, r.kind, r.template_id]);
    const sb = await call('PUT', '/api/schedule', { uid, body: [
      { day_of_week: 1, kind: 'lift', template_id: tid, note: '' },
      { day_of_week: 2, kind: 'lift', template_id: 999999, note: '' },
    ] });
    check('a schedule with an unknown template is a 400', sb.status, 400);
    check('...and no day of it was written', (await get('/api/schedule', { uid })).json.map((r) => [r.day_of_week, r.kind, r.template_id]), before);
    const ok = await call('PUT', '/api/schedule', { uid, body: [{ day_of_week: 1, kind: 'lift', template_id: tid, note: 'A' }] });
    check('a valid schedule still saves', [ok.status, (await get('/api/schedule', { uid })).json.find((r) => r.day_of_week === 1).template_id], [200, tid]);
  }

  // ---------------------------------------------------------------- bug 10
  console.log('measurement sessions on the body map');
  {
    const uid = P.measure;
    sets(uid, workout(uid, S), 'T_Flex', 4);
    const tape = workout(uid, S);
    sets(uid, tape, 'T_Tape', 13);
    sets(uid, tape, 'T_TapeCalf', 2);
    const mv = (await get('/api/trends/muscle-volume?days=7', { uid })).json;
    check('a tape session adds no session and no sets', [mv.sessions, mv.total_sets], [1, 4]);
    check('a tape site credits no muscle on the body map', mv.muscles.calves ?? 0, 0);
    const vol = (await get('/api/trends/volume?weeks=1', { uid })).json;
    check('...nor on the weekly chart', vol.map((w) => w.Calves ?? 0), [0]);
  }

  // ---------------------------------------------------------------- bug 11
  console.log('whole oldest week in weekly volume');
  {
    const uid = P.weekly;
    // pick a client day (within the ±2 the server allows) whose cut-off isn't a Monday
    const day = [S, addDays(S, -1)].find((x) => dow(addDays(x, -7)) !== 1);
    const mon = mondayOf(addDays(day, -7));
    sets(uid, workout(uid, mon), 'T_Knee', 3);                 // the Monday, before the cut-off
    sets(uid, workout(uid, addDays(day, -7)), 'T_Knee', 2);    // the cut-off day itself
    const vol = (await get('/api/trends/volume?weeks=1', { uid, date: day })).json;
    check('the oldest bucket holds its whole Mon-Sun week', vol[0], { week: mon, Quads: 5 });
  }

  // ---------------------------------------------------------------- bug 14
  console.log('export picks the profile from ?user=');
  {
    check('?user= selects the profile', (await get(`/api/export?user=${P.idem}`)).json.profile.id, P.idem);
    check('the header wins over ?user=', (await get(`/api/export?user=${P.idem}`, { uid: P.today })).json.profile.id, P.today);
    check('an unknown ?user= falls back to the default', (await get('/api/export?user=99999')).json.profile.id, Math.min(...(await get('/api/users')).json.map((u) => u.id)));
    check('?user= is scoped to /api/export', (await get(`/api/foods?user=${P.idem}`)).json.length, 0);
  }

  // ---------------------------------------------------------------- bug 15
  console.log('malformed input');
  {
    const uid = P.offline;
    const wid = (await get('/api/workouts?limit=1', { uid })).json[0].id;
    for (const [m, p, extra] of [
      ['GET', '/api/day?date=garbage'],
      ['GET', '/api/day?date=2026-02-30'],
      ['GET', '/api/calendar?month=2026-13'],
      ['GET', '/api/workouts?limit=abc'],
      ['GET', '/api/targets?date=x'],
      ['GET', '/api/food-log?date=x'],
      ['GET', '/api/trends/volume?weeks=abc'],
      ['GET', '/api/trends/muscle-volume?days=abc'],
      ['GET', '/api/trends/nutrition?days=abc'],
      ['GET', '/api/trends/duration?weeks=abc'],
      ['POST', '/api/food-log', { raw: '{"date": ' }],
    ]) {
      const r = await call(m, p, { uid, ...extra });
      check(`${m} ${p} → 400 JSON, no stack`, [r.status, typeof r.json?.error, /\bat |\/home\//.test(r.text)], [400, 'string', false]);
    }
    const nb = await call('PUT', `/api/workouts/${wid}`, { uid });
    check('PUT /api/workouts/:id with no body is not a 500', [nb.status, nb.json?.id], [200, wid]);
    for (const p of ['/api/foods', '/api/food-log', '/api/workouts', '/api/templates', '/api/exercises', '/api/body-weight']) {
      check(`POST ${p} with no body is a 400, not a 500`, (await call('POST', p, { uid })).status, 400);
    }
    check('limit is clamped, not rejected', (await get('/api/workouts?limit=-5', { uid })).status, 200);
  }

  // ---------------------------------------------------------------- bug 13 (last: deletes profile 1)
  console.log('default profile after deleting the first one');
  {
    const first = Math.min(...(await get('/api/users')).json.map((u) => u.id));
    await call('DELETE', `/api/users/${first}`);
    const next = Math.min(...(await get('/api/users')).json.map((u) => u.id));
    const s = (await get('/api/settings')).json;
    check('a header-less read lands in the first remaining profile', s.calorie_target, '2400');
    const f = await call('POST', '/api/foods', { body: { name: 'Apple' } });
    check('a header-less write lands there too', [f.status, f.json?.user_id], [200, next]);
    const stale = await call('POST', '/api/foods', { uid: first, body: { name: 'Pear' } });
    check('a stale X-User-Id falls back the same way', [stale.status, stale.json?.user_id], [200, next]);
  }
  d.close();
} finally {
  if (server) server.kill();
  rmSync(dir, { recursive: true, force: true });
}

console.log(fail ? `\n${fail} FAILED` : '\nall passed');
process.exit(fail ? 1 : 0);
