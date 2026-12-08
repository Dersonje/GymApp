const fs = require('fs'); const S = process.argv[2];
const SYN = [[/\bdb\b/g, 'dumbbell'], [/\bbb\b/g, 'barbell'], [/ez[\s-]?bar|e-z curl bar|e-z bar|sz[\s-]?bar/g, 'ezbar'], [/pull[\s-]?ups?/g, 'pullup'], [/chin[\s-]?ups?/g, 'chinup'],
  [/push[\s-]?ups?/g, 'pushup'], [/sit[\s-]?ups?/g, 'situp'], [/step[\s-]?ups?/g, 'stepup'], [/\bflyes?\b|\bflies\b/g, 'fly'], [/\bkettlebells?\b/g, 'kettlebell'], [/\blying\b/g, 'lying'],
  [/cable[\s-]machine|\bcable\b|pulley|low-pulley|high-pulley/g, 'cable'], [/\bbands?\b|resistance band/g, 'band'], [/\bleverage\b|\blever\b/g, 'machine'], [/\bsmith machine\b/g, 'smith'],
  [/\bcrunches\b/g, 'crunch'], [/\bdumbbells\b/g, 'dumbbell'], [/\braises\b/g, 'raise'], [/\bcurls\b/g, 'curl'], [/\brows\b/g, 'row'], [/\bpresses\b/g, 'press'], [/\bsquats\b/g, 'squat'], [/\blunges\b/g, 'lunge'], [/\bextensions\b/g, 'extension'], [/\bdeadlifts\b/g, 'deadlift'], [/\bshrugs\b/g, 'shrug']];
const STOP = new Set(['with', 'the', 'a', 'on', 'of', 'and', 'to', 'exercise', 'version', 'in', 'from', 'an', 'for', 'or', 'attachment']);
const toks = (n) => { let s = n.toLowerCase().replace(/[()]/g, ' '); for (const [r, t] of SYN) s = s.replace(r, t); return s.replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter((w) => w && !STOP.has(w)); };
const key = (n) => [...new Set(toks(n))].sort().join(' ');
const lib = JSON.parse(fs.readFileSync(S + '/libnow.json'));
const libK = new Map(lib.map((e) => [key(e.name), e.name]));
const X = JSON.parse(fs.readFileSync(S + '/dl-oed/all.json')).exercises.filter((e) => ['strength', 'plyometrics'].includes(e.category));
const jac = (a, b) => { const A = new Set(a), B = new Set(b); let i = 0; A.forEach((x) => B.has(x) && i++); return i / (A.size + B.size - i); };
const libT = lib.map((e) => ({ n: e.name, t: toks(e.name) }));
const out = { dup: [], review: [], new: [] };
for (const e of X) {
  const names = [e.text.en.name, ...(e.text.en.aliases || [])];
  const exact = names.map((n) => libK.get(key(n))).find(Boolean);
  if (exact) { out.dup.push([e.id, e.text.en.name, exact]); continue; }
  let best = { s: 0 }; for (const n of names) for (const l of libT) { const s = jac(toks(n), l.t); if (s > best.s) best = { s, l: l.n, via: n }; }
  (best.s >= 0.5 ? out.review : out.new).push([e.id, e.text.en.name, best.l, +best.s.toFixed(2), (e.text.en.aliases || []).join('/')]);
}
fs.writeFileSync(S + '/dedupe.json', JSON.stringify(out, null, 0));
console.log(X.length, 'training; exact dup', out.dup.length, '; review', out.review.length, '; new', out.new.length);
// ---- pass 2: equipment-aware ----
const PRI = [['smith-machine', 'machine'], ['barbell', 'barbell'], ['ez-bar', 'e-z curl bar'], ['trap-bar', 'other'], ['dumbbell', 'dumbbell'], ['kettlebell', 'kettlebells'], ['cable-machine', 'cable'],
  ['machine', 'machine'], ['resistance-band', 'bands'], ['medicine-ball', 'medicine ball'], ['stability-ball', 'exercise ball'], ['bosu-ball', 'exercise ball'], ['weight-plate', 'other'], ['sandbag', 'other'],
  ['sled', 'other'], ['tire', 'other'], ['sledgehammer', 'other'], ['battle-rope', 'other'], ['ab-wheel', 'other'], ['suspension-trainer', 'other'], ['gymnastic-rings', 'other']];
const eqOf = (e) => (PRI.find(([k]) => e.equipment.includes(k)) || [0, 'body only'])[1];
const libEq = new Map(lib.map((e) => [e.name, e.equipment]));
const nameEq = (n) => { const t = toks(n); return t.includes('barbell') ? 'barbell' : t.includes('dumbbell') ? 'dumbbell' : t.includes('kettlebell') ? 'kettlebells' : t.includes('cable') ? 'cable' : t.includes('band') ? 'bands' : t.includes('machine') || t.includes('smith') ? 'machine' : null; };
const compat = (a, b) => a === b || b === 'other' || b == null || a === 'other' || (a === 'body only' && b === 'body only');
const byId = new Map(X.map((e) => [e.id, e]));
const rev2 = [], new2 = [...out.new];
for (const r of out.review) {
  const e = byId.get(r[0]); const a = eqOf(e); const b = nameEq(r[2]) ?? libEq.get(r[2]);
  if (!compat(a, b)) new2.push(r); else rev2.push([...r, a, b]);
}
fs.writeFileSync(S + '/dedupe2.json', JSON.stringify({ dup: out.dup, review: rev2, new: new2, eq: Object.fromEntries(X.map((e) => [e.id, eqOf(e)])) }));
console.log('pass2: review', rev2.length, 'new', new2.length);
// ---- pass 3: pairs for judging ----
{
  const lines = rev2.map((r) => {
    const e = byId.get(r[0]); const names = [e.text.en.name, ...(e.text.en.aliases || [])];
    const top = libT.map((l) => ({ n: l.n, s: Math.max(...names.map((n) => jac(toks(n), l.t))) })).sort((a, b) => b.s - a.s).slice(0, 3);
    return `${r[0]}\t${e.text.en.name}${e.text.en.aliases?.length ? ' [aka ' + e.text.en.aliases.join('; ') + ']' : ''}\t{${eqOf(e)}}\t` + top.map((t) => `${t.n} {${libEq.get(t.n) ?? '-'}}`).join(' | ');
  });
  fs.mkdirSync(S + '/judge', { recursive: true });
  fs.writeFileSync(S + '/judge/pairs.tsv', lines.join('\n') + '\n');
  console.log(lines.slice(0, 3).join('\n'));
}
// ---- pass 4: loose re-check of everything called NEW ----
{
  const V = new Map(fs.readFileSync(S + '/judge/verdicts.tsv', 'utf8').trim().split('\n').map((l) => l.split('\t')).map(([id, v, n]) => [id, [v, n]]));
  for (const id of ['barbell-standing-rollout', 'medicine-ball-rotational-throw', 'band-overhead-triceps-extension']) if (V.get(id)?.[0] === 'DUP') V.set(id, ['NEW']);
  const DROP = new Set(['barbell', 'dumbbell', 'medium', 'grip', 'standing', 'bodyweight', 'body', 'weight', 'machine', 'cable', 'band', 'kettlebell', 'free', 'freehand', 'regular', 'basic', 'conventional', 'traditional', 'bilateral', 'two', 'arm', 'both']);
  const lk = (n) => [...new Set(toks(n).filter((w) => !DROP.has(w)))].sort().join(' ');
  const libL = new Map(); lib.forEach((l) => { const k = lk(l.name); (libL.get(k) || libL.set(k, []).get(k)).push(l); });
  const newIds = [...new2.map((r) => r[0]), ...rev2.filter((r) => V.get(r[0])?.[0] !== 'DUP').map((r) => r[0])];
  const hits = [];
  for (const id of newIds) {
    const e = byId.get(id); const a = eqOf(e);
    for (const n of [e.text.en.name, ...(e.text.en.aliases || [])]) {
      const m = (libL.get(lk(n)) || []).filter((l) => compat(a, nameEq(l.name) ?? l.equipment));
      if (m.length) { hits.push(`${id}\t${e.text.en.name} {${a}} ~ ${m.map((l) => l.name + ' {' + l.equipment + '}').join(' | ')}`); break; }
    }
  }
  fs.writeFileSync(S + '/judge/final-new.json', JSON.stringify({ newIds, dupIds: [...out.dup.map((d) => d[0]), ...[...V].filter(([, v]) => v[0] === 'DUP').map(([k]) => k)] }));
  console.log('NEW total', newIds.length, '; loose-key collisions to review:', hits.length); console.log(hits.join('\n'));
}
