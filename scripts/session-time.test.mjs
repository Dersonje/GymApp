// Guards for the home page's "how long will this take" estimate
// (web/src/sessionTime.ts + GET /api/trends/session-times).
//
// The number has two sources and a hand-over between them:
//
//   - the PLAN: sets x working time, the rests the player will really hand out
//     (a superset rests once per round, never after the last set), and a setup
//     allowance per exercise;
//   - the session's own AVERAGE finish time.
//
// A session never run is all plan. Every finished run moves a tenth of the
// weight onto the average; the tenth makes it entirely the average, and from
// the eleventh on the oldest run rolls out of the window. That hand-over is
// what most of this file pins down — first on the pure function, then end to
// end: twelve sessions started, logged and finished through the real API, the
// estimate re-read after each.
//
// Also covered: what must NOT move the estimate (a session left open
// overnight, a stray tap on Start, one abandoned early), and what happens when
// the template changes after the history was made.
//
// Run: node scripts/session-time.test.mjs   (Node 24 strips the .ts types)
import { spawn } from 'node:child_process';
import { cpSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { testEnv } from './_testenv.mjs';
import {
  CARDIO_SET_S, HISTORY_SESSIONS, MAX_SESSION_S, MEASURE_SET_S, SEC_PER_REP, SET_OVERHEAD_S, SETUP_S, TIMED_SET_S,
  estimateBasis, estimateLabel, estimateSession, loggedSeconds, modelSeconds, plannedSeconds,
} from '../web/src/sessionTime.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let fail = 0;
const check = (label, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) { fail++; console.log(`  FAIL ${label}\n       got ${JSON.stringify(got)}\n      want ${JSON.stringify(want)}`); }
  else console.log(`  ok   ${label}`);
};
const near = (label, got, want, tol = 1e-6) => {
  const ok = typeof got === 'number' && Math.abs(got - want) <= tol;
  if (!ok) { fail++; console.log(`  FAIL ${label}\n       got ${got}\n      want ${want}`); }
  else console.log(`  ok   ${label}`);
};
const truthy = (label, v) => check(label, !!v, true);

const slot = (exercise_id, target_sets, rep_low, rep_high, rest_seconds, o = {}) =>
  ({ exercise_id, target_sets, rep_low, rep_high, rest_seconds, log_mode: 'weight_reps', superset_group: null, ...o });
// one set of an lo-hi rep exercise, without rest or setup
const setS = (lo, hi) => ((lo + hi) / 2) * SEC_PER_REP + SET_OVERHEAD_S;

// ------------------------------------------------------------------ the plan
console.log('plan: sets, rests and setup');
{
  check('straight sets rest between sets, not after the last',
    plannedSeconds([slot('A', 3, 8, 12, 90)]), SETUP_S + 3 * setS(8, 12) + 2 * 90);
  check('one set has no rest at all', plannedSeconds([slot('A', 1, 8, 12, 90)]), SETUP_S + setS(8, 12));
  check('a longer rest costs exactly its difference',
    plannedSeconds([slot('A', 4, 6, 10, 210)]) - plannedSeconds([slot('A', 4, 6, 10, 90)]), 3 * 120);
  check('more reps cost their working time',
    plannedSeconds([slot('A', 3, 12, 20, 60)]) - plannedSeconds([slot('A', 3, 8, 12, 60)]), 3 * 6 * SEC_PER_REP);

  const pair = [slot('A', 4, 6, 10, 90, { superset_group: 1 }), slot('B', 4, 8, 12, 150, { superset_group: 1 })];
  check('a superset rests once per round, at the longer of the two rests',
    plannedSeconds(pair), 2 * SETUP_S + 4 * setS(6, 10) + 4 * setS(8, 12) + 3 * 150);
  const straight = pair.map((s) => ({ ...s, superset_group: null }));
  check('…which is what pairing saves over straight sets',
    plannedSeconds(straight) - plannedSeconds(pair), (3 * 90 + 3 * 150) - 3 * 150);
  const uneven = [slot('A', 3, 8, 12, 90, { superset_group: 2 }), slot('B', 4, 8, 12, 90, { superset_group: 2 })];
  check('uneven superset: the longer member decides the number of rests',
    plannedSeconds(uneven), 2 * SETUP_S + 7 * setS(8, 12) + 3 * 90);
  check('a lone slot carrying a group number is plain straight sets',
    plannedSeconds([slot('A', 3, 8, 12, 90, { superset_group: 5 })]), plannedSeconds([slot('A', 3, 8, 12, 90)]));

  check('timed holds use the default hold',
    plannedSeconds([slot('Hang', 2, null, null, 90, { log_mode: 'weight_time' })]), SETUP_S + 2 * (TIMED_SET_S + SET_OVERHEAD_S) + 90);
  check('a cardio finisher is its own block',
    plannedSeconds([slot('Row', 1, null, null, 0, { log_mode: 'time_distance' })]), SETUP_S + CARDIO_SET_S + SET_OVERHEAD_S);
  check('tape readings carry no setup or overhead',
    plannedSeconds([slot('Tape', 2, null, null, 0, { log_mode: 'measure' })]), 2 * MEASURE_SET_S);
  check('a slot with no sets costs nothing', modelSeconds([slot('A', 3, 8, 12, 90), slot('B', 3, 8, 12, 90)], [3, 0]), plannedSeconds([slot('A', 3, 8, 12, 90)]));
  check('an empty template is zero', plannedSeconds([]), 0);
  check('slots add up', plannedSeconds([slot('A', 3, 8, 12, 90), slot('B', 4, 6, 10, 150)]),
    plannedSeconds([slot('A', 3, 8, 12, 90)]) + plannedSeconds([slot('B', 4, 6, 10, 150)]));
}

// A realistic day: two supersets, straight sets, a timed carry.
const DAY = [
  slot('Bench', 4, 6, 10, 90, { superset_group: 1 }),
  slot('Row', 4, 8, 12, 150, { superset_group: 1 }),
  slot('Lateral', 4, 12, 20, 90),
  slot('Curl', 3, 8, 12, 90, { superset_group: 2 }),
  slot('Extension', 3, 8, 12, 90, { superset_group: 2 }),
  slot('Carry', 3, null, null, 120, { log_mode: 'weight_time' }),
];
const P = plannedSeconds(DAY);
const full = Object.fromEntries(DAY.map((s) => [s.exercise_id, s.target_sets]));
const run = (seconds, sets = full) => ({ seconds, sets });

// --------------------------------------------------------------- the roll
console.log('the roll: plan hands over to the average a tenth per session');
{
  const A = P + 1200;                        // every real session ran 20 min over the plan
  check('a completed session is priced at exactly the plan', loggedSeconds(DAY, full), P);
  const e0 = estimateSession(DAY, []);
  check('no history: all plan', [e0.seconds, e0.weight, e0.sessions, e0.history_s], [P, 0, 0, null]);
  check('no history argument at all: all plan', estimateSession(DAY).seconds, P);

  let prev = P;
  let rising = true;
  for (let n = 1; n <= HISTORY_SESSIONS; n++) {
    const e = estimateSession(DAY, Array.from({ length: n }, () => run(A)));
    near(`after ${n} session${n === 1 ? '' : 's'}: ${n * 10}% average, ${100 - n * 10}% plan`, e.seconds, P + (n / 10) * (A - P));
    if (e.weight !== n / 10 || e.sessions !== n) { fail++; console.log(`  FAIL weight after ${n}: ${e.weight}`); }
    if (!(e.seconds > prev)) rising = false;
    prev = e.seconds;
  }
  truthy('each session moves the estimate further toward the average', rising);
  const e10 = estimateSession(DAY, Array.from({ length: 10 }, () => run(A)));
  check('at ten sessions the plan has no say left', [e10.seconds, e10.weight], [A, 1]);
  for (const n of [11, 15, 40]) {
    const e = estimateSession(DAY, Array.from({ length: n }, () => run(A)));
    check(`after ${n} sessions it is still exactly the average`, [e.seconds, e.weight, e.sessions], [A, 1, 10]);
  }
  // The same hand-over when sessions run SHORTER than the plan.
  const e5 = estimateSession(DAY, Array.from({ length: 5 }, () => run(P - 600)));
  near('faster than planned pulls the estimate down just the same', e5.seconds, P - 300);

  // With an unchanged template the history term is the plain mean of real times.
  const mixed = [4000, 4300, 4600, 3900, 5200, 4100, 4800, 4400, 4250, 4450];
  const mean = mixed.reduce((a, b) => a + b, 0) / mixed.length;
  near('ten sessions of different lengths: the estimate is their mean', estimateSession(DAY, mixed.map((s) => run(s))).seconds, mean);
  const three = estimateSession(DAY, mixed.slice(0, 3).map((s) => run(s)));
  near('three sessions: history is the mean of those three', three.history_s, (4000 + 4300 + 4600) / 3);
  near('…and carries 30% of the estimate', three.seconds, 0.7 * P + 0.3 * (4000 + 4300 + 4600) / 3);
}

console.log('the roll: past ten, the oldest session drops out');
{
  const old = Array.from({ length: 10 }, () => run(3600));
  near('ten at 60 min', estimateSession(DAY, old).seconds, 3600);
  // newest first: one new 70-minute session pushes one 60-minute session out
  near('one new 70 min session replaces one of the ten', estimateSession(DAY, [run(4200), ...old]).seconds, (4200 + 9 * 3600) / 10);
  for (let k = 2; k <= 10; k++) {
    const hist = [...Array.from({ length: k }, () => run(4200)), ...old];
    near(`${k} new sessions: ${k} of the ten are new`, estimateSession(DAY, hist).seconds, (k * 4200 + (10 - k) * 3600) / 10);
  }
  near('twelve new ones: nothing of the old pace is left', estimateSession(DAY, [...Array.from({ length: 12 }, () => run(4200)), ...old]).seconds, 4200);
  // order matters: the window is the NEWEST ten, wherever the slow ones sit
  const slowOldest = [...Array.from({ length: 10 }, () => run(3600)), run(9000), run(9000)];
  near('two slow sessions older than the window are ignored', estimateSession(DAY, slowOldest).seconds, 3600);
  const slowNewest = [run(9000), run(9000), ...Array.from({ length: 10 }, () => run(3600))];
  near('the same two, newest, are in it', estimateSession(DAY, slowNewest).seconds, (2 * 9000 + 8 * 3600) / 10);
}

console.log('sessions that are not sessions do not count');
{
  const good = run(4500);
  const junk = [
    ['left open overnight', run(MAX_SESSION_S + 1)],
    ['no start stamp (null duration)', run(null)],
    ['zero duration', run(0)],
    ['negative duration', run(-300)],
    ['a stray tap: two sets', run(900, { Bench: 2 })],
    ['abandoned a third of the way in', run(1500, { Bench: 4, Row: 4 })],
    ['nothing logged', run(3000, {})],
  ];
  for (const [what, j] of junk) {
    const e = estimateSession(DAY, [j]);
    check(`${what}: still all plan`, [e.seconds, e.sessions, e.weight], [P, 0, 0]);
  }
  check('exactly at the six-hour limit still counts', estimateSession(DAY, [run(MAX_SESSION_S)]).sessions, 1);
  const e = estimateSession(DAY, [junk[0][1], good, junk[4][1], good, junk[1][1]]);
  check('junk between real sessions neither counts nor shifts the weight', [e.sessions, e.weight, e.history_s], [2, 0.2, 4500]);
  // junk must not use up places in the window either
  const padded = [...Array.from({ length: 8 }, () => junk[0][1]), ...Array.from({ length: 10 }, () => good)];
  check('eight junk rows ahead of ten real ones: all ten still found', [estimateSession(DAY, padded).sessions, estimateSession(DAY, padded).seconds], [10, 4500]);
}

console.log('the template changed after the history was made');
{
  // Ten finished runs of the day as it used to be, then two slots are added.
  const before = estimateSession(DAY, Array.from({ length: 10 }, () => run(4800)));
  check('ten runs of the current template: their real time', before.seconds, 4800);
  const grown = [...DAY, slot('WristCurl', 3, 10, 15, 60, { superset_group: 3 }), slot('WristExt', 3, 10, 15, 60, { superset_group: 3 })];
  const Pg = plannedSeconds(grown);
  const after = estimateSession(grown, Array.from({ length: 10 }, () => run(4800)));
  truthy('adding work raises the estimate even when it is entirely history', after.seconds > 4800);
  near('…by the plan\'s own ratio', after.seconds, 4800 * (Pg / P));
  check('the old runs still count as ten', [after.sessions, after.weight], [10, 1]);
  // once the new template is actually run, real times take over again
  const fullG = Object.fromEntries(grown.map((s) => [s.exercise_id, s.target_sets]));
  near('ten runs of the new template: their real time, unscaled',
    estimateSession(grown, Array.from({ length: 10 }, () => run(5700, fullG))).seconds, 5700);

  // A session cut short (but past half) is scaled up to the full plan.
  const short = { ...full, Carry: 0, Extension: 0, Curl: 0 };
  const did = loggedSeconds(DAY, short);
  truthy('fixture covers more than half the plan', did >= P * 0.5 && did < P);
  near('a session cut short is scaled to the whole plan', estimateSession(DAY, [run(3000, short)]).history_s, 3000 * (P / did));

  // A swap: a set logged on an exercise the template doesn't hold still took time.
  const swapped = { ...full, Lateral: 0, CableLateral: 4 };
  truthy('a swapped-in exercise is priced, not dropped', loggedSeconds(DAY, swapped) > loggedSeconds(DAY, { ...full, Lateral: 0 }));
  near('a like-for-like swap leaves the session near its real time',
    estimateSession(DAY, [run(4500, swapped)]).history_s, 4500, 4500 * 0.06);
  // Extra sets beyond the target count too.
  truthy('an extra set makes the logged session longer than the plan', loggedSeconds(DAY, { ...full, Lateral: 5 }) > P);
  check('an exercise listed twice is counted once',
    loggedSeconds([slot('A', 3, 8, 12, 90), slot('A', 3, 8, 12, 90)], { A: 3 }), plannedSeconds([slot('A', 3, 8, 12, 90)]));
}

console.log('what the home page prints');
{
  check('rounds to five minutes', [estimateLabel(4490), estimateLabel(4350), estimateLabel(4649), estimateLabel(4651)], ['~75 min', '~75 min', '~75 min', '~80 min']);
  check('never prints zero', estimateLabel(20), '~5 min');
  truthy('basis, no history: says it is from sets and rest', /sets and rest/.test(estimateBasis(estimateSession(DAY, []))));
  check('basis, three sessions', estimateBasis(estimateSession(DAY, [run(4500), run(4500), run(4500)])),
    '30% your average over 3 sessions, 70% sets and rest times.');
  check('basis, one session', estimateBasis(estimateSession(DAY, [run(4500)])), '10% your average over 1 session, 90% sets and rest times.');
  check('basis, ten or more', estimateBasis(estimateSession(DAY, Array.from({ length: 14 }, () => run(4500)))), 'Average of your last 10 sessions.');
}

// ------------------------------------------------- end to end, real server
const PORT = 8741;
const BASE = `http://127.0.0.1:${PORT}`;
const dir = mkdtempSync(join(tmpdir(), 'gym-time-'));
let server;
async function call(method, path, { uid, body } = {}) {
  const h = {};
  if (uid != null) h['X-User-Id'] = String(uid);
  if (body !== undefined) h['Content-Type'] = 'application/json';
  const r = await fetch(BASE + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  let json;
  try { json = JSON.parse(text); } catch { json = undefined; }
  return { status: r.status, json };
}

try {
  cpSync(join(ROOT, 'server'), join(dir, 'server'), { recursive: true, filter: (s) => !s.includes('node_modules') });
  symlinkSync(join(ROOT, 'server', 'node_modules'), join(dir, 'server', 'node_modules'));
  symlinkSync(join(ROOT, 'web'), join(dir, 'web'));
  server = spawn(process.execPath, ['server/index.mjs'], {
    cwd: dir, env: { ...testEnv({ GYM_DATA_DIR: join(dir, 'data') }), PORT: String(PORT), HTTPS_PORT: '8742', NODE_ENV: '' }, stdio: 'ignore',
  });
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(`${BASE}/api/settings`)).ok) break; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  const uid = (await call('POST', '/api/users', { body: { name: 'T-time' } })).json.id;
  const other = (await call('POST', '/api/users', { body: { name: 'T-time-other' } })).json.id;
  const d = new DatabaseSync(join(dir, 'data', 'gym.db'));
  d.exec('PRAGMA foreign_keys = ON');
  for (const s of DAY) {
    d.prepare(`INSERT OR REPLACE INTO exercises (id,name,equipment,category,primary_muscles,secondary_muscles,instructions,images,is_cardio,is_custom)
               VALUES (?,?,'barbell','strength','[]','[]','[]','[]',0,1)`).run('T_' + s.exercise_id, 'Time Test ' + s.exercise_id);
  }
  const tid = (await call('POST', '/api/templates', { uid, body: { name: 'Timed Day' } })).json.id;
  const saved = await call('PUT', `/api/templates/${tid}`, { uid, body: { name: 'Timed Day', exercises: DAY.map((s) => ({ ...s, exercise_id: 'T_' + s.exercise_id })) } });
  check('template saved', [saved.status, saved.json?.exercises?.length], [200, DAY.length]);

  const estimate = async (who = uid) => {
    const tpl = (await call('GET', `/api/templates/${tid}`, { uid })).json;
    const times = (await call('GET', '/api/trends/session-times', { uid: who })).json;
    return { e: estimateSession(tpl.exercises, times[tid] ?? []), rows: times[tid] ?? [], times };
  };
  const iso = (ms) => new Date(ms).toISOString();
  const day = (ms) => iso(ms).slice(0, 10);
  // Start, log and finish one session through the API, `minutes` long.
  const session = async (startMs, minutes, { sets = DAY, finish = true, who = uid } = {}) => {
    const w = (await call('POST', '/api/workouts', { uid: who, body: { date: day(startMs), template_id: tid, started_at: iso(startMs) } })).json;
    for (const s of sets) {
      for (let n = 1; n <= s.target_sets; n++) {
        await call('POST', `/api/workouts/${w.id}/sets`, { uid: who, body: { exercise_id: 'T_' + s.exercise_id, set_number: n, weight_lbs: 100, reps: 10 } });
      }
    }
    if (finish) await call('PUT', `/api/workouts/${w.id}`, { uid: who, body: { finished: true, finished_at: iso(startMs + minutes * 60e3) } });
    return w.id;
  };

  console.log('end to end: the route');
  const fresh = await estimate();
  check('the plan computed from the served template matches the fixture', fresh.e.planned_s, P);
  check('no sessions yet: empty, all plan', [fresh.rows.length, fresh.e.seconds, fresh.e.weight], [0, P, 0]);

  // Twelve sessions on twelve consecutive days, oldest first. Lengths differ so
  // the average is a real average and the window's contents are visible.
  const t0 = Date.now() - 20 * 86400e3;
  const lengths = [70, 80, 75, 90, 85, 78, 82, 88, 76, 84, 100, 60];
  console.log('end to end: twelve finished sessions, estimate re-read after each');
  for (let i = 0; i < lengths.length; i++) {
    await session(t0 + i * 86400e3, lengths[i]);
    const { e, rows } = await estimate();
    const n = i + 1;
    const window = lengths.slice(Math.max(0, n - 10), n);
    const avg = (window.reduce((a, b) => a + b, 0) / window.length) * 60;
    const w = Math.min(n, 10) / 10;
    check(`session ${n}: route returns ${n}, newest first`, [rows.length, rows[0].seconds], [n, lengths[i] * 60]);
    near(`session ${n}: ${Math.round(w * 100)}% average of ${window.length}`, e.seconds, (1 - w) * P + w * avg);
    if (e.weight !== w) { fail++; console.log(`  FAIL session ${n} weight ${e.weight}`); }
  }
  {
    const { e } = await estimate();
    near('the first two sessions (70, 80 min) have rolled out of the ten', e.seconds, (lengths.slice(2).reduce((a, b) => a + b, 0) / 10) * 60);
    check('…and the plan no longer contributes', e.weight, 1);
  }

  console.log('end to end: what the route leaves in and out');
  {
    const base = await estimate();
    const row = base.rows[0];
    const byName = (o) => Object.entries(o).sort(([x], [y]) => x.localeCompare(y));
    check('a row carries per-exercise set counts', byName(row.sets), byName(Object.fromEntries(DAY.map((s) => ['T_' + s.exercise_id, s.target_sets]))));
    check('…and its date', row.date, day(t0 + 11 * 86400e3));

    await session(t0 + 13 * 86400e3, 45, { finish: false });
    check('an unfinished session is not history', (await estimate()).rows.length, base.rows.length);

    // finished, but with no start stamp: no duration to speak of
    const wid = await session(t0 + 14 * 86400e3, 50);
    d.prepare('UPDATE workouts SET started_at = NULL WHERE id = ?').run(wid);
    check('a session with no start stamp is left out', (await estimate()).rows.length, base.rows.length);

    // left open for two days: returned (the record is the record), ignored by the estimate
    const open = await session(t0 + 15 * 86400e3, 2 * 1440);
    const withOpen = await estimate();
    check('a two-day "session" is returned by the route', [withOpen.rows.length, withOpen.rows[0].id, withOpen.rows[0].seconds], [base.rows.length + 1, open, 2 * 86400]);
    near('…and ignored by the estimate', withOpen.e.seconds, base.e.seconds);

    // a run (no template) and another profile's lifting don't appear
    const runW = (await call('POST', '/api/workouts', { uid, body: { date: day(t0 + 16 * 86400e3), template_id: null, started_at: iso(t0 + 16 * 86400e3) } })).json;
    await call('POST', `/api/workouts/${runW.id}/sets`, { uid, body: { exercise_id: 'T_Bench', set_number: 1, duration_s: 1800, distance_m: 5000 } });
    await call('PUT', `/api/workouts/${runW.id}`, { uid, body: { finished: true, finished_at: iso(t0 + 16 * 86400e3 + 30 * 60e3) } });
    const after = await estimate();
    check('a run adds no key and no row', [Object.keys(after.times), after.rows.length], [[String(tid)], withOpen.rows.length]);
    check('another profile sees none of it', Object.keys((await estimate(other)).times), []);

    const capped = (await call('GET', '/api/trends/session-times?per=4', { uid })).json[tid];
    check('per= caps the rows per template, keeping the newest', [capped.length, capped[0].id], [4, open]);
    check('a malformed per is a 400, not a crash', (await call('GET', '/api/trends/session-times?per=abc', { uid })).status, 400);
  }

  console.log('end to end: editing the template moves an all-history estimate');
  {
    const before = (await estimate()).e;
    const tpl = (await call('GET', `/api/templates/${tid}`, { uid })).json;
    const more = tpl.exercises.map((x) => ({ ...x }));
    more[2].target_sets = 6;                      // laterals 4 -> 6 sets, nothing else touched
    await call('PUT', `/api/templates/${tid}`, { uid, body: { name: tpl.name, notes: tpl.notes, exercises: more } });
    const after = (await estimate()).e;
    truthy('two more sets: the plan grows', after.planned_s > before.planned_s);
    near('…and so does the estimate, by the same ratio', after.seconds / before.seconds, after.planned_s / before.planned_s, 1e-9);
    check('still entirely history', after.weight, 1);
  }
  d.close();
} finally {
  if (server) server.kill();
  rmSync(dir, { recursive: true, force: true });
}

// ---------------------------------------------- the shipped example program
// Every template in programs/example.json gets a sane plan-only estimate (no history).
console.log('example program');
{
  const program = JSON.parse(readFileSync(join(ROOT, 'programs', 'example.json'), 'utf8'));
  for (const t of program.templates) {
    const slots = t.slots.map((s) => ({ exercise_id: s.exercise_id, target_sets: s.sets, rep_low: s.rep_low, rep_high: s.rep_high,
      rest_seconds: s.rest_seconds, log_mode: s.log_mode, superset_group: s.superset_group }));
    const e = estimateSession(slots, []);
    const sane = Number.isFinite(e.seconds) && e.seconds > 600 && e.seconds < MAX_SESSION_S && e.sessions === 0 && e.history_s == null;
    truthy(`${t.name}: ${estimateLabel(e.seconds)} (plan ${Math.round(e.planned_s / 60)} min)`, sane);
  }
}

console.log(fail ? `\n${fail} FAILED` : '\nall passed');
process.exit(fail ? 1 : 0);
