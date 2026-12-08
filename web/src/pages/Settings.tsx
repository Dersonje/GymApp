import { useEffect, useState } from 'react';

declare const __BUILD_TS__: string;
import { api } from '../api';
import { clearMirror, storeDiag, sync } from '../offline';
import type { Settings, TargetsResponse } from '../api';
import { navigate, useToast } from '../App';
import { resolveTargets } from '../energyClient';
import { getProfileId, setProfileId } from '../profile';
import { summarizePlan, type PlanSummary, type RunPlan } from '../planSummary';

// Drives BMR and the energy model. Change any of these and every daily target
// moves — nothing here is a fixed number any more.
const PROFILE_FIELDS: [string, string][] = [
  ['body_weight_lbs', 'Body weight (lb) — fallback if none logged'],
  ['height_cm', 'Height (cm)'],
  ['age_years', 'Age (years)'],
  ['neat_factor', 'NEAT multiplier on BMR (1.15 sedentary … 1.5 active job)'],
  ['goal_rate_lbs_per_week', 'Goal rate (lb/week — negative to lose)'],
  ['protein_g_per_kg', 'Protein (g per kg body weight)'],
  ['fat_pct_kcal', 'Fat (% of daily calories)'],
];

const MODEL_FIELDS: [string, string][] = [
  ['run_kcal_per_lb_mile', 'Running cost (kcal per lb per mile, net)'],
  ['lift_minutes', 'Lifting session length (min)'],
  ['lift_met', 'Lifting MET (5 = typical resistance training)'],
];

// Only used when the profile is incomplete.
const FALLBACK_FIELDS: [string, string][] = [
  ['calorie_target', 'Fallback daily calories (kcal)'],
  ['protein_target', 'Fallback protein (g)'],
  ['carb_target', 'Fallback carbs (g)'],
  ['fat_target', 'Fallback fat (g)'],
];

const FIELDS: [string, string][] = [
  ['weight_increment', 'Weight step for +/- buttons (lb)'],
];

export default function SettingsPage() {
  const [s, setS] = useState<Settings>({});
  const [loaded, setLoaded] = useState<Settings>({});
  const [diag, setDiag] = useState<{ backend: string; queued: number; mirrors: number; lastSync: string } | null>(null);
  const [targets, setTargets] = useState<TargetsResponse | null>(null);
  const [profiles, setProfiles] = useState<{ id: number; name: string }[]>([]);
  const [newProfile, setNewProfile] = useState('');
  const [plan, setPlan] = useState<PlanSummary | null>(null);
  const toast = useToast();

  useEffect(() => { api<Settings>('/api/settings').then((v) => { setS(v); setLoaded(v); }); }, []);
  useEffect(() => { storeDiag().then(setDiag).catch(() => {}); }, []);
  useEffect(() => { api<TargetsResponse>('/api/targets').then(setTargets).catch(() => {}); }, []);
  useEffect(() => { api<{ id: number; name: string }[]>('/api/users').then(setProfiles).catch(() => {}); }, []);
  useEffect(() => { api<RunPlan>('/api/run-plan').then((p) => setPlan(summarizePlan(p))).catch(() => {}); }, []);

  // Switching profiles changes what every endpoint returns, so drop the cached
  // reads for the profile we're leaving and reload rather than trying to patch
  // each page's state — this is a whole-app context change.
  async function switchProfile(id: number) {
    if (!id || id === activeProfile) return;
    await clearMirror();
    setProfileId(id);
    location.hash = '#/today';
    location.reload();
  }

  async function createProfile() {
    const name = newProfile.trim();
    if (!name) return;
    try {
      const u = await api<{ id: number; name: string }>('/api/users', {
        method: 'POST', body: JSON.stringify({ name }),
      });
      setNewProfile('');
      toast(`Profile "${u.name}" created`);
      await switchProfile(u.id);
    } catch (e) {
      toast((e as Error)?.message || 'Could not create profile');
    }
  }

  async function save() {
    // send only fields the user actually changed, so an offline save can't
    // clobber a change made elsewhere to a different field
    const diff: Settings = {};
    for (const [k, v] of Object.entries(s)) if (v !== loaded[k]) diff[k] = v;
    if (Object.keys(diff).length === 0) { toast('Nothing changed'); return; }
    await api('/api/settings', { method: 'PUT', body: JSON.stringify(diff) });
    setLoaded({ ...loaded, ...diff });
    // Profile edits change BMR, so re-pull the computed breakdown.
    api<TargetsResponse>('/api/targets').then(setTargets).catch(() => {});
    toast('Settings saved');
  }

  const activeProfile = getProfileId() || profiles[0]?.id || 0;

  return (
    <div className="page">
      <button className="small" onClick={() => navigate('/program')}>‹ Back</button>
      <h1>Settings</h1>

      <div className="card">
        <h2 style={{ marginTop: 0 }}>Profile</h2>
        <p className="sub">
          Workouts, food, body weight, targets and the running plan are all separate per profile.
          The exercise library is shared. This device stays on the profile you pick.
        </p>
        <label className="field">
          <span>Active profile on this device</span>
          <select value={activeProfile || ''} onChange={(e) => switchProfile(Number(e.target.value))}>
            {profiles.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
        </label>
        <label className="field">
          <span>Add a profile (starts empty)</span>
          <input
            value={newProfile}
            placeholder="Name"
            onChange={(e) => setNewProfile(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') createProfile(); }}
          />
        </label>
        <button className="small" onClick={createProfile} disabled={!newProfile.trim()}>Create profile</button>
      </div>

      <div className="card">
        <h2 style={{ marginTop: 0 }}>Energy profile</h2>
        {(() => { const t = resolveTargets(targets, s); return t?.computed ? (
          <p className="sub">
            Today: <b>{t.calorie_target} kcal</b> ={' '}
            {t.bmr} BMR + {t.neat} NEAT
            {t.run_kcal ? ` + ${t.run_kcal} run (${t.run_miles} mi)` : ''}
            {t.lift_kcal ? ` + ${t.lift_kcal} lift` : ''} = {t.tdee} burned,
            {' '}{(t.adjustment ?? 0) >= 0 ? '+' : ''}{t.adjustment} for {t.goal_rate_lbs_per_week} lb/week.
            {targets && <><br />This week: {targets.week.miles} mi, {targets.week.tdee_total} kcal burned,
            {' '}<b>{targets.week.calorie_avg} kcal/day</b> average.</>}
            {t.local && <><br />Recalculated on-device for {t.weight_lbs} lb — not synced to the server yet.</>}
          </p>
        ) : (
          <p className="sub">Fixed targets in use — {t?.reason ?? 'loading'}. Fill in height, age and sex below.</p>
        ); })()}
        {PROFILE_FIELDS.map(([k, label]) => (
          <label className="field" key={k}>
            <span>{label}</span>
            <input type="number" inputMode="decimal" value={s[k] ?? ''} onChange={(e) => setS({ ...s, [k]: e.target.value })} />
          </label>
        ))}
        <label className="field">
          <span>Sex (BMR constant: male +5, female −161)</span>
          <select value={s['sex'] ?? ''} onChange={(e) => setS({ ...s, sex: e.target.value })}>
            <option value="">— not set —</option>
            <option value="male">male</option>
            <option value="female">female</option>
          </select>
        </label>

        <h2>Energy model</h2>
        {MODEL_FIELDS.map(([k, label]) => (
          <label className="field" key={k}>
            <span>{label}</span>
            <input type="number" inputMode="decimal" value={s[k] ?? ''} onChange={(e) => setS({ ...s, [k]: e.target.value })} />
          </label>
        ))}

        <h2>App</h2>
        {FIELDS.map(([k, label]) => (
          <label className="field" key={k}>
            <span>{label}</span>
            <input type="number" inputMode="decimal" value={s[k] ?? ''} onChange={(e) => setS({ ...s, [k]: e.target.value })} />
          </label>
        ))}
        <label className="field">
          <span>Run plan start date (Monday of week 1: every run and race in the plan is dated from it)</span>
          <input type="date" value={s['marathon_start_date'] ?? ''} onChange={(e) => setS({ ...s, marathon_start_date: e.target.value })} />
        </label>
        <details>
          <summary className="sub">Fallback targets (only used if the profile above is incomplete)</summary>
          {FALLBACK_FIELDS.map(([k, label]) => (
            <label className="field" key={k}>
              <span>{label}</span>
              <input type="number" inputMode="decimal" value={s[k] ?? ''} onChange={(e) => setS({ ...s, [k]: e.target.value })} />
            </label>
          ))}
        </details>
        <button className="primary" style={{ width: '100%' }} onClick={save}>Save</button>
      </div>

      <div className="card">
        <b>Export</b>
        <p className="sub" style={{ margin: '6px 0 10px' }}>Full JSON dump of every workout, set, food log and setting.</p>
        {/* A plain link can't send the X-User-Id header, so the profile rides in the URL. */}
        <a href={getProfileId() ? `/api/export?user=${getProfileId()}` : '/api/export'} download><button style={{ width: '100%' }}>Download backup</button></a>
      </div>

      <p className="sub" style={{ textAlign: 'center' }}>
        App build: {__BUILD_TS__} ·{' '}
        <button className="ghost small" style={{ padding: 0 }} onClick={async () => {
          toast('Checking for update…');
          try {
            const reg = await navigator.serviceWorker?.getRegistration();
            await reg?.update();
          } catch { /* reload anyway */ }
          setTimeout(() => location.reload(), 1500);
        }}>check for update</button>
      </p>
      <p className="sub" style={{ textAlign: 'center' }}>
        Offline store: {diag ? `${diag.backend} · ${diag.queued} queued · ${diag.mirrors} cached views · last sync ${diag.lastSync}` : 'checking…'}
        {diag && diag.queued > 0 && <> · <button className="ghost small" style={{ padding: 0 }} onClick={() => { sync(); toast('Sync requested'); }}>sync now</button></>}
      </p>

      <div className="card">
        <b>Your targets — why these numbers</b>
        <p className="sub" style={{ marginTop: 6, lineHeight: 1.55 }}>
          <b>Calories are computed, not fixed.</b> Each day's target is BMR (Mifflin–St Jeor, from your
          weight, height, age and sex) × your NEAT multiplier, plus that day's actual training: planned
          miles × body weight × 0.63 kcal for running, plus a MET estimate for lifting days. The goal rate
          then shifts it — and the deficit is taken out of the <i>week</i>, scaled across days, so a 20-mile
          Saturday stays properly fuelled and the Sunday rest day isn't gutted. Nothing drops below 95% of
          BMR × NEAT. Because it tracks your logged body weight, the target follows you down as you lose.<br /><br />
          <b>Protein at 2.0 g/kg</b> — above the 1.6 g/kg plateau in the Morton 2018 meta-analysis, and extra
          important in a deficit, where high protein is what protects muscle. Fat is set as a share of
          calories and carbs take the remainder, so carbs scale with training load — which is exactly the
          macro you need more of on a long-run day.<br /><br />
          <b>Training plan:</b>{' '}
          {!plan && 'no run plan loaded. Import one with bin/gym run-plan-import (see docs/INSTALL.md); lifting days come from the Program page.'}
          {plan && <>
            {plan.weeks} weeks{plan.start ? <>, starting Monday {plan.start}</> : <> (set the start date above to put it on the calendar)</>}.
            {plan.peakWeek && <> Biggest week: {plan.peakWeek.miles} mi (week {plan.peakWeek.week}).</>}
            {plan.races.length > 0 && <> Races: {plan.races.map((r, i) => (
              <span key={r.week + r.title}>{i > 0 && '; '}<b>{r.title}</b> ({r.date ?? `week ${r.week}`}, week {r.week}, {r.miles} mi)</span>
            ))}. Don't cut calories hard in the taper before a race.</>}
            {plan.loop && <> From week {plan.loop.from} the last {plan.loop.to - plan.loop.from + 1}-week cycle ({plan.loop.miles.join(' / ')} mi) repeats indefinitely, so the schedule never runs out.</>}
          </>}
        </p>
      </div>
    </div>
  );
}
