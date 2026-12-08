import { readFileSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { activationProfile } from '../../../web/src/activation.mjs';
import { CLASS_OF, CLASSES } from '../../../web/src/repRanges.mjs';
const S = process.env.SCRATCH ?? '/tmp/gymapp-research';
const { final } = JSON.parse(readFileSync(S + '/final-routing.json'));
const oldDb = new DatabaseSync(process.env.GYM_OLD_DB /* the pre-expansion library snapshot */, { readOnly: true });
const old = oldDb.prepare("SELECT id, name FROM exercises WHERE category != 'measurement'").all();
const oldIds = new Set(oldDb.prepare('SELECT id FROM exercises').all().map((r) => r.id));
const mix = {}; for (const e of old) { const p = activationProfile(e.name)?.id; const c = CLASS_OF.get(e.id); if (p && c) ((mix[p] ??= {})[c] = (mix[p][c] ?? 0) + 1); }
const major = (p) => Object.entries(mix[p] ?? {}).sort((a, b) => b[1] - a[1])[0]?.[0];
const NEWC = { 'leg-press': 'machine_compound', 'leg-extension': 'iso_lower', 'wall-sit': 'timed_hold', 'reverse-nordic': 'iso_lower', 'pull-through': 'lift_hinge_accessory',
  'hip-internal-rotation': 'iso_lower', 'hip-flexion': 'iso_lower', 'tibialis-raise': 'iso_lower', 'jefferson-curl': 'iso_lower', 'turkish-get-up': 'strongman_event',
  'kettlebell-windmill': 'lift_hinge_accessory', thruster: 'lift_press_compound', 'triceps-pushdown': 'iso_arm', 'straight-arm-pulldown': 'iso_chest_back',
  'y-raise': 'iso_shoulder_small', 'shoulder-internal-rotation': 'iso_shoulder_small', 'push-press': 'olympic_power', 'landmine-press': 'lift_press_compound',
  'curl-to-press': 'iso_arm', 'curl-combo': 'iso_arm', 'squat-to-row': 'machine_compound', 'overhead-carry': 'timed_hold', 'sled-rope-pull': 'strongman_event',
  'med-ball-throw': 'plyometric', 'ball-slam': 'plyometric', 'anti-rotation': 'core_dynamic', 'v-up': 'core_dynamic', 'hollow-hold': 'timed_hold', 'l-sit': 'timed_hold',
  superman: 'core_dynamic', 'flexed-arm-hang': 'timed_hold', 'front-lever': 'timed_hold', 'back-lever': 'timed_hold', planche: 'timed_hold', handstand: 'timed_hold',
  'support-hold': 'timed_hold', 'human-flag': 'timed_hold' };
const now = new DatabaseSync(process.env.GYM_DB /* path to a gym.db copy */, { readOnly: true });
const lib = now.prepare('SELECT id, name, equipment, category FROM exercises').all().filter((e) => !oldIds.has(e.id) && e.category !== 'measurement');
const oed = new Map(JSON.parse(readFileSync(S + '/dl-oed/all.json')).exercises.map((e) => [`OED_${e.id}`, e]));
const HEAVY = new Set(['lift_press_compound', 'lift_pull_compound', 'lift_heavy_lower']);
const out = {}, why = {};
for (const e of lib) {
  const p = final[e.name].replace('NEW:', ''); let c = NEWC[p] ?? major(p); let r = 'profile';
  if (!c) { console.log('NO CLASS', e.name, p); continue; }
  if (HEAVY.has(c) && /push-?ups?/i.test(e.name)) { c = 'bodyweight_compound'; r = 'bodyweight'; }
  else if (HEAVY.has(c) && ['machine', 'cable', 'bands'].includes(e.equipment)) { c = 'machine_compound'; r = 'machine'; }
  else if (HEAVY.has(c) && e.equipment === 'body only') { c = 'bodyweight_compound'; r = 'bodyweight'; }
  if (['olympic_power', 'lift_press_compound'].includes(c) && e.equipment === 'kettlebells' && ['olympic-pull', 'push-press'].includes(p)) { c = 'kettlebell_ballistic'; r = 'kettlebell'; }
  const m = oed.get(e.id)?.metrics;
  if (m && m.includes('duration') && !m.includes('reps') && !['plyometric', 'strongman_event', 'timed_hold'].includes(c)) { c = 'timed_hold'; r = 'timed'; }
  if (/\b(hold|isometric)\b/i.test(e.name) && c !== 'timed_hold' && !['plyometric', 'strongman_event'].includes(c)) { c = 'timed_hold'; r = 'hold-name'; }
  if (!CLASSES[c]) throw new Error('bad class ' + c);
  out[e.id] = c; (why[r] ??= []).push(`${e.name} [${p}] ${c}`);
}
writeFileSync(S + '/rr-assign.json', JSON.stringify(out));
const cnt = {}; Object.values(out).forEach((c) => cnt[c] = (cnt[c] ?? 0) + 1);
console.log(Object.keys(out).length, 'assigned', JSON.stringify(cnt));
for (const r of ['machine', 'bodyweight', 'kettlebell', 'timed', 'hold-name']) console.log(`\n== ${r} (${why[r]?.length ?? 0}): ` + (why[r] ?? []).join('; '));
