import { localDate } from './dates';
import { getProfileId, mirrorScope, profileHeaders } from './profile';
// Offline write queue + sync engine, plus the IndexedDB read mirror that api.ts
// serves reads from first (local-first). This module also covers what Workbox can't: POST/PUT
// logging while unreachable, queued in IndexedDB and flushed when the server
// answers again. Workouts created offline get 'local-*' ids that are remapped
// to real server ids during sync.

interface QueueEntry {
  id?: number;
  kind: 'create-workout' | 'mutate';
  localId?: string;
  method: string;
  path: string;
  body: unknown;
  created: number;
  // Which profile queued this. Captured at enqueue time so a write made as one
  // profile is never replayed against another after a switch.
  profileId?: number;
}
interface LocalWorkout {
  id: string; date: string; template_id: number | null; template_name: string | null;
  started_at: string; finished_at: string | null; notes: string;
  sets: Record<string, unknown>[];
  // the profile that started it, so a resume never crosses profiles
  profileId?: number;
}

// Read-modify-write of the local workouts and the workout mirrors happens from
// enqueue (often several at once — the RIR tap re-posts every set in parallel)
// and from sync. Run those sections one at a time so none overwrites another's
// update (a lost set in the local copy, or a synced local resurrected).
let lockChain: Promise<unknown> = Promise.resolve();
function locked<T>(fn: () => Promise<T>): Promise<T> {
  const p = lockChain.then(fn);
  lockChain = p.catch(() => {});
  return p;
}

// a set write is an upsert on (exercise, set number) — mirror it the same way
function upsertSet(sets: Record<string, unknown>[], b: Record<string, unknown>, workoutId: unknown) {
  const i = sets.findIndex((s) => s.exercise_id === b.exercise_id && s.set_number === b.set_number);
  if (i >= 0) sets[i] = { ...sets[i], ...b }; else sets.push({ ...b, workout_id: workoutId });
}

const DB_NAME = 'gymapp-offline';

// iOS WebKit can hang indexedDB.open() forever in standalone PWAs (long-known
// bug). Every store op therefore runs against a cached connection with a
// timeout + retry, and drops to a localStorage backend rather than ever
// leaving a write hanging. Reads may degrade; writes must not vanish.
let backend: 'idb' | 'ls' = 'idb';
let dbPromise: Promise<IDBDatabase> | null = null;

const withTimeout = <T,>(p: Promise<T>, ms = 1500): Promise<T> =>
  Promise.race([p, new Promise<never>((_, rej) => setTimeout(() => rej(new Error('idb-timeout')), ms))]);

function openIdb(ms: number): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let done = false;
    const t = setTimeout(() => { if (!done) { done = true; reject(new Error('idb-open-timeout')); } }, ms);
    try {
      const req = indexedDB.open(DB_NAME, 2);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('queue')) db.createObjectStore('queue', { keyPath: 'id', autoIncrement: true });
        if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
        if (!db.objectStoreNames.contains('mirror')) db.createObjectStore('mirror');
      };
      req.onsuccess = () => { if (!done) { done = true; clearTimeout(t); resolve(req.result); } };
      req.onerror = () => { if (!done) { done = true; clearTimeout(t); reject(req.error); } };
    } catch (e) { if (!done) { done = true; clearTimeout(t); reject(e); } }
  });
}

function getDb(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = (async () => {
      for (let i = 0; i < 3; i++) {
        try {
          const db = await openIdb(700 + i * 500);
          db.onclose = () => { dbPromise = null; };
          return db;
        } catch { try { void indexedDB.databases?.(); } catch { /* wake attempt */ } }
      }
      throw new Error('idb-unavailable');
    })();
    dbPromise.catch(() => { dbPromise = null; });
  }
  return dbPromise;
}

function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  return getDb().then((db) => new Promise<T>((resolve, reject) => {
    const r = fn(db.transaction(store, mode).objectStore(store));
    r.onsuccess = () => resolve(r.result as T);
    r.onerror = () => reject(r.error);
  }));
}

/* eslint-disable @typescript-eslint/no-explicit-any */
// localStorage fallback backend (ids from 1e9 up so they never collide with IDB ids)
const lsq = {
  all(): QueueEntry[] { try { return JSON.parse(localStorage.getItem('gym-q') || '[]'); } catch { return []; } },
  add(e: QueueEntry) {
    const q = lsq.all();
    const id = Number(localStorage.getItem('gym-qid') || 1_000_000_000);
    q.push({ ...e, id });
    localStorage.setItem('gym-q', JSON.stringify(q));
    localStorage.setItem('gym-qid', String(id + 1));
  },
  del(id: number) { localStorage.setItem('gym-q', JSON.stringify(lsq.all().filter((e) => e.id !== id))); },
  metaGet(k: string) { try { return JSON.parse(localStorage.getItem('gym-meta') || '{}')[k]; } catch { return undefined; } },
  metaSet(k: string, v: unknown) {
    let m: Record<string, unknown> = {};
    try { m = JSON.parse(localStorage.getItem('gym-meta') || '{}'); } catch { /* reset */ }
    m[k] = v;
    localStorage.setItem('gym-meta', JSON.stringify(m));
  },
  mirrorGet(k: string) { try { const s = localStorage.getItem('gym-m:' + k); return s ? JSON.parse(s) : undefined; } catch { return undefined; } },
  mirrorPut(k: string, v: unknown) {
    try { const s = JSON.stringify(v); if (s.length < 300_000) localStorage.setItem('gym-m:' + k, s); } catch { /* full */ }
  },
  mirrorKeys(prefix: string) {
    const out: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k?.startsWith('gym-m:' + prefix)) out.push(k.slice(6));
    }
    return out;
  },
};

function fallback(reason: unknown) {
  if (backend !== 'ls') {
    backend = 'ls';
    console.warn('offline store: IndexedDB unavailable — using localStorage', reason);
  }
}

// unified helpers: IDB first with a hard timeout, localStorage on any failure.
// qAll always includes localStorage entries so nothing queued during an IDB
// outage is ever stranded.
async function qAll(): Promise<QueueEntry[]> {
  const fromLs = lsq.all();
  if (backend === 'ls') return fromLs;
  try {
    const fromIdb = await withTimeout(tx<QueueEntry[]>('queue', 'readonly', (s) => s.getAll()));
    return [...fromIdb, ...fromLs];
  } catch (e) { fallback(e); return fromLs; }
}
async function qAdd(e: QueueEntry): Promise<void> {
  // Stamp the queuing profile if the caller didn't (re-queues keep their own).
  if (e.profileId === undefined) e = { ...e, profileId: getProfileId() };
  if (backend === 'idb') {
    try { await withTimeout(tx<IDBValidKey>('queue', 'readwrite', (s) => s.add(e))); return; }
    catch (err) { fallback(err); }
  }
  lsq.add(e);
}
async function qDel(id: number): Promise<void> {
  if (id >= 1_000_000_000) { lsq.del(id); return; }
  try { await withTimeout(tx<void>('queue', 'readwrite', (s) => s.delete(id))); }
  catch (e) { fallback(e); }
}
async function metaGet<T,>(k: string): Promise<T | undefined> {
  if (backend === 'idb') {
    try { return await withTimeout(tx<T | undefined>('meta', 'readonly', (s) => s.get(k))); }
    catch (e) { fallback(e); }
  }
  return lsq.metaGet(k) as T | undefined;
}
async function metaSet(k: string, v: unknown): Promise<void> {
  if (backend === 'idb') {
    try { await withTimeout(tx<void>('meta', 'readwrite', (s) => s.put(v, k))); return; }
    catch (e) { fallback(e); }
  }
  lsq.metaSet(k, v);
}
const mirrorKeys = async (prefix: string): Promise<string[]> => {
  const scoped = mirrorScope() + prefix;
  const strip = (k: string) => k.slice(mirrorScope().length);
  if (backend === 'idb') {
    try {
      return (await withTimeout(tx<IDBValidKey[]>('mirror', 'readonly', (s) => s.getAllKeys())))
        .map(String).filter((k) => k.startsWith(scoped)).map(strip);
    } catch (e) { fallback(e); }
  }
  return lsq.mirrorKeys(scoped).map(strip);
};

// Cached reads are stored per profile, so switching profiles can never surface
// the other one's data — callers still pass plain paths and never see the prefix.
export async function mirrorPut(path: string, data: unknown): Promise<void> {
  const key = mirrorScope() + path;
  if (backend === 'idb') {
    try { await withTimeout(tx<void>('mirror', 'readwrite', (s) => s.put({ data, at: Date.now() }, key))); return; }
    catch (e) { fallback(e); }
  }
  lsq.mirrorPut(key, { data, at: Date.now() });
}
export async function mirrorGet<T,>(path: string): Promise<T | undefined> {
  const key = mirrorScope() + path;
  if (backend === 'idb') {
    try {
      const row = await withTimeout(tx<{ data: T } | undefined>('mirror', 'readonly', (s) => s.get(key)));
      return row?.data;
    } catch (e) { fallback(e); }
  }
  return (lsq.mirrorGet(key) as { data: T } | undefined)?.data;
}

/** Drop every cached read for the current profile — used when switching. */
export async function clearMirror(): Promise<void> {
  for (const k of await mirrorKeys('')) await mirrorPut(k, undefined);
}
async function mirroredFetch(path: string): Promise<unknown> {
  const r = await fetch(path, { headers: profileHeaders() });
  if (r.ok) { const d = await r.json(); await mirrorPut(path, d); return d; }
  return undefined;
}

// diagnostics for the Settings page
export async function storeDiag(): Promise<{ backend: string; queued: number; mirrors: number; lastSync: string }> {
  let mirrors = 0;
  try { mirrors = (await mirrorKeys('/api/')).length; } catch { /* n/a */ }
  return {
    backend: backend === 'idb' ? 'IndexedDB' : 'localStorage (fallback)',
    queued: (await qAll()).length,
    mirrors,
    lastSync: (await metaGet<string>('lastSyncAt')) || 'never',
  };
}

// ---- pending-count badge plumbing ----
let count = 0;
const listeners = new Set<(n: number) => void>();
export function subscribePending(cb: (n: number) => void): () => void {
  listeners.add(cb);
  cb(count);
  return () => listeners.delete(cb);
}
async function refreshCount() {
  count = (await qAll()).length;
  listeners.forEach((cb) => cb(count));
}

// ---- local (offline-created) workouts ----
type LocalMap = Record<string, LocalWorkout>;
const getLocals = async (): Promise<LocalMap> => (await metaGet<LocalMap>('localWorkouts')) || {};
const putLocals = (m: LocalMap) => metaSet('localWorkouts', m);

// A session started without the server. `started_at` is the moment the user
// tapped Start; it rides in the queued create so the server records that, not
// the moment the queue happened to drain. `seed` carries sets already known for
// this date+template (an open server session read from the mirror), so an
// offline resume opens on them instead of an empty player.
export function createLocalWorkout(
  body: { date: string; template_id: number | null; started_at?: string },
  seed?: Record<string, unknown>[],
): Promise<LocalWorkout> {
  return locked(async () => {
    const id = 'local-' + Date.now();
    const started_at = typeof body.started_at === 'string' ? body.started_at : new Date().toISOString();
    const w: LocalWorkout = {
      id, date: body.date, template_id: body.template_id ?? null, template_name: null,
      started_at, finished_at: null, notes: '', sets: (seed || []).map((s) => ({ ...s, workout_id: id })),
      profileId: getProfileId(),
    };
    const locals = await getLocals();
    locals[id] = w;
    await putLocals(locals);
    await qAdd({
      kind: 'create-workout', localId: id, method: 'POST', path: '/api/workouts',
      body: { date: w.date, template_id: w.template_id, started_at }, created: Date.now(),
    });
    await refreshCount();
    return w;
  });
}

export async function getLocalWorkout(id: string): Promise<LocalWorkout | null> {
  return (await getLocals())[id] ?? null;
}

const sameTemplate = (a: unknown, b: unknown) => (a ?? null) === (b ?? null);

/** This device's not-yet-synced, unfinished session for date+template, if any. */
export async function openLocalWorkout(date: string, templateId: number | null): Promise<LocalWorkout | null> {
  const me = getProfileId();
  const hit = Object.values(await getLocals())
    .filter((w) => w.date === date && sameTemplate(w.template_id, templateId) && !w.finished_at
      && (w.profileId === undefined || w.profileId === me))
    .sort((a, b) => Number(b.id.slice(6)) - Number(a.id.slice(6)));
  return hit[0] ?? null;
}

/** An unfinished SERVER session for date+template that this device has a
 *  mirror of (it was opened, started or synced here), with queued writes laid
 *  over it — what an offline Start resumes from. */
export async function openMirroredWorkout(date: string, templateId: number | null): Promise<Record<string, any> | null> {
  let best: Record<string, any> | null = null;
  for (const k of await mirrorKeys('/api/workouts/')) {
    const m = k.match(/^\/api\/workouts\/(\d+)$/);
    if (!m) continue;
    const w = await mirrorGet<Record<string, any>>(k);
    if (!w || w.deleted || w.date !== date || !sameTemplate(w.template_id, templateId)) continue;
    const o = await overlayWorkout(m[1], w);
    if (!o || o.finished_at) continue;
    if (!best || Number(m[1]) > Number(best.id)) best = o;
  }
  return best;
}

// after sync flushes a locally-created workout, reads of its old local id resolve to the server id
export async function resolveLocalId(localId: string): Promise<string | null> {
  const idmap = (await metaGet<Record<string, string>>('idmap')) || {};
  return idmap[localId] ?? null;
}

/**
 * Lay this device's still-queued writes for workout `id` (a real id, or a
 * local-… id) over a read of it: every set POST (to the id itself, or to a
 * local id that maps to it) upserts, a queued Finish sets finished_at. The
 * way mergeFoodLog does for food — so a reload shows what was logged here
 * whether or not the network has seen it yet. `data` undefined (no mirror,
 * offline) still yields a workout when anything is queued for it.
 */
export async function overlayWorkout<T>(id: string, data: T): Promise<T> {
  if (data != null && (typeof data !== 'object' || Array.isArray(data))) return data;
  const q = await qAll();
  if (!q.length) return data;
  const idmap = (await metaGet<Record<string, string>>('idmap')) || {};
  const me = getProfileId();
  const base = (data ?? { id: /^\d+$/.test(id) ? Number(id) : id, sets: [], finished_at: null }) as Record<string, any>;
  const sets: Record<string, unknown>[] = (base.sets || []).slice();
  let finishedAt = base.finished_at ?? null;
  let hit = false;
  for (const e of q.sort((a, b) => (a.created - b.created) || ((a.id ?? 0) - (b.id ?? 0)))) {
    if (e.profileId !== undefined && e.profileId !== me) continue;
    const m = e.path.match(/^\/api\/workouts\/([^/]+)(\/sets)?$/);
    if (!m || (m[1] !== id && idmap[m[1]] !== id)) continue;
    const b = e.body as Record<string, any> | null;
    if (m[2] && e.method === 'POST' && b) { upsertSet(sets, b, base.id); hit = true; }
    else if (!m[2] && e.method === 'PUT' && b?.finished) { finishedAt = finishedAt ?? b.finished_at ?? new Date().toISOString(); hit = true; }
  }
  if (!hit) return data;
  return { ...base, sets, finished_at: finishedAt } as T;
}

/** Is a Finish for this real workout still waiting in the queue? */
export async function queuedFinish(id: string): Promise<boolean> {
  return !!(await overlayWorkout(id, { sets: [], finished_at: null }) as { finished_at: string | null }).finished_at;
}

export function enqueue(method: string, path: string, body: unknown): Promise<void> {
  return locked(async () => {
    // keep the local workout mirror coherent so the player survives a reload offline
    let optPath = path;
    const m = path.match(/^\/api\/workouts\/(local-\d+)/);
    if (m) {
      const locals = await getLocals();
      const w = locals[m[1]];
      if (w) {
        if (path.endsWith('/sets')) {
          upsertSet(w.sets, body as Record<string, unknown>, m[1]);
        } else if (method === 'PUT' && (body as Record<string, unknown>).finished) {
          w.finished_at = String((body as Record<string, unknown>).finished_at ?? new Date().toISOString());
        }
        await putLocals(locals);
      } else {
        // The create already synced: the player still lives at local-X, but
        // the session's truth is the real workout's mirror — patch THAT.
        const real = await resolveLocalId(m[1]);
        if (real) optPath = path.replace(m[1], real);
      }
    }
    await qAdd({ kind: 'mutate', method, path, body, created: Date.now() });
    await applyOptimistic(method, optPath, body);
    await refreshCount();
  });
}

/* eslint-disable @typescript-eslint/no-explicit-any */
// Apply a queued mutation to the read mirror so offline changes are visible at
// once — the server remains the source of truth and overwrites on revalidate.
export async function applyOptimistic(method: string, path: string, body: any): Promise<void> {
  try {
    if (path === '/api/foods' && method === 'POST') {
      const foods = (((await mirrorGet<any[]>('/api/foods')) || []) as any[]).slice();
      foods.push({ archived: 0, ...body, id: body._lid, pending: true });
      foods.sort((a, b) => String(a.name).localeCompare(String(b.name)));
      await mirrorPut('/api/foods', foods);
      return;
    }
    let m = path.match(/^\/api\/foods\/(-?\d+)$/);
    if (m) {
      const id = Number(m[1]);
      let foods = (((await mirrorGet<any[]>('/api/foods')) || []) as any[]).slice();
      if (method === 'PUT') foods = foods.map((f) => (f.id === id ? { ...f, ...body } : f));
      if (method === 'DELETE') foods = foods.filter((f) => f.id !== id);
      await mirrorPut('/api/foods', foods);
      return;
    }
    m = path.match(/^\/api\/food-log\/(\d+)$/);
    if (m && method === 'DELETE') {
      const id = Number(m[1]);
      for (const key of await mirrorKeys('/api/food-log')) {
        const day = await mirrorGet<any>(key);
        if (!day?.entries?.some((e: any) => e.id === id)) continue;
        const entries = day.entries.filter((e: any) => e.id !== id);
        await mirrorPut(key, { ...day, entries, totals: sumTotals(entries) });
      }
      return;
    }
    if (path === '/api/settings' && method === 'PUT') {
      const s = (await mirrorGet<Record<string, string>>('/api/settings')) || {};
      await mirrorPut('/api/settings', { ...s, ...Object.fromEntries(Object.entries(body || {}).map(([k, v]) => [k, String(v)])) });
      return;
    }
    if (path === '/api/schedule' && method === 'PUT' && Array.isArray(body)) {
      const templates = (await mirrorGet<any[]>('/api/templates')) || [];
      await mirrorPut('/api/schedule', body.map((d: any) => ({
        ...d, template_name: templates.find((t) => t.id === d.template_id)?.name ?? null,
      })));
      return;
    }
    m = path.match(/^\/api\/templates\/(\d+)$/);
    if (m && method === 'PUT') {
      const id = Number(m[1]);
      const lib = (await mirrorGet<any[]>('/api/exercises')) || [];
      const old = await mirrorGet<any>(`/api/templates/${id}`);
      const t = {
        ...(old || {}), id, name: body.name, notes: body.notes ?? '',
        exercises: (body.exercises || []).map((e: any, i: number) => {
          const ex = lib.find((x) => x.id === e.exercise_id) || {};
          return {
            ...e, position: i, template_id: id, id: e.id ?? -(i + 1),
            exercise_name: ex.name ?? e.exercise_name ?? e.exercise_id,
            images: ex.images ?? [], is_cardio: ex.is_cardio ?? 0,
            primary_muscles: ex.primary_muscles ?? [], instructions: ex.instructions ?? [],
            log_mode: e.log_mode ?? (ex.is_cardio ? 'time_distance' : 'weight_reps'),
          };
        }),
      };
      await mirrorPut(`/api/templates/${id}`, t);
      const list = ((await mirrorGet<any[]>('/api/templates')) || []).map((x) => (x.id === id ? t : x));
      await mirrorPut('/api/templates', list);
      return;
    }
    m = path.match(/^\/api\/workouts\/(\d+)\/sets$/);
    if (m && method === 'POST') {
      const key = `/api/workouts/${m[1]}`;
      const w = await mirrorGet<any>(key);
      if (w) {
        const sets = (w.sets || []).slice();
        const i = sets.findIndex((s: any) => s.exercise_id === body.exercise_id && s.set_number === body.set_number);
        if (i >= 0) sets[i] = { ...sets[i], ...body }; else sets.push({ ...body, workout_id: Number(m[1]) });
        await mirrorPut(key, { ...w, sets });
      }
      return;
    }
    m = path.match(/^\/api\/workouts\/(\d+)$/);
    if (m && method === 'PUT' && body?.finished) {
      const w = await mirrorGet<any>(path);
      if (w) await mirrorPut(path, { ...w, finished_at: body.finished_at ?? new Date().toISOString() });
      return;
    }
    if (path === '/api/body-weight' && method === 'POST') {
      const rows = (((await mirrorGet<any[]>('/api/body-weight')) || []) as any[]).filter((r) => r.date !== body.date);
      rows.push({ date: body.date, weight_lbs: body.weight_lbs });
      rows.sort((a, b) => String(a.date).localeCompare(String(b.date)));
      await mirrorPut('/api/body-weight', rows);
    }
  } catch { /* best-effort; server truth wins on revalidate */ }
}

// cancel a queued food-log add (its merged entry carries id = -queueId)
export async function cancelQueuedFoodLog(queueId: number): Promise<void> {
  await qDel(queueId);
  await refreshCount();
}

// cancel or edit a food that only exists in the queue (negative _lid id)
export async function cancelQueuedFood(lid: number): Promise<void> {
  for (const e of await qAll()) {
    if (e.path === '/api/foods' && (e.body as any)?._lid === lid) await qDel(e.id!);
  }
  await applyOptimistic('DELETE', `/api/foods/${lid}`, null);
  await refreshCount();
}
export async function updateQueuedFood(lid: number, body: any): Promise<void> {
  for (const e of await qAll()) {
    if (e.path === '/api/foods' && (e.body as any)?._lid === lid) {
      await qDel(e.id!);
      // re-queue WITHOUT an id property (an explicit undefined key is a
      // DataError on a strict IndexedDB) — the body keeps its client_id
      const { id: _old, ...rest } = e;
      await qAdd({ ...rest, body: { ...(e.body as any), ...body } });
    }
  }
  await applyOptimistic('PUT', `/api/foods/${lid}`, body);
  await refreshCount();
}

// merge queued food-log adds into a cached GET so the day view stays truthful offline
export function mergeFoodLog(result: { date: string; entries: Record<string, unknown>[]; totals: Record<string, number> }, queued: QueueEntry[]) {
  const extras = queued
    .filter((q) => q.method === 'POST' && q.path === '/api/food-log' && (q.body as Record<string, unknown>).date === result.date)
    .map((q, i) => ({ logged_at: '', food_id: null, ...(q.body as Record<string, unknown>), id: -(q.id ?? i + 1), pending: true }));
  if (!extras.length) return result;
  const entries = [...result.entries, ...extras] as Record<string, unknown>[];
  return { ...result, entries, totals: sumTotals(entries) };
}

// a food-log day's macro totals, recomputed from its entries
function sumTotals(entries: Record<string, unknown>[]) {
  const totals = { calories: 0, protein_g: 0, carbs_g: 0, fat_g: 0 };
  for (const r of entries) {
    totals.calories += Number(r.calories || 0);
    totals.protein_g += Number(r.protein_g || 0);
    totals.carbs_g += Number(r.carbs_g || 0);
    totals.fat_g += Number(r.fat_g || 0);
  }
  return totals;
}
export const peekQueue = qAll;

// ---- sync ----
// One run at a time. A sync() requested while a run is in flight (a write
// enqueued mid-pass — the pass iterates a snapshot and would never see it) is
// not dropped: it makes the run do one more pass as soon as the current one
// ends, and the caller awaits that. A pass that ended on a network failure
// stops the run instead — no tight loop while offline; the next trigger
// (online, foreground, the 60 s timer, the next write) retries.
let running: Promise<void> | null = null;
let again = false;
export function sync(): Promise<void> {
  if (running) { again = true; return running; }
  const run = (async () => {
    let flushed = 0;
    const touched = new Set<string>();
    try {
      do {
        again = false;
        const pass = await syncPass(touched);
        flushed += pass.flushed;
        if (!pass.reachable) break;
      } while (again);
    } catch { /* store trouble — the queue is intact; the next trigger retries */ }
    finally {
      running = null;
      again = false;
      await refreshCount();
      if (flushed > 0) {
        // pull the server's post-flush truth into the mirror BEFORE announcing,
        // so the re-rendered pages never show a gap where a pending entry vanished
        await Promise.allSettled([...touched].map(mirroredFetch));
        window.dispatchEvent(new CustomEvent('gym:synced', { detail: flushed }));
        window.dispatchEvent(new CustomEvent('gym:fresh', { detail: 'sync' }));
      }
    }
  })();
  running = run;
  return run;
}

// every replay request gets a hard deadline: a VPN that black-holes traffic
// would otherwise hang the run (and with it every later sync) forever
async function timedFetch(url: string, opts: RequestInit, ms = 5000): Promise<Response> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try { return await fetch(url, { ...opts, signal: ctrl.signal }); } finally { clearTimeout(t); }
}

// Which resource a write belongs to, for per-resource ordering: every write
// to one workout (sets, finish — under its local or its real id) is one
// resource; anything else is its path.
const resourceOf = (path: string) => {
  const m = path.match(/^\/api\/workouts\/([^/?]+)/);
  return m ? 'workout:' + m[1] : path;
};

async function syncPass(touched: Set<string>): Promise<{ flushed: number; reachable: boolean }> {
  let flushed = 0;
  const idmap = (await metaGet<Record<string, string>>('idmap')) || {};
  const idmapAt = (await metaGet<Record<string, number>>('idmapAt')) || {};
  const saveMaps = async () => { await metaSet('idmap', idmap); await metaSet('idmapAt', idmapAt); };

  // Prune mappings nothing references any more, by AGE — never wholesale.
  // The player lives at /player/local-X/… for the entire session, so the
  // local→real mapping must outlive an empty queue: the old "wipe idmap when
  // the queue drains" wedged every online workout (create flushed instantly,
  // map wiped, every later set and the Finish became unresolvable forever).
  {
    const referenced = new Set<string>();
    for (const e of await qAll()) {
      const m = e.path.match(/local-\d+/);
      if (m) referenced.add(m[0]);
      const b = e.body as Record<string, unknown> | null;
      if (typeof b?._lid === 'number') referenced.add('food:' + b._lid);
      if (typeof b?.food_id === 'number' && (b.food_id as number) < 0) referenced.add('food:' + b.food_id);
    }
    const cutoff = Date.now() - 14 * 86400e3;
    let changed = false;
    for (const k of Object.keys(idmap)) {
      if (referenced.has(k) || (idmapAt[k] ?? 0) >= cutoff) continue;
      delete idmap[k]; delete idmapAt[k]; changed = true;
    }
    if (changed) await saveMaps();
  }

  let workoutList: { id: number; date: string; started_at: string | null; finished_at: string | null }[] | null = null;
  // Resources the server failed (5xx) this pass. Their writes stay queued and
  // so does everything after them on the same resource — a set must never
  // overtake an earlier set or land after its workout's Finish (an empty
  // Finish deletes the workout) — but unrelated writes carry on. A single
  // write that always 500s used to stop every later write forever.
  const blocked = new Set<string>();

  for (const entry of (await qAll()).sort((a, b) => (a.id ?? 0) - (b.id ?? 0))) {
    let path = entry.path.replace(/local-\d+/, (m) => idmap[m] ?? m);
    if (entry.kind !== 'create-workout' && path.includes('local-')) {
      const localId = path.match(/local-\d+/)![0];
      if (blocked.has('workout:' + localId)) continue;
      // Parent create still queued? Normal — it flushes first, mapping follows.
      if ((await qAll()).some((e) => e.kind === 'create-workout' && e.localId === localId)) continue;
      // The create is gone but its mapping was lost (historically: the wipe
      // above). The set data is intact — only its anchor is missing — so
      // re-anchor it instead of skipping it forever.
      const hdr = {
        'content-type': 'application/json',
        ...(entry.profileId ? { 'x-user-id': String(entry.profileId) } : {}),
      };
      let realId: string | null = null;
      try {
        const lw = (await getLocals())[localId];
        if (lw) {
          // we still know date+template: re-POST the create — the server
          // resumes the matching unfinished workout rather than duplicating
          const r = await timedFetch('/api/workouts', {
            method: 'POST', headers: hdr,
            body: JSON.stringify({ date: lw.date, template_id: lw.template_id, started_at: lw.started_at }),
          });
          if (r.ok) realId = String((await r.json()).id);
        } else {
          // All local knowledge is gone, but the entry's own timestamp still
          // says WHEN the set was logged: adopt the server workout whose
          // started_at is nearest (within 18 h). Time-based, not date-based,
          // so a session straddling midnight can't misfile onto the wrong day.
          if (!workoutList) {
            const r = await timedFetch('/api/workouts?limit=100', { headers: { ...hdr, 'X-Client-Date': localDate() } });
            if (r.ok) workoutList = await r.json();
          }
          if (workoutList) {
            const scored = workoutList
              .map((w) => ({ w, gap: Math.abs(new Date((w.started_at ?? w.date) + 'Z').getTime() - entry.created) }))
              .filter((x) => x.gap < 18 * 3600e3)
              .sort((x, y) => (Number(!!x.w.finished_at) - Number(!!y.w.finished_at)) || x.gap - y.gap);
            if (scored.length) realId = String(scored[0].w.id);
          }
        }
      } catch { return { flushed, reachable: false }; } // offline — retry later
      if (!realId) { blocked.add('workout:' + localId); continue; } // no safe anchor — keep the entry queued
      idmap[localId] = realId;
      idmapAt[localId] = Date.now();
      await saveMaps();
      path = path.replace(localId, realId);
    }
    const resource = entry.kind === 'create-workout' ? 'workout:' + entry.localId : resourceOf(path);
    if (blocked.has(resource)) continue;
    let body = entry.body as any;
    if (body && typeof body.food_id === 'number' && body.food_id < 0) {
      if (blocked.has('food:' + body.food_id)) continue; // its food's create failed this pass
      if (idmap['food:' + body.food_id]) body = { ...body, food_id: Number(idmap['food:' + body.food_id]) };
    }
    let res: Response;
    try {
      res = await timedFetch(path, {
        method: entry.method,
        headers: {
          'content-type': 'application/json',
          // Replay under the profile that queued it, not whichever is active now.
          ...(entry.profileId ? { 'x-user-id': String(entry.profileId) } : {}),
        },
        body: body == null ? undefined : JSON.stringify(body),
      });
    } catch { return { flushed, reachable: false }; } // still offline — try again later
    if (res.status >= 500) {
      // server trouble with THIS write — keep it (never drop), hold back what
      // depends on it, and carry on with the rest
      blocked.add(resource);
      const lid = (entry.body as any)?._lid;
      if (entry.path === '/api/foods' && typeof lid === 'number') blocked.add('food:' + lid);
      continue;
    }
    if (res.ok && entry.path === '/api/foods' && entry.method === 'POST' && (entry.body as any)?._lid) {
      const f = await res.clone().json().catch(() => null);
      if (f?.id) { idmap['food:' + (entry.body as any)._lid] = String(f.id); idmapAt['food:' + (entry.body as any)._lid] = Date.now(); await saveMaps(); }
    }
    if (res.ok && entry.kind === 'create-workout' && entry.localId) {
      const w = await res.json();
      const localId = entry.localId;
      idmap[localId] = String(w.id);
      idmapAt[localId] = Date.now();
      await saveMaps();
      await locked(async () => {
        const locals = await getLocals();
        const lw = locals[localId];
        delete locals[localId];
        await putLocals(locals);
        // Seed the real workout's mirror with everything known about it, so
        // the player (still at /player/local-X) can reload even if the server
        // is gone by then. Queued sets are laid on top at read time.
        if (w?.id != null && (entry.profileId === undefined || entry.profileId === getProfileId())) {
          const sets: Record<string, unknown>[] = (Array.isArray(w.sets) ? w.sets : []).slice();
          for (const s of lw?.sets || []) upsertSet(sets, s, w.id);
          await mirrorPut(`/api/workouts/${w.id}`, { ...w, sets });
        }
      });
    }
    // 4xx: drop rather than wedge the queue forever
    await qDel(entry.id!);
    flushed++;
    // remember which reads this write invalidates
    const b = entry.body as any;
    const wm = entry.kind === 'create-workout' ? null : path.match(/^\/api\/workouts\/(\d+)/);
    if (wm) touched.add(`/api/workouts/${wm[1]}`); // the player's reload reads this
    else if (entry.path === '/api/food-log' && b?.date) touched.add(`/api/food-log?date=${b.date}`);
    else if (/^\/api\/food-log\//.test(entry.path)) for (const k of await mirrorKeys('/api/food-log')) touched.add(k);
    else if (entry.path.startsWith('/api/foods')) touched.add('/api/foods');
    else if (entry.path === '/api/body-weight') touched.add('/api/body-weight');
    else if (entry.path === '/api/settings') touched.add('/api/settings');
    else if (entry.path === '/api/schedule') touched.add('/api/schedule');
    else if (/^\/api\/templates\//.test(entry.path)) { touched.add('/api/templates'); touched.add(path); }
  }
  await metaSet('lastSyncAt', new Date().toISOString().slice(0, 19).replace('T', ' ') + 'Z');
  return { flushed, reachable: true };
}

// ---- warm the read caches so the player works offline ----
// Cache the full set list of every unfinished session in the recent list, so
// "Resume" works offline on a workout this device has never opened (started on
// another device, or before this install) instead of hanging on "Loading…".
// Normally zero or one fetch. Queued set writes are overlaid on every workout
// read, so refreshing a session that is in progress here loses nothing.
export async function warmOpenWorkouts(list: unknown): Promise<void> {
  const open = (Array.isArray(list) ? list : []).filter((w) => w && w.id != null && !w.finished_at);
  await Promise.allSettled(open.map((w) => mirroredFetch(`/api/workouts/${w.id}`)));
}

async function warmup() {
  try {
    const d = localDate();
    const m = d.slice(0, 7);
    const day = (await mirroredFetch(`/api/day?date=${d}`)) as { lift?: { template_id: number } } | undefined;
    await Promise.allSettled([
      '/api/schedule', '/api/settings', '/api/foods', '/api/exercises',
      `/api/food-log?date=${d}`, `/api/calendar?month=${m}`, '/api/workouts?limit=30', `/api/targets?date=${d}`,
      '/api/body-weight', '/api/trends/volume?weeks=16', '/api/trends/nutrition?days=60',
    ].map(mirroredFetch));
    await warmOpenWorkouts(await mirrorGet('/api/workouts?limit=30'));
    const templates = (await mirroredFetch('/api/templates')) as { id: number; exercises: { exercise_id: string; images: string[] }[] }[] | undefined;
    for (const t of templates || []) {
      await mirrorPut(`/api/templates/${t.id}`, t);
      const isToday = day?.lift?.template_id === t.id;
      for (const ex of t.exercises || []) {
        await mirroredFetch(`/api/exercise-history/${encodeURIComponent(ex.exercise_id)}`);
        if (isToday) for (const img of ex.images || []) fetch(`/exercise-images/${img}`).catch(() => {});
      }
    }
  } catch { /* offline right now — the caches keep their last copies */ }
}

export function initOffline() {
  refreshCount();
  navigator.storage?.persist?.().catch(() => {});
  window.addEventListener('online', () => { sync(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') sync(); });
  setInterval(sync, 60_000);
  sync();
  setTimeout(warmup, 1500);
}
