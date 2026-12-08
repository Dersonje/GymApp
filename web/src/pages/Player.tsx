import { useEffect, useMemo, useState } from 'react';
import { api, imgUrl, todayStr } from '../api';
import type { DayInfo, Exercise, Template, TemplateExercise, Workout, WorkoutSet } from '../api';
import { navigate, useToast } from '../App';
import { DEFAULT_BODY_WEIGHT_LBS, BUMP_RIR, nextSet, progression, startingWeight, workingSets } from '../startingWeights';
import { plateLabel } from '../plates';
import { DIFF_SYMBOL, diffTargeting, exerciseCredits } from '../swapDiff';
import { afterLog, groupLabel, groupOf } from '../supersets';
import { MILE_M, historyLines } from '../workoutReview';
import type { Progress } from '../startingWeights';
import { useWakeLock } from '../wakeLock';
// same Epley the server and the trends chart use — a set must out-lift the
// identical formula it will later be charted by, compared ROUNDED as shown
import { finishDiscards, prCheck } from '../pr';

type HistSet = WorkoutSet & { date: string };
interface Hist { last_sets: HistSet[]; recent?: HistSet[]; best?: { e1rm: number; weight_lbs: number; reps: number; date: string } | null }

const REST_KEY = 'gym:restEnd';

// recent is ordered newest-first; split it back into whole sessions so the
// progression formula can compare the last one against the one before it
function sessionsOf(recent: HistSet[] | undefined): HistSet[][] {
  const by = new Map<number, HistSet[]>();
  for (const s of recent ?? []) {
    if (!by.has(s.workout_id)) by.set(s.workout_id, []);
    by.get(s.workout_id)!.push(s);
  }
  return [...by.values()];
}

interface RowState { weight: number; reps: number; secs: number; mins: number; dist: number; inches: number; logged: boolean; auto: boolean; }
type Rows = Record<string, RowState[]>; // key: exercise_id

const RUN_TEMPLATE: Template = {
  id: 0, name: 'Cardio', notes: '',
  exercises: [
    { id: -1, template_id: 0, exercise_id: 'Custom_Treadmill_Run', position: 0, target_sets: 1, equipment: 'machine' as string | null, rep_low: null, rep_high: null, rest_seconds: 0, log_mode: 'time_distance', superset_group: null, notes: 'Log duration and distance.', exercise_name: 'Treadmill Run', images: ['oed/treadmill-running.gif'], is_cardio: 1, primary_muscles: ['quadriceps'], secondary_muscles: ['hamstrings', 'calves'], instructions: [] },
    { id: -2, template_id: 0, exercise_id: 'Custom_Rowing_Machine', position: 1, target_sets: 1, equipment: 'machine' as string | null, rep_low: null, rep_high: null, rest_seconds: 0, log_mode: 'time_distance', superset_group: null, notes: 'Or row instead.', exercise_name: 'Rowing Machine', images: ['oed/rowing-machine.gif'], is_cardio: 1, primary_muscles: ['middle back'], secondary_muscles: ['biceps', 'forearms'], instructions: [] },
  ],
};

// A tape reading: typeable (a first-ever 10.5 in is not 84 taps from zero) with
// ±⅛ in steppers for the usual case of nudging last time's prefill. The text is
// local so "14." survives a render; it re-syncs only when the number is moved
// from outside (a stepper tap, the history prefill).
function MeasureField({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  const [txt, setTxt] = useState(String(value || ''));
  useEffect(() => { if (Number(txt) !== value) setTxt(value ? String(value) : ''); }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  const step = (d: number) => onChange(Math.max(0, Math.round((value + d) * 1000) / 1000));
  return (
    <div className="stepper">
      <button onClick={() => step(-0.125)}>−</button>
      <span className="val">
        <input className="measin" type="number" inputMode="decimal" step="0.125" min="0" placeholder="0" value={txt}
          onChange={(e) => { setTxt(e.target.value); const v = Number(e.target.value); if (Number.isFinite(v)) onChange(Math.max(0, v)); }} />
        <span className="unit">in</span>
      </span>
      <button onClick={() => step(0.125)}>+</button>
    </div>
  );
}

export default function Player({ workoutId, templateId }: { workoutId?: string; templateId?: string }) {
  const [template, setTemplate] = useState<Template | null>(null);
  const [rows, setRows] = useState<Rows>({});
  const [idx, setIdx] = useState(0);
  const [frame, setFrame] = useState(0);
  const [showInstr, setShowInstr] = useState(false);
  // ONE RIR per exercise — how close the set group as a whole ran to failure —
  // not one per set, and not one for the whole player (in a superset a value
  // picked for one slot must not land on its partner). A highlighted value is
  // ALWAYS saved: a tap writes it onto every set already logged, and every set
  // logged after carries it. (It used to ride only on the NEXT set logged, so
  // the natural move — tap RIR after the last set — saved nothing at all.)
  const [rirBy, setRirBy] = useState<Record<string, number | null>>({});
  // A finished exercise with no RIR yet holds the hop it would have taken
  // (a superset's jump across) until the RIR is tapped.
  const [heldNext, setHeldNext] = useState<Record<string, number>>({});
  // Supersets are a recommendation — one tap turns them off for this session.
  const [supersetsOn, setSupersetsOn] = useState(true);
  // The rest timer is an epoch deadline, not a countdown. iOS freezes JS the
  // moment the screen locks, so a decrementing interval silently falls behind;
  // a deadline is re-derived from the clock on every tick and survives any gap.
  // Persisted to localStorage so a reload — including fully offline — resumes
  // the same deadline instead of losing the rest.
  const [restEnd, setRestEnd] = useState<number>(() => {
    try { const v = Number(localStorage.getItem(REST_KEY)); return v > Date.now() ? v : 0; } catch { return 0; }
  });
  const [, tick] = useState(0);
  // PR watermark per exercise: seeded from the server's all-time best, raised
  // locally as this session beats it so three PR sets give three honest toasts
  const [prBest, setPrBest] = useState<Record<string, number>>({});
  // how many sets the workout already held when the player opened it
  const [loadedSets, setLoadedSets] = useState(0);
  const [swapOpen, setSwapOpen] = useState(false);
  // What a slot held before its FIRST swap, keyed by POSITION — so A→B→C still
  // reverts to A, with the original's note (which swapping drops) intact. Not
  // by slot id: saving a swap rewrites the template rows, and their ids with it.
  const [originals, setOriginals] = useState<Record<number, TemplateExercise>>({});
  const [swapQ, setSwapQ] = useState('');
  const [lib, setLib] = useState<Exercise[]>([]);
  const [history, setHistory] = useState<Record<string, Hist>>({});
  const [weightInc, setWeightInc] = useState(2.5);
  const [bodyWeight, setBodyWeight] = useState(DEFAULT_BODY_WEIGHT_LBS);
  const toast = useToast();
  useWakeLock();

  // load template + logged sets
  // A load that fails (a session this phone has no copy of, opened while the
  // server is unreachable) must say so — it used to sit on "Loading…" forever.
  const [loadError, setLoadError] = useState(false);
  const [loadTry, setLoadTry] = useState(0);
  useEffect(() => {
    (async () => {
     try {
      let t: Template;
      let plannedMiles = 0;
      if (templateId === 'run') {
        t = { ...RUN_TEMPLATE, exercises: RUN_TEMPLATE.exercises.map((e) => ({ ...e })) };
        try {
          const day = await api<DayInfo>(`/api/day?date=${todayStr()}`);
          if (day.run) {
            plannedMiles = day.run.miles;
            t.name = day.run.title ? `${day.run.title} — ${day.run.miles} mi` : `Wk ${day.run.week}: ${day.run.run_type} ${day.run.miles} mi`;
            t.exercises[0].notes = day.run.description;
          }
        } catch { /* offline from plan is fine */ }
      } else {
        t = await api<Template>(`/api/templates/${templateId}`);
      }
      const w = await api<Workout>(`/api/workouts/${workoutId}`);
      const s = await api<Record<string, string>>('/api/settings');
      setWeightInc(Number(s.weight_increment || 2.5));
      const bw = Number(s.body_weight_lbs || DEFAULT_BODY_WEIGHT_LBS);
      setBodyWeight(bw);
      const r: Rows = {};
      for (const ex of t.exercises) {
        const logged = (w.sets || []).filter((x) => x.exercise_id === ex.exercise_id).sort((a, b) => a.set_number - b.set_number);
        const n = Math.max(ex.target_sets, logged.length);
        // A row with nothing logged prefers a conservative untrained baseline to
        // an empty 0 — the whole point is knowing where to start without
        // looking it up. `auto` marks it as machine-filled so the history
        // prefill below may still overwrite it; any user touch clears the flag.
        const base = ex.log_mode === 'time_distance' || ex.log_mode === 'measure' ? 0 : startingWeight(ex.exercise_name, ex.equipment, bw) ?? 0;
        r[ex.exercise_id] = Array.from({ length: n }, (_, i) => {
          const l = logged.find((x) => x.set_number === i + 1);
          return {
            weight: l?.weight_lbs ?? base,
            auto: !l,
            reps: l?.reps ?? ex.rep_low ?? 8,
            secs: l?.duration_s ?? 30,
            mins: l ? Math.round((l.duration_s ?? 0) / 60) : 20,
            dist: l?.distance_m ? Math.round((l.distance_m / MILE_M) * 10) / 10 : plannedMiles,
            inches: l?.measure_in ?? 0,
            logged: !!l,
          };
        });
      }
      // a resumed session keeps the RIR already given (the newest one wins)
      const rb: Record<string, number | null> = {};
      for (const s of [...(w.sets || [])].sort((a, b) => a.set_number - b.set_number)) if (s.rir != null) rb[s.exercise_id] = s.rir;
      setTemplate(t);
      setRows(r);
      setRirBy(rb);
      setLoadedSets((w.sets || []).length);
      // jump to first exercise with unlogged sets
      const start = t.exercises.findIndex((ex) => (r[ex.exercise_id] || []).some((x) => !x.logged));
      setIdx(start === -1 ? 0 : start);
     } catch { setLoadError(true); }
    })();
  }, [workoutId, templateId, loadTry]);

  // The template renders from the offline mirror first, and App deliberately
  // never re-renders mid-workout — so a stale mirror (older payload shape, no
  // demo images yet) would pin the whole session to it. When the background
  // refresh of THIS template lands, patch in its exercise metadata and re-base
  // untouched rows; sets, swaps and anything the user set stay as they are.
  useEffect(() => {
    if (templateId === 'run') return;
    const path = `/api/templates/${templateId}`;
    const onFresh = async (e: Event) => {
      if ((e as CustomEvent).detail !== path) return;
      let fresh: Template;
      try { fresh = await api<Template>(path); } catch { return; }
      // Match slots by position, not id: a saved swap re-creates the rows (new
      // ids), and a slot whose exercise differs is one mid-swap — leave it be.
      setTemplate((prev) => prev && {
        ...prev,
        exercises: prev.exercises.map((x, i) => {
          const f = fresh.exercises[i];
          if (!f || f.exercise_id !== x.exercise_id) return x;
          return { ...x, equipment: f.equipment, images: f.images, instructions: f.instructions,
            primary_muscles: f.primary_muscles, secondary_muscles: f.secondary_muscles };
        }),
      });
      // history progression re-applies on top of this (its effect depends on `ex`)
      setRows((prev) => {
        const next = { ...prev };
        for (const f of fresh.exercises) {
          if (f.log_mode === 'time_distance' || f.log_mode === 'measure' || !next[f.exercise_id]) continue;
          const base = startingWeight(f.exercise_name, f.equipment, bodyWeight) ?? 0;
          next[f.exercise_id] = next[f.exercise_id].map((r) => (r.auto && !r.logged ? { ...r, weight: base } : r));
        }
        return next;
      });
    };
    window.addEventListener('gym:fresh', onFresh);
    return () => window.removeEventListener('gym:fresh', onFresh);
  }, [templateId, bodyWeight]);

  const ex: TemplateExercise | undefined = template?.exercises[idx];

  // fetch last-session history for prefill + progression hint
  useEffect(() => {
    if (!ex || history[ex.exercise_id]) return;
    api<Hist>(`/api/exercise-history/${ex.exercise_id}`)
      .then((h) => setHistory((prev) => ({ ...prev, [ex.exercise_id]: h })));
  }, [ex, history]);

  // the exercise's progression verdict: history + RIR in; weight, rep and hold changes out
  const prog: Progress | null = useMemo(() => {
    if (!ex || ex.log_mode === 'time_distance' || ex.log_mode === 'measure') return null;
    const h = history[ex.exercise_id];
    if (!h) return null;
    return progression({
      last: h.last_sets ?? [], prev: sessionsOf(h.recent)[1] ?? null,
      repLow: ex.rep_low, repHigh: ex.rep_high, inc: weightInc, logMode: ex.log_mode,
    });
  }, [ex, history, weightInc]);

  // Once history arrives, auto rows move from the untrained baseline to last
  // session's WORKING weight shifted by the progression verdict — every set,
  // so a feel-out first set at 95 doesn't come back as set 1 of 4, and a
  // heavier first set that got dropped doesn't either. Only `auto` rows (never
  // touched, never logged) are rewritten, so a weight the user has already set
  // is never clobbered.
  useEffect(() => {
    if (!ex || !prog) return;
    const h = history[ex.exercise_id];
    if (!h?.last_sets?.length) return;
    const work = workingSets(h.last_sets, ex.rep_low);
    setRows((prev) => {
      const cur = prev[ex.exercise_id];
      if (!cur || !cur.some((r) => r.auto && !r.logged)) return prev;
      const next = cur.map((r, i) => {
        if (r.logged || !r.auto) return r;
        const n = nextSet(work, i, prog);
        return { ...r, weight: n.weight, reps: n.reps ?? r.reps, secs: n.secs ?? r.secs };
      });
      return { ...prev, [ex.exercise_id]: next };
    });
  }, [ex, history, prog]);

  // A tape site prefills from the previous reading, set for set (left = 1,
  // right = 2) — the tape rarely moves more than a notch between sessions, so
  // the ±⅛ steppers do the rest. Untouched rows only, as above.
  useEffect(() => {
    if (!ex || ex.log_mode !== 'measure') return;
    const last = history[ex.exercise_id]?.last_sets;
    if (!last?.length) return;
    setRows((prev) => {
      const cur = prev[ex.exercise_id];
      if (!cur || !cur.some((r) => r.auto && !r.logged)) return prev;
      const next = cur.map((r, i) => {
        if (r.logged || !r.auto) return r;
        const l = last.find((s) => s.set_number === i + 1);
        return l?.measure_in != null ? { ...r, inches: l.measure_in } : r;
      });
      return { ...prev, [ex.exercise_id]: next };
    });
  }, [ex, history]);

  // demo image animation
  useEffect(() => {
    const t = setInterval(() => setFrame((f) => f + 1), 1100);
    return () => clearInterval(t);
  }, []);

  // rest countdown: re-render twice a second while a deadline is live, and
  // immediately on wake so the display never shows a stale backgrounded value
  useEffect(() => {
    if (!restEnd) return;
    const t = setInterval(() => tick((x) => x + 1), 500);
    const onVis = () => tick((x) => x + 1);
    document.addEventListener('visibilitychange', onVis);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', onVis); };
  }, [restEnd]);
  const rest = restEnd ? Math.max(0, Math.ceil((restEnd - Date.now()) / 1000)) : 0;
  const startRest = (secs: number) => {
    const end = Date.now() + secs * 1000;
    setRestEnd(end);
    try { localStorage.setItem(REST_KEY, String(end)); } catch { /* private mode */ }
  };
  const stopRest = () => {
    setRestEnd(0);
    try { localStorage.removeItem(REST_KEY); } catch { /* private mode */ }
  };
  useEffect(() => { if (restEnd && rest === 0) stopRest(); }, [restEnd, rest]);

  // the swap panel needs the library; fetched once, on first open, and served
  // from the offline mirror like every other read
  useEffect(() => {
    if (swapOpen && lib.length === 0) api<Exercise[]>('/api/exercises').then(setLib);
  }, [swapOpen, lib.length]);

  const progressionHint = useMemo(() => {
    if (!ex || !prog) return null; // prog is null for runs and tape sites
    const date = history[ex.exercise_id]?.last_sets?.[0]?.date;
    const rirTxt = prog.avgRir != null ? ` at ~${Math.round(prog.avgRir * 10) / 10} RIR` : '';
    switch (prog.kind) {
      case 'start': {
        const w = startingWeight(ex.exercise_name, ex.equipment, bodyWeight);
        if (w == null) return null;
        if (w === 0) return '💡 First time — body weight to start. Each session at 2+ RIR adds a rep; log added weight whenever you want it harder.';
        return `💡 First time — prefilled ${w} lb${ex.equipment === 'dumbbell' ? ' per dumbbell' : ''}, a conservative untrained start. Trade it for whatever leaves 2–3 reps in reserve.`;
      }
      case 'up':
        if (prog.secs) return `📈 Holds to spare last time (${date})${rirTxt} — same weight, +${prog.secs} s on every set.`;
        return `📈 ${ex.rep_high != null ? `All sets hit ${ex.rep_high}` : 'Strong session'} last time (${date})${rirTxt} — up ${weightInc} lb${prog.reps != null ? `, back to ${prog.reps} reps` : ''}.`;
      case 'reps': return ex.rep_high != null && prog.reps! > ex.rep_high
        ? `📈 Reps to spare last time (${date}${rirTxt}) — body weight has no load to add, so one more rep: ${prog.reps} on every set.`
        : `📈 Reps to spare last time (${date}${rirTxt}) — same weight, one more rep: ${prog.reps} on every set.`;
      case 'grind': return prog.avgRir == null
        ? `⏸ Top of the range last time, but no RIR logged — repeat it; the weight goes up after a session at ${BUMP_RIR}+ RIR.`
        : `✋ Top of the range last time${rirTxt} — repeat it; the weight goes up once it's ${BUMP_RIR}+ RIR.`;
      case 'hold': return ex.rep_high == null || ex.log_mode !== 'weight_reps' ? null
        : `⏸ Same weight and reps as last time (${prog.avgRir == null ? 'no RIR logged' : `~${Math.round(prog.avgRir * 10) / 10} RIR`}) — the reps go up after a session at ${BUMP_RIR}+ RIR.`;
      // "short of target" covers both triggers: reps under the floor, or every
      // set ground out at RIR 0 without reaching the ceiling
      case 'down':
        if (prog.secs) return `📉 Holds ground out at 0 RIR last time (${date}) — same weight, ${prog.secs} s on every set.`;
        return `📉 Short of the target last time (${date})${rirTxt} — stepped down ${weightInc} lb.`;
      case 'deload': return `📉 Two sessions stalled at this weight — deloaded ~10% to rebuild momentum.`;
      default: return null;
    }
  }, [ex, history, weightInc, prog, bodyWeight]);

  // the current slot's muscle credits — one side of every candidate's diff
  const curCredits = useMemo(
    () => (ex ? exerciseCredits(ex.exercise_name, ex.primary_muscles, ex.secondary_muscles ?? []) : {}),
    [ex]);

  // Equivalents for the current slot: rank the library by how many of this
  // exercise's primary muscles each candidate hits as ITS primaries (x2) or
  // secondaries (x1). A search widens past the muscle filter by name.
  const swapCandidates = useMemo(() => {
    if (!ex || !lib.length) return [];
    const prim = new Set(ex.primary_muscles);
    const inTpl = new Set(template?.exercises.map((x) => x.exercise_id));
    let r = lib.filter((e) => !inTpl.has(e.id) && !!e.is_cardio === !!ex.is_cardio);
    if (swapQ) r = r.filter((e) => e.name.toLowerCase().includes(swapQ.toLowerCase()));
    const score = (e: Exercise) =>
      e.primary_muscles.filter((m) => prim.has(m)).length * 4 +
      e.secondary_muscles.filter((m) => prim.has(m)).length +
      (e.equipment === ex.equipment ? 2 : 0) +          // same implement first
      (e.category === 'strength' ? 1 : 0);              // a plyo is a poor sub for a lift
    return r
      .map((e) => [score(e), e] as const)
      .filter(([sc]) => (swapQ ? true : sc > 0))
      .sort((x, y) => y[0] - x[0] || x[1].name.localeCompare(y[1].name))
      .slice(0, 10)
      .map(([, e]) => e);
  }, [ex, lib, swapQ, template]);

  if (loadError && !template) {
    return (
      <div className="page">
        <button className="small" onClick={() => navigate('/today')}>‹ Today</button>
        <div className="card" style={{ marginTop: 12 }}>
          <b>Can’t open this session right now</b>
          <p className="sub" style={{ margin: '6px 0 10px' }}>
            It isn’t saved on this phone and the server can’t be reached. Nothing is lost — reconnect, then try again.
          </p>
          <button className="primary" style={{ width: '100%' }} onClick={() => { setLoadError(false); setLoadTry((n) => n + 1); }}>Try again</button>
        </div>
      </div>
    );
  }
  if (!template || !ex) return <div className="page"><p className="mut">Loading…</p></div>;

  const exRows = rows[ex.exercise_id] || [];
  const rir = rirBy[ex.exercise_id] ?? null;
  const setRir = (v: number | null) => setRirBy((prev) => ({ ...prev, [ex.exercise_id]: v }));
  // this slot's superset partners (empty when it is straight sets, or the
  // session has supersets switched off)
  const partners = supersetsOn ? groupOf(template.exercises, idx).filter((i) => i !== idx) : [];
  // a user touch (stepper, log) clears `auto`, ending machine ownership of the row
  const update = (i: number, patch: Partial<RowState>) =>
    setRows((prev) => ({ ...prev, [ex.exercise_id]: prev[ex.exercise_id].map((r, j) => (j === i ? { ...r, auto: false, ...patch } : r)) }));

  // RIR means something on loaded reps and timed holds, not on a run or a tape reading
  const takesRir = ex.log_mode === 'weight_reps' || ex.log_mode === 'weight_time';
  // every set in (an edited row un-logs, reopening the exercise)
  const complete = exRows.length > 0 && exRows.every((r) => r.logged);
  const awaiting = takesRir && complete && rir == null;
  const dropHeld = () => setHeldNext((prev) => { const { [ex!.exercise_id]: _, ...rest } = prev; return rest; });

  const postSet = (i: number, r: RowState, rirVal: number | null) => {
    const body: Record<string, unknown> = { exercise_id: ex!.exercise_id, set_number: i + 1, rir: rirVal };
    if (ex!.log_mode === 'weight_reps') { body.weight_lbs = r.weight; body.reps = r.reps; }
    else if (ex!.log_mode === 'weight_time') { body.weight_lbs = r.weight; body.duration_s = r.secs; }
    else if (ex!.log_mode === 'measure') { body.measure_in = r.inches; body.rir = null; }
    else { body.duration_s = r.mins * 60; body.distance_m = r.dist ? Math.round(r.dist * MILE_M) : null; }
    // an upsert on (workout, exercise, set_number), so re-posting just amends
    return api(`/api/workouts/${workoutId}/sets`, { method: 'POST', body: JSON.stringify(body) });
  };

  // A tap saves at once onto every set already logged (upserts — the same
  // rows, amended). Mid-exercise a second tap un-picks; once every set is in,
  // it can only be changed, and it releases any hop that was held for it.
  async function tapRir(v: number) {
    if (complete && v === rir) return;
    const val = !complete && rir === v ? null : v;
    setRir(val);
    await Promise.all(exRows.map((r, i) => (r.logged ? postSet(i, r, val) : null)));
    if (!complete) return;
    toast(`${ex!.exercise_name}: ${v} RIR saved`);
    const next = heldNext[ex!.exercise_id];
    dropHeld();
    if (next != null && next !== idx) setIdx(next);
  }

  async function logSet(i: number) {
    const r = exRows[i];
    // Counts are taken AFTER this set so the row just logged no longer counts
    // as outstanding.
    const remaining = (k: number) => {
      const rs = rows[template!.exercises[k].exercise_id] || [];
      return rs.filter((r, j) => !r.logged && !(k === idx && j === i)).length;
    };
    const completes = remaining(idx) === 0;
    await postSet(i, r, rir);
    update(i, { logged: true });
    // a tape reading says how it moved against the last one for this side
    if (ex!.log_mode === 'measure') {
      const prev = history[ex!.exercise_id]?.last_sets?.find((s) => s.set_number === i + 1);
      if (prev?.measure_in != null && prev.date) {
        const d = Math.round((r.inches - prev.measure_in) * 1000) / 1000;
        toast(`${ex!.exercise_name}${ex!.target_sets === 2 ? (i === 0 ? ' L' : ' R') : ''}: ${d === 0 ? 'unchanged' : `${d > 0 ? '+' : ''}${d} in`} since ${prev.date}`);
      }
    }
    // Where next: straight sets rest here; a superset hops to its partner at
    // once and rests only when the round wraps.
    const go = afterLog(template!.exercises, idx, remaining, supersetsOn);
    // PR check: against the all-time best from PAST sessions (a first-ever
    // session stays silent — everything would be a "PR"), raised locally as
    // this session sets new marks
    if (ex!.log_mode === 'weight_reps' && r.weight > 0 && r.reps > 0) {
      const prior = prBest[ex!.exercise_id] ?? history[ex!.exercise_id]?.best?.e1rm;
      const now = prCheck(prior, r.weight, r.reps);
      if (prior != null && now != null) {
        toast(`🎉 ${ex!.exercise_name} PR — e1RM ${now} lb (was ${Math.round(prior)})`);
        setPrBest((prev) => ({ ...prev, [ex!.exercise_id]: now }));
      }
    }
    if (go.rest > 0) startRest(go.rest);
    // the exercise's last set went in without an RIR: rest starts (the clock
    // is real), but the player stays here until that RIR is tapped
    if (takesRir && completes && rir == null) {
      setHeldNext((prev) => ({ ...prev, [ex!.exercise_id]: go.next }));
      return;
    }
    dropHeld();
    if (go.next !== idx) setIdx(go.next);
  }

  // Save the current slot list as the programme. Swapping an exercise is a
  // programming decision here — sit-ups in for hanging leg raises means every
  // future session of this template should open on sit-ups. The PUT is
  // queueable, so it works offline and the mirror shows the new slot at once.
  async function persistSlots(exs: TemplateExercise[], ok: string) {
    if (templateId === 'run') return;
    try {
      await api(`/api/templates/${templateId}`, {
        method: 'PUT',
        body: JSON.stringify({
          name: template!.name, notes: template!.notes,
          exercises: exs.map((x) => ({
            exercise_id: x.exercise_id, target_sets: x.target_sets, rep_low: x.rep_low, rep_high: x.rep_high,
            rest_seconds: x.rest_seconds, log_mode: x.log_mode, notes: x.notes, superset_group: x.superset_group,
          })),
        }),
      });
      toast(ok);
    } catch {
      toast('Swapped for this session — could not save it to the programme');
    }
  }

  async function finish() {
    stopRest();
    // the server drops a session with no logged sets rather than saving it —
    // but rows only cover the slots on screen, so a set the workout already
    // held when it opened (resumed session, an exercise since swapped out)
    // counts too: never claim a discard the server won't make
    const logged = Object.values(rows).some((rs) => rs.some((r) => r.logged));
    await api(`/api/workouts/${workoutId}`, { method: 'PUT', body: JSON.stringify({ finished: true }) });
    toast(finishDiscards(logged, loadedSets) ? 'Nothing logged — session discarded' : 'Workout saved 💪');
    navigate('/today');
  }

  // Swap writes through to the PROGRAMME: the slot keeps its sets, rep range,
  // rest and superset partner, takes the new exercise, and every later session
  // of this template opens on it. The slot's exercise-specific note is dropped
  // (a tempo cue for the old lift would be wrong on the new one). Rows seed at
  // the newcomer's untrained baseline, and the usual history fetch then moves
  // any untouched row to its progression weight. Revert undoes all of it.
  function swapTo(e: Exercise) {
    const slot = template!.exercises[idx];
    setOriginals((prev) => (prev[idx] ? prev : { ...prev, [idx]: slot }));
    const exs = template!.exercises.map((x, i) => (i === idx ? {
      ...x, exercise_id: e.id, exercise_name: e.name, equipment: e.equipment,
      images: e.images, is_cardio: e.is_cardio, primary_muscles: e.primary_muscles,
      secondary_muscles: e.secondary_muscles, instructions: e.instructions, notes: '',
      log_mode: e.is_cardio ? 'time_distance' as const : x.log_mode,
    } : x));
    setTemplate((prev) => prev && ({ ...prev, exercises: exs }));
    setRows((prev) => {
      if (prev[e.id]) return prev; // swapped back to something already rowed
      const base = e.is_cardio ? 0 : startingWeight(e.name, e.equipment, bodyWeight) ?? 0;
      return {
        ...prev,
        [e.id]: Array.from({ length: slot.target_sets }, () => ({
          weight: base, auto: true, reps: slot.rep_low ?? 8, secs: 30, mins: 20, dist: 0, inches: 0, logged: false,
        })),
      };
    });
    setSwapOpen(false);
    setSwapQ('');
    persistSlots(exs, `Swapped to ${e.name} — ${template!.name} now uses it`);
  }

  // Undo the swap, in the programme too: the slot goes back to the exercise it
  // held when the session opened, note included. Sets already logged on the
  // substitute stay logged — they are real work done and remain on the
  // workout; revert only restores what the slot (and the template) shows.
  function revertSlot() {
    const orig = originals[idx];
    if (!orig) return;
    const exs = template!.exercises.map((x, i) => (i === idx ? orig : x));
    setTemplate((prev) => prev && ({ ...prev, exercises: exs }));
    setRows((prev) => {
      if (prev[orig.exercise_id]) return prev; // seeded at load — the usual case
      const base = orig.is_cardio ? 0 : startingWeight(orig.exercise_name, orig.equipment, bodyWeight) ?? 0;
      return {
        ...prev,
        [orig.exercise_id]: Array.from({ length: orig.target_sets }, () => ({
          weight: base, auto: true, reps: orig.rep_low ?? 8, secs: 30, mins: 20, dist: 0, inches: 0, logged: false,
        })),
      };
    });
    setOriginals((prev) => { const { [idx]: _, ...rest } = prev; return rest; });
    setSwapOpen(false);
    persistSlots(exs, `Back to ${orig.exercise_name} — ${template!.name} restored`);
  }

  const origOfSlot = originals[idx];
  const isSwapped = !!origOfSlot && origOfSlot.exercise_id !== ex.exercise_id;

  // what to put on the bar for the next set you'll log
  const nextRow = exRows.find((r) => !r.logged) ?? exRows[exRows.length - 1];
  const isMeasure = ex.log_mode === 'measure';
  const plates = ex.log_mode !== 'time_distance' && !isMeasure && nextRow ? plateLabel(nextRow.weight, ex.equipment) : null;
  const bodyOnly = !ex.equipment || ex.equipment === 'body only';
  // a bilateral tape site logs left then right; a one-off site is just set 1
  const setLabel = (i: number) => (isMeasure && ex.target_sets === 2 ? (i === 0 ? 'L' : i === 1 ? 'R' : String(i + 1)) : String(i + 1));

  const img = ex.images.length ? ex.images[frame % ex.images.length] : null;
  const doneCount = template.exercises.filter((e) => (rows[e.exercise_id] || []).every((r) => r.logged)).length;

  const stepper = (val: number, unit: string, onDelta: (d: number) => void, step: number, fmt?: (v: number) => string) => (
    <div className="stepper">
      <button onClick={() => onDelta(-step)}>−</button>
      <span className="val">{fmt ? fmt(val) : val}<span className="unit">{unit}</span></span>
      <button onClick={() => onDelta(step)}>+</button>
    </div>
  );

  return (
    <div className="page">
      <div className="player-head">
        <button className="small" onClick={() => navigate('/today')}>✕</button>
        <div className="grow" style={{ textAlign: 'center' }}>
          <b>{template.name}</b>
          <div className="sub">{idx + 1} of {template.exercises.length} · {doneCount} done</div>
        </div>
        <button className="small primary" onClick={finish}>Finish</button>
      </div>

      <div className="dots">
        {template.exercises.map((e, i) => (
          <span key={i}
            className={'dot' + (i === idx ? ' cur' : (rows[e.exercise_id] || []).every((r) => r.logged) && (rows[e.exercise_id] || []).length ? ' done' : '')
              + (supersetsOn && groupOf(template.exercises, i).length > 1 ? ` ss ss-${((e.superset_group ?? 1) - 1) % 4}` : '')}
            onClick={() => setIdx(i)} />
        ))}
      </div>

      <div className="row" style={{ marginBottom: 6 }}>
        <button onClick={() => setIdx(Math.max(0, idx - 1))} disabled={idx === 0}>‹</button>
        <h1 className="grow" style={{ fontSize: '1.2rem', textAlign: 'center', margin: 0 }}>{ex.exercise_name}</h1>
        <button onClick={() => setIdx(Math.min(template.exercises.length - 1, idx + 1))} disabled={idx === template.exercises.length - 1}>›</button>
      </div>

      <div className="demo">
        {img ? <img src={imgUrl(img)} alt={ex.exercise_name} /> : <div className="noimg">{ex.is_cardio ? '🏃' : isMeasure ? '📏' : '🏋️'}</div>}
      </div>

      <div>
        {ex.rep_low != null && <span className="target-pill">{ex.target_sets} × {ex.rep_low}–{ex.rep_high} reps</span>}
        {ex.rep_low == null && ex.log_mode === 'weight_time' && <span className="target-pill">{ex.target_sets} × timed holds</span>}
        {isMeasure && <span className="target-pill">📏 {ex.target_sets === 2 ? 'left, then right' : 'one reading'} · inches</span>}
        {ex.rest_seconds > 0 && <span className="target-pill">rest {ex.rest_seconds}s{partners.length ? ' after the round' : ''}</span>}
        {ex.notes && <span className="target-pill">💡 {ex.notes}</span>}
      </div>

      {(partners.length > 0 || (!supersetsOn && groupOf(template.exercises, idx).length > 1)) && (
        <div className="superset">
          <span className="grow">
            {partners.length ? (
              <>⇆ Superset {groupLabel(ex.superset_group)} with{' '}
                {partners.map((i, k) => (
                  <span key={i}>{k > 0 ? ' + ' : ''}<a onClick={() => setIdx(i)}>{template.exercises[i].exercise_name}</a></span>
                ))}
                {' '}— log a set here, it jumps across; rest when the round wraps.</>
            ) : 'Superset off for this session — straight sets.'}
          </span>
          <button className="ghost small" style={{ padding: '2px 0', whiteSpace: 'nowrap' }} onClick={() => setSupersetsOn(!supersetsOn)}>
            {supersetsOn ? 'Do straight sets' : 'Superset on'}
          </button>
        </div>
      )}

      {isSwapped && (
        <div className="row" style={{ margin: '2px 0' }}>
          <span className="sub grow">⇄ Swapped from {origOfSlot.exercise_name} — saved to {template.name}</span>
          <button className="ghost small" style={{ padding: '2px 0' }} onClick={revertSlot}>↩ Revert</button>
        </div>
      )}
      {!isMeasure && (
        <div className="row" style={{ margin: '2px 0' }}>
          {plates && <span className="sub grow">🏋️ {plates}</span>}
          <button className="ghost small" style={{ marginLeft: 'auto', padding: '2px 0' }} onClick={() => setSwapOpen(!swapOpen)}>
            {swapOpen ? 'Keep this exercise ▴' : '⇄ Swap exercise'}
          </button>
        </div>
      )}

      {swapOpen && (
        <div className="card">
          <b>Swap for an equivalent</b>
          <div className="sub">
            Saved to {template.name} — future sessions use the swap (↩ Revert undoes it). Vs {ex.exercise_name}:{' '}
            <span className="sd-new">+ new</span> · <span className="sd-up">↑ more</span> ·{' '}
            <span className="sd-same">= same</span> · <span className="sd-down">↓ less</span> ·{' '}
            <span className="sd-gone">− dropped</span>
          </div>
          <div style={{ margin: '8px 0' }}>
            <input placeholder="Search the library…" value={swapQ} onChange={(e) => setSwapQ(e.target.value)} />
          </div>
          {swapCandidates.map((e) => {
            const diff = diffTargeting(curCredits, exerciseCredits(e.name, e.primary_muscles, e.secondary_muscles));
            return (
              <div key={e.id} className="list-item row" onClick={() => swapTo(e)} style={{ cursor: 'pointer' }}>
                <div className="grow">
                  <b>{e.name}</b>{e.equipment && <span className="mut" style={{ fontSize: '0.75rem' }}> · {e.equipment}</span>}
                  <div className="swapdiff">
                    {diff.map((d) => (
                      <span key={d.muscle} className={'sd-' + d.kind}>{DIFF_SYMBOL[d.kind]} {d.muscle}</span>
                    ))}
                  </div>
                </div>
                <span className="mut">⇄</span>
              </div>
            );
          })}
          {lib.length > 0 && swapCandidates.length === 0 && <p className="mut">No matches.</p>}
          {lib.length === 0 && <p className="mut">Loading library…</p>}
        </div>
      )}

      {progressionHint && <div className="hint">{progressionHint}</div>}
      {awaiting && (
        <div className="hint">✋ All sets in — tap the RIR for this exercise to {heldNext[ex.exercise_id] != null && heldNext[ex.exercise_id] !== idx ? `move on to ${template.exercises[heldNext[ex.exercise_id]].exercise_name}` : 'finish it'}.</div>
      )}

      <div className="card">
        {exRows.map((r, i) => (
          <div className="setrow" key={i}>
            <span className="n">{setLabel(i)}</span>
            {isMeasure && (
              <div style={{ gridColumn: '2 / 4' }}>
                <MeasureField value={r.inches} onChange={(v) => update(i, { inches: v, logged: false })} />
              </div>
            )}
            {ex.log_mode === 'weight_reps' && (
              <>
                {/* 0 on body-weight work is a real prefill, not a blank — say so */}
                {r.weight === 0 && bodyOnly
                  ? stepper(r.weight, '', (d) => update(i, { weight: Math.max(0, r.weight + d), logged: false }), weightInc, () => 'BW')
                  : stepper(r.weight, 'lb', (d) => update(i, { weight: Math.max(0, r.weight + d), logged: false }), weightInc)}
                {stepper(r.reps, 'reps', (d) => update(i, { reps: Math.max(0, r.reps + d), logged: false }), 1)}
              </>
            )}
            {ex.log_mode === 'weight_time' && (
              <>
                {stepper(r.weight, 'lb', (d) => update(i, { weight: Math.max(0, r.weight + d), logged: false }), weightInc)}
                {stepper(r.secs, 'sec', (d) => update(i, { secs: Math.max(0, r.secs + d), logged: false }), 5)}
              </>
            )}
            {ex.log_mode === 'time_distance' && (
              <>
                {stepper(r.mins, 'min', (d) => update(i, { mins: Math.max(0, r.mins + d), logged: false }), 1)}
                {stepper(r.dist, 'mi', (d) => update(i, { dist: Math.max(0, Math.round((r.dist + d) * 10) / 10), logged: false }), 0.1, (v) => v.toFixed(1))}
              </>
            )}
            <button className={'logbtn' + (r.logged ? ' done' : '')} onClick={() => logSet(i)}>{r.logged ? '✓' : '＋'}</button>
          </div>
        ))}
        {!isMeasure && <div className="row" style={{ marginTop: 8 }}>
          <button className="small ghost" onClick={() => setRows((p) => ({ ...p, [ex.exercise_id]: [...p[ex.exercise_id], { ...p[ex.exercise_id][p[ex.exercise_id].length - 1], logged: false }] }))}>+ Add set</button>
          {takesRir && (
            <div className={'rir-row grow' + (awaiting ? ' need' : '')} style={{ justifyContent: 'flex-end', marginTop: 0 }}>
              <span className="lbl">{awaiting ? 'RIR?' : 'RIR'}</span>
              {[0, 1, 2, 3].map((v) => (
                <button key={v} className={'rir' + (rir === v ? ' on' : '')} onClick={() => tapRir(v)}>{v}</button>
              ))}
            </div>
          )}
        </div>}
      </div>

      {ex.instructions.length > 0 && (
        <div className="card">
          <button className="ghost" style={{ padding: 0 }} onClick={() => setShowInstr(!showInstr)}>
            {showInstr ? 'Hide' : 'Show'} how to do this ▾
          </button>
          {showInstr && (
            <ol style={{ paddingLeft: 18, marginTop: 8, color: 'var(--ink-2)', fontSize: '0.9rem', lineHeight: 1.5 }}>
              {ex.instructions.map((s: string, i: number) => <li key={i}>{s}</li>)}
            </ol>
          )}
        </div>
      )}

      {(() => {
        // the last few sessions of this exercise, newest first, one line each
        const h = history[ex.exercise_id];
        const lines = historyLines(h?.recent?.length ? h.recent : h?.last_sets ?? [],
          { lr: isMeasure && ex.target_sets === 2, rir: takesRir });
        if (!lines.length) return null;
        return (
          <div className="sub history">
            <div className="history-h">{lines.length === 1 ? 'Last time' : `Last ${lines.length} sessions`}</div>
            {lines.map((l, k) => (
              <div key={k} className="history-row"><span className="mut">{l.date}</span> {l.text}</div>
            ))}
          </div>
        );
      })()}

      {rest > 0 && (
        <div className="resttimer">
          ⏱ {Math.floor(rest / 60)}:{String(rest % 60).padStart(2, '0')}
          <button onClick={stopRest}>Skip</button>
        </div>
      )}
    </div>
  );
}
