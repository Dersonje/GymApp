// Guards for the Trends body map: that every muscle the exercise library can
// train is actually drawable and has a goal, that the colour scale says what
// the legend claims, and that no path has drifted off its half of the figure.
//
// The geometry is the easiest thing here to break silently — a mistyped
// coordinate still renders, just in the wrong place — so the coordinate checks
// are worth as much as the data ones.
//
// Run: node scripts/muscle-map.test.mjs   (Node 24 strips the .ts types)
import { BODY, MIRROR_AXIS, NEUTRAL, REGIONS, VIEWBOX } from '../web/src/muscleGeometry.ts';
import { MUSCLES, PAPERS, SCALE_BAND, scaleGradient, statusOf, volColor } from '../web/src/muscleData.ts';
import { HIP_EXERCISES } from './_hip-exercises.mjs';
import { deltHeads, splitShoulderCredit } from '../web/src/delts.mjs';
import { exerciseCredits, diffTargeting, activationScores } from '../web/src/swapDiff.ts';

let fail = 0;
function check(label, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) { fail++; console.log(`  FAIL ${label}\n       got ${JSON.stringify(got)} want ${JSON.stringify(want)}`); }
  else console.log(`  ok   ${label}`);
}

// The free-exercise-db taxonomy the seeded library uses. A muscle appearing in
// the data that isn't here shows up as a footnote in the UI rather than being
// dropped, but it should be drawn properly instead — so pin the list.
// Note "shoulders" is absent: the server splits every shoulder exercise across
// the three deltoid heads (web/src/delts.mjs), so the taxonomy the map draws has
// the heads and never the lump.
const LIBRARY = [
  'abdominals', 'abductors', 'adductors', 'biceps', 'calves', 'chest', 'forearms',
  'front delt', 'glutes', 'hamstrings', 'lats', 'lower back', 'middle back', 'neck',
  'quadriceps', 'rear delt', 'side delt', 'traps', 'triceps',
];

console.log('coverage');
const drawn = new Set(REGIONS.map((r) => r[0]));
check('every library muscle has a region on the map', LIBRARY.filter((m) => !drawn.has(m)), []);
check('every library muscle has a goal band', LIBRARY.filter((m) => !MUSCLES[m]), []);
check('no region draws a muscle with no goal', [...drawn].filter((m) => !MUSCLES[m]), []);
check('no goal exists for a muscle with no region', Object.keys(MUSCLES).filter((m) => !drawn.has(m)), []);
check('every cited paper id resolves', [...new Set(Object.values(MUSCLES).flatMap((i) => i.papers))].filter((id) => !PAPERS[id]), []);
check('every paper link is a resolvable doi', Object.entries(PAPERS).filter(([, p]) => !p.url.startsWith('https://doi.org/10.')).map(([k]) => k), []);
// The card shows `short` and keeps the full citation on the link title; a paper
// missing either loses attribution in one place or the other.
check('every paper has a short form and a full citation', Object.entries(PAPERS).filter(([, p]) => !p.short || !p.cite).map(([k]) => k), []);
check('every short form names a year', Object.entries(PAPERS).filter(([, p]) => !/\b(19|20)\d\d\b/.test(p.short)).map(([k]) => k), []);
check('every goal band is ordered lo <= hi', Object.entries(MUSCLES).filter(([, i]) => i.lo > i.hi).map(([k]) => k), []);

// The seeded library's equipment filter leaves free-exercise-db with no
// abductor-primary exercise at all and no loaded adductor work, so the map
// scored two muscles as a shortfall nothing in the library could fix.
// _hip-exercises.mjs is the fix; losing it would silently reopen the hole.
console.log('equipment coverage');
const hipPrimary = new Set(HIP_EXERCISES.flatMap((e) => e.primary));
check('abductors have a direct exercise', hipPrimary.has('abductors'), true);
check('adductors have a direct exercise', hipPrimary.has('adductors'), true);
check('at least one abductor exercise needs no equipment',
  HIP_EXERCISES.some((e) => e.primary.includes('abductors') && e.equipment === 'body only'), true);
check('every muscle these exercises name is on the map',
  HIP_EXERCISES.flatMap((e) => [...e.primary, ...e.secondary]).filter((m) => !MUSCLES[m]), []);
check('every added exercise has instructions',
  HIP_EXERCISES.filter((e) => !e.instructions || e.instructions.length < 3).map((e) => e.id), []);

// The library tags all three deltoid heads as one muscle. Mis-routing an
// exercise here is invisible on the map — the total still looks right — so the
// lifts that define each head are pinned individually.
console.log('deltoid heads');
check('a lateral raise is side-delt only', deltHeads('Side Lateral Raise'), { side: 1 });
check('a bench press is front-delt only', deltHeads('Barbell Bench Press - Medium Grip'), { front: 1 });
check('an overhead press is front-led but shares the side head',
  deltHeads('Standing Military Press'), { front: 1, side: 0.5 });
check('a rear delt raise is rear-delt only', deltHeads('Seated Bent-Over Rear Delt Raise'), { rear: 1 });
check('a bent-over row feeds the rear head', deltHeads('Bent Over Barbell Row'), { rear: 1 });
// "Upright Barbell Row" has a word wedged into the middle of the name and used
// to fall through to the row rule, crediting the rear head for side-delt work.
check('an upright row is a side-delt lift even with a word in the middle',
  deltHeads('Upright Barbell Row'), { side: 1, front: 0.5 });
check('a push-up is front-delt only', deltHeads('Pushups'), { front: 1 });
check('an unrelated exercise is not a shoulder lift', deltHeads('Barbell Squat'), null);
check('credit scales with the primary/secondary weighting',
  splitShoulderCredit('Standing Military Press', 0.5), { 'front delt': 0.5, 'side delt': 0.25 });
check('every head a rule names is a muscle on the map',
  [...new Set(Object.keys({ ...deltHeads('Standing Military Press'), ...deltHeads('Seated Bent-Over Rear Delt Raise') }))]
    .map((h) => ({ front: 'front delt', side: 'side delt', rear: 'rear delt' })[h])
    .filter((m) => !MUSCLES[m]), []);

// The swap panel's per-muscle diff. The head expansion is the part worth
// pinning: without it a press-for-raise swap collapses to a useless
// "= shoulders" — the exact information the panel exists to surface.
console.log('swap targeting diff');
const kinds = (cur, cand) => Object.fromEntries(diffTargeting(cur, cand).map((d) => [d.muscle, d.kind]));
{
  const press = exerciseCredits('Standing Military Press', ['shoulders'], ['triceps']);
  const raise = exerciseCredits('Side Lateral Raise', ['shoulders'], []);
  const d = kinds(press, raise);
  check('press -> lateral raise: the front delt drops (1.0 -> 0.25)', d['front delt'], 'down');
  check('press -> lateral raise: the side delt steps UP (0.5 -> 1)', d['side delt'], 'up');
  check('press -> lateral raise: the rear delt is new (Campos: 24% MVIC)', d['rear delt'], 'up');
  check('press -> lateral raise: triceps are dropped', d.triceps, 'gone');
}
{
  const squat = exerciseCredits('Barbell Squat', ['quadriceps'], ['glutes', 'hamstrings', 'lower back', 'calves']);
  const lunge = exerciseCredits('Dumbbell Lunges', ['quadriceps'], ['glutes', 'hamstrings', 'calves']);
  const d = kinds(squat, lunge);
  check('squat -> lunge: quads unchanged', d.quadriceps, 'same');
  check('squat -> lunge: lower back drops off', d['lower back'], 'gone');
  check('squat -> lunge: hamstrings go UP (squats barely grow them, Kubo 2019)', d.hamstrings, 'up');
}
{
  // secondary -> primary promotion and the reverse must read as up/down
  const a = exerciseCredits('X', ['chest'], ['triceps']);
  const b2 = exerciseCredits('Y', ['triceps'], ['chest']);
  const d = kinds(a, b2);
  check('promotion to primary reads as up', d.triceps, 'up');
  check('demotion to secondary reads as down', d.chest, 'down');
  check('a brand-new muscle reads as new', kinds(a, exerciseCredits('Z', ['lats'], []))['lats'], 'new');
}
check('gains sort before losses', diffTargeting({ chest: 1 }, { lats: 1 }).map((d) => d.kind), ['new', 'gone']);

console.log('geometry');
const nums = (d) => d.match(/-?\d+(?:\.\d+)?/g).map(Number);
const xs = (d) => nums(d).filter((_, i) => i % 2 === 0);
const ys = (d) => nums(d).filter((_, i) => i % 2 === 1);
const all = [...BODY.map((s) => ['body', ...s]), ...NEUTRAL.map((s) => ['joint', ...s]), ...REGIONS.map(([m, v, d, r]) => [m, v, d, r])];

check('no path uses a relative command', all.filter(([, , d]) => /[a-z]/.test(d.replace(/e-?\d/g, ''))).map(([m]) => m), []);
check('every path stays inside the viewBox', all.filter(([, , d]) =>
  xs(d).some((x) => x < 0 || x > VIEWBOX.w) || ys(d).some((y) => y < 0 || y > VIEWBOX.h)).map(([m]) => m), []);
// Mirrored halves are authored left-of-centre; one stray coordinate past the
// axis and the pair overlaps itself down the middle of the body.
check('mirrored paths stay on their own half', all.filter(([, view, d, mir]) =>
  mir && Math.max(...xs(d)) > MIRROR_AXIS[view] / 2 + 1).map(([m]) => m), []);
check('front and back figures do not collide', all.filter(([, view, d]) =>
  view === 'front' ? Math.max(...xs(d)) > 100 : Math.min(...xs(d)) < 120).map(([m]) => m), []);

// A region drawn underneath a later one is invisible AND untappable, and the
// figure still looks plausible — the lats once covered the whole rear delt and
// nothing but a browser caught it. Flatten each path, take its centre, and
// require that no later-drawn region of a DIFFERENT muscle contains it.
console.log('occlusion');
function flatten(d) {
  const tok = d.match(/[MLCZ]|-?\d+(?:\.\d+)?/gi) || [];
  const pts = [];
  let i = 0, cur = [0, 0], cmd = '';
  const num = () => Number(tok[i++]);
  while (i < tok.length) {
    if (/[MLCZ]/i.test(tok[i])) { cmd = tok[i++].toUpperCase(); if (cmd === 'Z') continue; }
    if (cmd === 'M' || cmd === 'L') { cur = [num(), num()]; pts.push(cur); }
    else if (cmd === 'C') {
      const [x0, y0] = cur;
      const [x1, y1, x2, y2, x3, y3] = [num(), num(), num(), num(), num(), num()];
      for (let t = 1; t <= 8; t++) {
        const u = t / 8, v = 1 - u;
        pts.push([v*v*v*x0 + 3*v*v*u*x1 + 3*v*u*u*x2 + u*u*u*x3,
                  v*v*v*y0 + 3*v*v*u*y1 + 3*v*u*u*y2 + u*u*u*y3]);
      }
      cur = [x3, y3];
    }
  }
  return pts;
}
const centre = (pts) => [pts.reduce((a, p) => a + p[0], 0) / pts.length, pts.reduce((a, p) => a + p[1], 0) / pts.length];
function inside([x, y], poly) {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}
// draw order, mirrored copies included — exactly what the component renders
const layers = [];
for (const [m, view, d, mir] of REGIONS) {
  layers.push({ m, pts: flatten(d) });
  if (mir) layers.push({ m, pts: flatten(d).map(([x, y]) => [MIRROR_AXIS[view] - x, y]) });
}
const buried = [];
for (let i = 0; i < layers.length; i++) {
  const c = centre(layers[i].pts);
  for (let k = i + 1; k < layers.length; k++)
    if (layers[k].m !== layers[i].m && inside(c, layers[k].pts)) { buried.push(`${layers[i].m} under ${layers[k].m}`); break; }
}
check('no muscle is buried under a later-drawn one', [...new Set(buried)], []);

console.log('colour scale');
const hueOf = (v, m) => { const i = MUSCLES[m]; return volColor(v, i.lo, i.hi); };
const GREY = '#a8a59c';
check('no sets at all is grey, not the bottom of the ramp', hueOf(0, 'chest'), GREY);
// The legend bar is sampled from volColor, so grey appearing in it would mean
// the ramp had collided with the "not trained" state.
check('grey never appears on the legend ramp', scaleGradient().includes(GREY), false);
check('the legend marks the band where the ramp is green',
  scaleGradient().split(', ').filter((st) => st.startsWith('#2f8f42'))
    .map((st) => parseFloat(st.split(' ')[1])).every((p) => p >= SCALE_BAND.from - 4 && p <= SCALE_BAND.to + 4), true);
check('in band is green', hueOf(14, 'chest'), '#2f8f42');
check('at the floor is green', hueOf(10, 'chest'), '#2f8f42');
check('at the ceiling is green', hueOf(20, 'chest'), '#2f8f42');
check('just under the floor is not green', hueOf(9.5, 'chest') === '#2f8f42', false);
check('far over the band goes back to orange-red', hueOf(40, 'chest'), '#d4512d');

console.log('status');
check('zero sets', statusOf(0, 10, 20), 'none');
check('under', statusOf(4, 10, 20), 'under');
check('in band', statusOf(14, 10, 20), 'in');
check('over', statusOf(26, 10, 20), 'over');
// "Not trained" is its own state and must never be scored, not even for the
// neck, whose band starts at zero. The card says in words that zero is fine
// there; the colour must not claim it is a success.
check('an untrained zero-floor muscle greys out, not green', statusOf(0, MUSCLES.neck.lo, MUSCLES.neck.hi), 'none');
check('a trained zero-floor muscle is in band', statusOf(3, MUSCLES.neck.lo, MUSCLES.neck.hi), 'in');
check('calves floor is 12, per Kassiano, not the usual 10', MUSCLES.calves.lo, 12);
check('9 sets of calves is still short', statusOf(9, MUSCLES.calves.lo, MUSCLES.calves.hi), 'under');

console.log('activation scores (library cards)');
check('upright row: side delt leads, traps close behind (McAllister 2013)',
  activationScores('Upright Barbell Row', ['shoulders'], ['traps']).slice(0, 3),
  [{ muscle: 'side delt', score: 75 }, { muscle: 'traps', score: 60 }, { muscle: 'front delt', score: 40 }]);
check('bent-over row: mid back leads, biceps ~half a set (Mannarino 2021)',
  activationScores('Bent Over Barbell Row', ['middle back'], ['biceps', 'lats', 'shoulders']).slice(0, 3).map((a) => `${a.muscle}:${a.score}`),
  ['middle back:100', 'lats:80', 'biceps:45']);
// names no rule knows: since the Dec 2026 pass every library lift has a profile,
// so the tag fallback only serves exercises added later
check('an unprofiled exercise with no tags yields nothing', activationScores('Some Movement Nobody Profiled', [], []), []);
check('an unprofiled exercise falls back to tags 100 / 50',
  activationScores('Some Movement Nobody Profiled', ['lower back'], ['glutes']).map((a) => `${a.muscle}:${a.score}`), ['lower back:100', 'glutes:50']);
check('a profiled strongman lift no longer hands half a set to ten muscles',
  activationScores('Atlas Stones', ['lower back'], ['abdominals', 'adductors', 'biceps', 'calves', 'forearms', 'glutes', 'hamstrings', 'middle back', 'quadriceps', 'traps'])
    .filter((a) => a.score >= 50).map((a) => a.muscle).sort(), ['glutes', 'lower back']);

console.log(fail ? `\n${fail} FAILED` : '\nall passed');
process.exit(fail ? 1 : 0);
