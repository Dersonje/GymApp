import { useEffect, useMemo, useState } from 'react';
import { api, imgUrl } from '../api';
import type { Exercise, Settings } from '../api';
import { DEFAULT_BODY_WEIGHT_LBS, startingWeight } from '../startingWeights';
import { activationCard, activationScores } from '../swapDiff';
import { PAPERS } from '../muscleData';
import { DIRECT_CREDIT, EVIDENCE_SEARCHED } from '../activation.mjs';
import { REP_PAPERS, fmtRange, repRanges } from '../repRanges.mjs';
import { backNav, navigate } from '../App';

// How the activation numbers on a card were arrived at (activation.mjs). The
// two categories are independent — a movement can have a growth study, an EMG
// study, both, or neither — so the card says where it stands on each.
const GROWTH_TEXT = {
  direct: 'Muscle growth: measured — a training study of this movement tracked the size of the ● muscles',
  analog: 'Muscle growth: inferred from a training study of a closely related movement',
  none: `Muscle growth: no training study of this movement found (searched ${EVIDENCE_SEARCHED})`,
  unprofiled: 'Library tags only — main muscle 100, helpers 50; not yet profiled',
} as const;
const EMG_TEXT = {
  direct: 'EMG: measured — muscle activity was recorded during this movement',
  analog: 'EMG: inferred from recordings of a closely related movement',
  none: `EMG: no recording of this movement found (searched ${EVIDENCE_SEARCHED})`,
  unprofiled: '',
} as const;

// Words a search can use for a muscle group -> the activation muscles
// (activation.mjs names) it stands for. Matched as whole words, longest phrase
// first, so "lower back" is not also read as "back".
const MUSCLE_TERMS: [string, string[]][] = ([
  [['abdominals', 'abdominal', 'abs', 'core'], ['abdominals']],
  [['lats', 'lat', 'latissimus'], ['lats']],
  [['triceps', 'tricep', 'tris'], ['triceps']],
  [['biceps', 'bicep', 'bis'], ['biceps']],
  [['forearms', 'forearm', 'grip'], ['forearms']],
  [['quadriceps', 'quads', 'quad'], ['quadriceps']],
  [['glutes', 'glute', 'gluteus'], ['glutes']],
  [['calves', 'calf'], ['calves']],
  [['hamstrings', 'hamstring', 'hams'], ['hamstrings']],
  [['adductors', 'adductor', 'inner thigh', 'inner thighs'], ['adductors']],
  [['abductors', 'abductor', 'outer thigh', 'outer thighs', 'hip abductors'], ['abductors']],
  [['side delts', 'side delt', 'lateral delts', 'lateral delt', 'medial delts', 'medial delt'], ['side delt']],
  [['front delts', 'front delt', 'anterior delts', 'anterior delt'], ['front delt']],
  [['rear delts', 'rear delt', 'back delts', 'back delt', 'posterior delts', 'posterior delt'], ['rear delt']],
  [['shoulders', 'shoulder', 'delts', 'delt', 'deltoids', 'deltoid'], ['front delt', 'side delt', 'rear delt']],
  [['chest', 'pecs', 'pec', 'pectorals'], ['chest']],
  [['traps', 'trap', 'trapezius'], ['traps']],
  [['lower back', 'low back', 'erectors', 'spinal erectors'], ['lower back']],
  [['middle back', 'mid back', 'upper back', 'rhomboids'], ['middle back']],
  [['back'], ['lats', 'middle back', 'lower back', 'traps']],
  [['neck'], ['neck']],
] as [string[], string[]][])
  .flatMap(([words, muscles]) => words.map((w): [string, string[]] => [w, muscles]))
  .sort((a, b) => b[0].length - a[0].length);

// The muscle groups a (lowercased) query mentions, one entry per group.
function musclesIn(needle: string): string[][] {
  let rest = ` ${needle.replace(/[^a-z0-9]+/g, ' ')} `;
  const groups: string[][] = [];
  for (const [term, muscles] of MUSCLE_TERMS) {
    if (!rest.includes(` ${term} `)) continue;
    if (!groups.some((g) => g.join() === muscles.join())) groups.push(muscles);
    rest = rest.split(` ${term} `).join('  ');
  }
  return groups;
}

// The muscle filter chips, alphabetical: every muscle activation.mjs credits,
// plus Shoulders for all three delt heads (scored by the best of them).
// The list shows a still frame of an animated demo (the GIF itself is ~400 KB;
// scripts/library-install.mjs cuts <name>.thumb.jpg from its first frame).
const listThumb = (img: string) => img.endsWith('.gif') ? img.replace(/\.gif$/, '.thumb.jpg') : img;

const MUSCLE_CHIPS: { label: string; muscles: string[] }[] = [
  ...['abdominals', 'abductors', 'adductors', 'biceps', 'calves', 'chest', 'forearms', 'front delt', 'glutes', 'hamstrings',
    'lats', 'lower back', 'middle back', 'neck', 'quadriceps', 'rear delt', 'side delt', 'traps', 'triceps']
    .map((m) => ({ label: m.endsWith(' delt') ? `${m}s` : m, muscles: [m] })),
  { label: 'shoulders', muscles: ['front delt', 'side delt', 'rear delt'] },
].sort((a, b) => a.label.localeCompare(b.label));

export default function Library({ exerciseId }: { exerciseId?: string }) {
  const [all, setAll] = useState<Exercise[]>([]);
  const [q, setQ] = useState('');
  const [muscle, setMuscle] = useState('');
  // Evidence filter: which exercises to list by how their muscle numbers were
  // established. Neither selected = no filter (everything, incl. estimates).
  const [ev, setEv] = useState<{ growth: boolean; emg: boolean }>({ growth: true, emg: false });
  const [frame, setFrame] = useState(0);
  const [settings, setSettings] = useState<Settings>({});

  useEffect(() => { api<Exercise[]>('/api/exercises').then(setAll); }, []);
  useEffect(() => { api<Settings>('/api/settings').then(setSettings); }, []);
  useEffect(() => {
    const t = setInterval(() => setFrame((f) => f + 1), 1100);
    return () => clearInterval(t);
  }, []);

  const detail = exerciseId ? all.find((e) => e.id === decodeURIComponent(exerciseId)) : null;

  // one evidence lookup per exercise, not per render: does a study OF THIS
  // MOVEMENT exist in each category (an exercise can carry both tags) — plus
  // the lowercased text the search box ranks against, built in the same pass:
  //   title = the name
  //   tags  = what the row shows as pills: evidence tags, muscle chips,
  //           library muscles, equipment, category
  //   text  = the rest of the card: rep-range line and label, why/instead
  //           notes, the activation note, and the how-to steps
  const evidenceOf = useMemo(
    () => new Map(all.map((e) => {
      const c = activationCard(e.name, e.primary_muscles, e.secondary_muscles);
      const growth = c.growth.status === 'direct';
      const emg = c.emg.status === 'direct';
      const rr = repRanges(e.id);
      const tags = [
        growth && 'muscle growth', emg && 'emg',
        ...c.scores.map((a) => a.muscle), ...e.primary_muscles, ...e.secondary_muscles,
        e.equipment, e.category,
      ];
      const text = [
        rr && rr.label, rr?.hyp && `hypertrophy ${fmtRange(rr.hyp, rr.unit)}`, rr?.str && `strength ${fmtRange(rr.str, rr.unit)}`,
        rr?.why, rr?.instead, c.note, ...e.instructions,
      ];
      const join = (xs: unknown[]) => xs.filter(Boolean).join('\n').toLowerCase();
      const acts: Record<string, number> = Object.fromEntries(c.scores.map((a) => [a.muscle, a.score]));
      return [e.id, { growth, emg, acts, search: { title: e.name.toLowerCase(), tags: join(tags), text: join(text) } }];
    })),
    [all]);

  const filtered = useMemo(() => {
    let r = all;
    // A muscle chip keeps every exercise that works that muscle at all, by
    // its activation credits (not the library's primary-muscle tag, which has
    // no delt heads), and ranks them strongest first.
    const chip = MUSCLE_CHIPS.find((c) => c.label === muscle);
    const actOf = (e: Exercise, groups: string[][]) => {
      const acts = evidenceOf.get(e.id)?.acts ?? {};
      return groups.reduce((sum, g) => sum + Math.max(0, ...g.map((m) => acts[m] ?? 0)), 0);
    };
    if (chip) r = r.filter((e) => actOf(e, [chip.muscles]) > 0);
    if (ev.growth || ev.emg) {
      r = r.filter((e) => {
        const k = evidenceOf.get(e.id);
        return (ev.growth && !!k?.growth) || (ev.emg && !!k?.emg);
      });
    }
    // Case-insensitive. Title matches first; then, when the query names a
    // muscle group, descending activation of it (the sum over groups named,
    // each group scored by its best member — "shoulders" = the top delt); then
    // tags, then card text. Naming a muscle also brings in every exercise that
    // works it, whether or not the words appear on its card. Within equal keys
    // the library's alphabetical order holds (sort is stable). A selected
    // muscle chip counts as one more named group.
    const needle = q.trim().replace(/\s+/g, ' ').toLowerCase();
    const groups = needle ? musclesIn(needle) : [];
    if (chip && !groups.some((g) => g.join() === chip.muscles.join())) groups.push(chip.muscles);
    if (needle) {
      r = r.map((e) => {
        const s = evidenceOf.get(e.id)?.search;
        const act = actOf(e, groups);
        const title = !!s?.title.includes(needle);
        // tags / text / muscle only rank the exercises the title didn't catch
        const rest = !s ? 3 : title ? 0 : s.tags.includes(needle) ? 0 : s.text.includes(needle) ? 1 : act > 0 ? 2 : 3;
        return { e, title, act, rest };
      })
        .filter((x) => x.title || x.rest < 3)
        .sort((a, b) => Number(b.title) - Number(a.title) || b.act - a.act || a.rest - b.rest)
        .map((x) => x.e);
    } else if (chip) {
      r = r.map((e) => ({ e, act: actOf(e, groups) })).sort((a, b) => b.act - a.act).map((x) => x.e);
    }
    return r.slice(0, 120);
  }, [all, q, muscle, ev, evidenceOf]);

  if (detail) {
    const img = detail.images.length ? detail.images[frame % detail.images.length] : null;
    // Reached from a session card as often as from the index, and going back to
    // the index there would drop the workout you had open.
    const back = backNav('/library');
    return (
      <div className="page">
        <button className="small" onClick={back.go}>‹ {back.label}</button>
        <h1 style={{ fontSize: '1.25rem' }}>{detail.name}</h1>
        <p className="sub" style={{ textTransform: 'capitalize' }}>
          {detail.primary_muscles.join(', ')}
          {detail.secondary_muscles.length > 0 && <> · assists: {detail.secondary_muscles.join(', ')}</>}
          {detail.equipment && <> · {detail.equipment}</>}
        </p>
        {!detail.is_cardio && (() => {
          // the same baseline the player prefills, shown where exercises get
          // looked up — so "where do I start" is answered before the session
          const w = startingWeight(detail.name, detail.equipment, Number(settings.body_weight_lbs || DEFAULT_BODY_WEIGHT_LBS));
          if (w == null) return null;
          return (
            <p className="sub" style={{ marginTop: 4 }}>
              🏁 {w === 0
                ? 'Start with body weight; the app adds a rep each session at 2+ RIR — log added weight whenever you want it harder.'
                : `Suggested start (untrained): ${w} lb${detail.equipment === 'dumbbell' ? ' per dumbbell' : ''} — pick whatever leaves 2–3 reps in reserve.`}
            </p>
          );
        })()}
        <div className="demo" style={{ marginTop: 10 }}>
          {img ? <img src={imgUrl(img)} alt={detail.name} /> : <div className="noimg">{detail.is_cardio ? '🏃' : '🏋️'}</div>}
        </div>
        {(() => {
          // the same per-set credits the swap panel diffs and the body map
          // sums, shown as a score so "what is this for" has a number — and
          // with the evidence behind it, because the numbers are only as good
          // as that
          const card = activationCard(detail.name, detail.primary_muscles, detail.secondary_muscles);
          if (!card.scores.length) return null;
          return (
            <div className="card">
              <b>Muscle activation</b>
              <div className="sub" style={{ marginBottom: 6 }}>How much one set counts toward each muscle’s weekly volume · 100 = a full direct set{card.scores.some((a) => a.measured) && ' · ● = growth measured for that muscle'}</div>
              {card.scores.map((a) => (
                <div key={a.muscle} className="actbar">
                  <span>{a.muscle}{a.measured && <span className="meas" title="Growth of this muscle was measured in a training study of this movement"> ●</span>}</span>
                  <div className="track"><div className="fill" style={{ width: `${a.score}%` }} /></div>
                  <span className="num">{a.score}</span>
                </div>
              ))}
              <div className={'evpill ev-' + (card.growth.status === 'direct' ? 'direct-growth' : card.growth.status === 'analog' ? 'analog' : 'none')} style={{ marginTop: 8 }}>
                {card.growth.status === 'direct' && !card.scores.some((a) => a.measured)
                  // a study of the movement that measured size, but not of any one credited muscle (e.g. whole-leg lean mass)
                  ? 'Muscle growth: measured — a training study of this movement measured muscle size'
                  : GROWTH_TEXT[card.growth.status]}
              </div>
              {card.growth.status !== 'unprofiled' && (
                <div className={'evpill ev-' + (card.emg.status === 'direct' ? 'direct-emg' : card.emg.status === 'analog' ? 'analog' : 'none')}>{EMG_TEXT[card.emg.status]}</div>
              )}
              {card.growth.status !== 'unprofiled' && card.growth.status !== 'direct' && card.emg.status !== 'direct' && (
                <p className="sub" style={{ marginTop: 6 }}>With no study of this movement itself, the numbers are estimates from biomechanics and the nearest measured movement.</p>
              )}
              {card.note && <p className="sub" style={{ marginTop: 8 }}>{card.note}</p>}
              {card.basis.length > 0 && (
                <div className="papers">
                  {([
                    [card.growth.status === 'analog' ? 'Muscle growth studies (related movement)' : 'Muscle growth studies', card.growth.papers],
                    [card.emg.status === 'analog' ? 'EMG studies (related movement)' : 'EMG studies', card.emg.papers],
                    ['Other supporting evidence', card.support],
                  ] as const).map(([head, ids]) => ids.length > 0 && (
                    <div key={head}>
                      <div className="phead">{head}</div>
                      {ids.map((id) => {
                        const p = PAPERS[id];
                        if (!p) return null;
                        return (
                          <div key={id} className="paper">
                            <a href={p.url} target="_blank" rel="noopener noreferrer" title={p.cite}>{p.short} ↗</a>
                            <div className="sub">{p.finding}</div>
                          </div>
                        );
                      })}
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })()}
        {(() => {
          // suggested hypertrophy / strength ranges for this movement (repRanges.mjs)
          const rr = repRanges(detail.id);
          if (!rr) return null;
          return (
            <div className="card">
              <b>Rep ranges</b>
              <div className="sub" style={{ marginBottom: 8 }}>{rr.label} · sets stopped at 2–3 RIR (what the app progresses on)</div>
              <div className="rrtiles">
                <div className="rrtile"><span className="lbl">Hypertrophy</span><b>{fmtRange(rr.hyp, rr.unit) ?? '—'}</b>{rr.hyp && <span className="unit">{rr.unit}</span>}</div>
                <div className="rrtile"><span className="lbl">Strength</span><b>{fmtRange(rr.str, rr.unit) ?? '—'}</b>{rr.str && <span className="unit">{rr.unit}</span>}</div>
              </div>
              {rr.why && <p className="sub" style={{ marginTop: 8 }}><b>This exercise:</b> {rr.why}</p>}
              {(!rr.hyp || !rr.str) && rr.instead && <p className="sub" style={{ marginTop: 8 }}>{rr.instead}</p>}
              <p className="sub" style={{ marginTop: 8 }}>{rr.rationale}</p>
              {rr.papers.length > 0 && (
                <div className="papers">
                  {rr.papers.map((k) => {
                    const p = REP_PAPERS[k];
                    return p ? <div key={k} className="paper"><a href={p.url} target="_blank" rel="noopener noreferrer" title={p.cite}>{p.short} ↗</a></div> : null;
                  })}
                </div>
              )}
            </div>
          );
        })()}
        {detail.images.some((i) => i.startsWith('oed/')) && (
          // CC BY 4.0 requires the credit wherever the content is shown
          <p className="sub" style={{ margin: '0 0 14px' }}>
            {detail.id.startsWith('OED_') ? 'Demo and steps' : 'Demo'}: <a href="https://github.com/laurentwu/open-exercises-dataset" target="_blank" rel="noopener noreferrer">Open Exercises Dataset</a> by
            Laurent Wu, <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener noreferrer">CC BY 4.0</a> (muscle tags adapted).
          </p>
        )}
        {detail.instructions.length > 0 && (
          <div className="card">
            <b>How to perform</b>
            <ol style={{ paddingLeft: 18, marginTop: 8, color: 'var(--ink-2)', fontSize: '0.92rem', lineHeight: 1.55 }}>
              {detail.instructions.map((s, i) => <li key={i} style={{ marginBottom: 6 }}>{s}</li>)}
            </ol>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="page">
      <h1>Exercise library</h1>
      <div className="libhead">
        <p className="sub">{all.length} exercises</p>
        <div className="evtoggles" role="group" aria-label="Filter by evidence">
          <button className={'chip' + (ev.emg ? ' on' : '')} aria-pressed={ev.emg}
            onClick={() => setEv((v) => ({ ...v, emg: !v.emg }))}>EMG</button>
          <button className={'chip' + (ev.growth ? ' on' : '')} aria-pressed={ev.growth}
            onClick={() => setEv((v) => ({ ...v, growth: !v.growth }))}>Muscle Growth</button>
        </div>
      </div>
      <div style={{ margin: '10px 0' }}>
        <input placeholder="Search…" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <div className="chips">
        <button className={'chip' + (muscle === '' ? ' on' : '')} onClick={() => setMuscle('')}>All</button>
        {MUSCLE_CHIPS.map(({ label }) => (
          <button key={label} className={'chip' + (muscle === label ? ' on' : '')} onClick={() => setMuscle(label)} style={{ textTransform: 'capitalize' }}>{label}</button>
        ))}
      </div>
      <div className="card">
        {filtered.map((e) => (
          <div key={e.id} className="exrow" onClick={() => navigate(`/library/${encodeURIComponent(e.id)}`)}>
            {e.images.length ? <img src={imgUrl(listThumb(e.images[0]))} alt="" loading="lazy"
              onError={(ev) => { const i = ev.currentTarget; if (!i.dataset.fb) { i.dataset.fb = '1'; i.src = imgUrl(e.images[0]); } }} /> : <div className="thumb-ph">🏋️</div>}
            <div className="grow">
              <div className="nmrow">
                <div className="nm">{e.name}</div>
                {evidenceOf.get(e.id)?.growth && <span className="evtag growth" title="A training study measured muscle growth from this movement">Muscle Growth</span>}
                {evidenceOf.get(e.id)?.emg && <span className="evtag emg" title="Muscle activity (EMG) was recorded during this movement">EMG</span>}
              </div>
              {(() => {
                const rr = repRanges(e.id);
                if (!rr || (!rr.hyp && !rr.str)) return null;
                return <div className="rrline">{[rr.hyp && `Hypertrophy ${fmtRange(rr.hyp, rr.unit)}`, rr.str && `Strength ${fmtRange(rr.str, rr.unit)}`].filter(Boolean).join(' · ')}</div>;
              })()}
              <div className="acts">
                {activationScores(e.name, e.primary_muscles, e.secondary_muscles).map((a) => (
                  <span key={a.muscle} className={'act' + (a.score >= DIRECT_CREDIT * 100 ? ' hi' : '')}>{a.muscle}<b>{a.score}</b></span>
                ))}
              </div>
              {e.equipment && <div className="mm">{e.equipment}</div>}
            </div>
            <span className="mut">›</span>
          </div>
        ))}
        {filtered.length === 0 && (
          <p className="mut">
            {ev.growth || ev.emg ? 'No matches with this evidence filter — turn on EMG, or turn both off to see every exercise.' : 'No matches.'}
          </p>
        )}
      </div>
    </div>
  );
}
