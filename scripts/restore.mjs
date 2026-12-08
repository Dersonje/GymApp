// Replace gym.db with a backup.
//
//   bin/gym restore <backup.db> [--yes]
//
// 1. checks the backup opens and passes PRAGMA integrity_check
// 2. stops gymapp (systemd user unit) if it is running
// 3. snapshots the CURRENT database to backups/pre-restore-<timestamp>.db
//    (VACUUM INTO, so rows still in the WAL are included), so a restore can be undone
// 4. copies the backup into place and removes the old -wal/-shm files
// 5. starts gymapp again if it was running
// The server's open handle is the reason for the stop: never copy over a live database.
// GYM_SYSTEMD_UNIT names the unit (default gymapp).
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { DatabaseSync } from 'node:sqlite';
import { DATA_DIR } from '../server/config.mjs';

const src = process.argv[2] && !process.argv[2].startsWith('--') ? resolve(process.argv[2]) : null;
if (!src || !existsSync(src)) { console.error('usage: bin/gym restore <backup.db> [--yes]'); process.exit(2); }
const live = join(DATA_DIR, 'gym.db');
if (resolve(live) === src) { console.error('that is the live database'); process.exit(2); }

const probe = new DatabaseSync(src, { readOnly: true });
const ok = probe.prepare('PRAGMA integrity_check').get().integrity_check;
const counts = ['users', 'workouts', 'workout_sets', 'food_log'].map((t) => `${t} ${probe.prepare(`SELECT COUNT(*) c FROM ${t}`).get().c}`).join(', ');
probe.close();
if (ok !== 'ok') { console.error(`backup failed its integrity check: ${ok}`); process.exit(1); }
console.log(`backup ok: ${counts}`);

if (!process.argv.includes('--yes')) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const a = await rl.question(`Replace ${live} with this backup? The current database is saved first. [y/N] `);
  rl.close();
  if (!/^y(es)?$/i.test(a.trim())) { console.log('cancelled'); process.exit(0); }
}

const systemctl = (...a) => { try { execFileSync('systemctl', ['--user', ...a], { stdio: 'pipe' }); return true; } catch { return false; } };
const UNIT = process.env.GYM_SYSTEMD_UNIT || 'gymapp';
const wasRunning = systemctl('is-active', '--quiet', UNIT);
if (wasRunning) { systemctl('stop', UNIT); console.log(`${UNIT} stopped`); }
try {
  if (existsSync(live)) {
    const dir = join(DATA_DIR, 'backups');
    mkdirSync(dir, { recursive: true });
    const base = join(dir, `pre-restore-${new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, '')}`);
    let keep = `${base}.db`;
    for (let n = 2; existsSync(keep); n++) keep = `${base}-${n}.db`;
    const cur = new DatabaseSync(live);
    cur.prepare('VACUUM INTO ?').run(keep);
    cur.close();
    console.log('current database saved to', keep);
  }
  const tmp = `${live}.restoring`;
  copyFileSync(src, tmp);
  for (const f of [`${live}-wal`, `${live}-shm`]) rmSync(f, { force: true });
  renameSync(tmp, live);
  console.log('restored', src, '->', live);
} finally {
  if (wasRunning) console.log(systemctl('start', UNIT) ? `${UNIT} started` : `WARNING: ${UNIT} did not start: check bin/gym logs`);
}
