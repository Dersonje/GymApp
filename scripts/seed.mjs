// First-time setup for a profile. Idempotent: safe to re-run, and it never
// replaces anything a profile already has.
//
//   bin/gym seed [--profile <name>] [--program programs/example.json | --no-program]
//                [--run-plan plans/example-run-plan.json [--start YYYY-MM-DD]]
//                [--no-oed] [--no-images] [--library-cache <dir>] [--skip-library]
//
//   1. exercise library (library-install.mjs) unless --skip-library
//   2. lifting program from a program file, only if the profile has no templates
//   3. run plan from a run-plan file, only if asked and the profile has none
//   4. the Measurements template, starter foods (only if the profile has none),
//      and default settings (missing keys only: your own values are kept)
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { db, DATA_DIR } from '../server/db.mjs';
import { ROOT } from '../server/config.mjs';
import { targetUser } from './_profile.mjs';
import { installLibrary } from './library-install.mjs';
import { installMeasurements, TEMPLATE_NAME as MEASURE_TEMPLATE } from './_measurements.mjs';
import { importProgram } from './program-import.mjs';
import { importRunPlan } from './run-plan.mjs';

const argv = process.argv.slice(2);
const has = (k) => argv.includes(k);
const opt = (k) => (has(k) ? argv[argv.indexOf(k) + 1] : undefined);
const user = targetUser(db);
console.log(`Seeding profile "${user.name}" in ${DATA_DIR}`);

// --- 1. library ---
if (!has('--skip-library')) await installLibrary(db, DATA_DIR, { oed: !has('--no-oed'), images: !has('--no-images'), cacheDir: opt('--library-cache') });
else if (!db.prepare('SELECT COUNT(*) c FROM exercises').get().c) throw new Error('the library is empty: run without --skip-library');

// --- 2. program ---
const templates = db.prepare('SELECT COUNT(*) c FROM session_templates WHERE user_id = ? AND name <> ?').get(user.id, MEASURE_TEMPLATE).c;
if (!templates && !has('--no-program')) {
  const file = opt('--program') ?? join(ROOT, 'programs', 'example.json');
  const r = importProgram(db, user.id, JSON.parse(readFileSync(file, 'utf8')));
  console.log(`program: ${r.templates} templates, ${r.slots} slots from ${file}`);
} else {
  console.log(templates ? `program: profile already has ${templates} templates, left as is` : 'program: skipped (--no-program)');
}
// A profile with no schedule rows still gets a full (rest) week.
const restDay = db.prepare("INSERT OR IGNORE INTO schedule (user_id, day_of_week, kind, note) VALUES (?, ?, 'rest', '')");
for (let d = 0; d < 7; d++) restDay.run(user.id, d);

// --- 3. run plan (opt-in) ---
const planFile = opt('--run-plan');
if (planFile) {
  const have = db.prepare('SELECT COUNT(*) c FROM run_plan WHERE user_id = ?').get(user.id).c;
  if (have) console.log(`run plan: profile already has ${have} planned runs, left as is (use run-plan-import --replace to swap)`);
  else {
    const r = importRunPlan(db, user.id, JSON.parse(readFileSync(planFile, 'utf8')), { start: opt('--start') });
    console.log(`run plan: ${r.rows} planned runs, week 1 starts ${r.start}`);
  }
}

// --- 4. measurements, foods, settings ---
installMeasurements(db, user.id, join(DATA_DIR, 'exercise-images'));

if (!db.prepare('SELECT COUNT(*) c FROM foods WHERE user_id = ?').get(user.id).c) {
  const insF = db.prepare('INSERT INTO foods (user_id, name, calories, protein_g, carbs_g, fat_g) VALUES (?, ?, ?, ?, ?, ?)');
  const foods = [
    ['Chicken breast', '100 g cooked', 165, 31, 0, 3.6],
    ['Egg', '1 large', 72, 6.3, 0.4, 4.8],
    ['White rice', '1 cup cooked', 205, 4.3, 45, 0.4],
    ['Whey protein', '1 scoop', 120, 24, 3, 1.5],
    ['Oats', '1/2 cup dry', 150, 5, 27, 3],
    ['Whole milk', '1 cup', 149, 7.7, 12, 8],
    ['Peanut butter', '2 tbsp', 188, 8, 6, 16],
    ['Banana', '1 medium', 105, 1.3, 27, 0.4],
    ['Ground beef 90/10', '4 oz cooked', 230, 26, 0, 13],
    ['Greek yogurt, nonfat', '1 cup', 130, 23, 9, 0.7],
    ['Salmon', '4 oz cooked', 233, 25, 0, 14],
    ['Bread', '1 slice', 80, 3, 14, 1],
    ['Olive oil', '1 tbsp', 119, 0, 0, 13.5],
    ['Pasta', '1 cup cooked', 220, 8, 43, 1.3],
    ['Apple', '1 medium', 95, 0.5, 25, 0.3],
  ];
  for (const [name, desc, ...macros] of foods) insF.run(user.id, `${name} (${desc})`, ...macros);
  console.log('starter foods added');
}

// Same defaults a profile created in the app gets (POST /api/users). Body
// weight, height, age and sex start blank: fill them in on the Settings page.
const defaults = {
  // Fixed macro targets: only a fallback while the profile is incomplete.
  calorie_target: '2400', protein_target: '150', carb_target: '250', fat_target: '70',
  weight_increment: '2.5', body_weight_lbs: '', height_cm: '', age_years: '', sex: '',
  // Energy model coefficients (see server/targets.mjs for what each one means).
  neat_factor: '1.25', goal_rate_lbs_per_week: '0', protein_g_per_kg: '2.0',
  fat_pct_kcal: '25', lift_minutes: '50', lift_met: '5.0', run_kcal_per_lb_mile: '0.63',
};
const insSet = db.prepare('INSERT OR IGNORE INTO settings (user_id, key, value) VALUES (?, ?, ?)');
for (const [k, v] of Object.entries(defaults)) insSet.run(user.id, k, v);

console.log('Seed complete:',
  db.prepare('SELECT COUNT(*) c FROM exercises').get().c, 'exercises,',
  db.prepare('SELECT COUNT(*) c FROM session_templates WHERE user_id = ?').get(user.id).c, 'templates,',
  db.prepare('SELECT COUNT(*) c FROM foods WHERE user_id = ?').get(user.id).c, 'foods');
