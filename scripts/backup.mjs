// Snapshot gym.db into $GYM_DATA_DIR/backups via VACUUM INTO (safe while the
// server is running: it reads a consistent view that includes the WAL).
//
//   bin/gym backup               daily file gym-YYYY-MM-DD.db; the newest 30 are kept
//   bin/gym backup --tag NAME    NAME-<timestamp>.db, never pruned (before risky changes)
//
// The snapshot is integrity-checked before it counts.
import { existsSync, mkdirSync, readdirSync, renameSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { db, DATA_DIR } from '../server/db.mjs';

const KEEP = 30;
const dir = join(DATA_DIR, 'backups');
mkdirSync(dir, { recursive: true });
const i = process.argv.indexOf('--tag');
const tag = i > -1 ? String(process.argv[i + 1] ?? '').replace(/[^A-Za-z0-9._-]/g, '') : '';
if (i > -1 && !tag) { console.error('usage: backup.mjs [--tag NAME]'); process.exit(2); }
const stamp = new Date().toISOString();
const name = tag ? `${tag}-${stamp.replace(/[-:]/g, '').replace(/\..*/, '')}.db` : `gym-${stamp.slice(0, 10)}.db`;
let dest = join(dir, name);
for (let n = 2; tag && existsSync(dest); n++) dest = join(dir, name.replace(/\.db$/, `-${n}.db`));
const tmp = `${dest}.partial`;
try { unlinkSync(tmp); } catch { /* none */ }
db.prepare('VACUUM INTO ?').run(tmp);
const check = new DatabaseSync(tmp, { readOnly: true });
const ok = check.prepare('PRAGMA integrity_check').get().integrity_check;
check.close();
if (ok !== 'ok') { unlinkSync(tmp); throw new Error(`backup failed its integrity check: ${ok}`); }
renameSync(tmp, dest);
console.log('backup written:', dest);

if (!tag) {
  const old = readdirSync(dir).filter((f) => /^gym-\d{4}-\d{2}-\d{2}\.db$/.test(f)).sort().reverse().slice(KEEP);
  for (const f of old) { unlinkSync(join(dir, f)); console.log('pruned:', f); }
}
