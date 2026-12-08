import { useEffect, useMemo, useRef, useState } from 'react';
import { api, todayStr } from '../api';
import type { DayInfo, Settings, Template, Workout } from '../api';
import { navigate, useToast } from '../App';
import { resolveTargets } from '../energyClient';
import { hashPage, readHashView, viewSegment } from '../hashView';
import { RUN_ICONS, exSummary, performed, planTarget, sessionSummary, setText } from '../workoutReview';
import type { ReviewSet } from '../workoutReview';


function monthStr(y: number, m: number) { return `${y}-${String(m).padStart(2, '0')}`; }

// One logged set — just the load. RIR belongs to the whole set group, so it is
// stated once, in the exercise's summary line under the pills.
function SetPill({ s }: { s: ReviewSet }) {
  return <span className="setpill">{setText(s)}</span>;
}

// A logged session, exercise by exercise, with every set's weight on show —
// what the day's card shows in place of the plan once the work is done.
function Performed({ w, plan }: { w: Workout; plan: Template | null }) {
  const sets = (w.sets ?? []) as ReviewSet[];
  const { groups, missed } = useMemo(() => performed(sets, plan?.exercises ?? null), [sets, plan]);
  if (!sets.length) return <p className="sub perf">No sets logged.</p>;
  return (
    <div className="perf">
      <div className="sub">{sessionSummary(sets, groups.length, !!w.finished_at)}</div>
      {groups.map((g) => (
        <div key={g.id} className="perfrow">
          <div className="row" onClick={() => navigate(`/library/${encodeURIComponent(g.id)}`)}>
            <span className="grow">
              <b>{g.name}</b>
              {plan && !g.plan && <span className="tag">{missed.length ? '⇄ swapped in' : '+ added'}</span>}
            </span>
            {g.plan && <span className="mut plantag">plan {planTarget(g.plan)}</span>}
          </div>
          <div className="setpills">
            {g.sets.map((s) => <SetPill key={`${s.exercise_id}-${s.set_number}`} s={s} />)}
          </div>
          {exSummary(g.sets) && <div className="sub">{exSummary(g.sets)}</div>}
        </div>
      ))}
      {missed.length > 0 && (
        <div className="sub perfmiss">
          Planned, not logged: {missed.map((e) => `${e.exercise_name} (${planTarget(e)})`).join(' · ')}
        </div>
      )}
    </div>
  );
}

export default function Calendar({ date }: { date?: string }) {
  const initial = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : todayStr();
  const [ym, setYm] = useState<[number, number]>(() => {
    const v = readHashView(location.hash);
    return v ? [v.y, v.m] : [Number(initial.slice(0, 4)), Number(initial.slice(5, 7))];
  });
  const [days, setDays] = useState<DayInfo[]>([]);
  // '' means "no day selected" — what you get after stepping to another month.
  const [sel, setSel] = useState<string>(() => readHashView(location.hash)?.sel ?? initial);
  const [templates, setTemplates] = useState<Record<number, Template>>({});
  // Full sets for every workout on the selected day, so a day that has already
  // been trained can show what was performed instead of the plan.
  const [logged, setLogged] = useState<Record<number, Workout>>({});
  const [collapsed, setCollapsed] = useState<Record<number, boolean>>({});
  const [settings, setSettings] = useState<Settings>({});
  const today = todayStr();
  const toast = useToast();
  const [y, m] = ym;

  // Mirror the view into the URL so a remount restores it.
  useEffect(() => {
    history.replaceState(null, '', `#/calendar/${viewSegment(y, m, sel)}`);
  }, [y, m, sel]);

  // Real navigations still move the view. Because replaceState above fires no
  // hashchange, App's route can be a step behind ours — so tapping the Calendar
  // tab may not change its key and may not remount us. Handle it here instead:
  // a bare #/calendar means "take me back to today".
  useEffect(() => {
    const onHash = () => {
      const v = readHashView(location.hash);
      if (v) { setYm([v.y, v.m]); setSel(v.sel); }
      else if (hashPage(location.hash) === 'calendar') {
        const t = todayStr();
        setYm([Number(t.slice(0, 4)), Number(t.slice(5, 7))]);
        setSel(t);
      }
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const loadMonth = () =>
    api<{ days: DayInfo[] }>(`/api/calendar?month=${monthStr(y, m)}`).then((d) => setDays(d.days));
  useEffect(() => { loadMonth(); }, [y, m]);
  useEffect(() => { api<Settings>('/api/settings').then(setSettings); }, []);

  const selDay = days.find((d) => d.date === sel) || null;
  const dayWorkouts = selDay?.workouts ?? [];
  // Refetch when a session gains sets or finishes, not merely on re-render.
  const wkey = dayWorkouts.map((w) => `${w.id}:${w.set_count}:${w.finished_at ? 1 : 0}`).join(',');

  useEffect(() => {
    if (!dayWorkouts.length) { setLogged({}); return; }
    let live = true;
    Promise.all(dayWorkouts.map((w) =>
      api<Workout>(`/api/workouts/${w.id}`).catch(() => null)))
      .then((ws) => {
        if (!live) return;
        setLogged(Object.fromEntries(ws.filter((w): w is Workout => !!w).map((w) => [w.id, w])));
      });
    return () => { live = false; };
  }, [sel, wkey]);

  // The scheduled session's plan, plus the plan of anything actually logged (a
  // session can be logged off-schedule), so performed sets have something to be
  // read against. Templates don't change under us, so the cache just grows.
  const asked = useRef<Set<number>>(new Set());
  useEffect(() => {
    const ids = new Set<number>();
    if (selDay?.lift) ids.add(selDay.lift.template_id);
    for (const w of dayWorkouts) if (w.template_id) ids.add(w.template_id);
    for (const id of ids) {
      if (asked.current.has(id)) continue;
      asked.current.add(id);
      api<Template>(`/api/templates/${id}`)
        .then((t) => setTemplates((p) => ({ ...p, [id]: t })))
        .catch(() => { asked.current.delete(id); }); // offline miss — retry on the next visit
    }
  }, [sel, selDay?.lift?.template_id, wkey]);

  // End an in-progress session from its day card, then refresh the month so
  // the ⏸ becomes ✅ and the done-dot appears without a remount.
  async function endWorkout(id: number) {
    await api(`/api/workouts/${id}`, { method: 'PUT', body: JSON.stringify({ finished: true }) });
    toast('Session ended ✓');
    loadMonth();
  }

  async function startLift() {
    if (!selDay?.lift) return;
    const w = await api<Workout>('/api/workouts', {
      method: 'POST', body: JSON.stringify({ date: today, template_id: selDay.lift.template_id }),
    });
    navigate(`/player/${w.id}/${selDay.lift.template_id}`);
  }
  async function startRun() {
    const w = await api<Workout>('/api/workouts', {
      method: 'POST', body: JSON.stringify({ date: today, template_id: null }),
    });
    navigate(`/player/${w.id}/run`);
  }

  const prev = () => { setYm(m === 1 ? [y - 1, 12] : [y, m - 1]); };
  const next = () => { setYm(m === 12 ? [y + 1, 1] : [y, m + 1]); };

  // swipe left on the grid -> next month; swipe right -> previous
  const touch = useRef<{ x: number; y: number; t: number } | null>(null);
  const onTouchStart = (e: React.TouchEvent) => {
    const t = e.touches[0];
    touch.current = { x: t.clientX, y: t.clientY, t: Date.now() };
  };
  const onTouchEnd = (e: React.TouchEvent) => {
    const s = touch.current;
    touch.current = null;
    if (!s || Date.now() - s.t > 600) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - s.x, dy = t.clientY - s.y;
    if (Math.abs(dx) > 50 && Math.abs(dy) < 60) (dx < 0 ? next : prev)();
  };
  const firstDow = new Date(y, m - 1, 1).getDay();
  const monthName = new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });

  // The scheduled session's own workouts are reviewed inside the lift card.
  const liftWorkouts = dayWorkouts.filter((w) =>
    !!selDay?.lift && w.template_id === selDay.lift.template_id);
  // A session with no sets is a start that went nowhere — still show the plan.
  const liftTrained = liftWorkouts.filter((w) => w.set_count > 0);
  const liftOpen = liftWorkouts.find((w) => !w.finished_at);
  // Whatever the lift card doesn't account for — runs, off-schedule sessions,
  // an abandoned empty duplicate — keeps the Logged list, so nothing vanishes.
  const otherWorkouts = dayWorkouts.filter((w) =>
    !liftTrained.includes(w) && w.id !== liftOpen?.id);
  const liftPlan = selDay?.lift ? templates[selDay.lift.template_id] ?? null : null;

  return (
    <div className="page">
      <h1>Calendar</h1>
      <div className="row" style={{ margin: '8px 0' }}>
        <button className="small" onClick={prev}>‹</button>
        <b className="grow" style={{ textAlign: 'center' }}>{monthName}</b>
        <button className="small" onClick={next}>›</button>
      </div>

      <div className="calgrid" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
        {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, i) => <div key={i} className="calhead">{d}</div>)}
        {Array.from({ length: firstDow }, (_, i) => <div key={'b' + i} />)}
        {days.map((d) => {
          const done = d.workouts.some((w) => w.finished_at);
          return (
            <div key={d.date}
              className={'calcell' + (d.date === sel ? ' sel' : '') + (d.date === today ? ' today' : '')}
              onClick={() => setSel(d.date)}>
              <span className="dnum">{Number(d.date.slice(8))}</span>
              <span className="cico">
                {d.lift && '🏋️'}
                {d.run && (RUN_ICONS[d.run.run_type] || '🏃')}
              </span>
              {d.run && <span className="cmiles">{d.run.miles}</span>}
              {done && <span className="cdone">●</span>}
            </div>
          );
        })}
      </div>

      {selDay && (
        <div className="card">
          <b>{new Date(selDay.date + 'T00:00:00').toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</b>
          {selDay.run && (
            <p className="sub" style={{ marginTop: 2 }}>
              {selDay.run.maintenance
                ? `Maintenance · week ${selDay.run.cycle_week}/${selDay.run.cycle_weeks}`
                : `Training week ${selDay.run.week}/${selDay.run.total_weeks}`} · {selDay.run.week_miles} mi planned this week
            </p>
          )}

          {selDay.run && (
            <div className="list-item">
              <div className="row">
                <span style={{ fontSize: '1.4rem' }}>{RUN_ICONS[selDay.run.run_type] || '🏃'}</span>
                <div className="grow">
                  <b style={{ textTransform: selDay.run.title ? 'none' : 'capitalize' }}>{selDay.run.title || `${selDay.run.run_type} run`} — {selDay.run.miles} mi</b>
                  <div className="sub">{selDay.run.description}</div>
                </div>
                {selDay.date === today && <button className="small primary" onClick={startRun}>Log</button>}
              </div>
            </div>
          )}

          {selDay.lift && (
            <div className="list-item">
              <div className="row">
                <span style={{ fontSize: '1.4rem' }}>🏋️</span>
                <div className="grow"><b>{selDay.lift.name}</b>{selDay.note && <div className="sub">{selDay.note}</div>}</div>
                {liftOpen && <button className="small" onClick={() => endWorkout(liftOpen.id)}>End</button>}
                {liftOpen
                  ? <button className="small primary" onClick={() => navigate(`/player/${liftOpen.id}/${selDay.lift!.template_id}`)}>Resume</button>
                  : selDay.date === today && <button className="small primary" onClick={startLift}>Start</button>}
              </div>

              {liftTrained.length > 0
                // Already trained: what was performed replaces the plan.
                ? liftTrained.map((w) => (logged[w.id]
                  ? <Performed key={w.id} w={logged[w.id]} plan={liftPlan} />
                  : <p key={w.id} className="sub" style={{ marginTop: 8 }}>{w.set_count} sets logged — loading…</p>
                ))
                : liftPlan && (
                  <div style={{ marginTop: 8 }}>
                    {liftPlan.exercises.map((e) => (
                      <div key={e.id} className="planrow" onClick={() => navigate(`/library/${encodeURIComponent(e.exercise_id)}`)}>
                        <span className="grow">{e.exercise_name}</span>
                        <span className="mut">{planTarget(e)}</span>
                      </div>
                    ))}
                  </div>
                )}
            </div>
          )}

          {!selDay.lift && !selDay.run && dayWorkouts.length === 0 && (
            <p className="mut" style={{ marginTop: 6 }}>😴 Rest day. {selDay.note}</p>
          )}

          {(() => {
            // A past day is costed at the weight that actually applied then; a
            // future day falls through to today's, so it reads as a projection.
            const t = resolveTargets(selDay.targets, settings);
            if (!t?.computed) return null;
            const future = selDay.date > today;
            return (
              <div className="list-item">
                <div className="row">
                  <span style={{ fontSize: '1.4rem' }}>🍽️</span>
                  <div className="grow">
                    <b>{t.calorie_target} kcal</b>
                    <span className="mut" style={{ fontSize: '0.8rem' }}>
                      {' '}{future ? 'projected at' : 'at'} {t.weight_lbs} lb{t.local ? ' (on-device)' : ''}
                    </span>
                    <div className="sub">
                      {t.protein_target} g protein · {t.carb_target} g carbs · {t.fat_target} g fat
                    </div>
                    <div className="sub">
                      {t.bmr} BMR + {t.neat} NEAT
                      {t.run_kcal ? ` + ${t.run_kcal} run` : ''}
                      {t.lift_kcal ? ` + ${t.lift_kcal} lift` : ''}
                      {' = '}{t.tdee} burned, {(t.adjustment ?? 0) >= 0 ? '+' : ''}{t.adjustment} for
                      {' '}{t.goal_rate_lbs_per_week} lb/wk
                    </div>
                  </div>
                </div>
              </div>
            );
          })()}

          {otherWorkouts.length > 0 && (
            <div className="list-item">
              <b className="sub">{liftTrained.length || liftOpen ? 'Also logged' : 'Logged'}</b>
              {otherWorkouts.map((w) => {
                const open = !collapsed[w.id];
                return (
                  <div key={w.id}>
                    <div className="row" style={{ padding: '6px 0', cursor: 'pointer' }}
                      onClick={() => setCollapsed((p) => ({ ...p, [w.id]: !p[w.id] }))}>
                      <span>{w.finished_at ? '✅' : '⏸'}</span>
                      <div className="grow">
                        <b>{w.template_name || 'Run / activity'}</b>
                        <span className="mut"> · {w.set_count} sets</span>
                      </div>
                      {!w.finished_at && (
                        <button className="small" onClick={(e) => { e.stopPropagation(); endWorkout(w.id); }}>End</button>
                      )}
                      <span className="mut">{open ? '▴' : '▾'}</span>
                    </div>
                    {open && (logged[w.id]
                      ? <Performed w={logged[w.id]} plan={w.template_id ? templates[w.template_id] ?? null : null} />
                      : <p className="sub" style={{ paddingLeft: 26 }}>Loading…</p>)}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
