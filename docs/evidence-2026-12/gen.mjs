// One-off generator: rewrites web/src/activation.mjs from the ORIGINAL rules
// (regexes, order and their comments preserved) plus decisions.json — the
// reviewed outcome of the Dec 2026 literature pass.
//
//   node gen.mjs [--out <path>]      default out: gymapp/web/src/activation.mjs
//
// decisions.json:
//   profiles: { <id>: { credits?, growth?, emg?, basis?, note? (null removes) } }   overrides for existing ids
//   added:    [ { id, names: [exact library names], section, credits, growth, emg, basis?, note?, comment? } ]
//   dropped:  [ids]   existing rules to remove (fully replaced by `added` entries)
import { readFileSync, writeFileSync } from 'node:fs';
import { RULES } from '../orig/activation.export.mjs';

const R = new URL('.', import.meta.url).pathname;
const out = process.argv.includes('--out') ? process.argv[process.argv.indexOf('--out') + 1] : new URL('../../web/src/activation.mjs', import.meta.url).pathname;
const D = JSON.parse(readFileSync(R + 'decisions.json', 'utf8'));
const SEARCHED = D.searched ?? 'Dec 2026';

// kind of every paper already in the app before this pass
export const OLD_KIND = {
  acsm2026: 'review', schoenfeld2017: 'review', bazvalle2022: 'review', pelland2025: 'review', krauseneto2025: 'review',
  heaselgrave2019: 'growth', schoenfeld2019: 'growth', kassiano2024: 'growth', larsen2025: 'growth', chaves2020: 'growth',
  pinto2025: 'growth', brandao2020: 'growth', ogasawara2012: 'growth', ogasawara2013: 'growth', kubo2019: 'growth',
  plotkin2023: 'both', mannarino2021: 'growth', gentil2015: 'growth', bourne2017: 'growth', maeo2021: 'growth',
  maeo2023: 'growth', kinoshita2023: 'growth', pedrosa2023: 'growth',
  campos2020: 'emg', coratella2022: 'emg', youdas2010: 'emg', lehman2004: 'emg', marchetti2011: 'emg',
  rodriguezridao2020: 'emg', mcallister2013: 'emg', mcallister2014: 'emg', contreras2015: 'emg', escamilla2002: 'emg',
  kleiber2015: 'emg', escamilla2006: 'emg',
};

// ---- comments that preceded each rule in the original source ----
const src = readFileSync(R + '../orig/activation.mjs', 'utf8').split('\n');
const start = src.findIndex((l) => l.startsWith('const RULES = ['));
const end = src.findIndex((l, i) => i > start && l === '];');
const comments = [];           // per rule index: preceding comment lines
{ let pend = [];
  for (let i = start + 1; i < end; i++) {
    const l = src[i];
    if (/^\s*\/\//.test(l)) pend.push(l);
    else if (/^\s*\[\//.test(l)) { comments.push(pend); pend = []; }
  }
  if (comments.length !== RULES.length) throw new Error(`parsed ${comments.length} rule comments for ${RULES.length} rules`);
}

// ---- formatting ----
const q = (s) => "'" + String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'";
const key = (k) => (/^[a-z_$][\w$]*$/i.test(k) ? k : q(k));
const arr = (a) => '[' + (a ?? []).map(q).join(', ') + ']';
const num = (v) => String(Math.round(v * 20) / 20);
const credits = (c) => '{ ' + Object.entries(c).map(([m, v]) => `${key(m)}: ${num(v)}`).join(', ') + ' }';
const line = (e) => `{ status: ${q(e.status)}, papers: ${arr(e.papers)}${e.measured?.length ? `, measured: ${arr(e.measured)}` : ''} }`;
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

function body(p) {
  const rows = [
    `credits: ${credits(p.credits)},`,
    `growth: ${line(p.growth)},`,
    `emg: ${line({ status: p.emg.status, papers: p.emg.papers })},`,
  ];
  if (p.basis?.length) rows.push(`basis: ${arr(p.basis)},`);
  if (p.note) rows.push(`note: ${q(p.note)},`);
  rows[rows.length - 1] = rows[rows.length - 1].replace(/,$/, '');
  return `{ id: ${q(p.id)},\n    ` + rows.join('\n    ') + ' }';
}

// status of an untouched original profile, from the kinds of the papers it cited
function passthrough(p) {
  const g = (p.basis ?? []).filter((k) => ['growth', 'both'].includes(OLD_KIND[k]));
  const e = (p.basis ?? []).filter((k) => ['emg', 'both'].includes(OLD_KIND[k]));
  const direct = p.evidence === 'growth';
  return {
    id: p.id, credits: p.credits, note: p.note,
    growth: { status: direct ? 'direct' : g.length ? 'analog' : 'none', papers: g, measured: direct ? p.measured ?? [] : [] },
    emg: { status: e.length ? (p.evidence === 'estimate' ? 'analog' : 'direct') : 'none', papers: e },
    basis: (p.basis ?? []).filter((k) => !g.includes(k) && !e.includes(k)),
  };
}

const dropped = new Set(D.dropped ?? []);
const profs = [];              // { re: string, comment: [lines], p }
const seen = new Set();
// exact-name rules first: splits must win over the family pattern they came from
const sections = new Map();
for (const a of D.added ?? []) {
  if (!sections.has(a.section)) sections.set(a.section, []);
  sections.get(a.section).push(a);
}
const outLines = [];
for (const [sec, list] of sections) {
  outLines.push(`  // ---------------- ${sec} ----------------`);
  for (const a of list) {
    if (seen.has(a.id)) throw new Error('duplicate id ' + a.id); seen.add(a.id);
    for (const c of a.comment ?? []) outLines.push('  // ' + c);
    const re = `/^(?:${a.names.map(esc).join('|')})$/i`;
    outLines.push(`  [${re}, ${body(a)}],`);
  }
  outLines.push('');
}
// names a family pattern would send to the wrong profile: routed by exact name to the right one
const aliases = Object.entries(D.aliases ?? {}).filter(([, names]) => names.length);
if (aliases.length) {
  outLines.unshift('');
  for (const [id, names] of aliases.reverse()) outLines.unshift(`  [/^(?:${names.map(esc).join('|')})$/i, ${q(id)}],`);
  outLines.unshift('  // ---------------- routed by exact name: the family pattern would misfile these ----------------');
}
RULES.forEach(([re, p], i) => {
  if (dropped.has(p.id)) { // keep a section header that sat above a dropped rule
    for (const c of comments[i]) if (/-{8,}/.test(c)) outLines.push(c);
    return;
  }
  if (seen.has(p.id)) throw new Error('duplicate id ' + p.id); seen.add(p.id);
  const base = passthrough(p);
  const o = (D.profiles ?? {})[p.id] ?? {};
  const m = { ...base, ...o, id: p.id,
    growth: { ...base.growth, ...(o.growth ?? {}) }, emg: { ...base.emg, ...(o.emg ?? {}) } };
  if (o.note === null) delete m.note;
  for (const c of comments[i]) outLines.push(c);
  outLines.push(`  [${re.toString()}, ${body(m)}],`);
});
for (const [id] of aliases) if (!seen.has(id)) throw new Error('alias to unknown profile ' + id);
for (const id of Object.keys(D.profiles ?? {})) if (!seen.has(id)) throw new Error('decision for unknown profile ' + id);

const header = `// Per-exercise muscle credit: how much ONE working set counts toward each
// muscle's weekly hypertrophy volume.
//
// Lives in web/src (like energy.mjs / delts.mjs) because BOTH sides need it:
// the server sums it into the body map and volume charts, the browser shows it
// as the library's activation bars and the swap panel's diffs. Plain ESM, one
// import, so node and Vite each load it as-is; types in activation.d.mts.
//
// WHAT A NUMBER MEANS: 1.00 = a full direct set for that muscle; 0.50 = the set
// counts as half a set. The 1.0 / 0.5 direct / indirect split is the fractional
// counting Pelland et al. (Sports Med 2025) found fit the dose-response data
// best, and it is still what an exercise with no profile below falls back to
// (primary tags 1.0, secondary tags 0.5, shoulders split by delt head).
//
// WHERE THE NUMBERS COME FROM. Every profile states where it stands on TWO
// independent kinds of evidence (a movement can have both, either or neither):
//   growth — longitudinal training studies that measured muscle size (MRI /
//            ultrasound). E.g. Kubo 2019: full squats grew quads, adductors and
//            glute max, NOT the hamstrings, so a squat credits hamstrings 0.10
//            rather than the tag-based 0.50. \`measured\` lists the muscles such a
//            study of THIS movement measured — including ones that did not grow.
//   emg    — studies that recorded muscle activity during the movement. EMG
//            amplitude is not growth (hip thrusts out-EMG squats on the glutes,
//            yet grow them about equally — Plotkin 2023), so EMG ranks muscles
//            within a movement and is capped well below 1 for helpers.
// Each carries a status: 'direct' (a study of this movement), 'analog' (inferred
// from a closely related movement — the note says which) or 'none' (searched
// ${SEARCHED}, nothing found). \`basis\` holds other support: reviews, biomechanics.
// With neither kind direct, the credits are estimates from biomechanics and the
// nearest measured movement.
// Values are in 0.05 steps. That is finer than most of the evidence: treat the
// second digit as a ranking between exercises, not as a measured quantity.
//
// Rules are ordered; first match on the exercise NAME wins. Exact-name rules
// come first (movements no pattern describes, and splits of a family whose
// members the evidence separates), then specific patterns before general ones
// ("Incline Bench Pull" is a row, not an incline press).

import { splitShoulderCredit } from './delts.mjs';

/** Month the literature behind the growth / EMG statuses was last searched. */
export const EVIDENCE_SEARCHED = ${q(SEARCHED)};

/**
 * @typedef {{ status: 'direct'|'analog'|'none', papers: string[], measured?: string[] }} Line
 * @typedef {{id: string, credits: Record<string, number>, growth: Line, emg: Line, basis?: string[], note?: string}} Profile
 * A rule's second element is a profile, or the id of a profile defined by another rule.
 * @type {Array<[RegExp, Profile | string]>}
 */
const RULES = [
`;

const footer = `];

const round05 = (x) => Math.round(x * 20) / 20;
const BY_ID = Object.fromEntries(RULES.filter(([, p]) => typeof p !== 'string').map(([, p]) => [p.id, p]));

/** The evidence-backed profile for an exercise, or null if none applies. */
export function activationProfile(name) {
  for (const [re, p] of RULES) if (re.test(name)) return typeof p === 'string' ? BY_ID[p] : p;
  return null;
}

const UNPROFILED = { status: 'unprofiled', papers: [] };

/**
 * Muscle -> set credit for one exercise, plus where the numbers came from.
 * A profile wins; otherwise the library tags are used (1.0 / 0.5, shoulders
 * split by delt head) and the result says so.
 */
export function creditInfo(name, primary, secondary) {
  const p = activationProfile(name);
  if (p) {
    const credits = {};
    for (const [m, c] of Object.entries(p.credits)) if (c > 0) credits[m] = round05(c);
    const growth = { status: p.growth.status, papers: p.growth.papers };
    const emg = { status: p.emg.status, papers: p.emg.papers };
    const support = (p.basis ?? []).filter((k) => !growth.papers.includes(k) && !emg.papers.includes(k));
    return {
      credits, profile: p.id, note: p.note ?? null, growth, emg, support,
      // headline label: the strongest kind of evidence a study of THIS movement provides
      evidence: growth.status === 'direct' ? 'growth' : emg.status === 'direct' ? 'emg' : 'estimate',
      basis: [...new Set([...growth.papers, ...emg.papers, ...support])],
      measured: growth.status === 'direct' ? (p.growth.measured ?? []).filter((m) => m in credits) : [],
      noGrowthData: growth.status === 'none', noEmgData: emg.status === 'none',
    };
  }
  const credits = {};
  const add = (m, c) => {
    if (m === 'shoulders') {
      const split = splitShoulderCredit(name, c);
      if (split) {
        for (const [h, v] of Object.entries(split)) credits[h] = Math.max(credits[h] ?? 0, v);
        return;
      }
    }
    credits[m] = Math.max(credits[m] ?? 0, c);
  };
  for (const m of primary) add(m, 1);
  for (const m of secondary) add(m, 0.5);
  return { credits, evidence: 'tags', basis: ['pelland2025'], support: ['pelland2025'], note: null, profile: null,
    growth: UNPROFILED, emg: UNPROFILED, measured: [], noGrowthData: false, noEmgData: false };
}

/** Just the muscle -> credit map. */
export function muscleCredits(name, primary, secondary) {
  return creditInfo(name, primary, secondary).credits;
}

/** A credit at or above this is direct work for that muscle (a raise for the side delt, not a press). */
export const DIRECT_CREDIT = 0.75;

/** Every profile id, in rule order — lets the tests prove no rule is shadowed. */
export const PROFILE_IDS = Object.keys(BY_ID);
`;

writeFileSync(out, header + outLines.join('\n').replace(/\n+$/, '') + '\n' + footer);
console.log(`wrote ${out}: ${seen.size} profiles (${(D.added ?? []).length} exact-name, ${dropped.size} dropped)`);
