import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DATA_DIR, PROFILE_NAME } from './config.mjs';

export { DATA_DIR };
mkdirSync(DATA_DIR, { recursive: true });

export const db = new DatabaseSync(join(DATA_DIR, 'gym.db'));
db.exec('PRAGMA journal_mode = WAL');
db.exec('PRAGMA foreign_keys = ON');

// ---------------------------------------------------------------------------
// Multi-profile migration.
//
// Everything except the exercise library is per-profile. Legacy single-user
// databases are migrated by renaming each table aside, letting the schema block
// below recreate it in the new shape, then copying the rows back under the
// original owner. Doing it that way (rather than ALTER TABLE ADD COLUMN) means a
// freshly seeded database and a migrated one end up with byte-identical DDL.
// ---------------------------------------------------------------------------
db.exec(`CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
)`);

// Table -> the columns to carry across, in the order the new table declares them
// after user_id. Order matters: parents before the rows that reference them.
const PER_USER_TABLES = {
  session_templates: 'id, name, notes',
  template_exercises: 'id, template_id, exercise_id, position, target_sets, rep_low, rep_high, rest_seconds, log_mode, notes',
  schedule: 'day_of_week, kind, template_id, note',
  workouts: 'id, date, template_id, template_name, started_at, finished_at, notes',
  workout_sets: 'id, workout_id, exercise_id, set_number, weight_lbs, reps, rir, duration_s, distance_m, created_at',
  foods: 'id, name, calories, protein_g, carbs_g, fat_g, archived',
  food_log: 'id, date, food_id, name, servings, calories, protein_g, carbs_g, fat_g, logged_at',
  body_weight: 'date, weight_lbs',
  settings: 'key, value',
  run_plan: 'id, week, day_of_week, run_type, miles, title, description',
};

const columnsOf = (t) => db.prepare(`PRAGMA table_info(${t})`).all().map((r) => r.name);
const tableExists = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t);

// A pre-profiles database is one where settings exists but has no owner column.
const legacy = tableExists('settings') && !columnsOf('settings').includes('user_id');

if (legacy) {
  db.exec('PRAGMA foreign_keys = OFF');
  for (const t of Object.keys(PER_USER_TABLES)) {
    if (tableExists(t)) db.exec(`ALTER TABLE ${t} RENAME TO ${t}_legacy`);
  }
}

db.exec(`
CREATE TABLE IF NOT EXISTS exercises (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  equipment TEXT,
  category TEXT,
  primary_muscles TEXT NOT NULL DEFAULT '[]',
  secondary_muscles TEXT NOT NULL DEFAULT '[]',
  instructions TEXT NOT NULL DEFAULT '[]',
  images TEXT NOT NULL DEFAULT '[]',
  is_cardio INTEGER NOT NULL DEFAULT 0,
  is_custom INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS session_templates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS template_exercises (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  template_id INTEGER NOT NULL REFERENCES session_templates(id) ON DELETE CASCADE,
  exercise_id TEXT NOT NULL REFERENCES exercises(id),
  position INTEGER NOT NULL,
  target_sets INTEGER NOT NULL DEFAULT 3,
  rep_low INTEGER,
  rep_high INTEGER,
  rest_seconds INTEGER NOT NULL DEFAULT 120,
  log_mode TEXT NOT NULL DEFAULT 'weight_reps',
  notes TEXT NOT NULL DEFAULT '',
  superset_group INTEGER
);
CREATE TABLE IF NOT EXISTS schedule (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day_of_week INTEGER NOT NULL,
  kind TEXT NOT NULL DEFAULT 'rest',
  template_id INTEGER REFERENCES session_templates(id) ON DELETE SET NULL,
  note TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (user_id, day_of_week)
);
CREATE TABLE IF NOT EXISTS workouts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  template_id INTEGER,
  template_name TEXT,
  started_at TEXT,
  finished_at TEXT,
  notes TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS workout_sets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  workout_id INTEGER NOT NULL REFERENCES workouts(id) ON DELETE CASCADE,
  exercise_id TEXT NOT NULL,
  set_number INTEGER NOT NULL,
  weight_lbs REAL,
  reps INTEGER,
  rir REAL,
  duration_s INTEGER,
  distance_m REAL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(workout_id, exercise_id, set_number)
);
CREATE TABLE IF NOT EXISTS foods (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  calories REAL NOT NULL DEFAULT 0,
  protein_g REAL NOT NULL DEFAULT 0,
  carbs_g REAL NOT NULL DEFAULT 0,
  fat_g REAL NOT NULL DEFAULT 0,
  archived INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS food_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  food_id INTEGER,
  name TEXT NOT NULL,
  servings REAL NOT NULL DEFAULT 1,
  calories REAL NOT NULL DEFAULT 0,
  protein_g REAL NOT NULL DEFAULT 0,
  carbs_g REAL NOT NULL DEFAULT 0,
  fat_g REAL NOT NULL DEFAULT 0,
  logged_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS body_weight (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  weight_lbs REAL NOT NULL,
  PRIMARY KEY (user_id, date)
);
CREATE TABLE IF NOT EXISTS settings (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  value TEXT,
  PRIMARY KEY (user_id, key)
);
CREATE TABLE IF NOT EXISTS run_plan (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  week INTEGER NOT NULL,
  day_of_week INTEGER NOT NULL,
  run_type TEXT NOT NULL,
  miles REAL NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  UNIQUE(user_id, week, day_of_week)
);
CREATE INDEX IF NOT EXISTS idx_sets_workout ON workout_sets(workout_id);
CREATE INDEX IF NOT EXISTS idx_sets_exercise ON workout_sets(exercise_id);
CREATE INDEX IF NOT EXISTS idx_workouts_date ON workouts(date);
CREATE INDEX IF NOT EXISTS idx_foodlog_date ON food_log(user_id, date);
CREATE INDEX IF NOT EXISTS idx_workouts_user ON workouts(user_id, date);
`);

if (legacy) {
  // The single-user data that already existed belongs to the default profile.
  db.prepare('INSERT OR IGNORE INTO users (name) VALUES (?)').run(PROFILE_NAME);
  const owner = db.prepare('SELECT id FROM users WHERE name = ?').get(PROFILE_NAME).id;
  let moved = 0;
  for (const [t, cols] of Object.entries(PER_USER_TABLES)) {
    if (!tableExists(`${t}_legacy`)) continue;
    db.prepare(`INSERT INTO ${t} (user_id, ${cols}) SELECT ?, ${cols} FROM ${t}_legacy`).run(owner);
    moved += db.prepare(`SELECT COUNT(*) c FROM ${t}_legacy`).get().c;
    db.exec(`DROP TABLE ${t}_legacy`);
  }
  db.exec('PRAGMA foreign_keys = ON');
  console.log(`[db] migrated ${moved} rows to profile "${PROFILE_NAME}" (id ${owner})`);
}

// Supersets: slots sharing a superset_group number within one template are
// performed alternately (A set, B set, rest, repeat). NULL = straight sets.
// Added after the profiles migration, so existing databases pick it up here.
if (!columnsOf('template_exercises').includes('superset_group')) {
  db.exec('ALTER TABLE template_exercises ADD COLUMN superset_group INTEGER');
  console.log('[db] template_exercises.superset_group added');
}

// Tape measurements (scripts/_measurements.mjs): a reading in inches, logged
// as a set of a 'measure'-mode slot. NULL on every ordinary lifting set.
if (!columnsOf('workout_sets').includes('measure_in')) {
  db.exec('ALTER TABLE workout_sets ADD COLUMN measure_in REAL');
  console.log('[db] workout_sets.measure_in added');
}

// Every install needs at least one profile to land in (GYM_PROFILE_NAME).
if (!db.prepare('SELECT COUNT(*) c FROM users').get().c) {
  db.prepare('INSERT INTO users (name) VALUES (?)').run(PROFILE_NAME);
}

// Idempotency ledger for POSTs the offline queue may replay (a request whose
// response was lost is sent again). The client tags each logical write with a
// client_id; the first arrival applies it and records the response here, and a
// replay gets that recorded response back instead of applying twice. Rows only
// need to outlive the longest plausible offline stretch, so a month is plenty.
db.exec(`CREATE TABLE IF NOT EXISTS applied_writes (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  client_id TEXT NOT NULL,
  response TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, client_id)
)`);
// Purged on open. Only written when there is something to purge (a no-op
// DELETE still takes the write lock), and never fatal: scripts import this
// module while the server is running, and a locked database must not crash
// them — the rows simply wait for the next open.
try {
  if (db.prepare("SELECT 1 FROM applied_writes WHERE created_at < datetime('now', '-30 days') LIMIT 1").get()) {
    db.prepare("DELETE FROM applied_writes WHERE created_at < datetime('now', '-30 days')").run();
  }
} catch (e) {
  console.warn(`[db] applied_writes purge skipped: ${e.message}`);
}

// The profile a request without a (valid) X-User-Id lands in: the first one
// that exists right now. Resolved per call, because profiles can be deleted
// while the server is running. DEFAULT_USER_ID is the boot-time value, kept for
// scripts that import it; the server itself uses defaultUserId().
export function defaultUserId() {
  return db.prepare('SELECT id FROM users ORDER BY id LIMIT 1').get()?.id;
}
export const DEFAULT_USER_ID = defaultUserId();

