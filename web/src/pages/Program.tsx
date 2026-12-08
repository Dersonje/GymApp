import { useEffect, useMemo, useState } from 'react';
import { fmtRange, repRanges } from '../repRanges.mjs';
import { groupLabel } from '../supersets';
import { api } from '../api';
import type { Exercise, ScheduleDay, Template } from '../api';
import { navigate, useToast } from '../App';

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

interface EditRow {
  exercise_id: string; exercise_name: string; target_sets: number;
  rep_low: number | null; rep_high: number | null; rest_seconds: number;
  log_mode: string; notes: string;
  // rows sharing a number are performed as a superset (see web/src/supersets.ts)
  superset_group: number | null;
}

const GROUPS = [1, 2, 3, 4] as const;

export default function Program({ templateId }: { templateId?: string }) {
  const [templates, setTemplates] = useState<Template[]>([]);
  const [schedule, setSchedule] = useState<ScheduleDay[]>([]);
  const [exercises, setExercises] = useState<Exercise[]>([]);
  const toast = useToast();

  const load = () => {
    api<Template[]>('/api/templates').then(setTemplates);
    api<ScheduleDay[]>('/api/schedule').then(setSchedule);
  };
  useEffect(load, []);
  useEffect(() => { api<Exercise[]>('/api/exercises').then(setExercises); }, []);

  // ---------- template editor ----------
  const editing = templateId ? templates.find((t) => t.id === Number(templateId)) : null;
  const [name, setName] = useState('');
  const [notes, setNotes] = useState('');
  const [rows, setRows] = useState<EditRow[]>([]);
  const [search, setSearch] = useState('');

  useEffect(() => {
    if (editing) {
      setName(editing.name);
      setNotes(editing.notes);
      setRows(editing.exercises.map((e) => ({
        exercise_id: e.exercise_id, exercise_name: e.exercise_name, target_sets: e.target_sets,
        rep_low: e.rep_low, rep_high: e.rep_high, rest_seconds: e.rest_seconds, log_mode: e.log_mode, notes: e.notes,
        superset_group: e.superset_group ?? null,
      })));
    }
  }, [editing?.id, templates.length]);

  const searchResults = useMemo(() => {
    if (!search) return [];
    return exercises.filter((e) => e.name.toLowerCase().includes(search.toLowerCase())).slice(0, 8);
  }, [search, exercises]);

  async function saveTemplate() {
    await api(`/api/templates/${editing!.id}`, {
      method: 'PUT',
      body: JSON.stringify({ name, notes, exercises: rows }),
    });
    toast('Template saved');
    load();
    navigate('/program');
  }

  const move = (i: number, d: number) => {
    const j = i + d;
    if (j < 0 || j >= rows.length) return;
    const next = [...rows];
    [next[i], next[j]] = [next[j], next[i]];
    setRows(next);
  };

  if (editing) {
    return (
      <div className="page">
        <button className="small" onClick={() => navigate('/program')}>‹ Program</button>
        <h1 style={{ fontSize: '1.25rem' }}>Edit session</h1>
        <label className="field"><span>Name</span><input value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label className="field"><span>Notes</span><input value={notes} onChange={(e) => setNotes(e.target.value)} /></label>

        {rows.map((r, i) => (
          <div className="card" key={i}>
            <div className="row">
              <b className="grow">{i + 1}. {r.exercise_name}</b>
              <button className="small" onClick={() => move(i, -1)} disabled={i === 0}>↑</button>
              <button className="small" onClick={() => move(i, 1)} disabled={i === rows.length - 1}>↓</button>
              <button className="small danger" onClick={() => setRows(rows.filter((_, j) => j !== i))}>✕</button>
            </div>
            <div className="row" style={{ marginTop: 8 }}>
              <label className="field grow"><span>Sets</span>
                <input type="number" inputMode="numeric" value={r.target_sets} onChange={(e) => setRows(rows.map((x, j) => j === i ? { ...x, target_sets: Number(e.target.value) } : x))} /></label>
              <label className="field grow"><span>Reps low</span>
                <input type="number" inputMode="numeric" value={r.rep_low ?? ''} onChange={(e) => setRows(rows.map((x, j) => j === i ? { ...x, rep_low: e.target.value ? Number(e.target.value) : null } : x))} /></label>
              <label className="field grow"><span>Reps high</span>
                <input type="number" inputMode="numeric" value={r.rep_high ?? ''} onChange={(e) => setRows(rows.map((x, j) => j === i ? { ...x, rep_high: e.target.value ? Number(e.target.value) : null } : x))} /></label>
              <label className="field grow"><span>Rest s</span>
                <input type="number" inputMode="numeric" value={r.rest_seconds} onChange={(e) => setRows(rows.map((x, j) => j === i ? { ...x, rest_seconds: Number(e.target.value) } : x))} /></label>
              <label className="field grow"><span>Superset</span>
                <select value={r.superset_group ?? ''} onChange={(e) => setRows(rows.map((x, j) => j === i ? { ...x, superset_group: e.target.value ? Number(e.target.value) : null } : x))}>
                  <option value="">—</option>
                  {GROUPS.map((g) => <option key={g} value={g}>{groupLabel(g)}</option>)}
                </select></label>
            </div>
            {(() => {
              const rr = repRanges(r.exercise_id);
              if (!rr || (!rr.hyp && !rr.str)) return null;
              return (
                <div className="sub rrhint">
                  Suggested: {[rr.hyp && `hypertrophy ${fmtRange(rr.hyp, rr.unit)}`, rr.str && `strength ${fmtRange(rr.str, rr.unit)}`].filter(Boolean).join(' · ')}
                  {rr.unit === 'seconds' && ' (seconds)'}
                </div>
              );
            })()}
            <label className="field"><span>Notes</span>
              <input value={r.notes} onChange={(e) => setRows(rows.map((x, j) => j === i ? { ...x, notes: e.target.value } : x))} /></label>
          </div>
        ))}

        <p className="sub">Superset: give two rows the same letter and the player alternates them — a set of one, straight into a set of the other, then the rest.</p>

        <div className="card">
          <b>Add exercise</b>
          <div style={{ marginTop: 8 }}>
            <input placeholder="Search library…" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          {searchResults.map((e) => (
            <div key={e.id} className="list-item row" onClick={() => {
              // a new slot starts on the exercise's suggested hypertrophy range
              // (repRanges.mjs); 8-12 where none applies or it's in seconds
              const rr = repRanges(e.id);
              const [lo, hi] = rr?.hyp && rr.unit === 'reps' ? rr.hyp : [8, 12];
              setRows([...rows, { exercise_id: e.id, exercise_name: e.name, target_sets: 3, rep_low: lo, rep_high: hi, rest_seconds: 120, log_mode: e.is_cardio ? 'time_distance' : 'weight_reps', notes: '', superset_group: null }]);
              setSearch('');
            }}>
              <div className="grow">
                <b>{e.name}</b>
                <div className="sub" style={{ textTransform: 'capitalize' }}>{e.primary_muscles.join(', ')}</div>
              </div>
              <span className="mut">＋</span>
            </div>
          ))}
        </div>

        <button className="primary" style={{ width: '100%' }} onClick={saveTemplate}>Save session</button>
      </div>
    );
  }

  // ---------- schedule + template list ----------
  async function setDay(day: number, patch: Partial<ScheduleDay>) {
    const next = schedule.map((s) => (s.day_of_week === day ? { ...s, ...patch } : s));
    setSchedule(next);
    await api('/api/schedule', { method: 'PUT', body: JSON.stringify(next) });
  }

  async function newTemplate() {
    const t = await api<Template>('/api/templates', { method: 'POST', body: JSON.stringify({ name: 'New session' }) });
    load();
    navigate(`/program/${t.id}`);
  }

  return (
    <div className="page">
      <h1>Program</h1>

      <h2>Weekly schedule</h2>
      <div className="card">
        {schedule.map((s) => (
          <div key={s.day_of_week} className="list-item row">
            <b style={{ width: 84 }}>{DAY_NAMES[s.day_of_week]}</b>
            <select className="grow" value={s.kind === 'lift' ? `lift:${s.template_id}` : s.kind}
              onChange={(e) => {
                const v = e.target.value;
                if (v.startsWith('lift:')) setDay(s.day_of_week, { kind: 'lift', template_id: Number(v.slice(5)) });
                else setDay(s.day_of_week, { kind: v as 'run' | 'rest', template_id: null });
              }}>
              {templates.map((t) => <option key={t.id} value={`lift:${t.id}`}>🏋️ {t.name}</option>)}
              <option value="run">🏃 Run</option>
              <option value="rest">😴 Rest</option>
            </select>
          </div>
        ))}
        <p className="sub" style={{ marginTop: 8 }}>Tip: keep the quality run at least a day away from leg sessions.</p>
      </div>

      <h2>Sessions</h2>
      <div className="card">
        {templates.map((t) => (
          <div key={t.id} className="list-item row">
            <div className="grow">
              <b>{t.name}</b>
              <div className="sub">{t.exercises.length} exercises · {t.exercises.reduce((a, e) => a + e.target_sets, 0)} sets</div>
            </div>
            <button className="small" onClick={() => navigate(`/program/${t.id}`)}>Edit</button>
          </div>
        ))}
        <button className="ghost" onClick={newTemplate}>+ New session</button>
      </div>

      <h2>More</h2>
      <div className="card">
        <div className="list-item row" onClick={() => navigate('/settings')} style={{ cursor: 'pointer' }}>
          <div className="grow"><b>⚙️ Settings & targets</b><div className="sub">Calorie / protein targets, export data</div></div>
          <span className="mut">›</span>
        </div>
      </div>
    </div>
  );
}
