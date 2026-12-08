// The server follows GYM_DATA_DIR / GYM_TLS_DIR, including paths under a
// dot-directory like ~/.local/share (Express's sendFile refuses those unless
// told otherwise, which once broke the phone's CA download), and an empty
// database gets the GYM_PROFILE_NAME profile.
//
// Run: node scripts/config.test.mjs   (boots the server on port 8744)
import { spawn, execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, testEnv } from './_testenv.mjs';

const PORT = 8744;
let fail = 0;
const check = (label, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) { fail++; console.log(`  FAIL ${label}\n       got ${JSON.stringify(got)}\n      want ${JSON.stringify(want)}`); }
  else console.log(`  ok   ${label}`);
};

const dir = mkdtempSync(join(tmpdir(), 'gym-config-'));
const data = join(dir, '.local', 'share', 'gymapp', 'data');
const tls = join(dir, '.local', 'share', 'gymapp', 'tls');
let server;
try {
  cpSync(join(ROOT, 'server'), join(dir, 'app', 'server'), { recursive: true, filter: (s) => !s.includes('node_modules') });
  symlinkSync(join(ROOT, 'server', 'node_modules'), join(dir, 'app', 'server', 'node_modules'));
  symlinkSync(join(ROOT, 'web'), join(dir, 'app', 'web'));
  mkdirSync(tls, { recursive: true });
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', join(tls, 'ca.key'), '-out', join(tls, 'ca.crt'),
    '-days', '1', '-subj', '/CN=test CA'], { stdio: 'ignore' });
  server = spawn(process.execPath, ['server/index.mjs'], {
    cwd: join(dir, 'app'), stdio: 'ignore',
    env: testEnv({ GYM_DATA_DIR: data, GYM_TLS_DIR: tls, PORT: String(PORT), HTTPS_PORT: String(PORT + 1), BIND_HOST: '127.0.0.1', GYM_PROFILE_NAME: 'Config Test' }),
  });
  const base = `http://127.0.0.1:${PORT}`;
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(`${base}/api/settings`)).ok) break; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  console.log('paths from the environment');
  check('database created in GYM_DATA_DIR', existsSync(join(data, 'gym.db')), true);
  check('nothing written to the checkout data dir', existsSync(join(dir, 'app', 'data')), false);
  const ca = await fetch(`${base}/ca.crt`);
  check('/ca.crt served from a dot-directory', [ca.status, ca.headers.get('content-type')], [200, 'application/x-x509-ca-cert']);
  check('…and it is the CA file', await ca.text(), readFileSync(join(tls, 'ca.crt'), 'utf8'));
  const users = await (await fetch(`${base}/api/users`)).json();
  check('first profile takes GYM_PROFILE_NAME', users.map((u) => u.name), ['Config Test']);
} finally {
  server?.kill();
  await new Promise((r) => setTimeout(r, 200));
  rmSync(dir, { recursive: true, force: true });
}
console.log(fail ? `\n${fail} FAILED` : '\nall passed');
process.exit(fail ? 1 : 0);
