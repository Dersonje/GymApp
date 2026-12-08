import { useEffect, useMemo, useState } from 'react';
import {
  LineChart, Line, BarChart, Bar, Cell, ComposedChart, XAxis, YAxis, CartesianGrid,
  Tooltip, Legend, ResponsiveContainer, ReferenceArea,
} from 'recharts';
import { api } from '../api';
import type { Template } from '../api';
import { chartColors, useDark } from '../theme';
import { MAX_SESSION_S, MIN_SESSION_SETS } from '../sessionTime.ts';
import MuscleMap from '../MuscleMap';
import type { MuscleVolume } from '../MuscleMap';

const GROUPS = ['Forearms', 'Biceps', 'Triceps', 'Front delt', 'Side delt', 'Rear delt', 'Quads', 'Hams/Glutes', 'Calves', 'Chest', 'Back', 'Core'];

interface ExPoint { date: string; top_weight: number; e1rm: number; total_volume: number; }
interface VolWeek { week: string; [group: string]: string | number; }
interface BwPoint { date: string; weight_lbs: number; }
interface NutriPoint { date: string; calories: number; protein_g: number; calorie_target?: number; protein_target?: number; }
interface DurPoint { id: number; date: string; template_id: number | null; template_name: string | null; minutes: number; sets: number; exercises: number; }
interface MeasureSite { exercise_id: string; name: string; sides: number; points: { date: string; left?: number; right?: number }[]; }

// A session under this many sets, or left open this long, was not a session —
// a stray tap on Start, or a Finish that happened the next morning.
// The home page's time estimate applies the same two limits (sessionTime.ts).
const DUR_MIN_SETS = MIN_SESSION_SETS;
const DUR_MAX_MIN = MAX_SESSION_S / 60;

export default function Trends() {
  const dark = useDark();
  const c = chartColors(dark);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [exId, setExId] = useState('');
  const [exData, setExData] = useState<ExPoint[]>([]);
  const [volData, setVolData] = useState<VolWeek[]>([]);
  const [group, setGroup] = useState('Forearms');
  const [bwData, setBwData] = useState<BwPoint[]>([]);
  const [nutriData, setNutriData] = useState<NutriPoint[]>([]);
  const [muscleVol, setMuscleVol] = useState<MuscleVolume | null>(null);
  const [mapDays, setMapDays] = useState(7);
  const [durData, setDurData] = useState<DurPoint[]>([]);
  const [measData, setMeasData] = useState<MeasureSite[]>([]);
  const [site, setSite] = useState('');

  useEffect(() => {
    api<Template[]>('/api/templates').then((ts) => {
      setTemplates(ts);
      const first = ts[0]?.exercises.find((e) => e.log_mode === 'weight_reps');
      if (first) setExId((prev) => prev || first.exercise_id);
    });
    api<VolWeek[]>('/api/trends/volume?weeks=16').then(setVolData);
    api<BwPoint[]>('/api/body-weight').then(setBwData);
    api<NutriPoint[]>('/api/trends/nutrition?days=60').then(setNutriData);
    api<DurPoint[]>('/api/trends/duration?weeks=16').then(setDurData);
    api<MeasureSite[]>('/api/trends/measurements').then((m) => {
      setMeasData(m);
      setSite((prev) => prev || m[0]?.exercise_id || '');
    });
  }, []);

  useEffect(() => {
    if (exId) api<ExPoint[]>(`/api/trends/exercise/${exId}`).then(setExData);
  }, [exId]);

  // 7 days answers "what did I just do", 28 smooths a 3-lift week's noise into
  // the real distribution; the mirror makes toggling back instant
  useEffect(() => {
    api<MuscleVolume>(`/api/trends/muscle-volume?days=${mapDays}`).then(setMuscleVol);
  }, [mapDays]);

  const exOptions = useMemo(() => {
    const seen = new Set<string>();
    const out: { id: string; name: string }[] = [];
    for (const t of templates) for (const e of t.exercises) {
      if (e.log_mode === 'weight_reps' && !seen.has(e.exercise_id)) {
        seen.add(e.exercise_id);
        out.push({ id: e.exercise_id, name: e.exercise_name });
      }
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }, [templates]);

  const volSeries = useMemo(
    () => volData.map((w) => ({ week: w.week.slice(5), sets: Number(w[group] || 0) })),
    [volData, group]);

  // Colour follows the template, in a fixed order by id, so a filter or a new
  // session can never repaint the others. Three validated categorical slots;
  // anything past them (a parked Lower B, a renamed one-off) folds to grey.
  const templateColor = useMemo(() => {
    const slots = [c.series1, c.series2, c.series3];
    const ids = [...new Set(durData.map((d) => d.template_id).filter((x): x is number => x != null))].sort((a, b) => a - b);
    const m = new Map<number | null, string>();
    ids.forEach((id, i) => m.set(id, slots[i] ?? c.axis));
    return (id: number | null) => m.get(id) ?? c.axis;
  }, [durData, c]);
  const durSeries = useMemo(
    () => durData.filter((d) => d.sets >= DUR_MIN_SETS && d.minutes <= DUR_MAX_MIN).map((d) => ({ ...d, day: d.date.slice(5) })),
    [durData]);
  const durLegend = useMemo(() => {
    const seen = new Map<number | null, string>();
    for (const d of durSeries) if (!seen.has(d.template_id)) seen.set(d.template_id, d.template_name || 'Session');
    return [...seen.entries()];
  }, [durSeries]);
  const durHidden = durData.length - durSeries.length;

  const siteData = useMemo(() => measData.find((m) => m.exercise_id === site), [measData, site]);
  const siteSeries = useMemo(() => (siteData?.points ?? []).map((p) => ({ ...p, day: p.date.slice(5) })), [siteData]);

  const tooltipStyle = {
    background: c.surface, border: `1px solid ${c.grid}`, borderRadius: 10,
    color: c.ink, fontSize: '0.8rem',
  };
  const axisProps = { stroke: c.axis, fontSize: 11, tickLine: false as const };

  const empty = (msg: string) => <p className="mut" style={{ padding: '24px 0', textAlign: 'center' }}>{msg}</p>;

  return (
    <div className="page">
      <h1>Trends</h1>

      <h2>Strength progression</h2>
      <div className="card">
        <select value={exId} onChange={(e) => setExId(e.target.value)}>
          {exOptions.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
        </select>
        <div style={{ height: 220, marginTop: 10 }}>
          {exData.length === 0 ? empty('Log some workouts to see progress here.') : (
            <ResponsiveContainer>
              <LineChart data={exData} margin={{ top: 6, right: 8, left: -18, bottom: 0 }}>
                <CartesianGrid stroke={c.grid} vertical={false} />
                <XAxis dataKey="date" {...axisProps} tickFormatter={(d: string) => d.slice(5)} />
                <YAxis {...axisProps} domain={['auto', 'auto']} />
                <Tooltip contentStyle={tooltipStyle} />
                <Legend wrapperStyle={{ fontSize: '0.75rem' }} />
                <Line type="monotone" dataKey="top_weight" name="Top set (lb)" stroke={c.series1} strokeWidth={2} dot={{ r: 4 }} />
                <Line type="monotone" dataKey="e1rm" name="Est. 1RM (lb)" stroke={c.series2} strokeWidth={2} dot={{ r: 4 }} />
              </LineChart>
            </ResponsiveContainer>
          )}
        </div>
      </div>

      <h2>Weekly volume per muscle</h2>
      <div className="card">
        <MuscleMap data={muscleVol} days={mapDays} onDays={setMapDays} />
      </div>
      <div className="card">
        <div className="chips">
          {GROUPS.map((g) => (
            <button key={g} className={'chip' + (g === group ? ' on' : '')} onClick={() => setGroup(g)}>{g}</button>
          ))}
        </div>
        <div style={{ height: 200, marginTop: 8 }}>
          {volSeries.length === 0 ? empty('Finish a lifting session to see volume.') : (
            <ResponsiveContainer>
              <BarChart data={volSeries} margin={{ top: 6, right: 8, left: -18, bottom: 0 }}>
                <CartesianGrid stroke={c.grid} vertical={false} />
                <XAxis dataKey="week" {...axisProps} />
                <YAxis {...axisProps} />
                <Tooltip contentStyle={tooltipStyle} cursor={{ fill: c.band }} />
                <ReferenceArea y1={10} y2={20} fill={c.band} stroke="none" />
                <Bar dataKey="sets" name="Fractional sets" fill={c.series1} radius={[4, 4, 0, 0]} maxBarSize={26} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>
        <p className="sub">Shaded band = 10–20 weekly sets, the meta-analytic growth zone. Each set counts toward a muscle by how much that exercise grows it — e.g. a squat is a full quad set but only 0.1 of a hamstring set (see an exercise’s Muscle activation card in the Library). A timed set (carries, holds) counts as a set; cardio doesn’t.</p>
      </div>

      <h2>Session duration</h2>
      <div className="card">
        <div style={{ height: 200 }}>
          {durSeries.length === 0 ? empty('Finish a lifting session to see how long it took.') : (
            <ResponsiveContainer>
              <BarChart data={durSeries} margin={{ top: 16, right: 8, left: -18, bottom: 0 }} barCategoryGap="20%">
                <CartesianGrid stroke={c.grid} vertical={false} />
                <XAxis dataKey="day" {...axisProps} />
                <YAxis {...axisProps} />
                <Tooltip contentStyle={tooltipStyle} cursor={{ fill: c.band }}
                  formatter={(v, _n, item) => [`${v} min · ${(item.payload as DurPoint).sets} sets · ${(item.payload as DurPoint).exercises} exercises`, (item.payload as DurPoint).template_name || 'Session']}
                  labelFormatter={(_l, items) => (items?.[0]?.payload as DurPoint | undefined)?.date ?? ''} />
                <Bar dataKey="minutes" name="Minutes" radius={[4, 4, 0, 0]} maxBarSize={26}
                  label={{ position: 'top', fontSize: 10, fill: c.axis }}>
                  {durSeries.map((d) => <Cell key={d.id} fill={templateColor(d.template_id)} />)}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>
        {durLegend.length > 0 && (
          <div className="chips" style={{ marginTop: 4 }}>
            {durLegend.map(([id, name]) => (
              <span key={String(id)} className="sub" style={{ whiteSpace: 'nowrap' }}>
                <span style={{ display: 'inline-block', width: 9, height: 9, borderRadius: 2, background: templateColor(id), marginRight: 5, verticalAlign: 'baseline' }} />{name}
              </span>
            ))}
          </div>
        )}
        <p className="sub">Wall clock from Start to Finish, lifting sessions only.{durHidden > 0 ? ` ${durHidden} session${durHidden === 1 ? '' : 's'} with under ${DUR_MIN_SETS} sets or left open past ${DUR_MAX_MIN / 60} h not shown.` : ''}</p>
      </div>

      <h2>Measurements</h2>
      <div className="card">
        {measData.length === 0 ? empty('No tape readings yet — start a Measurements session from the Today tab.') : (
          <>
            <div className="chips">
              {measData.map((m) => (
                <button key={m.exercise_id} className={'chip' + (m.exercise_id === site ? ' on' : '')} onClick={() => setSite(m.exercise_id)}>{m.name}</button>
              ))}
            </div>
            <div style={{ height: 200, marginTop: 8 }}>
              <ResponsiveContainer>
                <LineChart data={siteSeries} margin={{ top: 6, right: 8, left: -18, bottom: 0 }}>
                  <CartesianGrid stroke={c.grid} vertical={false} />
                  <XAxis dataKey="day" {...axisProps} />
                  <YAxis {...axisProps} domain={['auto', 'auto']} tickFormatter={(v: number) => String(v)} />
                  <Tooltip contentStyle={tooltipStyle} labelFormatter={(_l, items) => (items?.[0]?.payload as { date?: string } | undefined)?.date ?? ''} />
                  {siteData && siteData.sides === 2 && <Legend wrapperStyle={{ fontSize: '0.75rem' }} />}
                  <Line type="monotone" dataKey="left" name={siteData?.sides === 2 ? 'Left (in)' : 'Inches'} stroke={c.series1} strokeWidth={2} dot={{ r: 4 }} connectNulls />
                  {siteData && siteData.sides === 2 && <Line type="monotone" dataKey="right" name="Right (in)" stroke={c.series2} strokeWidth={2} dot={{ r: 4 }} connectNulls />}
                </LineChart>
              </ResponsiveContainer>
            </div>
            <p className="sub">Girth in inches, one point per Measurements session. Arms, forearms and shoulders are the priority sites; waist tracks the deficit.</p>
          </>
        )}
      </div>

      <h2>Body weight</h2>
      <div className="card">
        <div style={{ height: 180 }}>
          {bwData.length === 0 ? empty('Log body weight on the Today tab.') : (
            <ResponsiveContainer>
              <LineChart data={bwData} margin={{ top: 6, right: 8, left: -18, bottom: 0 }}>
                <CartesianGrid stroke={c.grid} vertical={false} />
                <XAxis dataKey="date" {...axisProps} tickFormatter={(d: string) => d.slice(5)} />
                <YAxis {...axisProps} domain={['auto', 'auto']} />
                <Tooltip contentStyle={tooltipStyle} />
                <Line type="monotone" dataKey="weight_lbs" name="Body weight (lb)" stroke={c.series1} strokeWidth={2} dot={{ r: 4 }} />
              </LineChart>
            </ResponsiveContainer>
          )}
        </div>
        <p className="sub">Calorie targets are computed to hit the goal rate in Settings. If this trend runs faster or slower than that goal for a few weeks, adjust the goal rate or NEAT multiplier there.</p>
      </div>

      <h2>Calories</h2>
      <div className="card">
        <div style={{ height: 180 }}>
          {nutriData.length === 0 ? empty('Log food to see calorie history.') : (
            <ResponsiveContainer>
              <ComposedChart data={nutriData} margin={{ top: 6, right: 8, left: -18, bottom: 0 }}>
                <CartesianGrid stroke={c.grid} vertical={false} />
                <XAxis dataKey="date" {...axisProps} tickFormatter={(d: string) => d.slice(5)} />
                <YAxis {...axisProps} />
                <Tooltip contentStyle={tooltipStyle} cursor={{ fill: c.band }} />
                <Bar dataKey="calories" name="kcal" fill={c.series1} radius={[4, 4, 0, 0]} maxBarSize={20} />
                <Line type="stepAfter" dataKey="calorie_target" name="Target" stroke={c.axis} strokeDasharray="4 3" strokeWidth={2} dot={false} />
              </ComposedChart>
            </ResponsiveContainer>
          )}
        </div>
      </div>

      <h2>Protein</h2>
      <div className="card">
        <div style={{ height: 180 }}>
          {nutriData.length === 0 ? empty('Log food to see protein history.') : (
            <ResponsiveContainer>
              <ComposedChart data={nutriData} margin={{ top: 6, right: 8, left: -18, bottom: 0 }}>
                <CartesianGrid stroke={c.grid} vertical={false} />
                <XAxis dataKey="date" {...axisProps} tickFormatter={(d: string) => d.slice(5)} />
                <YAxis {...axisProps} />
                <Tooltip contentStyle={tooltipStyle} cursor={{ fill: c.band }} />
                <Bar dataKey="protein_g" name="Protein (g)" fill={c.series1} radius={[4, 4, 0, 0]} maxBarSize={20} />
                <Line type="stepAfter" dataKey="protein_target" name="Target" stroke={c.axis} strokeDasharray="4 3" strokeWidth={2} dot={false} />
              </ComposedChart>
            </ResponsiveContainer>
          )}
        </div>
      </div>
    </div>
  );
}
