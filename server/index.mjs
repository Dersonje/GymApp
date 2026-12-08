import express from 'express';
import { existsSync, readFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { join } from 'node:path';
import { db, DATA_DIR, defaultUserId } from './db.mjs';
import { ROOT, PORT, HTTPS_PORT, BIND_HOST, TLS_CERT, TLS_KEY, TLS_CA } from './config.mjs';
import { computeTargets, getProfile } from './targets.mjs';
import { DELT_MUSCLES } from '../web/src/delts.mjs';
import { muscleCredits as exerciseMuscleCredits, DIRECT_CREDIT } from '../web/src/activation.mjs';

const WEB_DIST = join(ROOT, 'web', 'dist');
// LAN HTTPS from a local CA (scripts/tls-init.sh makes it, tls-renew.sh renews the leaf).

const app = express();
app.use(express.json({ limit: '2mb' }));

// ---------- profiles ----------
// Everything except the exercise library is per-profile. The client sends the
// active profile in X-User-Id; a client that hasn't chosen yet (or names a
// profile that has since been deleted) falls back to the first one, so the app
// is never left with nothing to show.
//
// The fallback is looked up per request (defaultUserId), not cached at boot:
// after the first profile is deleted, a cached id would point every header-less
// request at a dead profile until the next restart.
const existingUser = (raw) => {
  const n = Number(raw);
  return n ? db.prepare('SELECT id FROM users WHERE id = ?').get(n)?.id : undefined;
};
function userId(req) {
  return existingUser(req.get('X-User-Id')) ?? defaultUserId();
}

// ---------- request helpers ----------
// A missing body (no Content-Type, or an empty POST/PUT) leaves req.body
// undefined in Express 5; handlers destructure it, so treat it as {}.
const body = (req) => req.body ?? {};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
// A YYYY-MM-DD string that names a real calendar day (no 2026-02-30).
const isDate = (s) => {
  if (typeof s !== 'string' || !DATE_RE.test(s)) return false;
  const t = Date.parse(s + 'T00:00:00Z');
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === s;
};
const utcToday = () => new Date().toISOString().slice(0, 10);
const addDays = (ds, n) => new Date(Date.parse(ds + 'T00:00:00Z') + n * 86400e3).toISOString().slice(0, 10);

// The user's LOCAL calendar day. Every date in this app is a local day, but the
// server runs on UTC, so in the evening (US Mountain) its "today" is already
// tomorrow. The client sends its own date in X-Client-Date; it is trusted only
// when it is a real date within two days of the server's, so a skewed or bogus
// header can't move the window arbitrarily. No header → the server's UTC day,
// which is what every request got before the header existed.
function clientToday(req) {
  const server = utcToday();
  const h = req.get('X-Client-Date');
  if (isDate(h) && Math.abs(Date.parse(h + 'T00:00:00Z') - Date.parse(server + 'T00:00:00Z')) <= 2 * 86400e3) return h;
  return server;
}

class BadRequest extends Error { constructor(msg) { super(msg); this.status = 400; } }

// ?date=… → a validated YYYY-MM-DD, or the client's today when absent.
function queryDate(req) {
  const v = req.query.date;
  if (v == null || v === '') return clientToday(req);
  if (!isDate(v)) throw new BadRequest('date must be a real YYYY-MM-DD date');
  return v;
}

// A numeric query param: absent → fallback; present → finite number, truncated
// to an integer and clamped into [min, max]. Non-numeric → 400.
function queryInt(req, name, fallback, min, max) {
  const v = req.query[name];
  if (v == null || v === '') return fallback;
  const n = Number(v);
  if (typeof v !== 'string' || !Number.isFinite(n)) throw new BadRequest(`${name} must be a number`);
  return Math.min(Math.max(Math.trunc(n), min), max);
}

// Run fn inside one write transaction: everything or nothing.
function tx(fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

// Idempotent POST (see applied_writes in db.mjs). With a client_id, a write
// that was already applied for this profile returns the response it returned
// the first time, untouched; a new one is applied and recorded in the same
// transaction. Without a client_id, apply() just runs, exactly as before.
//
// amend(priorRow), when given, lets a replay that carries DIFFERENT content
// bring the row it created up to date: return the updated row, or nothing to
// answer with the recorded one. (A queued food can be edited on the phone
// while its first send is in doubt; the replay then holds the edit.)
function idempotent(req, res, uid, apply, amend) {
  const cid = body(req).client_id;
  if (cid == null) return res.json(apply());
  if (typeof cid !== 'string' || !cid || cid.length > 64) {
    return res.status(400).json({ error: 'client_id must be a string of 1-64 characters' });
  }
  const out = tx(() => {
    const prior = db.prepare('SELECT response FROM applied_writes WHERE user_id = ? AND client_id = ?').get(uid, cid);
    if (prior) {
      const was = JSON.parse(prior.response);
      const now = amend?.(was);
      if (!now) return { replay: true, row: was };
      db.prepare('UPDATE applied_writes SET response = ? WHERE user_id = ? AND client_id = ?').run(JSON.stringify(now), uid, cid);
      return { replay: true, row: now };
    }
    const row = apply();
    db.prepare('INSERT INTO applied_writes (user_id, client_id, response) VALUES (?, ?, ?)').run(uid, cid, JSON.stringify(row));
    return { replay: false, row };
  });
  if (out.replay) res.setHeader('X-Idempotent-Replay', '1');
  res.json(out.row);
}

// A client-supplied ISO-8601 instant (new Date().toISOString()) → the
// 'YYYY-MM-DD HH:MM:SS' UTC text datetime('now') produces, so julianday() maths
// keeps working. Only plausible values are accepted — an explicit zone, not
// more than 5 minutes in the future, not older than 60 days — anything else
// returns null and the caller stamps "now" instead.
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/;
function clientStamp(v) {
  if (typeof v !== 'string' || !ISO_INSTANT.test(v)) return null;
  const t = Date.parse(v);
  if (!Number.isFinite(t)) return null;
  const now = Date.now();
  if (t > now + 5 * 60e3 || t < now - 60 * 86400e3) return null;
  return new Date(t).toISOString().slice(0, 19).replace('T', ' ');
}

app.get('/api/users', (_req, res) => {
  res.json(db.prepare('SELECT * FROM users ORDER BY id').all());
});

app.post('/api/users', (req, res) => {
  const name = String(req.body?.name || '').trim();
  if (!name) return res.status(400).json({ error: 'name required' });
  if (db.prepare('SELECT 1 FROM users WHERE lower(name) = lower(?)').get(name)) {
    return res.status(409).json({ error: 'a profile with that name already exists' });
  }
  const r = db.prepare('INSERT INTO users (name) VALUES (?)').run(name);
  const id = r.lastInsertRowid;
  // A new profile starts empty: no history, no plan. It gets a blank week and
  // the fallback macro targets so the app has something coherent to render
  // before they have filled anything in.
  const sched = db.prepare('INSERT INTO schedule (user_id, day_of_week, kind, note) VALUES (?, ?, ?, ?)');
  for (let d = 0; d < 7; d++) sched.run(id, d, 'rest', '');
  const set = db.prepare('INSERT INTO settings (user_id, key, value) VALUES (?, ?, ?)');
  for (const [k, v] of Object.entries({
    calorie_target: '2400', protein_target: '150', carb_target: '250', fat_target: '70',
    weight_increment: '2.5', body_weight_lbs: '', height_cm: '', age_years: '', sex: '',
    neat_factor: '1.25', goal_rate_lbs_per_week: '0', protein_g_per_kg: '2.0',
    fat_pct_kcal: '25', lift_minutes: '50', lift_met: '5.0', run_kcal_per_lb_mile: '0.63',
  })) set.run(id, k, v);
  res.json(db.prepare('SELECT * FROM users WHERE id = ?').get(id));
});

app.put('/api/users/:id', (req, res) => {
  const name = String(req.body?.name || '').trim();
  if (!name) return res.status(400).json({ error: 'name required' });
  const dupe = db.prepare('SELECT 1 FROM users WHERE lower(name) = lower(?) AND id <> ?').get(name, req.params.id);
  if (dupe) return res.status(409).json({ error: 'a profile with that name already exists' });
  db.prepare('UPDATE users SET name = ? WHERE id = ?').run(name, req.params.id);
  res.json(db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id));
});

app.delete('/api/users/:id', (req, res) => {
  // Deleting a profile takes every row it owns with it (ON DELETE CASCADE), so
  // refuse to remove the last one — that would empty the app with no undo.
  if (db.prepare('SELECT COUNT(*) c FROM users').get().c <= 1) {
    return res.status(409).json({ error: 'cannot delete the only profile' });
  }
  db.prepare('DELETE FROM users WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

const j = (s) => JSON.parse(s || '[]');
const parseExercise = (row) => row && {
  ...row,
  primary_muscles: j(row.primary_muscles),
  secondary_muscles: j(row.secondary_muscles),
  instructions: j(row.instructions),
  images: j(row.images),
};

// ---------- exercises ----------
app.get('/api/exercises', (req, res) => {
  const { q, muscle, equipment } = req.query;
  let rows = db.prepare('SELECT * FROM exercises ORDER BY name').all();
  rows = rows.map(parseExercise);
  if (q) {
    const needle = String(q).toLowerCase();
    rows = rows.filter((r) => r.name.toLowerCase().includes(needle));
  }
  if (muscle) rows = rows.filter((r) => r.primary_muscles.includes(muscle) || r.secondary_muscles.includes(muscle));
  if (equipment) rows = rows.filter((r) => r.equipment === equipment);
  res.json(rows);
});

app.get('/api/exercises/:id', (req, res) => {
  const row = db.prepare('SELECT * FROM exercises WHERE id = ?').get(req.params.id);
  if (!row) return res.status(404).json({ error: 'not found' });
  res.json(parseExercise(row));
});

app.post('/api/exercises', (req, res) => {
  const { name, equipment = null, primary_muscles = [], secondary_muscles = [], instructions = [], is_cardio = 0 } = body(req);
  if (!name) return res.status(400).json({ error: 'name required' });
  const id = 'custom_' + name.replace(/[^A-Za-z0-9]+/g, '_') + '_' + Date.now();
  db.prepare(`INSERT INTO exercises (id, name, equipment, category, primary_muscles, secondary_muscles, instructions, images, is_cardio, is_custom)
              VALUES (?, ?, ?, 'custom', ?, ?, ?, '[]', ?, 1)`)
    .run(id, name, equipment, JSON.stringify(primary_muscles), JSON.stringify(secondary_muscles), JSON.stringify(instructions), is_cardio ? 1 : 0);
  res.json(parseExercise(db.prepare('SELECT * FROM exercises WHERE id = ?').get(id)));
});

// ---------- templates ----------
function templateWithExercises(t) {
  const exs = db.prepare(`
    SELECT te.*, e.name AS exercise_name, e.equipment, e.images, e.is_cardio, e.primary_muscles, e.secondary_muscles, e.instructions
    FROM template_exercises te JOIN exercises e ON e.id = te.exercise_id
    WHERE te.template_id = ? ORDER BY te.position`).all(t.id);
  return { ...t, exercises: exs.map(parseExercise) };
}

app.get('/api/templates', (req, res) => {
  const ts = db.prepare('SELECT * FROM session_templates WHERE user_id = ? ORDER BY id').all(userId(req));
  res.json(ts.map(templateWithExercises));
});

app.get('/api/templates/:id', (req, res) => {
  const t = db.prepare('SELECT * FROM session_templates WHERE id = ? AND user_id = ?').get(req.params.id, userId(req));
  if (!t) return res.status(404).json({ error: 'not found' });
  res.json(templateWithExercises(t));
});

app.post('/api/templates', (req, res) => {
  const { name, notes = '' } = body(req);
  if (!name) return res.status(400).json({ error: 'name required' });
  const r = db.prepare('INSERT INTO session_templates (user_id, name, notes) VALUES (?, ?, ?)').run(userId(req), name, notes);
  res.json(templateWithExercises(db.prepare('SELECT * FROM session_templates WHERE id = ?').get(r.lastInsertRowid)));
});

app.put('/api/templates/:id', (req, res) => {
  const uid = userId(req);
  const t = db.prepare('SELECT * FROM session_templates WHERE id = ? AND user_id = ?').get(req.params.id, uid);
  if (!t) return res.status(404).json({ error: 'not found' });
  const { name = t.name, notes = t.notes, exercises } = body(req);
  // Check every slot before touching anything: one unknown exercise used to
  // fail mid-loop, after the DELETE, leaving the template wiped.
  if (Array.isArray(exercises)) {
    const known = db.prepare('SELECT 1 FROM exercises WHERE id = ?');
    for (const e of exercises) {
      if (!e || typeof e !== 'object') return res.status(400).json({ error: 'each exercise must be an object' });
      if (typeof e.exercise_id !== 'string' || !known.get(e.exercise_id)) {
        return res.status(400).json({ error: `unknown exercise_id: ${e.exercise_id}` });
      }
    }
  }
  tx(() => {
    db.prepare('UPDATE session_templates SET name = ?, notes = ? WHERE id = ?').run(name, notes, t.id);
    if (Array.isArray(exercises)) {
      db.prepare('DELETE FROM template_exercises WHERE template_id = ?').run(t.id);
      const ins = db.prepare(`INSERT INTO template_exercises (user_id, template_id, exercise_id, position, target_sets, rep_low, rep_high, rest_seconds, log_mode, notes, superset_group)
                              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
      // log_mode falls back to the library's cardio flag, so a timed hold or a
      // run keeps its mode even when an older client omits the field.
      const cardio = db.prepare('SELECT is_cardio FROM exercises WHERE id = ?');
      exercises.forEach((e, i) =>
        ins.run(uid, t.id, e.exercise_id, i, e.target_sets ?? 3, e.rep_low ?? null, e.rep_high ?? null, e.rest_seconds ?? 120,
          e.log_mode ?? (cardio.get(e.exercise_id)?.is_cardio ? 'time_distance' : 'weight_reps'),
          e.notes ?? '', e.superset_group == null || e.superset_group === '' ? null : Number(e.superset_group)));
    }
  });
  res.json(templateWithExercises(db.prepare('SELECT * FROM session_templates WHERE id = ?').get(t.id)));
});

app.delete('/api/templates/:id', (req, res) => {
  db.prepare('DELETE FROM session_templates WHERE id = ? AND user_id = ?').run(req.params.id, userId(req));
  res.json({ ok: true });
});

// ---------- schedule ----------
app.get('/api/schedule', (req, res) => {
  const rows = db.prepare(`
    SELECT s.*, t.name AS template_name FROM schedule s
    LEFT JOIN session_templates t ON t.id = s.template_id
    WHERE s.user_id = ? ORDER BY s.day_of_week`).all(userId(req));
  res.json(rows);
});

app.put('/api/schedule', (req, res) => {
  const days = req.body;
  if (!Array.isArray(days)) return res.status(400).json({ error: 'array of days required' });
  const uid = userId(req);
  // Validate the whole week first, then write it in one transaction, so a bad
  // row can't leave the week half-saved.
  const tmpl = db.prepare('SELECT 1 FROM session_templates WHERE id = ?');
  for (const d of days) {
    if (!d || typeof d !== 'object') return res.status(400).json({ error: 'each day must be an object' });
    const dow = Number(d.day_of_week);
    if (d.day_of_week == null || d.day_of_week === '' || !Number.isInteger(dow) || dow < 0 || dow > 6) {
      return res.status(400).json({ error: `day_of_week must be 0-6, got ${d.day_of_week}` });
    }
    if (d.template_id != null && (!['number', 'string'].includes(typeof d.template_id) || !tmpl.get(d.template_id))) {
      return res.status(400).json({ error: `unknown template_id: ${d.template_id}` });
    }
  }
  const up = db.prepare(`INSERT INTO schedule (user_id, day_of_week, kind, template_id, note) VALUES (?, ?, ?, ?, ?)
                         ON CONFLICT(user_id, day_of_week) DO UPDATE SET kind=excluded.kind, template_id=excluded.template_id, note=excluded.note`);
  tx(() => {
    for (const d of days) up.run(uid, d.day_of_week, d.kind ?? 'rest', d.template_id ?? null, d.note ?? '');
  });
  res.json({ ok: true });
});

// ---------- workouts & sets ----------
app.get('/api/workouts', (req, res) => {
  const limit = queryInt(req, 'limit', 30, 1, 1000);
  const rows = db.prepare('SELECT * FROM workouts WHERE user_id = ? ORDER BY date DESC, id DESC LIMIT ?').all(userId(req), limit);
  res.json(rows);
});

app.get('/api/workouts/:id', (req, res) => {
  const w = db.prepare('SELECT * FROM workouts WHERE id = ? AND user_id = ?').get(req.params.id, userId(req));
  if (!w) return res.status(404).json({ error: 'not found' });
  const sets = db.prepare(`SELECT ws.*, e.name AS exercise_name FROM workout_sets ws
    LEFT JOIN exercises e ON e.id = ws.exercise_id
    WHERE ws.workout_id = ? ORDER BY ws.id`).all(w.id);
  res.json({ ...w, sets });
});

app.post('/api/workouts', (req, res) => {
  const { date, template_id = null, started_at } = body(req);
  if (!date) return res.status(400).json({ error: 'date required' });
  // resume an unfinished workout for the same date+template instead of duplicating
  // (a resume keeps its original started_at, whatever this request carries)
  const uid = userId(req);
  const existing = db.prepare(
    'SELECT * FROM workouts WHERE user_id = ? AND date = ? AND template_id IS ? AND finished_at IS NULL ORDER BY id DESC').get(uid, date, template_id);
  if (existing) {
    const sets = db.prepare('SELECT * FROM workout_sets WHERE workout_id = ?').all(existing.id);
    return res.json({ ...existing, sets, resumed: true });
  }
  const tname = template_id
    ? (db.prepare('SELECT name FROM session_templates WHERE id = ? AND user_id = ?').get(template_id, uid)?.name ?? null)
    : null;
  // A session started offline arrives when the queue syncs; started_at (the
  // client's clock at Start) keeps its real start time. Absent or implausible
  // → now, as before.
  const r = db.prepare(`INSERT INTO workouts (user_id, date, template_id, template_name, started_at) VALUES (?, ?, ?, ?, COALESCE(?, datetime('now')))`)
    .run(uid, date, template_id, tname, clientStamp(started_at));
  res.json({ ...db.prepare('SELECT * FROM workouts WHERE id = ?').get(r.lastInsertRowid), sets: [] });
});

app.put('/api/workouts/:id', (req, res) => {
  const w = db.prepare('SELECT * FROM workouts WHERE id = ? AND user_id = ?').get(req.params.id, userId(req));
  if (!w) return res.status(404).json({ error: 'not found' });
  const { finished = false, notes = w.notes, finished_at } = body(req);
  // Finishing a session with nothing logged removes it instead of saving it:
  // an accidental tap on Start was leaving empty "finished" workouts in the
  // calendar and the history. Sets are the record; no sets, no session.
  if (finished && !db.prepare('SELECT 1 FROM workout_sets WHERE workout_id = ? LIMIT 1').get(w.id)) {
    db.prepare('DELETE FROM workouts WHERE id = ?').run(w.id);
    return res.json({ ...w, deleted: true });
  }
  // A finish that arrives late (offline queue) carries the client's finish time;
  // one earlier than the start is impossible, so it falls back to now. A
  // session that is already finished keeps its finished_at — re-sending Finish
  // (or a replayed request) only updates the notes.
  let stamp = finished ? clientStamp(finished_at) : null;
  if (stamp && w.started_at && stamp < w.started_at) stamp = null;
  db.prepare(`UPDATE workouts SET notes = ?,
                finished_at = CASE WHEN ? AND finished_at IS NULL THEN COALESCE(?, datetime('now')) ELSE finished_at END
              WHERE id = ?`)
    .run(notes, finished ? 1 : 0, stamp, w.id);
  res.json(db.prepare('SELECT * FROM workouts WHERE id = ?').get(w.id));
});

app.delete('/api/workouts/:id', (req, res) => {
  db.prepare('DELETE FROM workouts WHERE id = ? AND user_id = ?').run(req.params.id, userId(req));
  res.json({ ok: true });
});

app.post('/api/workouts/:id/sets', (req, res) => {
  const uid = userId(req);
  const w = db.prepare('SELECT id FROM workouts WHERE id = ? AND user_id = ?').get(req.params.id, uid);
  if (!w) return res.status(404).json({ error: 'workout not found' });
  const { exercise_id, set_number, weight_lbs = null, reps = null, rir = null, duration_s = null, distance_m = null, measure_in = null } = body(req);
  if (!exercise_id || set_number == null) return res.status(400).json({ error: 'exercise_id and set_number required' });
  db.prepare(`INSERT INTO workout_sets (user_id, workout_id, exercise_id, set_number, weight_lbs, reps, rir, duration_s, distance_m, measure_in)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT(workout_id, exercise_id, set_number) DO UPDATE SET
                weight_lbs=excluded.weight_lbs, reps=excluded.reps, rir=excluded.rir,
                duration_s=excluded.duration_s, distance_m=excluded.distance_m, measure_in=excluded.measure_in`)
    .run(uid, w.id, exercise_id, set_number, weight_lbs, reps, rir, duration_s, distance_m, measure_in);
  res.json(db.prepare('SELECT * FROM workout_sets WHERE workout_id = ? AND exercise_id = ? AND set_number = ?')
    .get(w.id, exercise_id, set_number));
});

app.delete('/api/sets/:id', (req, res) => {
  db.prepare('DELETE FROM workout_sets WHERE id = ? AND user_id = ?').run(req.params.id, userId(req));
  res.json({ ok: true });
});

// last performance for an exercise (for prefill + progression hint)
const HISTORY_SESSIONS = 5;
app.get('/api/exercise-history/:exerciseId', (req, res) => {
  const uid = userId(req);
  // the last HISTORY_SESSIONS finished sessions that did this exercise, whole —
  // the player lists them all, so a set cap could cut the oldest one short
  const rows = db.prepare(`
    WITH last AS (
      SELECT w.id FROM workouts w
      WHERE w.user_id = ? AND w.finished_at IS NOT NULL
        AND EXISTS (SELECT 1 FROM workout_sets x WHERE x.workout_id = w.id AND x.exercise_id = ?)
      ORDER BY w.date DESC, w.id DESC LIMIT ${HISTORY_SESSIONS})
    SELECT ws.*, w.date FROM workout_sets ws
    JOIN workouts w ON w.id = ws.workout_id
    WHERE ws.exercise_id = ? AND ws.workout_id IN (SELECT id FROM last)
    ORDER BY w.date DESC, w.id DESC, ws.set_number ASC`).all(uid, req.params.exerciseId, req.params.exerciseId);
  const lastWorkoutId = rows[0]?.workout_id;
  // All-time best set by Epley e1RM, over FINISHED sessions only — so the
  // session being logged right now competes against the past, not itself.
  // The player compares each new set against this to announce PRs.
  const bestRow = db.prepare(`
    SELECT ws.weight_lbs, ws.reps, w.date FROM workout_sets ws
    JOIN workouts w ON w.id = ws.workout_id
    WHERE ws.exercise_id = ? AND ws.user_id = ? AND w.finished_at IS NOT NULL
      AND ws.weight_lbs IS NOT NULL AND ws.reps IS NOT NULL
    ORDER BY ws.weight_lbs * (1 + CASE WHEN ws.reps > 1 THEN ws.reps / 30.0 ELSE 0 END) DESC
    LIMIT 1`).get(req.params.exerciseId, uid);
  const best = bestRow
    ? { ...bestRow, e1rm: Math.round(epley(bestRow.weight_lbs, bestRow.reps)) }
    : null;
  res.json({ last_sets: rows.filter((r) => r.workout_id === lastWorkoutId), recent: rows, best });
});

// ---------- foods & food log ----------
app.get('/api/foods', (req, res) => {
  res.json(db.prepare('SELECT * FROM foods WHERE user_id = ? AND archived = 0 ORDER BY name').all(userId(req)));
});

app.post('/api/foods', (req, res) => {
  const { name, calories = 0, protein_g = 0, carbs_g = 0, fat_g = 0 } = body(req);
  if (!name) return res.status(400).json({ error: 'name required' });
  const uid = userId(req);
  idempotent(req, res, uid, () => {
    const r = db.prepare('INSERT INTO foods (user_id, name, calories, protein_g, carbs_g, fat_g) VALUES (?, ?, ?, ?, ?, ?)')
      .run(uid, name, calories, protein_g, carbs_g, fat_g);
    return db.prepare('SELECT * FROM foods WHERE id = ?').get(r.lastInsertRowid);
  }, (was) => {
    // same client_id, different fields: the food was edited before this replay
    const same = was.name === name && Number(was.calories) === Number(calories) && Number(was.protein_g) === Number(protein_g)
      && Number(was.carbs_g) === Number(carbs_g) && Number(was.fat_g) === Number(fat_g);
    if (same) return null;
    db.prepare('UPDATE foods SET name=?, calories=?, protein_g=?, carbs_g=?, fat_g=? WHERE id=? AND user_id=?')
      .run(name, calories, protein_g, carbs_g, fat_g, was.id, uid);
    return db.prepare('SELECT * FROM foods WHERE id = ? AND user_id = ?').get(was.id, uid) ?? null;
  });
});

app.put('/api/foods/:id', (req, res) => {
  const f = db.prepare('SELECT * FROM foods WHERE id = ? AND user_id = ?').get(req.params.id, userId(req));
  if (!f) return res.status(404).json({ error: 'not found' });
  const { name = f.name, calories = f.calories, protein_g = f.protein_g, carbs_g = f.carbs_g, fat_g = f.fat_g } = body(req);
  db.prepare('UPDATE foods SET name=?, calories=?, protein_g=?, carbs_g=?, fat_g=? WHERE id=?')
    .run(name, calories, protein_g, carbs_g, fat_g, f.id);
  res.json(db.prepare('SELECT * FROM foods WHERE id = ?').get(f.id));
});

app.delete('/api/foods/:id', (req, res) => {
  db.prepare('UPDATE foods SET archived = 1 WHERE id = ? AND user_id = ?').run(req.params.id, userId(req));
  res.json({ ok: true });
});

app.get('/api/food-log', (req, res) => {
  const date = queryDate(req);
  const rows = db.prepare('SELECT * FROM food_log WHERE user_id = ? AND date = ? ORDER BY id').all(userId(req), date);
  const totals = rows.reduce((a, r) => ({
    calories: a.calories + r.calories, protein_g: a.protein_g + r.protein_g,
    carbs_g: a.carbs_g + r.carbs_g, fat_g: a.fat_g + r.fat_g,
  }), { calories: 0, protein_g: 0, carbs_g: 0, fat_g: 0 });
  res.json({ date, entries: rows, totals });
});

app.post('/api/food-log', (req, res) => {
  const { date, food_id = null, name, servings = 1, calories = 0, protein_g = 0, carbs_g = 0, fat_g = 0 } = body(req);
  if (!date || !name) return res.status(400).json({ error: 'date and name required' });

  // Logging a food that's already on the day merges into that entry rather than
  // adding a second line: Gardettos ×2 then ×1 becomes ×3. Macros are stored
  // already multiplied by servings, so every column simply adds.
  //
  // Library foods match on food_id. Quick-adds have no food_id, so they match on
  // the name instead (trimmed, case-insensitive) — two "gardettos" typed with
  // different calories still merge, and the calories sum, which is correct.
  const uid = userId(req);
  // With a client_id this is idempotent: a replayed POST (response lost, queue
  // re-sent it) returns the row it produced the first time instead of merging
  // the servings in a second time.
  idempotent(req, res, uid, () => {
    const existing = food_id != null
      ? db.prepare('SELECT id FROM food_log WHERE user_id = ? AND date = ? AND food_id = ?').get(uid, date, food_id)
      : db.prepare(`SELECT id FROM food_log WHERE user_id = ? AND date = ? AND food_id IS NULL
                    AND lower(trim(name)) = lower(trim(?))`).get(uid, date, name);
    if (existing) {
      // ROUND because these sums compound: merging repeatedly otherwise drifts into
      // 247.79999999999998 in the database and in exports. Display already rounds.
      db.prepare(`UPDATE food_log SET servings = ROUND(servings + ?, 2), calories = ROUND(calories + ?, 2),
                  protein_g = ROUND(protein_g + ?, 2), carbs_g = ROUND(carbs_g + ?, 2), fat_g = ROUND(fat_g + ?, 2)
                  WHERE id = ?`)
        .run(servings, calories, protein_g, carbs_g, fat_g, existing.id);
      // logged_at deliberately keeps the first log's timestamp, and the row keeps
      // its id, so the merged entry stays where it already was in the day's list.
      return db.prepare('SELECT * FROM food_log WHERE id = ?').get(existing.id);
    }
    const r = db.prepare(`INSERT INTO food_log (user_id, date, food_id, name, servings, calories, protein_g, carbs_g, fat_g)
                          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(uid, date, food_id, name, servings, calories, protein_g, carbs_g, fat_g);
    return db.prepare('SELECT * FROM food_log WHERE id = ?').get(r.lastInsertRowid);
  });
});

app.delete('/api/food-log/:id', (req, res) => {
  db.prepare('DELETE FROM food_log WHERE id = ? AND user_id = ?').run(req.params.id, userId(req));
  res.json({ ok: true });
});

// ---------- body weight ----------
app.get('/api/body-weight', (req, res) => {
  res.json(db.prepare('SELECT * FROM body_weight WHERE user_id = ? ORDER BY date').all(userId(req)));
});

app.post('/api/body-weight', (req, res) => {
  const { date, weight_lbs } = body(req);
  if (!date || weight_lbs == null) return res.status(400).json({ error: 'date and weight_lbs required' });
  db.prepare(`INSERT INTO body_weight (user_id, date, weight_lbs) VALUES (?, ?, ?)
              ON CONFLICT(user_id, date) DO UPDATE SET weight_lbs = excluded.weight_lbs`).run(userId(req), date, weight_lbs);
  res.json({ ok: true });
});

// ---------- settings ----------
app.get('/api/settings', (req, res) => {
  const rows = db.prepare('SELECT * FROM settings WHERE user_id = ?').all(userId(req));
  res.json(Object.fromEntries(rows.map((r) => [r.key, r.value])));
});

app.put('/api/settings', (req, res) => {
  const uid = userId(req);
  const up = db.prepare(`INSERT INTO settings (user_id, key, value) VALUES (?, ?, ?)
                         ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value`);
  for (const [k, v] of Object.entries(req.body || {})) up.run(uid, k, String(v));
  res.json({ ok: true });
});

// ---------- run plan & calendar ----------
function runForDate(dateStr, startStr, planRows, cycleStart) {
  if (!startStr || !planRows.length) return null;
  const d = new Date(dateStr + 'T00:00:00');
  const start = new Date(startStr + 'T00:00:00');
  const diff = Math.floor((d - start) / 86400e3);
  if (diff < 0) return null;
  const week = Math.floor(diff / 7) + 1;
  const totalWeeks = Math.max(...planRows.map((r) => r.week));

  // The last seeded weeks are a maintenance block that repeats indefinitely, so
  // the plan never runs out after race day. Weeks past the end wrap into it.
  const looping = cycleStart > 0 && cycleStart <= totalWeeks;
  const cycleWeeks = looping ? totalWeeks - cycleStart + 1 : 0;
  const planWeek = looping && week > totalWeeks
    ? cycleStart + ((week - cycleStart) % cycleWeeks)
    : week;

  const row = planRows.find((r) => r.week === planWeek && r.day_of_week === d.getDay());
  if (!row) return null;
  const weekMiles = planRows.filter((r) => r.week === planWeek).reduce((a, r) => a + r.miles, 0);
  const maintenance = looping && planWeek >= cycleStart;
  return {
    ...row,
    week,
    plan_week: planWeek,
    total_weeks: totalWeeks,
    maintenance,
    cycle_week: maintenance ? ((week - cycleStart) % cycleWeeks) + 1 : null,
    cycle_weeks: maintenance ? cycleWeeks : null,
    week_miles: Math.round(weekMiles * 10) / 10,
  };
}

app.get('/api/run-plan', (req, res) => {
  const uid = userId(req);
  const rows = db.prepare('SELECT * FROM run_plan WHERE user_id = ? ORDER BY week, day_of_week').all(uid);
  res.json({
    start_date: getSettingValue(uid, 'marathon_start_date'),
    maintenance_cycle_start: Number(getSettingValue(uid, 'maintenance_cycle_start')) || null,
    plan: rows,
  });
});

function getSettingValue(userIdVal, key) {
  const row = db.prepare('SELECT value FROM settings WHERE user_id = ? AND key = ?').get(userIdVal, key);
  return row ? row.value : null;
}

function dayInfo(dateStr, scheduleRows, planRows, startStr, cycleStart, uid) {
  const dow = new Date(dateStr + 'T00:00:00').getDay();
  const sched = scheduleRows.find((r) => r.day_of_week === dow);
  const workouts = db.prepare(`
    SELECT w.id, w.template_id, w.template_name, w.finished_at, COUNT(ws.id) AS set_count
    FROM workouts w LEFT JOIN workout_sets ws ON ws.workout_id = w.id
    WHERE w.date = ? AND w.user_id = ? GROUP BY w.id ORDER BY w.id`).all(dateStr, uid);
  return {
    date: dateStr,
    day_of_week: dow,
    kind: sched?.kind ?? 'rest',
    lift: sched?.kind === 'lift' && sched.template_id
      ? { template_id: sched.template_id, name: sched.template_name }
      : null,
    note: sched?.note ?? '',
    run: runForDate(dateStr, startStr, planRows, cycleStart),
    workouts,
  };
}

function nextRace(fromDateStr, planRows, startStr) {
  if (!startStr) return null;
  const start = new Date(startStr + 'T00:00:00');
  const from = new Date(fromDateStr + 'T00:00:00');
  const races = planRows.filter((r) => r.run_type === 'race').map((r) => {
    // date of this race row: Monday of its week + offset from Monday
    const offset = (r.day_of_week + 6) % 7; // Mon=0 ... Sun=6
    const d = new Date(start.getTime() + ((r.week - 1) * 7 + offset) * 86400e3);
    return { ...r, dateObj: d };
  }).filter((r) => r.dateObj >= from).sort((a, b) => a.dateObj - b.dateObj);
  if (!races.length) return null;
  const r = races[0];
  return {
    date: r.dateObj.toISOString().slice(0, 10),
    title: r.title || 'Race',
    miles: r.miles,
    days_out: Math.round((r.dateObj - from) / 86400e3),
  };
}

// The Monday-to-Sunday week holding dateStr, as YYYY-MM-DD strings.
function weekDates(dateStr) {
  const d = new Date(dateStr + 'T00:00:00');
  const monday = new Date(d.getTime() - (((d.getDay() + 6) % 7) * 86400e3));
  return Array.from({ length: 7 }, (_, i) => new Date(monday.getTime() + i * 86400e3).toISOString().slice(0, 10));
}

// What every plan-aware handler loads: the schedule (with template names, for
// dayInfo), the run plan and the two settings that anchor it.
function planContext(uid) {
  return {
    uid,
    scheduleRows: db.prepare(`SELECT s.*, t.name AS template_name FROM schedule s
      LEFT JOIN session_templates t ON t.id = s.template_id WHERE s.user_id = ?`).all(uid),
    planRows: db.prepare('SELECT * FROM run_plan WHERE user_id = ?').all(uid),
    startStr: getSettingValue(uid, 'marathon_start_date'),
    cycleStart: Number(getSettingValue(uid, 'maintenance_cycle_start')) || 0,
  };
}

// Targets need the whole training week: the calorie deficit is taken out of the
// week, not out of each day equally (see server/targets.mjs).
function weekContext(dateStr, scheduleRows, planRows, startStr, cycleStart) {
  const days = [];
  for (const ds of weekDates(dateStr)) {
    const dow = new Date(ds + 'T00:00:00').getDay();
    days.push({
      run_miles: runForDate(ds, startStr, planRows, cycleStart)?.miles || 0,
      is_lift_day: scheduleRows.find((r) => r.day_of_week === dow)?.kind === 'lift',
    });
  }
  return days;
}

function targetsFor(dateStr, { uid, scheduleRows, planRows, startStr, cycleStart, profile, weekCache }) {
  const dow = new Date(dateStr + 'T00:00:00').getDay();
  // A month of calendar days spans ~6 weeks, and every day in a week shares the
  // same context, so cache it — otherwise /api/calendar rebuilds it 30 times.
  const key = weekDates(dateStr)[0];
  let week = weekCache?.get(key);
  if (!week) {
    week = weekContext(dateStr, scheduleRows, planRows, startStr, cycleStart);
    weekCache?.set(key, week);
  }
  return computeTargets(db, {
    userId: uid,
    dateStr,
    runMiles: runForDate(dateStr, startStr, planRows, cycleStart)?.miles || 0,
    isLiftDay: scheduleRows.find((r) => r.day_of_week === dow)?.kind === 'lift',
    week,
    profile,
  });
}

app.get('/api/targets', (req, res) => {
  const dateStr = queryDate(req);
  const uid = userId(req);
  const opts = { ...planContext(uid), profile: getProfile(db, uid), weekCache: new Map() };
  const day = targetsFor(dateStr, opts);

  // Weekly view: what the week actually costs, and the average daily target.
  const week = weekDates(dateStr).map((ds) => ({ date: ds, ...targetsFor(ds, opts) }));
  const sum = (k) => week.reduce((a, x) => a + (x[k] || 0), 0);
  res.json({
    ...day,
    date: dateStr,
    week: {
      days: week,
      miles: Math.round(sum('run_miles') * 10) / 10,
      tdee_total: sum('tdee'),
      calorie_total: sum('calorie_target'),
      calorie_avg: Math.round(sum('calorie_target') / 7),
    },
  });
});

app.get('/api/day', (req, res) => {
  const dateStr = queryDate(req);
  const ctx = planContext(userId(req));
  const { uid, scheduleRows, planRows, startStr: start, cycleStart } = ctx;
  res.json({
    ...dayInfo(dateStr, scheduleRows, planRows, start, cycleStart, uid),
    next_race: nextRace(dateStr, planRows, start),
    targets: targetsFor(dateStr, ctx),
  });
});

app.get('/api/calendar', (req, res) => {
  const qm = req.query.month;
  if (qm != null && qm !== '' && !(typeof qm === 'string' && MONTH_RE.test(qm))) {
    return res.status(400).json({ error: 'month must be YYYY-MM with a month of 01-12' });
  }
  const month = qm || clientToday(req).slice(0, 7); // YYYY-MM
  const [y, m] = month.split('-').map(Number);
  const daysInMonth = new Date(y, m, 0).getDate();
  const ctx = planContext(userId(req));
  const { uid, scheduleRows, planRows, startStr: start, cycleStart } = ctx;

  // Weight resolution is left to weightForDate: a past day gets the weight that
  // actually applied then, and a future day falls through to the latest weight on
  // file — i.e. today's. Neither case needs an override.
  const opts = { ...ctx, profile: getProfile(db, uid), weekCache: new Map() };

  const days = [];
  for (let d = 1; d <= daysInMonth; d++) {
    const dateStr = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    days.push({
      ...dayInfo(dateStr, scheduleRows, planRows, start, cycleStart, uid),
      targets: targetsFor(dateStr, opts),
    });
  }
  res.json({ month, days });
});

// ---------- trends ----------
const epley = (w, r) => (r > 1 ? w * (1 + r / 30) : w);

app.get('/api/trends/exercise/:id', (req, res) => {
  const rows = db.prepare(`
    SELECT w.date, ws.weight_lbs, ws.reps FROM workout_sets ws
    JOIN workouts w ON w.id = ws.workout_id
    WHERE ws.exercise_id = ? AND ws.user_id = ? AND ws.weight_lbs IS NOT NULL AND ws.reps IS NOT NULL AND w.finished_at IS NOT NULL
    ORDER BY w.date`).all(req.params.id, userId(req));
  const byDate = new Map();
  for (const r of rows) {
    const cur = byDate.get(r.date) || { date: r.date, top_weight: 0, e1rm: 0, total_volume: 0 };
    cur.top_weight = Math.max(cur.top_weight, r.weight_lbs);
    cur.e1rm = Math.max(cur.e1rm, Math.round(epley(r.weight_lbs, r.reps)));
    cur.total_volume += r.weight_lbs * r.reps;
    byDate.set(r.date, cur);
  }
  res.json([...byDate.values()]);
});

// One exercise's per-set muscle credits as (muscle, credit) pairs — the shared
// evidence-based profiles in web/src/activation.mjs, falling back to the
// library tags (primary 1.0 / secondary 0.5, shoulders split by delt head).
// Shared by both volume endpoints so the body map and the history chart can
// never disagree, and by the library/swap UI so the numbers shown are the
// numbers summed. An unclassifiable shoulder exercise keeps its original tag
// rather than disappearing; the client surfaces anything it has no region for.
function* muscleCredits(row) {
  yield* Object.entries(exerciseMuscleCredits(row.name, j(row.primary_muscles), j(row.secondary_muscles)));
}

const MUSCLE_GROUPS = {
  'front delt': 'Front delt', 'side delt': 'Side delt', 'rear delt': 'Rear delt',
  biceps: 'Biceps', triceps: 'Triceps', forearms: 'Forearms',
  chest: 'Chest', lats: 'Back', 'middle back': 'Back', 'lower back': 'Back', traps: 'Back', neck: 'Back',
  quadriceps: 'Quads', hamstrings: 'Hams/Glutes', glutes: 'Hams/Glutes', adductors: 'Hams/Glutes', abductors: 'Hams/Glutes',
  calves: 'Calves', abdominals: 'Core',
};

// Weekly fractional sets per muscle GROUP, 12-16 weeks of history. Counts timed
// sets as sets — see the note on /api/trends/muscle-volume, which must agree
// with this endpoint exercise for exercise.
app.get('/api/trends/volume', (req, res) => {
  const weeks = queryInt(req, 'weeks', 12, 1, 520);
  // Start on the Monday of the week holding (today - weeks): cutting at the
  // exact day made the oldest Mon-Sun bucket a partial week that charted low.
  const cut = addDays(clientToday(req), -weeks * 7);
  const since = addDays(cut, -((new Date(cut + 'T00:00:00Z').getUTCDay() + 6) % 7));
  const rows = db.prepare(`
    SELECT w.date, ws.exercise_id, COUNT(*) AS sets, e.name, e.primary_muscles, e.secondary_muscles, e.is_cardio, e.category
    FROM workout_sets ws
    JOIN workouts w ON w.id = ws.workout_id
    JOIN exercises e ON e.id = ws.exercise_id
    WHERE w.date >= ? AND w.user_id = ? AND w.finished_at IS NOT NULL
    GROUP BY w.id, ws.exercise_id`).all(since, userId(req));
  const weekly = new Map(); // weekKey -> {group: fractionalSets}
  for (const r of rows) {
    if (r.is_cardio) continue;
    // A row that credits no muscle (a tape-measurement site) must not open a
    // week either, or a week with only a Measurements session charts as an
    // empty zero-set week. Tape sites are excluded by category too: a name
    // match in activation.mjs ("Calf girth" hits the calf-raise profile) would
    // otherwise credit a reading as a working set.
    if (r.category === 'measurement') continue;
    const credits = [...muscleCredits(r)];
    if (!credits.length) continue;
    const d = new Date(r.date + 'T00:00:00');
    const monday = new Date(d);
    monday.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    const wk = monday.toISOString().slice(0, 10);
    if (!weekly.has(wk)) weekly.set(wk, { week: wk });
    const bucket = weekly.get(wk);
    const add = (muscle, frac) => {
      const g = MUSCLE_GROUPS[muscle];
      if (!g) return;
      bucket[g] = Math.round(((bucket[g] || 0) + r.sets * frac) * 10) / 10;
    };
    for (const [m, credit] of credits) add(m, credit);
  }
  res.json([...weekly.values()].sort((a, b) => a.week.localeCompare(b.week)));
});

// Per-muscle volume over a trailing window ("the last running week"), for the
// body map on Trends. Deliberately counts the same way /api/trends/volume does
// — finished sessions, muscleCredits() per set — so the diagram and the bar
// chart below it can never disagree. That fractional weighting is the one used
// by the Pelland et al. dose-response meta-regression.
//
// A TIMED set counts as a set. A 45-second loaded carry is a working set for the
// traps and grip in exactly the way the dose-response literature means it; only
// the stopwatch differs. Excluding them used to make Farmer's Walk and Dead Hang
// invisible, which understated traps and forearms badly. Cardio is still out —
// a treadmill run isn't a resistance set — and that's handled by is_cardio below,
// not by the SQL.
app.get('/api/trends/muscle-volume', (req, res) => {
  const days = queryInt(req, 'days', 7, 1, 90);
  const until = clientToday(req);
  const since = addDays(until, -(days - 1));
  const uid = userId(req);
  const rows = db.prepare(`
    SELECT w.id AS workout_id, ws.exercise_id, COUNT(*) AS sets,
           e.name, e.primary_muscles, e.secondary_muscles, e.is_cardio, e.category
    FROM workout_sets ws
    JOIN workouts w ON w.id = ws.workout_id
    JOIN exercises e ON e.id = ws.exercise_id
    WHERE w.date >= ? AND w.date <= ? AND w.user_id = ?
      AND w.finished_at IS NOT NULL
    GROUP BY w.id, ws.exercise_id`).all(since, until, uid);

  const muscles = {};
  const sessions = new Set();
  let totalSets = 0;
  for (const r of rows) {
    if (r.is_cardio) continue;
    // Same rule as /api/trends/volume: a tape-measurement row, or any row that
    // credits no muscle, is not training, so it adds no session and no sets.
    if (r.category === 'measurement') continue;
    const credits = [...muscleCredits(r)];
    if (!credits.length) continue;
    sessions.add(r.workout_id);
    totalSets += r.sets;
    for (const [m, credit] of credits) muscles[m] = (muscles[m] || 0) + r.sets * credit;
  }
  for (const m of Object.keys(muscles)) muscles[m] = Math.round(muscles[m] * 10) / 10;

  // Every muscle the library can train, and separately the ones it can train
  // DIRECTLY — some non-cardio exercise credits them at DIRECT_CREDIT or more
  // (a raise for the side delt, not the 0.5 a press gives it). A muscle missing
  // from `direct` can only ever collect partial credit from other lifts, so a
  // shortfall there is the library's limitation rather than the user's: the map
  // says so instead of scoring it as a gap. This is exactly what the abductors
  // were before the custom hip exercises (scripts/_hip-exercises.mjs) were added.
  const lib = new Set();
  const direct = new Set();
  for (const e of db.prepare("SELECT name, primary_muscles, secondary_muscles, is_cardio FROM exercises WHERE category != 'measurement'").all()) {
    for (const [m, c] of muscleCredits(e)) {
      lib.add(m);
      if (!e.is_cardio && c >= DIRECT_CREDIT) direct.add(m);
    }
  }
  for (const h of DELT_MUSCLES) lib.add(h);

  res.json({
    since, until, days,
    muscles,
    library_muscles: [...lib].sort(),
    direct_muscles: [...direct].sort(),
    sessions: sessions.size,
    total_sets: totalSets,
  });
});

// How long each lifting session took, wall clock from Start to Finish. Runs
// (no template) and tape-measurement sessions are left out: a run's time is
// the set itself, and a tape session isn't training. The client decides what
// to do with an outlier — a session left open overnight is still the truth of
// what the record says, so it is returned, not hidden here.
app.get('/api/trends/duration', (req, res) => {
  const weeks = queryInt(req, 'weeks', 16, 1, 520);
  const since = addDays(clientToday(req), -weeks * 7);
  const rows = db.prepare(`
    SELECT w.id, w.date, w.template_id, w.template_name,
           ROUND((julianday(w.finished_at) - julianday(w.started_at)) * 1440) AS minutes,
           COUNT(ws.id) AS sets, COUNT(DISTINCT ws.exercise_id) AS exercises,
           SUM(CASE WHEN e.category = 'measurement' THEN 1 ELSE 0 END) AS measure_sets
    FROM workouts w
    JOIN workout_sets ws ON ws.workout_id = w.id
    LEFT JOIN exercises e ON e.id = ws.exercise_id
    WHERE w.user_id = ? AND w.date >= ? AND w.finished_at IS NOT NULL AND w.started_at IS NOT NULL
      AND w.template_id IS NOT NULL
    GROUP BY w.id
    ORDER BY w.date, w.id`).all(userId(req), since);
  res.json(rows.filter((r) => r.measure_sets < r.sets).map(({ measure_sets, ...r }) => r));
});

// Raw material for the home page's "how long will this take" estimate
// (web/src/sessionTime.ts): for every template, its most recent finished
// sessions, newest first — wall clock in seconds and how many sets of each
// exercise were logged. Nothing is filtered here; the client decides which runs
// are believable, the same as it does for the duration chart.
app.get('/api/trends/session-times', (req, res) => {
  const per = queryInt(req, 'per', 30, 1, 100);
  const rows = db.prepare(`
    WITH recent AS (
      SELECT w.id, w.template_id, w.date,
             CAST(ROUND((julianday(w.finished_at) - julianday(w.started_at)) * 86400) AS INTEGER) AS seconds,
             ROW_NUMBER() OVER (PARTITION BY w.template_id ORDER BY w.date DESC, w.id DESC) AS rn
      FROM workouts w
      WHERE w.user_id = ? AND w.template_id IS NOT NULL
        AND w.finished_at IS NOT NULL AND w.started_at IS NOT NULL
    )
    SELECT r.id, r.template_id, r.date, r.seconds, ws.exercise_id, COUNT(ws.id) AS n
    FROM recent r LEFT JOIN workout_sets ws ON ws.workout_id = r.id
    WHERE r.rn <= ?
    GROUP BY r.id, ws.exercise_id
    ORDER BY r.template_id, r.date DESC, r.id DESC`).all(userId(req), per);
  const out = {};
  const byId = new Map();
  for (const r of rows) {
    let s = byId.get(r.id);
    if (!s) {
      s = { id: r.id, date: r.date, seconds: r.seconds, sets: {} };
      byId.set(r.id, s);
      (out[r.template_id] ||= []).push(s);
    }
    if (r.exercise_id != null) s.sets[r.exercise_id] = r.n;
  }
  res.json(out);
});

// Every tape reading, newest last, grouped by site. A bilateral site's set 1 is
// the left side and set 2 the right (see scripts/_measurements.mjs).
app.get('/api/trends/measurements', (req, res) => {
  const rows = db.prepare(`
    SELECT ws.exercise_id, e.name, w.date, ws.set_number, ws.measure_in
    FROM workout_sets ws
    JOIN workouts w ON w.id = ws.workout_id
    JOIN exercises e ON e.id = ws.exercise_id
    WHERE ws.user_id = ? AND ws.measure_in IS NOT NULL AND w.finished_at IS NOT NULL
    ORDER BY w.date, w.id, ws.set_number`).all(userId(req));
  const sites = new Map();
  for (const r of rows) {
    if (!sites.has(r.exercise_id)) sites.set(r.exercise_id, { exercise_id: r.exercise_id, name: r.name, sides: 1, points: [] });
    const site = sites.get(r.exercise_id);
    site.sides = Math.max(site.sides, r.set_number);
    // one point per date; a re-measured day keeps its latest session's reading
    let pt = site.points.find((p) => p.date === r.date);
    if (!pt) { pt = { date: r.date }; site.points.push(pt); }
    pt[r.set_number === 2 ? 'right' : 'left'] = r.measure_in;
  }
  res.json([...sites.values()]);
});

app.get('/api/trends/nutrition', (req, res) => {
  const days = queryInt(req, 'days', 90, 1, 3650);
  const since = addDays(clientToday(req), -days);
  const uid = userId(req);
  const rows = db.prepare(`
    SELECT date, SUM(calories) AS calories, SUM(protein_g) AS protein_g, SUM(carbs_g) AS carbs_g, SUM(fat_g) AS fat_g
    FROM food_log WHERE user_id = ? AND date >= ? GROUP BY date ORDER BY date`).all(uid, since);

  // Targets move with that day's training, so the chart needs one per date
  // rather than a single flat reference line.
  const opts = { ...planContext(uid), profile: getProfile(db, uid), weekCache: new Map() };
  res.json(rows.map((r) => {
    const t = targetsFor(r.date, opts);
    return { ...r, calorie_target: t.calorie_target, protein_target: t.protein_target };
  }));
});

// ---------- export ----------
app.get('/api/export', (req, res) => {
  // The Settings "Download backup" link is a plain <a href>, which can't send
  // X-User-Id, so this route alone also takes ?user=<id>. Header first, then
  // the query; an id that doesn't exist is skipped, ending at the default.
  const uid = existingUser(req.get('X-User-Id')) ?? existingUser(req.query.user) ?? defaultUserId();
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(uid);
  // Exports are per-profile: only this profile's rows, plus the shared library.
  const scoped = ['session_templates', 'template_exercises', 'schedule', 'workouts', 'workout_sets', 'foods', 'food_log', 'body_weight', 'settings', 'run_plan'];
  const out = { profile: user, exercises: db.prepare('SELECT * FROM exercises').all() };
  for (const t of scoped) out[t] = db.prepare(`SELECT * FROM ${t} WHERE user_id = ?`).all(uid);
  const slug = String(user?.name || 'profile').toLowerCase().replace(/[^a-z0-9]+/g, '-');
  res.setHeader('Content-Disposition', `attachment; filename="gymapp-${slug}-${clientToday(req)}.json"`);
  res.json(out);
});

// ---------- local CA for the iPhone (Safari offers it as a configuration profile) ----------
app.get('/ca.crt', (_req, res) => {
  if (!existsSync(TLS_CA)) return res.status(404).send('no CA configured');
  res.setHeader('Content-Type', 'application/x-x509-ca-cert');
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(TLS_CA, { dotfiles: 'allow' }); // the default refuses paths under ~/.local
});

// ---------- static ----------
app.use('/exercise-images', express.static(join(DATA_DIR, 'exercise-images'), { maxAge: '30d', immutable: true }));
if (existsSync(WEB_DIST)) {
  // Hashed bundles under /assets/ are immutable; everything else (index.html, sw.js,
  // manifest, registerSW.js, icons) must be revalidated so new builds are picked up.
  app.use(express.static(WEB_DIST, {
    setHeaders(res, filePath) {
      if (filePath.includes(`${join(WEB_DIST, 'assets')}/`)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      else res.setHeader('Cache-Control', 'no-cache');
    },
  }));
  // SPA fallback for client-side routes (Express 5: no bare '*')
  app.use((req, res, next) => {
    if (req.method === 'GET' && !req.path.startsWith('/api/') && req.accepts('html')) {
      return res.sendFile(join(WEB_DIST, 'index.html'), { headers: { 'Cache-Control': 'no-cache' }, dotfiles: 'allow' });
    }
    next();
  });
}

// ---------- errors ----------
// Last stop for anything a handler threw. Express's default handler prints the
// stack (with absolute paths) to the client when NODE_ENV is unset, which it is
// in production; this logs it here and answers with plain JSON instead.
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (err instanceof BadRequest) return res.status(400).json({ error: err.message });
  // body-parser: malformed JSON is 400; its other client errors (413 too large,
  // 415 bad charset) keep their own 4xx status.
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'malformed JSON body' });
  if (err.expose && err.status >= 400 && err.status < 500) return res.status(err.status).json({ error: err.message });
  console.error(`[error] ${req.method} ${req.originalUrl}:`, err);
  res.status(500).json({ error: 'internal error' });
});

http.createServer(app).listen(PORT, BIND_HOST, () => console.log(`gymapp http  listening on ${BIND_HOST}:${PORT}`));
if (existsSync(TLS_CERT) && existsSync(TLS_KEY)) {
  https.createServer({ cert: readFileSync(TLS_CERT), key: readFileSync(TLS_KEY) }, app)
    .listen(HTTPS_PORT, BIND_HOST, () => console.log(`gymapp https listening on ${BIND_HOST}:${HTTPS_PORT}`));
} else {
  console.log(`gymapp https disabled (no ${TLS_CERT}); run scripts/tls-init.sh`);
}
