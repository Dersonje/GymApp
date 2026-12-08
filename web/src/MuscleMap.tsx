import { useMemo, useState } from 'react';
import { BODY, MIRROR_AXIS, NEUTRAL, REGIONS, VIEWBOX } from './muscleGeometry';
import type { Region, Shape } from './muscleGeometry';
import { EVIDENCE_LABEL, GREY, MUSCLES, PAPERS, SCALE_BAND, scaleGradient, statusOf, volColor } from './muscleData';
import { useDark } from './theme';

export interface MuscleVolume {
  since: string; until: string; days: number;
  muscles: Record<string, number>;
  library_muscles: string[];
  /** Muscles some non-cardio exercise credits at DIRECT_CREDIT (0.75) or more — i.e. trainable directly. */
  direct_muscles: string[];
  sessions: number; total_sets: number;
}

const STATUS_WORD = {
  none: 'no sets this week',
  under: 'under the goal band',
  in: 'in the goal band',
  over: 'past the goal band',
} as const;

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

export default function MuscleMap({ data, days, onDays }: {
  data: MuscleVolume | null;
  days: number;
  onDays: (d: number) => void;
}) {
  const dark = useDark();
  // Hover drives the card on a desktop, tap pins it on a phone. Reading hover
  // first means either input works without the two fighting each other.
  const [hover, setHover] = useState<string | null>(null);
  const [pinned, setPinned] = useState<string | null>(null);
  const active = hover ?? pinned;

  const weeks = data && data.days >= 14 ? Math.round(data.days / 7) : 1;
  const vol = useMemo(() => {
    const out: Record<string, number> = {};
    for (const [m, v] of Object.entries(data?.muscles ?? {})) out[m] = Math.round((v / weeks) * 10) / 10;
    return out;
  }, [data?.muscles, weeks]);
  // A muscle no library exercise trains directly (credit >= 0.75, see
  // activation.mjs) can only ever collect partial credit from other lifts, so a shortfall there is the library's
  // limitation and not a training gap. Marked rather than scored. Guarded on a
  // non-empty list so nothing is flagged while the first fetch is still out.
  const direct = useMemo(() => new Set(data?.direct_muscles ?? []), [data?.direct_muscles]);
  const indirectOnly = (m: string) => direct.size > 0 && !direct.has(m);
  const bodyFill = dark ? '#2e2e2b' : '#d8d5cb';
  const jointFill = dark ? '#3a3a36' : '#c5c2b8';

  const fillFor = (m: string) => {
    const info = MUSCLES[m];
    if (!info) return dark ? GREY.dark : GREY.light;
    return volColor(vol[m] ?? 0, info.lo, info.hi, dark);
  };

  // Muscles the library trains that this diagram has no region for — surfaced
  // rather than silently dropped, so a new custom exercise can't quietly vanish
  // from the volume picture.
  const unmapped = useMemo(() => {
    const drawn = new Set(REGIONS.map((r) => r[0]));
    return (data?.library_muscles ?? []).filter((m) => !drawn.has(m));
  }, [data?.library_muscles]);

  const noDirect = useMemo(
    () => Object.keys(MUSCLES).filter((m) => direct.size > 0 && !direct.has(m)),
    [direct]);

  const plain = (list: Shape[], fill: string) =>
    list.map(([view, d, mir], i) => {
      const p = (k: string, extra?: string) => <path key={k} d={d} fill={fill} transform={extra} />;
      return [p(`${i}`), mir ? p(`${i}m`, `translate(${MIRROR_AXIS[view]},0) scale(-1,1)`) : null];
    });

  const region = ([m, view, d, mir]: Region, i: number) => {
    const info = MUSCLES[m];
    const v = vol[m] ?? 0;
    const on = active === m;
    // The ramp is deliberately non-monotonic — it reds out at both ends — so a
    // muscle well past its band lands on nearly the same orange as one well
    // short of it. Hatching the over-band ones keeps "too much" readable as
    // something other than "too little", without colour having to carry it.
    const over = info ? statusOf(v, info.lo, info.hi) === 'over' : false;
    const label = `${info?.label ?? m}: ${fmt(v)} of ${info ? `${info.lo}–${info.hi}` : '?'} weekly sets`;
    const p = (k: string, extra?: string) => (
      <path
        key={k} d={d} transform={extra} fill={fillFor(m)}
        stroke={on ? (dark ? '#ffffff' : '#0b0b0b') : dark ? '#1a1a19' : '#fcfcfb'}
        strokeWidth={on ? 1.6 : indirectOnly(m) ? 1 : 0.6}
        strokeDasharray={indirectOnly(m) && !on ? '2 1.6' : undefined}
        style={{ cursor: 'pointer' }}
        onPointerEnter={() => setHover(m)}
        onPointerLeave={() => setHover((h) => (h === m ? null : h))}
        onClick={() => setPinned((s) => (s === m ? null : m))}
      >
        <title>{label}</title>
      </path>
    );
    const hatch = (k: string, extra?: string) => (
      <path key={k} d={d} transform={extra} fill="url(#over-hatch)" pointerEvents="none" />
    );
    return [
      p(`${i}`), mir ? p(`${i}m`, `translate(${MIRROR_AXIS[view]},0) scale(-1,1)`) : null,
      over ? hatch(`${i}h`) : null,
      over && mir ? hatch(`${i}mh`, `translate(${MIRROR_AXIS[view]},0) scale(-1,1)`) : null,
    ];
  };

  const info = active ? MUSCLES[active] : null;
  const activeVol = active ? vol[active] ?? 0 : 0;
  const status = info ? statusOf(activeVol, info.lo, info.hi) : 'none';

  return (
    <>
      <div className="chips" style={{ justifyContent: 'center' }}>
        {([7, 28] as const).map((d) => (
          <button key={d} className={'chip' + (days === d ? ' on' : '')} onClick={() => onDays(d)}>
            {d === 7 ? 'Last 7 days' : '4-week avg'}
          </button>
        ))}
      </div>
      <svg
        viewBox={`0 0 ${VIEWBOX.w} ${VIEWBOX.h}`}
        className="musclemap"
        role="img"
        aria-label="Weekly training volume by muscle, front and back"
        onClick={(e) => { if (e.target === e.currentTarget) setPinned(null); }}
      >
        <defs>
          <pattern id="over-hatch" width="3" height="3" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <line x1="0" y1="0" x2="0" y2="3" stroke={dark ? '#1a1a19' : '#fcfcfb'} strokeWidth="1.1" opacity="0.75" />
          </pattern>
        </defs>
        {plain(BODY, bodyFill)}
        {plain(NEUTRAL, jointFill)}
        {REGIONS.map(region)}
        <text x={55} y={222} className="mapcap">FRONT</text>
        <text x={165} y={222} className="mapcap">BACK</text>
      </svg>

      <div className="maplegend" aria-hidden="true">
        <span className="nokey"><i style={{ background: dark ? GREY.dark : GREY.light }} />not trained</span>
        <div className="grow">
          <div className="ramp" style={{ background: `linear-gradient(90deg, ${scaleGradient(dark)})` }}>
            <i className="band" style={{ left: `${SCALE_BAND.from}%`, width: `${SCALE_BAND.to - SCALE_BAND.from}%` }} />
            <i className="overhatch" style={{ left: `${SCALE_BAND.to}%` }} />
          </div>
          <div className="ramprow">
            <span>under</span>
            <span style={{ left: `${(SCALE_BAND.from + SCALE_BAND.to) / 2}%` }}>goal band</span>
            <span>over</span>
          </div>
        </div>
      </div>

      {info && active ? (
        <div className="mapcard">
          <div className="row">
            <b className="grow">{info.label}</b>
            <span className="bignum" style={{ fontSize: '1.15rem' }}>{fmt(activeVol)}</span>
            <span className="mut">sets</span>
          </div>
          <div className="sub">
            {STATUS_WORD[status]} · goal {info.lo === 0 ? `up to ${info.hi}` : `${info.lo}–${info.hi}`} sets/week
          </div>
          <div className={'evpill ' + info.evidence}>{EVIDENCE_LABEL[info.evidence]}</div>
          {indirectOnly(active) && (
            <div className="evpill nodirect">
              No exercise in your library trains this directly — it can only pick up partial credit
              from other lifts, so falling short here is the library’s limit, not yours.
            </div>
          )}
          <p className="sub" style={{ marginTop: 8 }}>{info.why}</p>
          <div className="papers">
            {info.papers.map((id) => {
              const p = PAPERS[id];
              return (
                <div key={id} className="paper">
                  {/* full citation on the title so the link text can stay short */}
                  <a href={p.url} target="_blank" rel="noopener noreferrer" title={p.cite}>{p.short} ↗</a>
                  <div className="sub">{p.finding}</div>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <p className="sub" style={{ textAlign: 'center', margin: '6px 2px 0' }}>
          {data && data.sessions > 0
            ? `${data.sessions} session${data.sessions === 1 ? '' : 's'} · ${data.total_sets} sets logged ${data.since} → ${data.until}${weeks > 1 ? ` — shown as a per-week average over ${weeks} weeks` : ''}. Tap a muscle for its volume, its goal, and the research behind it.`
            : `No finished lifting sessions in the last ${data?.days ?? 7} days — every muscle is grey. Tap one anyway to read its target and the evidence for it.`}
        </p>
      )}

      {noDirect.length > 0 && (
        <p className="sub" style={{ marginTop: 6 }}>
          Dotted outline — no direct exercise for your equipment: {noDirect.map((m) => MUSCLES[m].label).join(', ')}.
        </p>
      )}

      {unmapped.length > 0 && (
        <p className="sub" style={{ marginTop: 6 }}>Not on the diagram: {unmapped.join(', ')}.</p>
      )}
    </>
  );
}
