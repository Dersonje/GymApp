import { useCallback, useEffect, useState } from 'react';
import { api, todayStr } from '../api';
import { localDate } from '../dates';
import { groupLabel, groupOf } from '../supersets';
import { RUN_ICONS, planTarget } from '../workoutReview';
import type { DayInfo, ScheduleDay, Settings, Template, Workout } from '../api';
import { navigate, useToast } from '../App';
import { resolveTargets, setPendingWeight } from '../energyClient';
import { estimateBasis, estimateLabel, estimateSession } from '../sessionTime.ts';
import type { PastSession } from '../sessionTime.ts';

const DAY_ICONS: Record<string, string> = { lift: '🏋️', run: '🏃', rest: '😴' };
const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

// The five lifts in the order to rotate through them, runs aside. Upper and
// lower alternate; Gap Day (chest, row, Nordics, calves, triceps, abs) sits
// between the two B days, which overlap it least — and after Lower B's
// deadlifts rather than before them, so Nordic soreness never meets a heavy pull.
const SUGGESTED_ORDER = ['Lower A', 'Upper A', 'Lower B', 'Gap Day', 'Upper B'];
const ABBREV: Record<string, string> = { 'Lower A': 'Low A', 'Upper A': 'Up A', 'Lower B': 'Low B', 'Gap Day': 'Gap', 'Upper B': 'Up B' };

// The most recent session (any state) that is one of the five lifts — what
// the next tile in the rotation is counted from. Newest first from the API.
const lastLiftOf = (ws: Workout[]) => ws.find((w) => w.template_name && SUGGESTED_ORDER.includes(w.template_name))?.template_name ?? null;

export default function Today() {
  const [day, setDay] = useState<DayInfo | null>(null);
  const [template, setTemplate] = useState<Template | null>(null);
  const [schedule, setSchedule] = useState<ScheduleDay[]>([]);
  const [settings, setSettings] = useState<Settings>({});
  const [totals, setTotals] = useState({ calories: 0, protein_g: 0, carbs_g: 0, fat_g: 0 });
  const [recent, setRecent] = useState<Workout[]>([]);
  // name of the last of the five lifts trained, for the suggested-next tile
  const [lastLift, setLastLift] = useState<string | null>(null);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [bw, setBw] = useState('');
  const [showPlan, setShowPlan] = useState(true);
  // null = untouched, so the picker can default open on days with no lift
  // scheduled without overriding the user once they've collapsed it.
  const [pickOpen, setPickOpen] = useState<boolean | null>(null);
  // when the tape last came out, for the Measurements card
  const [lastTape, setLastTape] = useState<string | null>(null);
  // each template's recent finished runs, for the time estimates
  const [times, setTimes] = useState<Record<string, PastSession[]>>({});
  const toast = useToast();
  const today = todayStr();
  const dow = new Date().getDay();

  // Calorie/protein targets are derived from body weight, so anything that
  // changes the weight has to pull a fresh /api/day.
  const loadDay = useCallback(() => {
    api<DayInfo>(`/api/day?date=${today}`).then(setDay);
  }, [today]);

  // Without this the estimate is simply the plan's — fine offline.
  const loadTimes = useCallback(() => {
    api<Record<string, PastSession[]>>('/api/trends/session-times').then(setTimes).catch(() => { /* plan only */ });
  }, []);

  useEffect(() => {
    loadDay();
    loadTimes();
    api<ScheduleDay[]>('/api/schedule').then(setSchedule);
    api<Settings>('/api/settings').then(setSettings);
    api<Template[]>('/api/templates').then(setTemplates);
    api<{ totals: typeof totals }>(`/api/food-log?date=${today}`).then((d) => setTotals(d.totals));
    api<Workout[]>('/api/workouts?limit=30').then((w) => { setRecent(w.slice(0, 5)); setLastLift(lastLiftOf(w)); });
    api<{ points: { date: string }[] }[]>('/api/trends/measurements')
      .then((sites) => setLastTape(sites.flatMap((s) => s.points.map((p) => p.date)).sort().pop() ?? null))
      .catch(() => { /* offline is fine */ });
  }, [today, loadDay, loadTimes]);

  useEffect(() => {
    if (day?.lift) api<Template>(`/api/templates/${day.lift.template_id}`).then(setTemplate);
  }, [day?.lift?.template_id]);

  // Targets come from the day's own training load, not a fixed number. If a
  // weight was logged that the server hasn't seen yet, resolveTargets recomputes
  // them locally from the same model the server uses.
  const targets = resolveTargets(day?.targets, settings);
  const calTarget = targets?.calorie_target ?? Number(settings.calorie_target || 2600);
  const protTarget = targets?.protein_target ?? Number(settings.protein_target || 175);

  // Any session can be started on any day. The workout is stamped with today's
  // date and the template it actually was, so an out-of-order session lands in
  // history, trends and the calendar exactly like a scheduled one.
  async function startSession(templateId: number) {
    const w = await api<Workout>('/api/workouts', {
      method: 'POST',
      body: JSON.stringify({ date: today, template_id: templateId }),
    });
    navigate(`/player/${w.id}/${templateId}`);
  }

  async function startRun() {
    const w = await api<Workout>('/api/workouts', {
      method: 'POST',
      body: JSON.stringify({ date: today, template_id: null }),
    });
    navigate(`/player/${w.id}/run`);
  }

  // Close out a session left "in progress" — a Finish that never happened
  // (phone died, forgot to tap it, or the old sync bug ate it). Finishing is
  // what makes its sets count in history, trends and the body map.
  async function endWorkout(id: number) {
    await api(`/api/workouts/${id}`, { method: 'PUT', body: JSON.stringify({ finished: true }) });
    toast('Session ended ✓');
    loadDay();
    loadTimes();
    api<Workout[]>('/api/workouts?limit=30').then((w) => { setRecent(w.slice(0, 5)); setLastLift(lastLiftOf(w)); });
  }

  async function saveBw() {
    const v = parseFloat(bw);
    if (!v) return;
    // Record it locally first: if the write is queued offline, this is what
    // keeps the calorie target correct until the queue drains.
    setPendingWeight(today, v);
    await api('/api/body-weight', { method: 'POST', body: JSON.stringify({ date: today, weight_lbs: v }) });
    await api('/api/settings', { method: 'PUT', body: JSON.stringify({ body_weight_lbs: v }) });
    setBw('');
    setSettings((prev) => ({ ...prev, body_weight_lbs: String(v) }));
    loadDay(); // new weight -> new BMR -> new calorie and protein targets
    toast('Body weight logged');
  }

  // What today already holds for a given session — drives Start / Resume /
  // Logged. /api/day is the source rather than the recent list, which is capped
  // at five and would miss a session logged earlier today.
  function statusFor(templateId: number): 'done' | 'open' | null {
    const ws = (day?.workouts ?? []).filter((w) => w.template_id === templateId);
    if (!ws.length) return null;
    return ws.some((w) => w.finished_at) ? 'done' : 'open';
  }

  // "~75 min": the plan's sets and rests at first, the session's own average
  // time once it has been run ten times (see sessionTime.ts).
  const timeFor = (t: Template) => {
    if (!t.exercises.length) return null;
    const e = estimateSession(t.exercises, times[t.id] ?? []);
    return <span className="mut" style={{ fontWeight: 400 }} title={estimateBasis(e)}> · {estimateLabel(e.seconds)}</span>;
  };

  const liftDone = day?.lift ? statusFor(day.lift.template_id) === 'done' : false;
  // The tape session is a template whose every slot is a measurement site. It
  // gets its own card rather than a place in the "train out of order" list —
  // it isn't training, and it's done whenever, not instead of a lift.
  const tapeTpl = templates.find((t) => t.exercises.length > 0 && t.exercises.every((e) => e.log_mode === 'measure'));
  const others = templates.filter((t) => t.id !== day?.lift?.template_id && t.id !== tapeTpl?.id);
  const pickerOpen = pickOpen ?? (day ? !day.lift : false);
  // Only the lifts that exist as templates; next = the one after the last one
  // trained (wrapping), or the first when none of them has been trained yet.
  const suggested = SUGGESTED_ORDER.flatMap((name) => {
    const t = templates.find((x) => x.name === name);
    return t ? [{ name, t }] : [];
  });
  const lastIdx = suggested.findIndex((x) => x.name === lastLift);
  const nextLift = suggested.length ? suggested[(lastIdx + 1) % suggested.length].name : null;

  return (
    <div className="page">
      <p className="sub">{new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</p>
      <h1>Today</h1>
      {day?.run && (
        <p className="sub">
          {day.run.maintenance
            ? `Maintenance · week ${day.run.cycle_week} of ${day.run.cycle_weeks}`
            : `Training week ${day.run.week} of ${day.run.total_weeks}`} · {day.run.week_miles} mi this week
        </p>
      )}
      {day?.next_race && (
        <div className="racechip">
          🏁 <b>{day.next_race.title}</b> — {day.next_race.days_out === 0 ? 'TODAY!' : `${day.next_race.days_out} days`}
        </div>
      )}

      {day?.run && (
        <div className="card">
          <div className="row">
            <span style={{ fontSize: '1.8rem' }}>{RUN_ICONS[day.run.run_type] || '🏃'}</span>
            <div className="grow">
              <b style={{ textTransform: day.run.title ? 'none' : 'capitalize' }}>{day.run.title || `${day.run.run_type} run`} — {day.run.miles} mi</b>
              <div className="sub">{day.run.description}</div>
            </div>
          </div>
          <div className="spacer" />
          <button className="primary" style={{ width: '100%' }} onClick={startRun}>Log run</button>
        </div>
      )}

      {day?.lift && (
        <div className="card">
          <div className="row">
            <span style={{ fontSize: '1.8rem' }}>🏋️</span>
            <div className="grow">
              <b>{day.lift.name}</b>{template && template.id === day.lift.template_id && timeFor(template)}
              <div className="sub">{day.note || 'Lifting day'}</div>
            </div>
          </div>
          {template && showPlan && (
            <div style={{ margin: '10px 0 2px' }}>
              {template.exercises.map((e, i) => (
                <div key={e.id} className="planrow" onClick={() => navigate(`/library/${encodeURIComponent(e.exercise_id)}`)}>
                  <span className="grow">{e.exercise_name}{groupOf(template.exercises, i).length > 1 && <span className="mut"> ⇆ {groupLabel(e.superset_group)}</span>}</span>
                  <span className="mut">{planTarget(e)}</span>
                </div>
              ))}
            </div>
          )}
          {template && (
            <button className="ghost small" style={{ padding: '4px 0' }} onClick={() => setShowPlan(!showPlan)}>
              {showPlan ? 'Hide exercises ▴' : `Show ${template.exercises.length} exercises ▾`}
            </button>
          )}
          <div className="spacer" />
          <button className="primary" style={{ width: '100%' }} onClick={() => startSession(day.lift!.template_id)}>
            {liftDone ? 'Session logged ✓ — open again' : 'Start workout'}
          </button>
        </div>
      )}

      {day && !day.lift && !day.run && (
        <div className="card row">
          <span style={{ fontSize: '1.8rem' }}>😴</span>
          <div className="grow">
            <b>Rest day</b>
            <div className="sub">{day.note || 'Recovery is where the growth happens.'}</div>
          </div>
          <button className="small" onClick={startRun}>Log activity</button>
        </div>
      )}

      {suggested.length > 0 && (
        <div className="card">
          <b>Suggested order</b>
          <div className="weekstrip" style={{ gridTemplateColumns: `repeat(${suggested.length}, 1fr)`, marginTop: 8 }}>
            {suggested.map(({ name, t }, i) => (
              <div key={name} className={'daycell tap ordertile' + (name === nextLift ? ' next' : '')}
                title={name === nextLift ? `${name} — up next` : name}
                onClick={() => startSession(t.id)}>
                <span className="d">{i + 1}</span>
                {ABBREV[name] ?? name}
              </div>
            ))}
          </div>
        </div>
      )}

      {others.length > 0 && (
        <div className="card">
          <div className="row" style={{ cursor: 'pointer' }} onClick={() => setPickOpen(!pickerOpen)}>
            <span style={{ fontSize: '1.8rem' }}>🔀</span>
            <div className="grow">
              <b>{day?.lift ? 'Train a different session' : 'Train out of order'}</b>
              <div className="sub">
                {day?.lift
                  ? 'Swap in another session — it logs against today either way.'
                  : 'No lift on the plan today. Any session you pick is tracked the same as a scheduled one.'}
              </div>
            </div>
            <span className="mut">{pickerOpen ? '▴' : '▾'}</span>
          </div>
          {pickerOpen && others.map((t) => {
            const st = statusFor(t.id);
            return (
              <div key={t.id} className="list-item row">
                <div className="grow">
                  <b>{t.name}</b>
                  <div className="sub">
                    {t.exercises.length} exercises · {t.exercises.reduce((a, e) => a + e.target_sets, 0)} sets{timeFor(t)}
                    {st === 'done' && ' · logged today ✓'}
                  </div>
                </div>
                <button className={st === 'done' ? 'small' : 'small primary'} onClick={() => startSession(t.id)}>
                  {st === 'done' ? 'Again' : st === 'open' ? 'Resume' : 'Start'}
                </button>
              </div>
            );
          })}
        </div>
      )}

      {tapeTpl && (() => {
        const st = statusFor(tapeTpl.id);
        return (
          <div className="card row">
            <span style={{ fontSize: '1.8rem' }}>📏</span>
            <div className="grow">
              <b>Tape measurements</b>
              <div className="sub">
                {st === 'open' ? 'In progress — pick up where you left off.'
                  : st === 'done' ? 'Measured today ✓'
                  : lastTape ? `Last taken ${lastTape}. Whenever you like; every 3–4 weeks is plenty.`
                  : 'Never taken. Ten sites, a few minutes — a baseline for arms, forearms and shoulders.'}
              </div>
            </div>
            <button className={st === 'done' ? 'small' : 'small primary'} onClick={() => startSession(tapeTpl.id)}>
              {st === 'open' ? 'Resume' : st === 'done' ? 'Again' : 'Measure'}
            </button>
          </div>
        );
      })()}

      <h2>Nutrition today</h2>
      <div className="card">
        <div className="row">
          <div className="grow">
            <span className="bignum">{Math.round(totals.calories)}</span>
            <span className="mut"> / {calTarget} kcal</span>
            <div className="macro-bar"><div className={totals.calories > calTarget * 1.1 ? 'over' : ''} style={{ width: Math.min(100, (totals.calories / calTarget) * 100) + '%' }} /></div>
          </div>
        </div>
        <div className="spacer" />
        <div className="row">
          <div className="grow">
            <b>{Math.round(totals.protein_g)}</b><span className="mut"> / {protTarget} g protein</span>
            <div className="macro-bar"><div style={{ width: Math.min(100, (totals.protein_g / protTarget) * 100) + '%' }} /></div>
          </div>
          <button className="small" onClick={() => navigate('/nutrition')}>Log food</button>
        </div>
      </div>

      <h2>This week</h2>
      <div className="weekstrip">
        {schedule.map((s) => {
          const d = new Date();
          d.setDate(d.getDate() - dow + s.day_of_week);
          const dateStr = localDate(d);
          return (
          <div key={s.day_of_week} className={'daycell tap' + (s.day_of_week === dow ? ' today' : '')}
            onClick={() => navigate(`/calendar/${dateStr}`)}>
            <span className="d">{DAY_NAMES[s.day_of_week]}</span>
            <span className="k">{DAY_ICONS[s.kind]}</span>
            {s.kind === 'lift' ? (s.template_name || '').replace('Upper ', 'Up ').replace('Lower ', 'Low ') : s.kind}
          </div>
          );
        })}
      </div>
      <button className="ghost small" onClick={() => navigate('/calendar')}>Open full calendar ›</button>

      <h2>Body weight</h2>
      <div className="card row">
        <input type="number" inputMode="decimal" placeholder={`${settings.body_weight_lbs || 150} lb`} value={bw} onChange={(e) => setBw(e.target.value)} />
        <button className="primary" onClick={saveBw}>Save</button>
      </div>

      {recent.length > 0 && (
        <>
          <h2>Recent sessions</h2>
          <div className="card">
            {recent.map((w) => (
              <div key={w.id} className="list-item row">
                <div className="grow">
                  <b>{w.template_name || 'Run / activity'}</b>
                  <div className="sub">{w.date}{w.finished_at ? '' : ' — in progress'}</div>
                </div>
                {!w.finished_at && w.template_id && (
                  <button className="small" onClick={() => navigate(`/player/${w.id}/${w.template_id}`)}>Resume</button>
                )}
                {!w.finished_at && (
                  <button className="small" onClick={() => endWorkout(w.id)}>End</button>
                )}
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
