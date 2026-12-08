// Install or update the shared exercise library from pinned upstream sources.
//
//   bin/gym library-install [--no-oed] [--no-images] [--cache <dir>]
//
// What it does, in order (every step is insert-only and idempotent: existing
// library rows, templates, workouts and history are never modified, except
// for the audited corrections in library/overrides.json):
//   1. free-exercise-db (public domain), pinned by commit + sha256 in
//      library/sources.json; training categories only. Demo photos downloaded.
//   2. The app's own exercises (dead hang, rowing machine, treadmill run, hip
//      abductor/adductor work, tape-measurement sites) and their SVG demos.
//   3. Open Exercises Dataset (CC BY 4.0): the ids in library/oed-import-ids.json,
//      each with its GIF, plus a still thumbnail when `sharp` is installed (an
//      optional dependency of server/). Skipped with --no-oed (~300 MB of GIFs).
//   4. library/overrides.json corrections.
// Downloads are cached in $GYM_DATA_DIR/library-src/ (or --cache) and images go to
// $GYM_DATA_DIR/exercise-images/; files already present are not fetched again.
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT } from '../server/config.mjs';
import { HIP_EXERCISES } from './_hip-exercises.mjs';
import { installHipDemos } from './_hip-demos.mjs';
import { installMeasurements } from './_measurements.mjs';

const LIB = join(ROOT, 'library');
const readJson = (f) => JSON.parse(readFileSync(f, 'utf8'));
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

// The app's own exercises that no dataset provides.
const CORE_CUSTOMS = [
  { id: 'Custom_Dead_Hang', name: 'Dead Hang', equipment: 'body only', category: 'strength',
    primary: ['forearms'], secondary: ['lats', 'shoulders'], cardio: 0,
    instructions: [
      'Grip the pull-up bar with a full overhand grip, hands about shoulder width.',
      'Hang with arms straight, shoulders lightly engaged (not fully slack).',
      'Hold as long as possible; squeeze the bar hard the whole time.',
      'Add weight or use one arm as holds exceed 60 seconds.'] },
  { id: 'Custom_Rowing_Machine', name: 'Rowing Machine', equipment: 'machine', category: 'cardio',
    primary: ['middle back'], secondary: ['quadriceps', 'biceps', 'forearms'], cardio: 1,
    instructions: [
      'Drive with the legs first, then lean back slightly and pull the handle to the lower ribs.',
      'Return arms-then-legs; keep the stroke smooth.',
      'Damper 4-6 for steady work.'] },
  { id: 'Custom_Treadmill_Run', name: 'Treadmill Run', equipment: 'machine', category: 'cardio',
    primary: ['quadriceps'], secondary: ['hamstrings', 'calves', 'glutes'], cardio: 1,
    instructions: [
      'Easy runs: conversational pace.',
      'Quality runs: warm up 5 min, then intervals or tempo per the plan.',
      'Long runs: easy pace, 45-60 min.'] },
];

// Custom exercises with no demo of their own get the OED GIF of the same movement.
const OED_FOR_CUSTOM = { Custom_Dead_Hang: 'dead-hang', Custom_Rowing_Machine: 'rowing-machine', Custom_Treadmill_Run: 'treadmill-running' };

// dataset muscle -> library tag (null = not tracked by this app)
const OED_MUSCLE = {
  abs: 'abdominals', obliques: 'abdominals', 'lower-back': 'lower back', 'upper-back': 'middle back', quads: 'quadriceps',
  glutes: 'glutes', hamstrings: 'hamstrings', calves: 'calves', adductors: 'adductors', abductors: 'abductors', lats: 'lats',
  traps: 'traps', chest: 'chest', biceps: 'biceps', triceps: 'triceps', forearms: 'forearms', neck: 'neck',
  'front-delts': 'shoulders', 'side-delts': 'shoulders', 'rear-delts': 'shoulders', 'rotator-cuff': 'shoulders',
  'hip-flexors': null, serratus: null, shins: null,
};
// first match wins: the implement that defines the exercise
const OED_EQUIP = [['smith-machine', 'machine'], ['barbell', 'barbell'], ['ez-bar', 'e-z curl bar'], ['trap-bar', 'other'], ['dumbbell', 'dumbbell'],
  ['kettlebell', 'kettlebells'], ['cable-machine', 'cable'], ['machine', 'machine'], ['resistance-band', 'bands'], ['medicine-ball', 'medicine ball'],
  ['stability-ball', 'exercise ball'], ['bosu-ball', 'exercise ball'], ['foam-roller', 'foam roll'], ['weight-plate', 'other'], ['sandbag', 'other'],
  ['sled', 'other'], ['tire', 'other'], ['sledgehammer', 'other'], ['battle-rope', 'other'], ['ab-wheel', 'other'],
  ['suspension-trainer', 'other'], ['gymnastic-rings', 'other']];

async function fetchBuf(url, tries = 3) {
  let last;
  for (let k = 0; k < tries; k++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(60_000) });
      if (r.ok) return Buffer.from(await r.arrayBuffer());
      if (r.status === 404) throw Object.assign(new Error(`404 ${url}`), { fatal: true });
      last = new Error(`${r.status} ${url}`);
    } catch (e) {
      if (e.fatal) throw e;
      last = e;
    }
    await new Promise((res) => setTimeout(res, 1500 * (k + 1)));
  }
  throw last;
}

async function fetchTo(url, dest) {
  if (existsSync(dest)) return 'present';
  mkdirSync(dirname(dest), { recursive: true });
  writeFileSync(dest, await fetchBuf(url));
  return 'downloaded';
}

/** Download a source JSON into the cache (or reuse it) and check its sha256. */
async function sourceJson(cacheDir, name, url, want, { lenient } = {}) {
  const file = join(cacheDir, name);
  let buf = existsSync(file) ? readFileSync(file) : null;
  if (!buf || sha256(buf) !== want) {
    buf = await fetchBuf(url);
    writeFileSync(file, buf);
  }
  const got = sha256(buf);
  if (got !== want) {
    if (!lenient) throw new Error(`${name}: sha256 ${got} does not match the pin ${want} in library/sources.json`);
    console.warn(`warning: ${name} changed upstream (sha256 ${got.slice(0, 12)}…, pinned ${want.slice(0, 12)}…); checking ids instead`);
  }
  return JSON.parse(buf.toString('utf8'));
}

async function pool(items, n, fn) {
  const queue = [...items];
  await Promise.all(Array.from({ length: n }, async () => { while (queue.length) await fn(queue.shift()); }));
}

function loadSharp() {
  try { return createRequire(join(ROOT, 'server', 'package.json'))('sharp'); } catch { return null; }
}

export async function installLibrary(db, dataDir, { oed = true, images = true, cacheDir, log = console.log } = {}) {
  const sources = readJson(join(LIB, 'sources.json'));
  const cache = cacheDir ?? join(dataDir, 'library-src');
  const imgDir = join(dataDir, 'exercise-images');
  mkdirSync(cache, { recursive: true });
  mkdirSync(imgDir, { recursive: true });
  const count = () => db.prepare('SELECT COUNT(*) c FROM exercises').get().c;
  const before = count();
  const report = { before };

  // 1. free-exercise-db
  const fe = sources.free_exercise_db;
  const feRows = await sourceJson(cache, 'free-exercise-db.json', fe.json_url, fe.json_sha256);
  const cats = new Set(fe.categories);
  const keep = feRows.filter((e) => cats.has(e.category));
  const insEx = db.prepare(`INSERT OR IGNORE INTO exercises
    (id, name, equipment, category, primary_muscles, secondary_muscles, instructions, images, is_cardio, is_custom)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  db.exec('BEGIN');
  for (const e of keep) {
    insEx.run(e.id, e.name, e.equipment ?? null, e.category, JSON.stringify(e.primaryMuscles ?? []),
      JSON.stringify(e.secondaryMuscles ?? []), JSON.stringify(e.instructions ?? []), JSON.stringify(e.images ?? []), 0, 0);
  }
  // 2. the app's own exercises
  for (const c of [...CORE_CUSTOMS, ...HIP_EXERCISES]) {
    insEx.run(c.id, c.name, c.equipment, c.category, JSON.stringify(c.primary), JSON.stringify(c.secondary),
      JSON.stringify(c.instructions), '[]', c.cardio ?? 0, 1);
  }
  db.exec('COMMIT');
  installHipDemos(db, imgDir);
  installMeasurements(db, null, imgDir);
  log(`free-exercise-db: ${keep.length} of ${feRows.length} in the training categories; app exercises installed`);

  if (images) {
    let got = 0, have = 0;
    const failed = [];
    await pool(keep.flatMap((e) => e.images ?? []), 12, async (rel) => {
      try { (await fetchTo(fe.images_base + rel, join(imgDir, rel))) === 'present' ? have++ : got++; } catch (e) { failed.push(rel); }
    });
    log(`demo photos: ${got} downloaded, ${have} already present, ${failed.length} failed${failed.length ? ` (first: ${failed.slice(0, 3).join(', ')})` : ''}`);
    report.photoFailures = failed.length;
  }

  // 3. Open Exercises Dataset
  if (oed) {
    const od = sources.open_exercises_dataset;
    const ds = await sourceJson(cache, 'open-exercises-dataset.json', od.json_url, od.json_sha256, { lenient: true });
    const want = new Set(readJson(join(LIB, od.import_ids)));
    const todo = ds.exercises.filter((e) => want.has(e.id));
    if (todo.length !== want.size) {
      const seen = new Set(todo.map((e) => e.id));
      throw new Error(`Open Exercises Dataset is missing ${want.size - todo.length} expected ids (e.g. ${[...want].filter((i) => !seen.has(i)).slice(0, 3).join(', ')})`);
    }
    const sharp = loadSharp();
    if (!sharp && images) log('note: sharp is not installed, so no list thumbnails (the library list falls back to the GIF)');
    const oedDir = join(imgDir, 'oed');
    const tags = (list) => [...new Set(list.map((m) => OED_MUSCLE[m]).filter(Boolean))];
    const equipOf = (e) => (OED_EQUIP.find(([k]) => e.equipment.includes(k)) ?? [0, 'body only'])[1];
    const gifOf = async (e) => {
      const gif = join(oedDir, `${e.id}.gif`);
      if (!e.media?.gif) return null;
      if (!images) return `oed/${e.id}.gif`; // --no-images: rows only (tests, quick installs)
      try { await fetchTo(od.media_base + e.media.gif, gif); } catch { return null; }
      const thumb = join(oedDir, `${e.id}.thumb.jpg`);
      if (sharp && !existsSync(thumb)) {
        try { await sharp(gif, { page: 0 }).resize(240).jpeg({ quality: 78 }).toFile(thumb); } catch { /* list falls back to the GIF */ }
      }
      return `oed/${e.id}.gif`;
    };
    let added = 0;
    const gifFail = [];
    await pool(todo, 8, async (e) => {
      const img = await gifOf(e);
      if (!img) { gifFail.push(e.id); return; } // every imported exercise must have its demo
      let primary = tags(e.muscles.primary), secondary = tags(e.muscles.secondary).filter((m) => !primary.includes(m));
      if (!primary.length) { primary = secondary.slice(0, 1); secondary = secondary.slice(1); }
      added += insEx.run(`OED_${e.id}`, e.text.en.name, equipOf(e), e.category, JSON.stringify(primary), JSON.stringify(secondary),
        JSON.stringify(e.text.en.steps ?? []), JSON.stringify([img]), 0, 0).changes;
    });
    const setImg = db.prepare("UPDATE exercises SET images = ? WHERE id = ? AND images = '[]'");
    for (const [id, slug] of Object.entries(OED_FOR_CUSTOM)) {
      const e = ds.exercises.find((x) => x.id === slug);
      const img = e && await gifOf(e);
      if (img) setImg.run(JSON.stringify([img]), id);
    }
    log(`Open Exercises Dataset: ${todo.length} wanted, ${added} newly added, GIF failures: ${gifFail.length ? gifFail.join(', ') : 'none'}`);
    report.gifFailures = gifFail.length;
  }

  // 4. audited corrections
  const ov = readJson(join(LIB, 'overrides.json')).exercises;
  const get = db.prepare('SELECT equipment, primary_muscles, secondary_muscles FROM exercises WHERE id = ?');
  const upd = db.prepare('UPDATE exercises SET equipment = ?, primary_muscles = ?, secondary_muscles = ? WHERE id = ?');
  let fixed = 0;
  for (const [id, f] of Object.entries(ov)) {
    const r = get.get(id);
    if (!r) continue;
    fixed += upd.run(f.equipment ?? r.equipment, f.primary ? JSON.stringify(f.primary) : r.primary_muscles,
      f.secondary ? JSON.stringify(f.secondary) : r.secondary_muscles, id).changes;
  }
  report.after = count();
  log(`library: ${before} -> ${report.after} exercises (${fixed} corrections applied)`);
  return report;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { db, DATA_DIR } = await import('../server/db.mjs');
  const a = process.argv;
  const r = await installLibrary(db, DATA_DIR, { oed: !a.includes('--no-oed'), images: !a.includes('--no-images'),
    cacheDir: a.includes('--cache') ? a[a.indexOf('--cache') + 1] : undefined });
  if (r.gifFailures || r.photoFailures) process.exitCode = 3;
}
