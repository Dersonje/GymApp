// research/out/*.json + verified.json -> rules for the NEW profiles + new PAPERS entries.
//   node merge.mjs            check only (prints problems)
//   node merge.mjs --write    patch web/src/activation.mjs and web/src/muscleData.ts
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
const S = process.env.SCRATCH ?? '/tmp/gymapp-research', R = S + '/research', APP = new URL('../../../web/src/', import.meta.url).pathname;
const OVR = existsJSON(S + '/merge-overrides.json') ?? {};   // { profiles: { id: { credits?, note?, growth?, emg? } }, dropPapers: [] }
function existsJSON(p) { try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return null; } }
const V = JSON.parse(readFileSync(R + '/verified.json', 'utf8'));
const existing = new Map(readFileSync(R + '/papers-existing.txt', 'utf8').trim().split('\n').map((l) => { const [k, , , kind] = l.split(' | '); return [k, kind]; }));
const { final } = JSON.parse(readFileSync(S + '/final-routing.json'));
const MUSCLES = new Set(['abdominals', 'abductors', 'adductors', 'biceps', 'calves', 'chest', 'forearms', 'glutes', 'hamstrings', 'lats', 'lower back', 'middle back', 'neck', 'quadriceps', 'traps', 'triceps', 'front delt', 'side delt', 'rear delt']);
const OK = { growth: ['growth', 'both'], emg: ['emg', 'both'] };
const problems = [], fixes = [], rules = [], usedPapers = new Set();
// findings whose sample-size number is not in the checked quote: drop the number, keep the claim
for (const [k, [from, to]] of Object.entries(OVR.findings ?? {})) { const p = V.papers[k]; if (!p?.finding.includes(from)) throw new Error('finding edit ' + k); p.finding = p.finding.replace(from, to); p.flags = []; }
const drop = new Set(OVR.dropPapers ?? []);
const kindOf = (k) => V.papers[k]?.kind ?? existing.get(k);
for (const f of readdirSync(R + '/out').filter((f) => f.endsWith('.json')).sort()) {
  const g = f.slice(0, -5); const d = JSON.parse(readFileSync(`${R}/out/${f}`, 'utf8'));
  const map = (k) => V.keymap[`${g}/${k}`] ?? (existing.has(k) ? k : null);
  for (const m of d.movements) {
    const id = String(m.profile).replace(/^NEW:/, ''); const o = OVR.profiles?.[id] ?? {};
    const want = Object.entries(final).filter(([, t]) => t === 'NEW:' + id).map(([n]) => n).sort();
    const got = [...(m.applies_to ?? [])].sort();
    if (JSON.stringify(want) !== JSON.stringify(got)) problems.push(`${id}: applies_to differs (want ${want.length}, got ${got.length}: ${got.filter((n) => !want.includes(n)).join(', ')} / missing ${want.filter((n) => !got.includes(n)).join(', ')})`);
    const credits = o.credits ?? m.credits ?? {};
    for (const [mu, v] of Object.entries(credits)) {
      if (!MUSCLES.has(mu)) problems.push(`${id}: muscle "${mu}"`);
      if (!(v > 0 && v <= 1) || Math.abs(v * 20 - Math.round(v * 20)) > 1e-9) problems.push(`${id}: credit ${mu}=${v}`);
    }
    const line = (side) => {
      const src = o[side] ?? m[side] ?? { status: 'none', papers: [] };
      const papers = (src.papers ?? []).map((k) => { const fk = map(k); if (!fk) problems.push(`${id}: ${side} cites unresolved ${k}`); return fk; }).filter((k) => k && !drop.has(k));
      let status = src.status;
      const misfiled = papers.filter((k) => !OK[side].includes(kindOf(k)));
      for (const k of misfiled) { fixes.push(`${id}: ${k} (${kindOf(k)}) moved from ${side} to basis`); basis.add(k); }
      papers.splice(0, papers.length, ...papers.filter((k) => !misfiled.includes(k)));
      if (status !== 'none' && !papers.length) { fixes.push(`${id}: ${side} "${status}" had only misfiled papers -> none`); status = 'none'; }
      if (status === 'none' && papers.length) problems.push(`${id}: ${side} none but cites ${papers}`);
      papers.forEach((k) => usedPapers.add(k));
      const l = { status, papers: status === 'none' ? [] : papers };
      if (side === 'growth' && status === 'direct' && src.measured?.length) l.measured = src.measured.filter((x) => x in credits);
      return l;
    };
    const basis = new Set();
    const growth = line('growth'), emg = line('emg');
    for (const k of [...growth.papers, ...emg.papers]) basis.delete(k);
    basis.forEach((k) => usedPapers.add(k));
    const note = o.note !== undefined ? o.note : m.note;
    rules.push({ id, names: want, credits, growth, emg, basis: [...basis], note, group: g, confidence: m.confidence });
  }
}
// papers to add: verified, used, not already in the app, not flagged
const add = [...usedPapers].filter((k) => V.papers[k]);
for (const k of add) if (V.papers[k].flags?.length) problems.push(`paper ${k}: flags ${V.papers[k].flags.join('; ')}`);
const allNew = Object.values(final).filter((t) => t.startsWith('NEW:')).map((t) => t.slice(4));
for (const id of new Set(allNew)) if (!rules.some((r) => r.id === id)) problems.push(`no research output for ${id}`);
console.log(`${rules.length} profiles, ${add.length} new papers; growth direct/analog/none: ${['direct', 'analog', 'none'].map((s) => rules.filter((r) => r.growth.status === s).length).join('/')}; emg: ${['direct', 'analog', 'none'].map((s) => rules.filter((r) => r.emg.status === s).length).join('/')}`);
console.log(fixes.length ? 'FIXED:\n  ' + fixes.join('\n  ') : '');
console.log(problems.length ? 'PROBLEMS:\n  ' + problems.join('\n  ') : 'no problems');
if (process.argv.includes("--dump")) for (const r of rules) console.log(`${r.id} [${r.growth.status[0]}${r.emg.status[0]}] ${Object.entries(r.credits).map(([m, v]) => m.replace(" ", "_") + v).join(",")} :: ${(r.note ?? "").slice(0, 150)}`);
if (process.argv.includes('--write')) {
  const esc = (n) => n.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
  const q = (s) => `'${String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
  const obj = (o) => '{ ' + Object.entries(o).map(([k, v]) => `${/^[a-z]+$/.test(k) ? k : q(k)}: ${v}`).join(', ') + ' }';
  const ln = (l) => `{ status: '${l.status}', papers: [${l.papers.map(q).join(', ')}]${l.measured?.length ? `, measured: [${l.measured.map(q).join(', ')}]` : ''} }`;
  let block = '  // ---------------- library expansion (2026-12-07): new movement profiles ----------------\n  // Researched to the Dec 2026 brief (docs/evidence-2026-12/expansion): every paper fetched from PubMed,\n  // its quote re-checked against the abstract or open-access text. "none" = searched, nothing found.\n';
  for (const r of rules) block += `  [/^(?:${r.names.map(esc).join('|')})$/i, { id: '${r.id}',\n    credits: ${obj(r.credits)},\n    growth: ${ln(r.growth)},\n    emg: ${ln(r.emg)},${r.basis.length ? `\n    basis: [${r.basis.map(q).join(', ')}],` : ''}${r.note ? `\n    note: ${q(r.note)}` : ''} }],\n`;
  let a = readFileSync(APP + 'activation.mjs', 'utf8'); const anchor = '  // ---------------- library expansion (2026-12-07): routed by exact name ----------------\n';
  if (a.split(anchor).length !== 2 || a.includes('new movement profiles ----')) throw new Error('activation anchor');
  writeFileSync(APP + 'activation.mjs', a.replace(anchor, block + anchor));
  let p = readFileSync(APP + 'muscleData.ts', 'utf8'); const pa = '\nexport const PAPERS: Record<string, Paper> = {\n';
  const ent = add.map((k) => { const x = V.papers[k]; return `  ${k}: {\n    short: ${q(x.short)},\n    kind: '${x.kind}',\n    cite: ${q(x.cite)},\n    url: ${q(x.url)},\n    finding: ${q(x.finding)},\n  },\n`; }).join('');
  if (p.split(pa).length !== 2) throw new Error('papers anchor');
  writeFileSync(APP + 'muscleData.ts', p.replace(pa, pa + (ent ? '  // ---- library expansion, 2026-12-07 (verified against PubMed / Crossref) ----\n' + ent : '')));
  console.log('written');
}
