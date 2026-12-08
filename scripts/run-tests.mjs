// Run every scripts/*.test.mjs one after another; exit non-zero if any fails.
//
//   bin/gym test            (or: node scripts/run-tests.mjs [name-filter])
//
// Tests build their own throwaway databases (see _testenv.mjs) and never read
// an install's data. The first run downloads ~3 MB of library source JSON into
// .cache/; web/node_modules must be installed (offline-sync uses fake-indexeddb).
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { libraryDb, testEnv } from './_testenv.mjs';

const DIR = dirname(fileURLToPath(import.meta.url));
const filter = process.argv[2] ?? '';
const tests = readdirSync(DIR).filter((f) => f.endsWith('.test.mjs') && f.includes(filter)).sort();
process.stdout.write('building the fixture library… ');
console.log(libraryDb());
const failed = [];
for (const t of tests) {
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [join(DIR, t)], { env: testEnv(), encoding: 'utf8', timeout: 300_000 });
  const ok = r.status === 0;
  console.log(`${ok ? 'pass' : 'FAIL'}  ${t}  (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
  if (!ok) {
    failed.push(t);
    const out = `${r.stdout ?? ''}${r.stderr ?? ''}`.split('\n');
    console.log(out.filter((l) => /FAIL|Error|error/.test(l)).slice(0, 15).map((l) => `      ${l}`).join('\n') || out.slice(-15).join('\n'));
  }
}
console.log(failed.length ? `\n${failed.length} of ${tests.length} test files FAILED: ${failed.join(', ')}` : `\nall ${tests.length} test files passed`);
process.exit(failed.length ? 1 : 0);
