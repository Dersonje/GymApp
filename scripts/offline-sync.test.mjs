// The client's offline/sync layer (web/src/api.ts + offline.ts), driven for
// real under node against a throwaway server.
//
// No browser can run on this host, so this is the harness the player's data
// path is verified with: fake-indexeddb stands in for the phone's IndexedDB,
// small shims for localStorage/navigator/window/document, and a fetch wrapper
// that can add latency, fail (offline), black-hole (the iPhone VPN: onLine
// stays true, requests never answer), or force a status. Every boot() is a
// fresh module graph over the SAME IndexedDB — an app reload.
//
// Covers, per bug fixed 2026-12-01:
//   1  Start on a date+template with an unfinished session opens THAT session
//      with its sets (online race, offline relaunch, offline resume of a
//      session this device mirrored); a new session still starts instantly
//      offline and within the start deadline behind a black-holing VPN.
//   2  The player reloaded mid-session (local id, mapped local id) sees every
//      set logged on this device, online and offline, even with no mirror.
//   3  X-Client-Date on every GET (main fetch, revalidate, probe, mirroredFetch).
//   4  client_id stamped once on queued food / food-log POSTs, identical on
//      replay and through updateQueuedFood.
//   5  PR only when the ROUNDED e1RM goes up; Finish's discard toast.
//   6  started_at / finished_at ride in the queued create / finish.
//   7  A write the server 5xx's stays queued without blocking unrelated ones.
//   8  A write enqueued mid-pass is not stranded.
// plus regression scenarios for the behaviour around them.
//
// Run: node scripts/offline-sync.test.mjs
// Against another copy of the client (e.g. a pre-fix tree):
//   GYM_WEB_SRC=/path/to/web/src node scripts/offline-sync.test.mjs
import { registerHooks } from 'node:module';
import { spawn } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { testEnv } from './_testenv.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC_DIR = process.env.GYM_WEB_SRC ? resolve(process.env.GYM_WEB_SRC) : join(ROOT, 'web', 'src');
const SRC = pathToFileURL(SRC_DIR).href + '/';
const PORT = 8739;
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- module loading: web/src imports are extensionless; each boot gets its own graph
registerHooks({
  resolve(spec, ctx, next) {
    const parent = ctx.parentURL || '';
    if (parent.startsWith(SRC) && spec.startsWith('.') && !/\.(m?js|ts|tsx|mts)$/.test(spec)) spec += '.ts';
    const r = next(spec, ctx);
    const q = parent.match(/\?r=\d+$/);
    if (q && r.url.startsWith(SRC) && !r.url.includes('?')) return { ...r, url: r.url + q[0] };
    return r;
  },
});

// ---- browser shims
await import(pathToFileURL(join(ROOT, 'web', 'node_modules', 'fake-indexeddb', 'auto', 'index.mjs')).href);
const { IDBFactory } = await import(pathToFileURL(join(ROOT, 'web', 'node_modules', 'fake-indexeddb', 'build', 'esm', 'index.js')).href);
const store = new Map();
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => void store.set(k, String(v)),
  removeItem: (k) => void store.delete(k), key: (i) => [...store.keys()][i] ?? null, get length() { return store.size; } } });
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { onLine: true } });
globalThis.window = new EventTarget();
globalThis.document = Object.assign(new EventTarget(), { visibilityState: 'visible' });
globalThis.location = { hash: '' };

// ---- network: every request is recorded (method, path, lower-cased headers, parsed body)
const net = { latency: 0, mode: 'up', log: [], hook: null };
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, opts = {}) => {
  const s = String(url);
  const path = s.startsWith(BASE) ? s.slice(BASE.length) : s;
  const u = path.startsWith('/') ? BASE + path : s;
  let body;
  try { body = opts.body ? JSON.parse(opts.body) : undefined; } catch { body = opts.body; }
  const rec = { method: (opts.method || 'GET').toUpperCase(), path, headers: Object.fromEntries(new Headers(opts.headers || {}).entries()), body, at: Date.now() };
  net.log.push(rec);
  if (net.hook) { const r = await net.hook(rec, opts, u); if (r) return r; }
  if (net.mode === 'down') { await sleep(3); throw new TypeError('Failed to fetch'); }
  if (net.mode === 'hang') {
    return new Promise((_, rej) => opts.signal?.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError'))));
  }
  await sleep(net.latency / 2);
  const r = await realFetch(u, opts);
  await sleep(net.latency / 2);
  rec.status = r.status;
  return r;
};

let n = 0;
let dev = null; // { api, off, profile, dates }
async function boot() {
  n++;
  const api = await import(SRC + 'api.ts?r=' + n);
  const off = await import(SRC + 'offline.ts?r=' + n);
  const profile = await import(SRC + 'profile.ts?r=' + n);
  const dates = await import(SRC + 'dates.ts?r=' + n);
  await sleep(30); // the launch connectivity probe settles
  dev = { api: api.api, off, profile, dates };
  return dev;
}
// a different phone: empty IndexedDB and localStorage, network back to normal
async function freshDevice() {
  await sleep(50);
  store.clear();
  globalThis.indexedDB = new IDBFactory();
  net.mode = 'up'; net.latency = 0; net.hook = null; net.log.length = 0;
  return boot();
}

let fail = 0;
const check = (label, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) { fail++; console.log(`  FAIL ${label}\n       got ${JSON.stringify(got)} want ${JSON.stringify(want)}`); }
  else console.log(`  ok   ${label}`);
};
const info = (s) => console.log(`  info ${s}`);
// a scenario that throws (pre-fix code can) fails its section instead of the run
async function section(title, fn) {
  console.log(title);
  try { await fn(); } catch (e) { fail++; console.log(`  FAIL ${title} threw: ${e?.stack?.split('\n').slice(0, 2).join(' | ') ?? e}`); }
}

const direct = async (path, method = 'GET', body, uid) => {
  const r = await realFetch(BASE + path, {
    method, headers: { 'content-type': 'application/json', ...(uid ? { 'X-User-Id': String(uid) } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return r.json().catch(() => null);
};
const serverDay = async (date, uid) => (await direct('/api/workouts?limit=100', 'GET', null, uid)).filter((w) => w.date === date);
const serverSets = async (id) => (await direct(`/api/workouts/${id}`)).sets;
const EX = 'Barbell_Curl';
const post = (path, body) => dev.api(path, { method: 'POST', body: JSON.stringify(body) });
const put = (path, body) => dev.api(path, { method: 'PUT', body: JSON.stringify(body) });
const start = (date, template_id) => post('/api/workouts', { date, template_id });
const logSet = (wid, i, rir = null) => post(`/api/workouts/${wid}/sets`, { exercise_id: EX, set_number: i, weight_lbs: 50, reps: 10, rir });
const finish = (wid) => put(`/api/workouts/${wid}`, { finished: true });
const queued = async () => (await dev.off.peekQueue()).length;
const flush = async () => {
  for (let i = 0; i < 60; i++) { if (!(await queued())) return true; await dev.off.sync(); await sleep(20); }
  return false;
};
// what Player.tsx's load effect reads, in order
const playerLoad = async (wid, tpl) => {
  await dev.api(`/api/templates/${tpl}`);
  const w = await dev.api(`/api/workouts/${wid}`);
  await dev.api('/api/settings');
  return w;
};
const isLocal = (id) => String(id).startsWith('local-');
const isIso = (s) => typeof s === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/.test(s);

const dir = mkdtempSync(join(tmpdir(), 'gym-sync-'));
let server;
try {
  cpSync(join(ROOT, 'server'), join(dir, 'server'), { recursive: true, filter: (s) => !s.includes('node_modules') });
  symlinkSync(join(ROOT, 'server', 'node_modules'), join(dir, 'server', 'node_modules'));
  symlinkSync(join(ROOT, 'web'), join(dir, 'web'));
  server = spawn(process.execPath, ['server/index.mjs'], {
    cwd: dir, env: { ...testEnv({ GYM_DATA_DIR: join(dir, 'data') }), PORT: String(PORT), HTTPS_PORT: String(PORT + 10) }, stdio: 'ignore',
  });
  for (let i = 0; i < 60; i++) {
    try { if ((await realFetch(`${BASE}/api/settings`)).ok) break; } catch { /* not up yet */ }
    await sleep(100);
  }
  const TPL = (await direct('/api/templates', 'POST', { name: 'Sync A' })).id;
  const TPL2 = (await direct('/api/templates', 'POST', { name: 'Sync B' })).id;

  // ======================= bug 1 =======================
  await section('1. Start resumes the unfinished session — online, the player reads the server\'s sets', async () => {
    for (const [lat, render, date] of [[1, 0, '2026-08-01'], [30, 20, '2026-08-02'], [80, 20, '2026-08-03']]) {
      const sw = await direct('/api/workouts', 'POST', { date, template_id: TPL });
      for (let i = 1; i <= 5; i++) await direct(`/api/workouts/${sw.id}/sets`, 'POST', { exercise_id: EX, set_number: i, weight_lbs: 70, reps: 9, rir: 2 });
      await freshDevice();
      await dev.api(`/api/templates/${TPL}`); // Today has shown the plan: template mirror warm
      await dev.api(`/api/day?date=${date}`);
      await sleep(100);
      net.latency = lat;
      const w = await start(date, TPL);
      await sleep(render);
      const p = await playerLoad(w.id, TPL);
      check(`latency ${lat} ms: player opens the server session (#${sw.id}) and sees its 5 sets`, [String(w.id), p.sets?.length], [String(sw.id), 5]);
      await flush();
      check(`(regression) latency ${lat} ms: still exactly one session on the server`, (await serverDay(date)).length, 1);
    }
  });

  await section('1. Start resumes — offline relaunch reuses this device\'s unsynced session', async () => {
    const date = '2026-08-04';
    await freshDevice();
    await dev.api(`/api/templates/${TPL}`); await dev.api('/api/settings'); await sleep(50);
    net.mode = 'down';
    const w1 = await start(date, TPL);
    for (let i = 1; i <= 3; i++) await logSet(w1.id, i, 2);
    await boot(); // PWA relaunch at Today
    const w2 = await start(date, TPL);
    const p = await playerLoad(w2.id, TPL);
    check('launch 2 opens the same local session with its 3 sets', [w2.id === w1.id, p.sets?.length], [true, 3]);
    net.mode = 'up'; await flush();
    const day = await serverDay(date);
    check('(regression) after sync: one server session with 3 sets', [day.length, day[0] && (await serverSets(day[0].id)).length], [1, 3]);
  });

  await section('1. Start resumes — offline, a server session this device already mirrored', async () => {
    const date = '2026-08-05';
    await freshDevice();
    const w1 = await start(date, TPL);
    await playerLoad(w1.id, TPL);
    await logSet(w1.id, 1, 2); await logSet(w1.id, 2, 2);
    await flush();
    await boot();
    net.mode = 'down';
    const w2 = await start(date, TPL);
    const p = await playerLoad(w2.id, TPL);
    check('offline Start opens on the 2 sets already logged', p.sets?.length, 2);
    await logSet(w2.id, 3, 2);
    check('a set logged there shows on reload', (await playerLoad(w2.id, TPL)).sets?.length, 3);
    net.mode = 'up'; await flush();
    const day = await serverDay(date);
    check('(regression) after sync: still one server session, now with 3 sets', [day.length, day[0] && (await serverSets(day[0].id)).length], [1, 3]);
  });

  await section('1. (regression) a NEW session still starts at once when unreachable', async () => {
    await freshDevice();
    await dev.api(`/api/templates/${TPL}`); await sleep(50);
    net.mode = 'hang'; // VPN: onLine stays true, nothing answers
    let t0 = Date.now();
    const w = await start('2026-08-06', TPL);
    const first = Date.now() - t0;
    check(`black-holed: Start returns a local session within the 1.5 s deadline (+slack) [${first} ms]`, [isLocal(w.id), first < 2200], [true, true]);
    t0 = Date.now();
    const w2 = await start('2026-08-06', TPL2);
    const second = Date.now() - t0;
    check(`latched offline: the next Start does not touch the network [${second} ms]`, [isLocal(w2.id), second < 300], [true, true]);
    net.mode = 'down';
    t0 = Date.now();
    const w3 = await start('2026-08-07', TPL);
    check('plain offline: Start is instant', [isLocal(w3.id), Date.now() - t0 < 300], [true, true]);
  });

  // ======================= bug 2 =======================
  await section('2. Player reload mid-session (session started unreachable → local id, then synced)', async () => {
    const date = '2026-08-08';
    await freshDevice();
    net.latency = 10;
    await dev.api(`/api/templates/${TPL}`); await dev.api('/api/settings');
    net.mode = 'down';
    const w = await start(date, TPL);
    net.mode = 'up';
    await playerLoad(w.id, TPL);
    await flush();
    for (let i = 1; i <= 3; i++) { await logSet(w.id, i, 2); await sleep(60); }
    await flush();
    await boot();
    check('(regression) reload 1 (online) sees sets 1-3', (await playerLoad(w.id, TPL)).sets?.length, 3);
    for (let i = 4; i <= 6; i++) { await logSet(w.id, i, 2); await sleep(60); }
    await flush();
    await boot();
    check('reload 2 (online) sees sets 1-6', (await playerLoad(w.id, TPL)).sets?.length, 6);
    net.mode = 'down';
    await logSet(w.id, 7, 2); await logSet(w.id, 8, 2);
    await boot();
    const p = await playerLoad(w.id, TPL).catch((e) => ({ error: String(e) }));
    check('reload 3 (offline) sees all 8 logged on this phone', p.sets?.length ?? p.error, 8);
    net.mode = 'up'; await flush();
    const day = await serverDay(date);
    check('(regression) back online: the server has 8', day[0] && (await serverSets(day[0].id)).length, 8);
  });

  await section('2. Player reload offline with NO mirror of the synced session still loads', async () => {
    const date = '2026-08-09';
    await freshDevice();
    await dev.api(`/api/templates/${TPL}`); await dev.api('/api/settings');
    net.mode = 'down';
    const w = await start(date, TPL);
    net.mode = 'up';
    await flush();
    await logSet(w.id, 1, 2); await flush();
    const real = await dev.off.resolveLocalId(w.id);
    await dev.off.mirrorPut(`/api/workouts/${real}`, undefined); // mirror lost (profile switch, store fallback…)
    net.mode = 'down';
    await logSet(w.id, 2, 2);
    await boot();
    const p = await Promise.race([playerLoad(w.id, TPL), sleep(5000).then(() => ({ error: 'hung' }))]).catch((e) => ({ error: String(e) }));
    check('it loads instead of throwing, with the set still queued here', p.sets ? p.sets.some((s) => s.set_number === 2) : p.error, true);
    net.mode = 'up'; await flush();
  });

  // ======================= bug 3 =======================
  await section('3. X-Client-Date on every GET; paths and mirror keys unchanged', async () => {
    const date = '2026-08-10';
    await freshDevice();
    const today = dev.dates.localDate();
    const probe = net.log.find((r) => r.method === 'GET' && r.path === '/api/settings');
    check('connectivity probe carries it', probe?.headers['x-client-date'], today);
    await dev.api(`/api/day?date=${date}`);
    await dev.api(`/api/day?date=${date}`); // mirror hit → background revalidate
    await sleep(100);
    const days = net.log.filter((r) => r.method === 'GET' && r.path === `/api/day?date=${date}`);
    check('main fetch and revalidate both carry it', [days.length, ...days.map((r) => r.headers['x-client-date'])], [2, today, today]);
    check('(regression) mirror key is still the plain path', !!(await dev.off.mirrorGet(`/api/day?date=${date}`)), true);
    await post('/api/food-log', { date, name: 'hdr', servings: 1, calories: 10 });
    await flush(); await sleep(100);
    const mf = net.log.find((r) => r.method === 'GET' && r.path === `/api/food-log?date=${date}`);
    check('post-sync mirroredFetch carries it', mf?.headers['x-client-date'], today);
    const gets = net.log.filter((r) => r.method === 'GET' && r.path.startsWith('/api/'));
    check(`every one of the ${gets.length} GETs this device made carries it`, gets.filter((r) => r.headers['x-client-date'] !== today).map((r) => r.path), []);
  });

  // ======================= bug 4 =======================
  await section('4. client_id on queued food / food-log POSTs', async () => {
    const date = '2026-08-11';
    await freshDevice();
    net.mode = 'down';
    await post('/api/food-log', { date, name: 'Protein shake', servings: 1, calories: 300, protein_g: 50 });
    const food = await post('/api/foods', { name: 'Bar', calories: 200, protein_g: 20, carbs_g: 20, fat_g: 5 });
    const q1 = await dev.off.peekQueue();
    const fl = q1.find((e) => e.path === '/api/food-log').body;
    const fd = q1.find((e) => e.path === '/api/foods').body;
    const okId = (s) => typeof s === 'string' && s.length > 0 && s.length <= 64;
    check('food-log and food POSTs are stamped with distinct client_ids (≤64 chars)', [okId(fl.client_id), okId(fd.client_id), fl.client_id !== fd.client_id], [true, true, true]);
    await put(`/api/foods/${food.id}`, { name: 'Bar v2', calories: 210 });
    const fd2 = (await dev.off.peekQueue()).find((e) => e.path === '/api/foods').body;
    check('editing the queued food keeps its client_id (updateQueuedFood re-queue)', [fd2.name, okId(fd2.client_id) && fd2.client_id === fd.client_id], ['Bar v2', true]);
    const view = await dev.api(`/api/food-log?date=${date}`);
    check('(regression) the day view still merges the queued entry', [view.entries.length, view.totals.calories], [1, 300]);
    // the first replay reaches the server but its response is lost
    net.log.length = 0; // drop the attempts made while offline
    let lost = 1;
    net.hook = async (rec, opts, u) => {
      if (lost && rec.method === 'POST' && rec.path === '/api/food-log') {
        lost--; await realFetch(u, { ...opts, signal: undefined }); throw new TypeError('connection reset');
      }
    };
    net.mode = 'up';
    await dev.off.sync();
    check('after the lost response it is still queued', (await dev.off.peekQueue()).some((e) => e.path === '/api/food-log'), true);
    await flush();
    const sent = net.log.filter((r) => r.method === 'POST' && r.path === '/api/food-log');
    check('both replays carried the same client_id', [sent.length, sent[0]?.body?.client_id === fl.client_id, sent[1]?.body?.client_id === fl.client_id], [2, true, true]);
    const onServer = (await direct(`/api/food-log?date=${date}`)).entries.length;
    info(`server holds ${onServer} entr${onServer === 1 ? 'y' : 'ies'} for the replayed shake (1 once the server honours client_id)`);
  });

  // ======================= bug 5 =======================
  await section('5. PR toast only when the ROUNDED e1RM rises; Finish discard toast', async () => {
    let pr = null;
    try { pr = await import(SRC + 'pr.ts'); } catch { /* helper missing */ }
    check('helper module web/src/pr.ts exists', !!pr, true);
    if (pr) {
      check('repeating the best 85×10 (113.33 vs stored 113) is not a PR', pr.prCheck(113, 85, 10), null);
      check('repeating 10×13 (14.33 vs stored 14) is not a PR', pr.prCheck(14, 10, 13), null);
      check('85×11 (e1RM 116.17 → 116) over 113 is a PR, announced as 116', pr.prCheck(113, 85, 11), 116);
      check('a first-ever session (no best) never announces', pr.prCheck(null, 100, 5), null);
      check('a session watermark (rounded) is compared the same way', pr.prCheck(116, 85, 11), null);
      check('Finish with ticked rows is a save', pr.finishDiscards(true, 0), false);
      check('Finish of a resumed session that already held sets is a save', pr.finishDiscards(false, 5), false);
      check('Finish with nothing at all is a discard', pr.finishDiscards(false, 0), true);
    }
    const player = readFileSync(join(SRC_DIR, 'pages', 'Player.tsx'), 'utf8');
    check('Player decides PRs with prCheck and the toast with finishDiscards(…, loadedSets)',
      [/prCheck\(/.test(player), /finishDiscards\(logged, loadedSets\)/.test(player), /setLoadedSets\(\(w\.sets/.test(player)], [true, true, true]);
  });

  // ======================= bug 6 =======================
  await section('6. started_at / finished_at are the moments the user acted', async () => {
    const date = '2026-08-12';
    await freshDevice();
    net.mode = 'down';
    const t0 = Date.now();
    const w = await start(date, TPL);
    await logSet(w.id, 1, 2);
    await sleep(50);
    const tFin = Date.now();
    await finish(w.id);
    await sleep(400); // the drive home
    net.mode = 'up';
    const tSync = Date.now();
    await flush();
    const create = net.log.find((r) => r.method === 'POST' && r.path === '/api/workouts');
    const fin = net.log.find((r) => r.method === 'PUT' && /^\/api\/workouts\/\d+$/.test(r.path));
    check('queued create carries the local session\'s started_at', [isIso(create?.body?.started_at), create?.body?.started_at === w.started_at], [true, true]);
    const st = Date.parse(create?.body?.started_at), ft = Date.parse(fin?.body?.finished_at);
    check('started_at is the tap on Start, not the sync', st >= t0 - 5 && st <= t0 + 100, true);
    check('queued finish carries finished_at from the Finish tap, not the sync', [isIso(fin?.body?.finished_at), ft >= tFin - 5 && ft <= tFin + 100 && ft < tSync - 300], [true, true]);
    const day = await serverDay(date);
    info(`server stored started_at ${day[0]?.started_at} finished_at ${day[0]?.finished_at} (phone: ${new Date(t0).toISOString()} / ${new Date(tFin).toISOString()})`);
    // online (a fresh device — this one is latched offline for 15 s): a real
    // id's Finish is stamped the same way
    await freshDevice();
    const w2 = await start('2026-08-13', TPL);
    check('online Start gets the server id', isLocal(w2.id), false);
    const mk = net.log.filter((r) => r.method === 'POST' && r.path === '/api/workouts').pop();
    check('an online Start sends started_at too', isIso(mk?.body?.started_at), true);
    await logSet(w2.id, 1, 2);
    await finish(w2.id);
    await flush();
    const fin2 = net.log.filter((r) => r.method === 'PUT' && r.path === `/api/workouts/${w2.id}`).pop();
    check('an online Finish carries finished_at', isIso(fin2?.body?.finished_at), true);
  });

  // ======================= bug 7 =======================
  await section('7. A write the server keeps 5xx-ing does not block unrelated writes', async () => {
    const date = '2026-08-14';
    await freshDevice();
    net.hook = async (rec) => {
      if (rec.method === 'PUT' && rec.path === `/api/templates/${TPL2}`) return new Response('{"error":"boom"}', { status: 500 });
    };
    await put(`/api/templates/${TPL2}`, { name: 'Sync B', notes: '', exercises: [] });
    await post('/api/food-log', { date, name: 'wedge', servings: 1, calories: 100 });
    await post('/api/body-weight', { date, weight_lbs: 150 });
    for (let i = 0; i < 3; i++) { await dev.off.sync(); await sleep(50); }
    const q = (await dev.off.peekQueue()).map((e) => `${e.method} ${e.path}`);
    check('only the failing template PUT is still queued (never dropped)', q, [`PUT /api/templates/${TPL2}`]);
    check('the food-log entry reached the server', (await direct(`/api/food-log?date=${date}`)).entries.length, 1);
    check('the body weight reached the server', (await direct('/api/body-weight')).some((r) => r.date === date), true);
    // per-workout ordering: a failing set holds back that workout's Finish
    const w = await start('2026-08-15', TPL);
    await logSet(w.id, 1, 2);
    for (let i = 0; i < 3; i++) { await dev.off.sync(); await sleep(30); }
    const tplHook = net.hook;
    net.hook = async (rec) => {
      if (rec.method === 'POST' && rec.path === `/api/workouts/${w.id}/sets` && rec.body?.set_number === 2) return new Response('{"error":"boom"}', { status: 503 });
      return tplHook(rec);
    };
    net.log.length = 0;
    await logSet(w.id, 2, 2);
    await finish(w.id);
    await post('/api/food-log', { date, name: 'after', servings: 1, calories: 50 });
    for (let i = 0; i < 3; i++) { await dev.off.sync(); await sleep(50); }
    check('(ordering) the Finish was NOT sent ahead of its failing set', net.log.some((r) => r.method === 'PUT' && r.path === `/api/workouts/${w.id}`), false);
    check('the unrelated food-log write still went through', (await direct(`/api/food-log?date=${date}`)).entries.length, 2);
    net.hook = null;
    await dev.off.cancelQueuedFoodLog((await dev.off.peekQueue()).find((e) => e.path.startsWith('/api/templates/')).id);
    await flush();
    const sw = (await serverDay('2026-08-15'))[0];
    check('(ordering) once the server recovers: set 2 then the Finish land, in order', [(await serverSets(sw.id)).length, !!sw.finished_at], [2, true]);
  });

  // ======================= bug 8 =======================
  await section('8. A write enqueued while a sync pass is in flight is not stranded', async () => {
    for (const [lat, date] of [[150, '2026-08-16'], [15, '2026-08-17']]) {
      await freshDevice();
      net.latency = lat;
      await post('/api/food-log', { date, name: 'a', servings: 1, calories: 1 });
      await sleep(lat / 3);
      await post('/api/food-log', { date, name: 'b', servings: 1, calories: 1 });
      await sleep(1000);
      check(`latency ${lat} ms: nothing queued at t+1 s, both on the server`, [await queued(), (await direct(`/api/food-log?date=${date}`)).entries.length], [0, 2]);
    }
    await freshDevice();
    net.latency = 15;
    const w = await start('2026-08-18', TPL);
    for (let i = 1; i <= 4; i++) { await logSet(w.id, i, null); await sleep(100); }
    await Promise.all([1, 2, 3, 4].map((i) => logSet(w.id, i, 2))); // Player's RIR tap re-posts every set
    await finish(w.id);
    await sleep(1500);
    check('(regression) RIR re-post + Finish: nothing left queued after 1.5 s', await queued(), 0);
  });

  // ======================= regressions =======================
  await section('R1. brand-new session fully online', async () => {
    const date = '2026-08-20';
    await freshDevice();
    const w = await start(date, TPL);
    check('Start answers with no sets', (await playerLoad(w.id, TPL)).sets?.length, 0);
    for (let i = 1; i <= 3; i++) await logSet(w.id, i, null);
    await Promise.all([1, 2, 3].map((i) => logSet(w.id, i, 2)));
    await finish(w.id);
    await flush();
    const day = await serverDay(date);
    const sets = day[0] ? await serverSets(day[0].id) : [];
    check('one finished workout, 3 sets, RIR saved on all', [day.length, !!day[0]?.finished_at, sets.length, sets.map((s) => s.rir)], [1, true, 3, [2, 2, 2]]);
  });

  await section('R2. fully offline start-to-finish, then sync', async () => {
    const date = '2026-08-21';
    await freshDevice();
    net.mode = 'down';
    const w = await start(date, TPL);
    for (let i = 1; i <= 3; i++) await logSet(w.id, i, null);
    await Promise.all([1, 2, 3].map((i) => logSet(w.id, i, 1)));
    await finish(w.id);
    check('the local session reads back finished with 3 sets', [(await dev.api(`/api/workouts/${w.id}`)).sets.length, !!(await dev.api(`/api/workouts/${w.id}`)).finished_at], [3, true]);
    net.mode = 'up'; await flush();
    const day = await serverDay(date);
    const sets = day[0] ? await serverSets(day[0].id) : [];
    check('one finished workout, all sets, RIR saved', [day.length, !!day[0]?.finished_at, sets.length, sets.map((s) => s.rir)], [1, true, 3, [1, 1, 1]]);
  });

  await section('R3. finishing an empty session still discards it', async () => {
    await freshDevice();
    const w = await start('2026-08-22', TPL);
    await finish(w.id); await flush();
    check('online: gone from the server', (await serverDay('2026-08-22')).length, 0);
    net.mode = 'down';
    const w2 = await start('2026-08-23', TPL);
    await finish(w2.id);
    net.mode = 'up'; await flush();
    check('offline then synced: gone from the server', (await serverDay('2026-08-23')).length, 0);
    const again = await start('2026-08-23', TPL);
    check('a later Start that day is a new session, not the finished local one', again.id !== w2.id, true);
    await finish(again.id); await flush();
  });

  await section('R4. sync-wedge rescue paths still re-anchor stranded sets', async () => {
    // (a) the create is gone and the mapping lost, but the local workout is known
    let date = '2026-08-24';
    await freshDevice();
    net.mode = 'down';
    const w = await start(date, TPL);
    await logSet(w.id, 1, 2);
    const create = (await dev.off.peekQueue()).find((e) => e.kind === 'create-workout');
    await dev.off.cancelQueuedFoodLog(create.id); // drop the create entry (qDel)
    net.mode = 'up'; await flush();
    const day = await serverDay(date);
    const re = net.log.find((r) => r.method === 'POST' && r.path === '/api/workouts');
    check('(a) re-POSTed create (with started_at) and the set landed on it', [day.length, day[0] && (await serverSets(day[0].id)).length, re?.body?.started_at === w.started_at], [1, 1, true]);
    // (b) all local knowledge gone: adopt the server workout started nearest
    for (;;) { const all = await direct('/api/workouts?limit=100'); if (!all.length) break; for (const x of all) await direct(`/api/workouts/${x.id}`, 'DELETE'); }
    date = '2026-08-25';
    await freshDevice();
    net.mode = 'down';
    const w2 = await start(date, TPL);
    await logSet(w2.id, 1, 2);
    const c2 = (await dev.off.peekQueue()).find((e) => e.kind === 'create-workout');
    await dev.off.cancelQueuedFoodLog(c2.id);
    await new Promise((res, rej) => { // wipe the local workouts straight out of IndexedDB
      const r = indexedDB.open('gymapp-offline', 2);
      r.onsuccess = () => { const t = r.result.transaction('meta', 'readwrite'); t.objectStore('meta').put({}, 'localWorkouts'); t.oncomplete = () => { r.result.close(); res(); }; t.onerror = rej; };
      r.onerror = rej;
    });
    const target = await direct('/api/workouts', 'POST', { date, template_id: TPL });
    net.mode = 'up'; await flush();
    check('(b) the set was adopted by the nearest-started server workout', (await serverSets(target.id)).length, 1);
  });

  await section('R5. food log offline: add / cancel / delete merge into the day view', async () => {
    const date = '2026-08-26';
    await freshDevice();
    const kept = await direct('/api/food-log', 'POST', { date, name: 'server', servings: 1, calories: 400 });
    await dev.api(`/api/food-log?date=${date}`); // mirror warm
    net.mode = 'down';
    await post('/api/food-log', { date, name: 'A', servings: 1, calories: 100 });
    let v = await dev.api(`/api/food-log?date=${date}`);
    check('queued add shows (pending, negative id)', [v.entries.length, v.totals.calories, v.entries.find((e) => e.name === 'A')?.id < 0], [2, 500, true]);
    await dev.api(`/api/food-log/${v.entries.find((e) => e.name === 'A').id}`, { method: 'DELETE' });
    await post('/api/food-log', { date, name: 'B', servings: 1, calories: 50 });
    await dev.api(`/api/food-log/${kept.id}`, { method: 'DELETE' });
    v = await dev.api(`/api/food-log?date=${date}`);
    check('cancelled add gone, server entry deleted, B pending', [v.entries.map((e) => e.name), v.totals.calories], [['B'], 50]);
    net.mode = 'up'; await flush();
    const s = await direct(`/api/food-log?date=${date}`);
    check('after sync the server agrees', s.entries.map((e) => e.name), ['B']);
  });

  await section('R6. a write replays under the profile that queued it', async () => {
    const date = '2026-08-27';
    const u2 = (await direct('/api/users', 'POST', { name: 'Second' })).id;
    await freshDevice();
    dev.profile.setProfileId(u2);
    net.mode = 'down';
    await post('/api/food-log', { date, name: 'theirs', servings: 1, calories: 10 });
    dev.profile.setProfileId(1); // switched profile before it synced
    net.mode = 'up'; await flush();
    const rep = net.log.find((r) => r.method === 'POST' && r.path === '/api/food-log');
    check('replayed with X-User-Id of the queuing profile', rep?.headers['x-user-id'], String(u2));
    check('landed on that profile, not the active one', [(await direct(`/api/food-log?date=${date}`, 'GET', null, u2)).entries.length, (await direct(`/api/food-log?date=${date}`, 'GET', null, 1)).entries.length], [1, 0]);
  });

  await section('R7. a session never opened on this phone resumes offline once the launch warm-up has run', async () => {
    const date = '2026-08-28';
    const w = await direct('/api/workouts', 'POST', { date, template_id: TPL }); // started on another device
    for (let i = 1; i <= 4; i++) await direct(`/api/workouts/${w.id}/sets`, 'POST', { exercise_id: EX, set_number: i, weight_lbs: 50, reps: 10, rir: 2 });
    const done = await direct('/api/workouts', 'POST', { date: '2026-08-29', template_id: TPL });
    await direct(`/api/workouts/${done.id}/sets`, 'POST', { exercise_id: EX, set_number: 1, weight_lbs: 50, reps: 10 });
    await direct(`/api/workouts/${done.id}`, 'PUT', { finished: true });
    await freshDevice();
    await dev.api(`/api/templates/${TPL}`); await dev.api('/api/settings');
    const list = await dev.api('/api/workouts?limit=30'); // what Today's "Recent sessions" renders
    net.log.length = 0;
    await dev.off.warmOpenWorkouts?.(list);
    const fetched = net.log.filter((r) => /^\/api\/workouts\/\d+$/.test(r.path)).map((r) => r.path);
    check('warm-up fetches the open session and skips the finished one',
      [fetched.includes(`/api/workouts/${w.id}`), fetched.includes(`/api/workouts/${done.id}`)], [true, false]);
    net.mode = 'down';
    await boot(); // relaunch with no server
    const p = await playerLoad(w.id, TPL).catch((e) => ({ error: String(e) }));
    check('Resume offline loads its 4 sets', p.sets?.length ?? p.error, 4);
    net.mode = 'up';
  });
} finally {
  server?.kill();
  rmSync(dir, { recursive: true, force: true });
}
console.log(fail ? `\n${fail} FAILED` : '\nall passed');
process.exit(fail ? 1 : 0);
