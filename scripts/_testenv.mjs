// Shared test plumbing.
//
// testEnv(): the environment for a server or script a test spawns. Every
// variable that could point a child at a real install (data dir, certificates,
// ports, bind address, profile name) is stripped first, so a test run from a
// shell where an install's settings are exported still only touches its own
// throwaway directory.
//
// libraryDb(): path to a read-only fixture database holding the full exercise
// library (no images) plus programs/example.json, built once by running the real
// seed into a temp directory and reused while its inputs are unchanged. Source
// JSON downloads are cached in .cache/library-src/ (git-ignored), so only the
// first run needs the network. Tests never read an install's own gym.db.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCRUB = /^(GYM_|TLS_)|^(PORT|HTTPS_PORT|BIND_HOST)$/;

export function testEnv(extra = {}) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (!SCRUB.test(k)) env[k] = v;
  return { ...env, ...extra };
}

function fixtureKey() {
  const h = createHash('sha256');
  const files = [
    ...readdirSync(join(ROOT, 'library')).map((f) => join('library', f)),
    'programs/example.json', 'scripts/seed.mjs', 'scripts/library-install.mjs', 'scripts/program-import.mjs',
    'scripts/_hip-exercises.mjs', 'scripts/_hip-demos.mjs', 'scripts/_measurements.mjs', 'server/db.mjs',
  ].sort();
  for (const f of files) h.update(f).update(readFileSync(join(ROOT, f)));
  return h.digest('hex').slice(0, 16);
}

export function libraryDb() {
  const dir = join(tmpdir(), `gymapp-test-library-${fixtureKey()}`);
  const db = join(dir, 'gym.db');
  if (existsSync(db)) return db;
  const build = `${dir}.build-${process.pid}`;
  rmSync(build, { recursive: true, force: true });
  mkdirSync(build, { recursive: true });
  const cache = join(ROOT, '.cache', 'library-src');
  mkdirSync(cache, { recursive: true });
  const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'seed.mjs'), '--no-images', '--library-cache', cache], {
    env: testEnv({ GYM_DATA_DIR: build, GYM_PROFILE_NAME: 'Fixture' }), encoding: 'utf8',
  });
  if (r.status !== 0) throw new Error(`fixture library build failed:\n${r.stdout}\n${r.stderr}`);
  try { renameSync(build, dir); } catch { rmSync(build, { recursive: true, force: true }); } // another test won the race
  return db;
}
