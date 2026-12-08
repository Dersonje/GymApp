// Single fetch helper. Base URL is relative for the LAN web app; a future
// Capacitor wrap sets localStorage.apiBase = "http://<server-ip>:8080".
let apiBase = '';
try { apiBase = localStorage.getItem('apiBase') || ''; } catch { /* ignore */ }

import { localDate } from './dates';
import { getProfileId, profileHeaders } from './profile';
import {
  cancelQueuedFood, cancelQueuedFoodLog, createLocalWorkout, enqueue, getLocalWorkout, mergeFoodLog, mirrorGet, mirrorPut,
  openLocalWorkout, openMirroredWorkout, overlayWorkout, peekQueue, queuedFinish, resolveLocalId, sync, updateQueuedFood,
} from './offline';

// Daily-logging writes that queue in IndexedDB when the server is unreachable
const QUEUEABLE: [string, RegExp][] = [
  ['POST', /^\/api\/workouts$/],
  ['POST', /^\/api\/workouts\/[^/]+\/sets$/],
  ['PUT', /^\/api\/workouts\/[^/]+$/],
  ['POST', /^\/api\/food-log$/],
  ['DELETE', /^\/api\/food-log\/\d+$/],
  ['POST', /^\/api\/foods$/],
  ['PUT', /^\/api\/foods\/\d+$/],
  ['DELETE', /^\/api\/foods\/\d+$/],
  ['POST', /^\/api\/body-weight$/],
  ['PUT', /^\/api\/settings$/],
  ['PUT', /^\/api\/schedule$/],
  ['PUT', /^\/api\/templates\/\d+$/],
];

// offline read miss: lists we can safely present as empty (queued writes merge on top),
// instead of throwing and leaving the page frozen on stale state
function synthesizeOffline(path: string): unknown | undefined {
  const flm = path.match(/^\/api\/food-log\?date=([0-9-]+)/);
  if (flm) return { date: flm[1], entries: [], totals: { calories: 0, protein_g: 0, carbs_g: 0, fat_g: 0 } };
  if (/^\/api\/workouts\?/.test(path) || /^\/api\/trends\//.test(path) || path === '/api/body-weight') return [];
  return undefined;
}

// A unique id for one logical write. randomUUID needs a secure context, and
// the LAN app is also served over plain http, so fall back to getRandomValues.
function newClientId(): string {
  try { if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID(); } catch { /* insecure context */ }
  try {
    const a = new Uint8Array(16);
    crypto.getRandomValues(a);
    return Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('');
  } catch { return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2); }
}

// shared queue-write path: stamp pending foods with a client id, enqueue, synthesize a response
async function queueWrite<T>(method: string, path: string, body: Record<string, unknown> | null): Promise<T> {
  if (method === 'POST' && path === '/api/foods' && body && !body._lid) body._lid = -Date.now();
  // Food adds are not idempotent: if a replay's response is lost (the 5 s
  // abort fires after the server already applied it) the next pass sends it
  // again. client_id is stamped ONCE, here, and rides on every replay — and
  // through updateQueuedFood's re-queue — so the server applies it once.
  if (method === 'POST' && (path === '/api/foods' || path === '/api/food-log') && body && typeof body.client_id !== 'string') {
    body.client_id = newClientId();
  }
  await enqueue(method, path, body); // App announces it only if it's still unsynced 5 s later
  return ({ ok: true, ...body, id: (body as Record<string, unknown> | null)?._lid, queued: true } as unknown) as T;
}

// Stamps made when a write is FIRST issued, so a queued replay carries the
// moment the user acted, not the moment the queue drained.
function stampBody(method: string, path: string, body: unknown): unknown {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return body;
  const b = body as Record<string, unknown>;
  if (method === 'PUT' && /^\/api\/workouts\/[^/]+$/.test(path) && b.finished && typeof b.finished_at !== 'string') {
    b.finished_at = new Date().toISOString();
  }
  return b;
}

const START_TIMEOUT_MS = 1500;
const starting = new Map<string, Promise<unknown>>();

// Start (or resume) the session for date+template. Every Start button posts
// /api/workouts; the server answers with the unfinished session for that
// date+template when there is one, WITH its sets. So:
//  (a) this device's own unsynced session for it wins — same local id, its sets;
//  (b) otherwise ask the server first (short deadline, honouring the offline
//      latch): a resumed session opens on the server's sets, and the reply is
//      mirrored so the player reads it straight back even if the link drops;
//  (c) unreachable: start locally at once — seeded with the sets of an open
//      session the mirror knows about — and let the queued create find the
//      server's session later (it resumes rather than duplicates).
// Concurrent taps for the same session share one start.
function startWorkout(raw: Record<string, unknown> | null): Promise<unknown> {
  const body = { date: String(raw?.date ?? ''), template_id: (raw?.template_id ?? null) as number | null };
  const key = `${getProfileId()}|${body.date}|${body.template_id ?? ''}`;
  let p = starting.get(key);
  if (!p) {
    p = doStart(body).finally(() => starting.delete(key));
    starting.set(key, p);
  }
  return p;
}
async function doStart(body: { date: string; template_id: number | null }): Promise<unknown> {
  const own = await openLocalWorkout(body.date, body.template_id);
  if (own) { sync(); return own; }
  const started_at = new Date().toISOString();
  if (navigator.onLine && Date.now() >= offlineUntil) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), START_TIMEOUT_MS);
    try {
      const r = await fetch(apiBase + '/api/workouts', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...profileHeaders() },
        body: JSON.stringify({ ...body, started_at }),
        signal: ctrl.signal,
      });
      const w = r.ok ? await r.json() : null;
      clearTimeout(t);
      offlineUntil = 0;
      // A Finish for it still queued means it is over — start a new one (the
      // queued create replays after that Finish, so the server makes a new one).
      if (w?.id != null && !(await queuedFinish(String(w.id)))) {
        await mirrorPut(`/api/workouts/${w.id}`, w);
        sync();
        return overlayWorkout(String(w.id), w);
      }
    } catch {
      clearTimeout(t);
      offlineUntil = Date.now() + 15_000;
    }
  }
  const known = await openMirroredWorkout(body.date, body.template_id);
  const w = await createLocalWorkout({ ...body, started_at }, known?.sets);
  sync();
  return w;
}

// a workout read reflects every set logged on this device, queued or not
const WORKOUT_GET = /^\/api\/workouts\/(\d+)$/;

// Network failures (server down / wrong Wi-Fi) never interrupt the app: reads
// fall back to the IndexedDB mirror, loggable writes queue offline and sync
// later. (There used to be a full-screen "can't reach the server" overlay; the
// user removed it 2026-12-01 since everything saves locally.)
// Reads are latency-guarded: airplane mode or a recent failure serves the
// IndexedDB mirror instantly; otherwise the network gets 3 s, then we fall back.
let offlineUntil = 0;
let networkFreshUntil = 0; // just wrote online — read straight through so the change shows instantly

// background refresh: update the mirror and, when the payload actually changed,
// tell the app so the visible page can re-render with fresh data
async function revalidate(path: string, p: Promise<Response>) {
  try {
    const r = await p;
    if (!r.ok) return;
    const fresh = await r.json();
    offlineUntil = 0;
    const prev = await mirrorGet(path);
    if (JSON.stringify(prev) !== JSON.stringify(fresh)) {
      await mirrorPut(path, fresh);
      window.dispatchEvent(new CustomEvent('gym:fresh', { detail: path }));
    }
  } catch {
    offlineUntil = Date.now() + 15_000; // server unreachable — writes skip doomed attempts
  }
}

export async function api<T = unknown>(path: string, opts?: RequestInit): Promise<T> {
  const method = (opts?.method || 'GET').toUpperCase();
  const isGet = method === 'GET';
  // parsed (and stamped) once, so a queued write and its replay carry the
  // same stamps; a body that isn't JSON is passed through untouched
  let stamped: unknown = null;
  if (!isGet && typeof opts?.body === 'string') {
    try {
      stamped = stampBody(method, path, JSON.parse(opts.body));
      opts = { ...opts, body: JSON.stringify(stamped) };
    } catch { stamped = null; }
  }
  const parseBody = () => stamped as Record<string, unknown> | null;

  // offline-created workouts: reads from the local mirror, writes straight to the queue
  let effectivePath = path;
  const local = path.match(/^\/api\/workouts\/(local-\d+)/);
  if (local) {
    if (isGet) {
      const w = await getLocalWorkout(local[1]);
      if (w) return w as unknown as T;
      const real = await resolveLocalId(local[1]);
      if (real) effectivePath = path.replace(local[1], real);
    } else {
      await enqueue(method, path, parseBody());
      sync();
      return ((await getLocalWorkout(local[1])) ?? { queued: true }) as unknown as T;
    }
  }

  // entries/foods that only exist in the queue carry negative ids — act on the queue itself
  let neg = path.match(/^\/api\/food-log\/(-\d+)$/);
  if (neg && method === 'DELETE') {
    await cancelQueuedFoodLog(-Number(neg[1]));
    return ({ ok: true } as unknown) as T;
  }
  neg = path.match(/^\/api\/foods\/(-\d+)$/);
  if (neg) {
    if (method === 'DELETE') await cancelQueuedFood(Number(neg[1]));
    if (method === 'PUT') await updateQueuedFood(Number(neg[1]), parseBody());
    return ({ ok: true } as unknown) as T;
  }

  const workoutGet = isGet ? effectivePath.match(WORKOUT_GET) : null;
  const finishGet = async (data: unknown): Promise<T> => {
    if (path.startsWith('/api/food-log')) {
      const q = await peekQueue();
      if (q.length) return mergeFoodLog(data as never, q) as unknown as T;
    }
    if (workoutGet) return (await overlayWorkout(workoutGet[1], data)) as T;
    return data as T;
  };
  // offline and never cached here: a workout this device has queued writes
  // for is still readable (its queued sets), rather than a hang on "Loading…"
  const synthesize = async (): Promise<unknown> => {
    const syn = synthesizeOffline(path);
    if (syn !== undefined || !workoutGet) return syn;
    return (await overlayWorkout(workoutGet[1], undefined)) ?? undefined;
  };

  const queueable = QUEUEABLE.some(([m, re]) => m === method && re.test(path));
  const offlineNow = !navigator.onLine || Date.now() < offlineUntil;

  // local-first reads: the mirror renders instantly, the network refreshes in the background
  if (isGet && Date.now() >= networkFreshUntil) {
    const cached = await mirrorGet<T>(effectivePath);
    if (cached !== undefined) {
      if (navigator.onLine && Date.now() >= offlineUntil) {
        revalidate(effectivePath, fetch(apiBase + effectivePath, { headers: { 'content-type': 'application/json', ...profileHeaders() } }));
      }
      return finishGet(cached);
    }
    if (offlineNow) {
      const syn = await synthesize();
      if (syn !== undefined) return finishGet(syn);
    }
  }
  // queueable writes are always local-first: commit instantly, background sync
  // races the network (flushes in ms when online, waits when not)
  if (!isGet && queueable) {
    const body = parseBody();
    if (method === 'POST' && /^\/api\/workouts$/.test(path)) return (await startWorkout(body)) as T;
    const out = await queueWrite<T>(method, path, body);
    sync();
    return out;
  }

  let res: Response;
  let mutTimer: ReturnType<typeof setTimeout> | null = null;
  try {
    // Every request names the active profile; the server scopes on it.
    let fetchOpts: RequestInit = {
      ...opts,
      headers: { 'content-type': 'application/json', ...profileHeaders(), ...(opts?.headers as Record<string, string>) },
    };
    if (!isGet) {
      const ctrl = new AbortController();
      mutTimer = setTimeout(() => ctrl.abort(), 4000);
      fetchOpts = { ...fetchOpts, signal: ctrl.signal };
    }
    const doFetch = fetch(apiBase + effectivePath, fetchOpts);
    if (isGet) {
      res = await Promise.race([
        doFetch,
        new Promise<never>((_, rej) => setTimeout(() => rej(new Error('gym-timeout')), 3000)),
      ]).catch((e) => {
        if ((e as Error)?.message === 'gym-timeout') revalidate(effectivePath, doFetch);
        throw e;
      });
    } else {
      res = await doFetch;
    }
  } catch (e) {
    if (mutTimer) clearTimeout(mutTimer);
    offlineUntil = Date.now() + 15_000;
    if (isGet) {
      const cached = await mirrorGet<T>(effectivePath);
      if (cached !== undefined) return finishGet(cached);
      const syn = await synthesize();
      if (syn !== undefined) return finishGet(syn);
      throw e;
    }
    const body = parseBody();
    if (queueable) return queueWrite<T>(method, path, body);
    // a mutation we can't queue (e.g. creating a new session template)
    window.dispatchEvent(new CustomEvent('gym:blocked'));
    throw e;
  }
  if (mutTimer) clearTimeout(mutTimer);
  offlineUntil = 0;
  if (!isGet) { networkFreshUntil = Date.now() + 3000; sync(); } // flush + read-through so the write is visible at once
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
  const data = await res.json();
  if (isGet && path.startsWith('/api/')) mirrorPut(effectivePath, data);
  return finishGet(data);
}

export function probeConnectivity(): void {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 1500);
    fetch(apiBase + '/api/settings', { signal: ctrl.signal, headers: profileHeaders() })
      .then((r) => { clearTimeout(t); if (r.ok) offlineUntil = 0; })
      .catch(() => { clearTimeout(t); offlineUntil = Date.now() + 15_000; });
  } catch { /* no fetch env */ }
}
if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  probeConnectivity();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') probeConnectivity();
  });
}

export const imgUrl = (rel: string) => `${apiBase}/exercise-images/${rel}`;

export interface Exercise {
  id: string; name: string; equipment: string | null; category: string;
  primary_muscles: string[]; secondary_muscles: string[];
  instructions: string[]; images: string[]; is_cardio: number; is_custom: number;
}
export interface TemplateExercise {
  id: number; template_id: number; exercise_id: string; position: number;
  target_sets: number; rep_low: number | null; rep_high: number | null;
  rest_seconds: number; log_mode: 'weight_reps' | 'weight_time' | 'time_distance' | 'measure';
  // Slots sharing a number are a superset: alternate them, rest after the round.
  superset_group: number | null;
  notes: string; exercise_name: string; equipment: string | null; images: string[]; is_cardio: number;
  primary_muscles: string[]; secondary_muscles: string[]; instructions: string[];
}
export interface Template { id: number; name: string; notes: string; exercises: TemplateExercise[]; }
export interface ScheduleDay { day_of_week: number; kind: 'lift' | 'run' | 'rest'; template_id: number | null; note: string; template_name: string | null; }
export interface Workout { id: number; date: string; template_id: number | null; template_name: string | null; started_at: string | null; finished_at: string | null; notes: string; sets?: WorkoutSet[]; }
export interface WorkoutSet { id: number; workout_id: number; exercise_id: string; set_number: number; weight_lbs: number | null; reps: number | null; rir: number | null; duration_s: number | null; distance_m: number | null; measure_in?: number | null; exercise_name?: string; }
export interface PlannedRun {
  week: number; day_of_week: number; run_type: string; miles: number;
  title: string; description: string; total_weeks: number; week_miles: number;
  // Past the last seeded week the plan loops through the maintenance block.
  plan_week: number;
  maintenance: boolean;
  cycle_week: number | null;
  cycle_weeks: number | null;
}
export interface NextRace { date: string; title: string; miles: number; days_out: number; }
export interface Targets {
  computed: boolean;
  reason?: string;
  weight_lbs: number;
  run_miles: number;
  is_lift_day?: boolean;
  bmr?: number; neat?: number; run_kcal?: number; lift_kcal?: number;
  tdee?: number; adjustment?: number; goal_rate_lbs_per_week?: number;
  calorie_target: number; protein_target: number; carb_target: number; fat_target: number;
  // The week's training load, echoed back so the client can recompute offline.
  week_context?: { run_miles: number; is_lift_day: boolean }[] | null;
}
export interface WeekTargets {
  days: (Targets & { date: string })[];
  miles: number; tdee_total: number; calorie_total: number; calorie_avg: number;
}
export type TargetsResponse = Targets & { date: string; week: WeekTargets };

export interface DayInfo {
  date: string; day_of_week: number; kind: 'lift' | 'run' | 'rest';
  lift: { template_id: number; name: string } | null;
  note: string; run: PlannedRun | null;
  workouts: { id: number; template_id: number | null; template_name: string | null; finished_at: string | null; set_count: number }[];
  next_race?: NextRace | null;
  targets?: Targets;
}
export interface Food { id: number; name: string; calories: number; protein_g: number; carbs_g: number; fat_g: number; }
export interface FoodLogEntry { id: number; date: string; food_id: number | null; name: string; servings: number; calories: number; protein_g: number; carbs_g: number; fat_g: number; }
export interface Settings { [k: string]: string; }

export const todayStr = () => localDate();
