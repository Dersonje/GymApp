// Load a program file (see program-export.mjs) into a profile.
//
//   bin/gym program-import programs/example.json [--profile <name>]
//
// Only loads into a profile that has no lifting templates yet, because
// replacing templates would cut finished workouts off from the plan they were
// logged against. Every exercise id must exist in the library (install it first
// with bin/gym library-install). All or nothing: one transaction.
import { pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';
import { db } from '../server/db.mjs';
import { targetUser } from './_profile.mjs';
import { TEMPLATE_NAME as MEASURE_TEMPLATE } from './_measurements.mjs';
import { FORMAT } from './program-export.mjs';

const LOG_MODES = new Set(['weight_reps', 'weight_time', 'time_distance', 'measure']);

export function importProgram(db, userId, program) {
  if (program?.format !== FORMAT) throw new Error(`not a ${FORMAT} file (format: ${program?.format})`);
  const existing = db.prepare('SELECT COUNT(*) c FROM session_templates WHERE user_id = ? AND name <> ?').get(userId, MEASURE_TEMPLATE).c;
  if (existing) throw new Error(`this profile already has ${existing} template(s); program-import only fills an empty profile`);

  const known = new Set(db.prepare('SELECT id FROM exercises').all().map((r) => r.id));
  const missing = program.templates.flatMap((t) => t.slots.map((s) => s.exercise_id)).filter((id) => !known.has(id));
  if (missing.length) throw new Error(`exercise(s) not in the library: ${[...new Set(missing)].join(', ')} (run bin/gym library-install)`);
  for (const t of program.templates) for (const s of t.slots) {
    if (!LOG_MODES.has(s.log_mode ?? 'weight_reps')) throw new Error(`${t.name}: unknown log_mode ${s.log_mode}`);
  }

  const insT = db.prepare('INSERT INTO session_templates (user_id, name, notes) VALUES (?, ?, ?)');
  const insS = db.prepare(`INSERT INTO template_exercises
    (user_id, template_id, exercise_id, position, target_sets, rep_low, rep_high, rest_seconds, log_mode, notes, superset_group)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const putDay = db.prepare(`INSERT INTO schedule (user_id, day_of_week, kind, template_id, note) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(user_id, day_of_week) DO UPDATE SET kind = excluded.kind, template_id = excluded.template_id, note = excluded.note`);
  const ids = new Map();
  db.exec('BEGIN');
  try {
    for (const t of program.templates) {
      const id = Number(insT.run(userId, t.name, t.notes ?? '').lastInsertRowid);
      ids.set(t.name, id);
      t.slots.forEach((s, i) => insS.run(userId, id, s.exercise_id, i, s.sets ?? 3, s.rep_low ?? null, s.rep_high ?? null,
        s.rest_seconds ?? 120, s.log_mode ?? 'weight_reps', s.notes ?? '', s.superset_group ?? null));
    }
    for (const d of program.schedule ?? []) {
      const tid = d.template ? ids.get(d.template) : null;
      if (d.template && !tid) throw new Error(`schedule day ${d.day_of_week} names unknown template "${d.template}"`);
      putDay.run(userId, d.day_of_week, d.kind ?? 'rest', tid ?? null, d.note ?? '');
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  return { templates: ids.size, slots: program.templates.reduce((n, t) => n + t.slots.length, 0) };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const file = process.argv[2];
  if (!file || file.startsWith('--')) { console.error('usage: program-import <file.json> [--profile <name>]'); process.exit(2); }
  const user = targetUser(db);
  const r = importProgram(db, user.id, JSON.parse(readFileSync(file, 'utf8')));
  console.log(`profile "${user.name}": ${r.templates} templates, ${r.slots} slots imported from ${file}`);
}
