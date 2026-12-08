import { useCallback, useEffect, useState } from 'react';
import { api, todayStr } from '../api';
import { localDate } from '../dates';
import type { Food, FoodLogEntry, Settings, TargetsResponse } from '../api';
import { useToast } from '../App';
import { resolveTargets } from '../energyClient';
import { hashPage, readHashDate } from '../hashView';

const shiftDate = (d: string, days: number) => {
  const t = new Date(d + 'T00:00:00');
  t.setDate(t.getDate() + days);
  return localDate(t);
};

const emptyFood = { name: '', calories: '', protein_g: '', carbs_g: '', fat_g: '' };

export default function Nutrition() {
  // The selected day lives in the URL. App remounts the active page whenever
  // background revalidation lands fresher data, and a remount would otherwise
  // snap you back to today mid-browse — same defect the Calendar had.
  const [date, setDate] = useState(() => readHashDate(location.hash) ?? todayStr());
  const [entries, setEntries] = useState<FoodLogEntry[]>([]);
  const [totals, setTotals] = useState({ calories: 0, protein_g: 0, carbs_g: 0, fat_g: 0 });
  const [foods, setFoods] = useState<Food[]>([]);
  const [settings, setSettings] = useState<Settings>({});
  const [targets, setTargets] = useState<TargetsResponse | null>(null);
  const [selFood, setSelFood] = useState('');
  const [servings, setServings] = useState(1);
  const [quickName, setQuickName] = useState('');
  const [quickCal, setQuickCal] = useState('');
  const [manage, setManage] = useState(false);
  const [newFood, setNewFood] = useState({ ...emptyFood });
  const [editingId, setEditingId] = useState<number | null>(null);
  const toast = useToast();

  const load = useCallback(() => {
    api<{ entries: FoodLogEntry[]; totals: typeof totals }>(`/api/food-log?date=${date}`)
      .then((d) => { setEntries(d.entries); setTotals(d.totals); });
  }, [date]);

  useEffect(load, [load]);
  // Targets follow the day's planned training, so they move with the date picker.
  useEffect(() => { api<TargetsResponse>(`/api/targets?date=${date}`).then(setTargets); }, [date]);

  // Mirror the day into the URL so a remount restores it. replaceState, not
  // location.hash: stepping through days shouldn't fill up history.
  useEffect(() => { history.replaceState(null, '', `#/nutrition/${date}`); }, [date]);

  // Because replaceState fires no hashchange, App's route can be a step behind
  // ours and tapping the Food tab may not remount us — so handle it here. A bare
  // #/nutrition means "back to today".
  useEffect(() => {
    const onHash = () => {
      const d = readHashDate(location.hash);
      if (d) setDate(d);
      else if (hashPage(location.hash) === 'nutrition') setDate(todayStr());
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  useEffect(() => {
    api<Food[]>('/api/foods').then(setFoods);
    api<Settings>('/api/settings').then(setSettings);
  }, []);

  const food = foods.find((f) => f.id === Number(selFood));

  async function addFromLibrary() {
    if (!food) return;
    await api('/api/food-log', {
      method: 'POST',
      body: JSON.stringify({
        date, food_id: food.id, name: food.name, servings,
        calories: food.calories * servings, protein_g: food.protein_g * servings,
        carbs_g: food.carbs_g * servings, fat_g: food.fat_g * servings,
      }),
    });
    setSelFood(''); setServings(1); load(); toast('Logged');
  }

  async function addQuick() {
    if (!quickName || !quickCal) return;
    await api('/api/food-log', {
      method: 'POST',
      body: JSON.stringify({ date, name: quickName, servings: 1, calories: Number(quickCal) }),
    });
    setQuickName(''); setQuickCal(''); load(); toast('Logged');
  }

  async function removeEntry(id: number) {
    await api(`/api/food-log/${id}`, { method: 'DELETE' });
    load();
  }

  async function saveFood() {
    if (!newFood.name) return;
    const body = JSON.stringify({
      name: newFood.name,
      calories: Number(newFood.calories) || 0, protein_g: Number(newFood.protein_g) || 0,
      carbs_g: Number(newFood.carbs_g) || 0, fat_g: Number(newFood.fat_g) || 0,
    });
    if (editingId) await api(`/api/foods/${editingId}`, { method: 'PUT', body });
    else await api('/api/foods', { method: 'POST', body });
    setNewFood({ ...emptyFood }); setEditingId(null);
    api<Food[]>('/api/foods').then(setFoods);
    toast(editingId ? 'Food updated' : 'Food added');
  }

  async function archiveFood(id: number) {
    await api(`/api/foods/${id}`, { method: 'DELETE' });
    api<Food[]>('/api/foods').then(setFoods);
  }

  // Falls back to a local recompute when a logged weight hasn't synced yet.
  const t = resolveTargets(targets, settings);
  const calT = t?.calorie_target ?? Number(settings.calorie_target || 2600);
  const protT = t?.protein_target ?? Number(settings.protein_target || 175);
  // same fallbacks as energy.mjs readProfile, for the moment before targets load
  const carbT = t?.carb_target ?? Number(settings.carb_target || 320);
  const fatT = t?.fat_target ?? Number(settings.fat_target || 65);

  const macro = (label: string, val: number, target: number, unit = 'g') => (
    <div className="grow">
      <div className="sub">{label}</div>
      <b>{Math.round(val)}</b><span className="mut" style={{ fontSize: '0.8rem' }}>/{target}{unit}</span>
      <div className="macro-bar"><div className={val > target * 1.15 ? 'over' : ''} style={{ width: Math.min(100, (val / target) * 100) + '%' }} /></div>
    </div>
  );

  return (
    <div className="page">
      <h1>Nutrition</h1>
      <div className="row" style={{ margin: '8px 0' }}>
        <button className="small" onClick={() => setDate(shiftDate(date, -1))}>‹</button>
        <b className="grow" style={{ textAlign: 'center' }}>{date === todayStr() ? 'Today' : date}</b>
        <button className="small" onClick={() => setDate(shiftDate(date, 1))} disabled={date >= todayStr()}>›</button>
      </div>

      <div className="card">
        <div className="row">
          <div className="grow">
            <span className="bignum">{Math.round(totals.calories)}</span>
            <span className="mut"> / {calT} kcal</span>
            <div className="macro-bar"><div className={totals.calories > calT * 1.1 ? 'over' : ''} style={{ width: Math.min(100, (totals.calories / calT) * 100) + '%' }} /></div>
          </div>
        </div>
        <div className="spacer" />
        <div className="row" style={{ gap: 14 }}>
          {macro('Protein', totals.protein_g, protT)}
          {macro('Carbs', totals.carbs_g, carbT)}
          {macro('Fat', totals.fat_g, fatT)}
        </div>
        {t?.computed && (
          <p className="sub" style={{ marginTop: 8 }}>
            {t.bmr} BMR + {t.neat} NEAT
            {t.run_kcal ? ` + ${t.run_kcal} run (${t.run_miles} mi)` : ''}
            {t.lift_kcal ? ` + ${t.lift_kcal} lift` : ''}
            {' = '}{t.tdee} burned · {(t.adjustment ?? 0) >= 0 ? '+' : ''}{t.adjustment} for
            {' '}{t.goal_rate_lbs_per_week} lb/wk
            {targets && ` · week avg ${targets.week.calorie_avg} kcal over ${targets.week.miles} mi`}
            {t.local && ` · recalculated on-device for ${t.weight_lbs} lb (not synced yet)`}
          </p>
        )}
        {t && !t.computed && (
          <p className="sub" style={{ marginTop: 8 }}>Using fixed targets — {t.reason}.</p>
        )}
      </div>

      <h2>Add food</h2>
      <div className="card">
        <div className="row">
          <select className="grow" value={selFood} onChange={(e) => setSelFood(e.target.value)}>
            <option value="">Choose from your foods…</option>
            {foods.map((f) => (
              <option key={f.id} value={f.id}>{f.name} · {Math.round(f.calories)} kcal</option>
            ))}
          </select>
        </div>
        {food && (
          <>
            <div className="row" style={{ marginTop: 10 }}>
              <div className="stepper grow">
                <button onClick={() => setServings(Math.max(1, servings - 1))}>−</button>
                <span className="val">{servings}<span className="unit">servings</span></span>
                <button onClick={() => setServings(servings + 1)}>+</button>
              </div>
              <button className="primary" onClick={addFromLibrary}>Add {Math.round(food.calories * servings)} kcal</button>
            </div>
            <p className="sub" style={{ marginTop: 6 }}>
              {Math.round(food.protein_g * servings)}g protein · {Math.round(food.carbs_g * servings)}g carbs · {Math.round(food.fat_g * servings)}g fat
            </p>
          </>
        )}
        <div className="spacer" />
        <div className="row">
          <input placeholder="Quick add: name" value={quickName} onChange={(e) => setQuickName(e.target.value)} />
          <input placeholder="kcal" type="number" inputMode="numeric" style={{ maxWidth: 90 }} value={quickCal} onChange={(e) => setQuickCal(e.target.value)} />
          <button onClick={addQuick}>Add</button>
        </div>
      </div>

      <h2>Logged {date === todayStr() ? 'today' : date}</h2>
      <div className="card">
        {entries.length === 0 && <p className="mut">Nothing logged yet.</p>}
        {entries.map((e) => (
          <div key={e.id} className="list-item row">
            <div className="grow">
              <b>{e.name}</b>{e.servings !== 1 && <span className="mut"> ×{e.servings}</span>}
              <div className="sub">{Math.round(e.calories)} kcal · {Math.round(e.protein_g)}p / {Math.round(e.carbs_g)}c / {Math.round(e.fat_g)}f</div>
            </div>
            <button className="small danger" onClick={() => removeEntry(e.id)}>✕</button>
          </div>
        ))}
      </div>

      <div className="card">
        <b>Protein guidance</b>
        <p className="sub" style={{ marginTop: 6, lineHeight: 1.5 }}>
          Target <b>{protT} g/day</b> (≈2.0 g/kg). Meta-analytic evidence (Morton 2018) shows muscle gains plateau
          near 1.6 g/kg with the upper confidence bound at 2.2 g/kg — {protT} g covers you fully. Total daily intake
          is what matters; timing and source are secondary.
        </p>
      </div>

      <button className="ghost" onClick={() => setManage(!manage)}>{manage ? 'Hide' : 'Manage'} food library ▾</button>
      {manage && (
        <div className="card">
          <b>{editingId ? 'Edit food' : 'New food'}</b>
          <label className="field"><span>Name</span><input value={newFood.name} onChange={(e) => setNewFood({ ...newFood, name: e.target.value })} /></label>
          <div className="row">
            <label className="field grow"><span>kcal</span><input type="number" inputMode="decimal" value={newFood.calories} onChange={(e) => setNewFood({ ...newFood, calories: e.target.value })} /></label>
            <label className="field grow"><span>Protein g</span><input type="number" inputMode="decimal" value={newFood.protein_g} onChange={(e) => setNewFood({ ...newFood, protein_g: e.target.value })} /></label>
          </div>
          <div className="row">
            <label className="field grow"><span>Carbs g</span><input type="number" inputMode="decimal" value={newFood.carbs_g} onChange={(e) => setNewFood({ ...newFood, carbs_g: e.target.value })} /></label>
            <label className="field grow"><span>Fat g</span><input type="number" inputMode="decimal" value={newFood.fat_g} onChange={(e) => setNewFood({ ...newFood, fat_g: e.target.value })} /></label>
          </div>
          <div className="row">
            <button className="primary" onClick={saveFood}>{editingId ? 'Save changes' : 'Add to library'}</button>
            {editingId && <button onClick={() => { setEditingId(null); setNewFood({ ...emptyFood }); }}>Cancel</button>}
          </div>
          <div className="spacer" />
          {foods.map((f) => (
            <div key={f.id} className="list-item row">
              <div className="grow">
                <b>{f.name}</b>
                <div className="sub">{Math.round(f.calories)} kcal · {f.protein_g}p / {f.carbs_g}c / {f.fat_g}f</div>
              </div>
              <button className="small" onClick={() => { setEditingId(f.id); setNewFood({ name: f.name, calories: String(f.calories), protein_g: String(f.protein_g), carbs_g: String(f.carbs_g), fat_g: String(f.fat_g) }); }}>Edit</button>
              <button className="small danger" onClick={() => archiveFood(f.id)}>✕</button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
