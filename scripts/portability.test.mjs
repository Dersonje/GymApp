// Program / run-plan files, the Settings plan summary, and the test-env guard.
// Works on a copy of the fixture library (which already holds programs/example.json).
//
// Run: node scripts/portability.test.mjs
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { libraryDb, testEnv, ROOT } from './_testenv.mjs';
import { summarizePlan, rowDate } from '../web/src/planSummary.ts';

let fail = 0;
const check = (label, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) { fail++; console.log(`  FAIL ${label}\n       got ${JSON.stringify(got)}\n      want ${JSON.stringify(want)}`); }
  else console.log(`  ok   ${label}`);
};
const throws = (label, fn, re) => {
  try { fn(); check(label, 'no error', `error matching ${re}`); } catch (e) { check(label, re.test(e.message), true); }
};

console.log('test env');
process.env.GYM_DATA_DIR = '/should/not/leak';
process.env.TLS_CERT = '/nope';
check('testEnv strips install variables', [testEnv().GYM_DATA_DIR, testEnv().TLS_CERT], [undefined, undefined]);
check('testEnv keeps explicit overrides', testEnv({ GYM_DATA_DIR: '/tmp/x' }).GYM_DATA_DIR, '/tmp/x');

const dir = mkdtempSync(join(tmpdir(), 'gym-port-'));
copyFileSync(libraryDb(), join(dir, 'gym.db'));
process.env.GYM_DATA_DIR = dir; // the modules below open this copy, nothing else
delete process.env.TLS_CERT;
try {
  const { db } = await import('../server/db.mjs');
  const { exportProgram } = await import('./program-export.mjs');
  const { importProgram } = await import('./program-import.mjs');
  const { exportRunPlan, importRunPlan, nextMonday } = await import('./run-plan.mjs');
  const example = JSON.parse(readFileSync(join(ROOT, 'programs', 'example.json'), 'utf8'));
  const runs = JSON.parse(readFileSync(join(ROOT, 'plans', 'example-run-plan.json'), 'utf8'));
  const owner = db.prepare('SELECT id FROM users ORDER BY id LIMIT 1').get().id;

  console.log('program files');
  const out = exportProgram(db, owner);
  check('seeded program exports back to the example file', [out.templates, out.schedule], [example.templates, example.schedule]);
  check('--no-notes blanks every note', exportProgram(db, owner, { notes: false }).templates.flatMap((t) => [t.notes, ...t.slots.map((s) => s.notes)]).every((n) => n === ''), true);
  check('the Measurements template is not exported', out.templates.some((t) => t.name === 'Measurements'), false);
  throws('import refuses a profile that already has templates', () => importProgram(db, owner, example), /already has/);
  const other = Number(db.prepare("INSERT INTO users (name) VALUES ('Port-2') RETURNING id").get().id);
  throws('import refuses an unknown exercise and writes nothing',
    () => importProgram(db, other, { ...example, templates: [{ name: 'X', notes: '', slots: [{ exercise_id: 'No_Such_Lift' }] }] }), /not in the library/);
  check('…nothing was written', db.prepare('SELECT COUNT(*) c FROM session_templates WHERE user_id = ?').get(other).c, 0);
  throws('a bad schedule rolls the whole import back',
    () => importProgram(db, other, { ...example, schedule: [{ day_of_week: 1, kind: 'lift', template: 'Nope' }] }), /unknown template/);
  check('…rolled back', db.prepare('SELECT COUNT(*) c FROM session_templates WHERE user_id = ?').get(other).c, 0);
  const r = importProgram(db, other, example);
  check('import into an empty profile', [r.templates, r.slots], [example.templates.length, example.templates.reduce((n, t) => n + t.slots.length, 0)]);
  check('round trip is lossless', exportProgram(db, other).templates, example.templates);
  throws('wrong format is refused', () => importProgram(db, other, { format: 'x' }), /not a gymapp-program/);

  console.log('run-plan files');
  throws('start date must be a Monday', () => importRunPlan(db, other, runs, { start: '2027-01-05' }), /not a Monday/);
  const ri = importRunPlan(db, other, runs, { start: '2027-01-04' });
  check('import stores rows + anchors', [ri.rows, ri.start], [runs.runs.length, '2027-01-04']);
  throws('existing plan is kept without --replace', () => importRunPlan(db, other, runs), /--replace/);
  const back = exportRunPlan(db, other);
  check('round trip', [back.start_date, back.maintenance_cycle_start, back.runs], ['2027-01-04', runs.maintenance_cycle_start, runs.runs]);
  check('--no-dates leaves the start date out', 'start_date' in exportRunPlan(db, other, { dates: false }), false);
  check('next Monday is a Monday after today', new Date(nextMonday() + 'T00:00:00Z').getUTCDay(), 1);

  console.log('plan summary (Settings)');
  const s = summarizePlan({ start_date: '2027-01-04', maintenance_cycle_start: runs.maintenance_cycle_start, plan: back.runs });
  check('weeks', s.weeks, 65);
  check('races dated from the start: Sat of wk 8, Sun of wk 21', s.races.map((x) => [x.title, x.week, x.date]),
    [['Tune-up half marathon', 8, '2027-02-27'], ['Goal marathon', 21, '2027-05-30']]);
  check('maintenance loop', [s.loop.from, s.loop.to, s.loop.miles], [62, 65, [75, 75, 75, 58]]);
  check('no plan -> null', summarizePlan({ start_date: null, maintenance_cycle_start: null, plan: [] }), null);
  check('no start date -> races keep their week only', summarizePlan({ start_date: null, maintenance_cycle_start: null, plan: back.runs }).races[0].date, null);
  check('rowDate: Monday of week 1 is the start itself', rowDate('2027-01-04', 1, 1), '2027-01-04');
  db.close();
} finally {
  rmSync(dir, { recursive: true, force: true });
}

console.log(fail ? `\n${fail} FAILED` : '\nall passed');
process.exit(fail ? 1 : 0);
