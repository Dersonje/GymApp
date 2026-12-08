// Export a profile's lifting program (session templates, their slots, the weekly
// schedule) as a portable JSON file that program-import.mjs can load.
//
//   bin/gym program-export [--profile <name>] [--out file.json] [--no-notes]
//
// No workout history, weights, body data or settings go into the file: only the
// plan. Exercises are referenced by library id, with the name alongside so the
// file is readable. The Measurements template is left out because every
// profile gets it from _measurements.mjs. Slot and template notes are copied
// as written, so read them before sharing a file: they are free text.
import { pathToFileURL } from 'node:url';
import { writeFileSync } from 'node:fs';
import { db } from '../server/db.mjs';
import { targetUser } from './_profile.mjs';
import { TEMPLATE_NAME as MEASURE_TEMPLATE } from './_measurements.mjs';

export const FORMAT = 'gymapp-program/1';

export function exportProgram(db, userId, { notes = true } = {}) {
  const templates = db.prepare('SELECT * FROM session_templates WHERE user_id = ? AND name <> ? ORDER BY id').all(userId, MEASURE_TEMPLATE);
  const slots = db.prepare(`SELECT te.*, e.name AS exercise_name FROM template_exercises te
    JOIN exercises e ON e.id = te.exercise_id WHERE te.template_id = ? ORDER BY te.position, te.id`);
  const names = new Map(templates.map((t) => [t.id, t.name]));
  return {
    format: FORMAT,
    templates: templates.map((t) => ({
      name: t.name,
      notes: notes ? t.notes : '',
      slots: slots.all(t.id).map((s) => ({
        exercise_id: s.exercise_id,
        exercise_name: s.exercise_name,
        sets: s.target_sets,
        rep_low: s.rep_low,
        rep_high: s.rep_high,
        rest_seconds: s.rest_seconds,
        log_mode: s.log_mode,
        superset_group: s.superset_group,
        notes: notes ? s.notes : '',
      })),
    })),
    schedule: db.prepare('SELECT * FROM schedule WHERE user_id = ? ORDER BY day_of_week').all(userId).map((r) => ({
      day_of_week: r.day_of_week,
      kind: r.kind,
      template: r.template_id ? names.get(r.template_id) ?? null : null,
      note: notes ? r.note : '',
    })),
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const user = targetUser(db);
  const out = process.argv.includes('--out') ? process.argv[process.argv.indexOf('--out') + 1] : null;
  const json = JSON.stringify(exportProgram(db, user.id, { notes: !process.argv.includes('--no-notes') }), null, 2) + '\n';
  if (out) { writeFileSync(out, json); console.error(`program of profile "${user.name}" written to ${out}`); }
  else process.stdout.write(json);
}
