// Regression test for the Calendar and Food tabs snapping back to today.
//
// App remounts the active page whenever background revalidation lands fresher
// data, which used to reset the calendar's month state. Future months were worst:
// an unvisited month is never in the offline mirror, so its first fetch always
// counted as "changed" and always triggered the remount.
//
// Run: node scripts/hash-view.test.mjs   (Node 24 strips the .ts types)
import { readHashView, viewSegment, readHashDate, hashPage } from '../web/src/hashView.ts';

const TODAY = '2026-08-25';
let hash = '#/calendar';        // tapping the Calendar tab
let fail = 0;

// Mount (or remount) the page exactly as Calendar.tsx does.
function mount(dateProp) {
  const initial = dateProp && /^\d{4}-\d{2}-\d{2}$/.test(dateProp) ? dateProp : TODAY;
  const v = readHashView(hash);
  const ym = v ? [v.y, v.m] : [Number(initial.slice(0, 4)), Number(initial.slice(5, 7))];
  const sel = readHashView(hash)?.sel ?? initial;
  return { ym, sel };
}
// The effect that mirrors the view into the URL.
const commit = (st) => { hash = `#/calendar/${viewSegment(st.ym[0], st.ym[1], st.sel)}`; };
const step = (st, n) => { let [y, m] = st.ym; m += n; while (m > 12) { m -= 12; y++; } while (m < 1) { m += 12; y--; } st.ym = [y, m]; commit(st); };

function check(label, st, wantYm, wantSel) {
  const ok = `${st.ym}` === `${wantYm}` && st.sel === wantSel;
  if (!ok) fail++;
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${label.padEnd(46)} month=${st.ym.join('-')} sel='${st.sel}' hash=${hash}`);
}

console.log('Scenario: browse to a future month, get remounted repeatedly');
let st = mount(undefined); commit(st);
check('open calendar tab', st, [2026, 8], TODAY);

step(st, 3);                       check('step forward 3 months', st, [2026, 11], TODAY);
st = mount(undefined);             check('REMOUNT (revalidation)', st, [2026, 11], '');
st = mount(undefined);             check('REMOUNT again', st, [2026, 11], '');

st.sel = '2026-11-14'; commit(st); check('tap Nov 14', st, [2026, 11], '2026-11-14');
st = mount(undefined);             check('REMOUNT keeps day too', st, [2026, 11], '2026-11-14');

step(st, 1);                       check('step to Dec (stale sel dropped)', st, [2026, 12], '2026-11-14');
st = mount(undefined);             check('REMOUNT does not snap to Nov', st, [2026, 12], '');

step(st, 14);                      check('step deep into 2028', st, [2028, 2], '');
st = mount(undefined);             check('REMOUNT deep future', st, [2028, 2], '');

console.log('\nScenario: real navigation still works');
hash = '#/calendar';
st = mount(undefined);             check('tab tap resets to today', st, [2026, 8], TODAY);
hash = '#/calendar/2027-03-09';
st = mount('2027-03-09');          check('deep link to a later day', st, [2027, 3], '2027-03-09');

console.log('\nEdge cases');
for (const [h, want] of [['#/calendar', null], ['#/calendar/', null], ['#/calendar/nonsense', null],
                         ['#/calendar/2027-11', { y: 2027, m: 11, sel: '' }],
                         ['#/calendar/2027-11-06', { y: 2027, m: 11, sel: '2027-11-06' }],
                         ['#/calendar/2027-1', null]]) {
  const got = readHashView(h);
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fail++;
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${h.padEnd(26)} -> ${JSON.stringify(got)}`);
}

// The hashchange handler the page installs for real navigations.
function onHash(st) {
  const v = readHashView(hash);
  if (v) { st.ym = [v.y, v.m]; st.sel = v.sel; }
  else if (hash.replace(/^#\/?/, '').split('/')[0] === 'calendar') {
    st.ym = [Number(TODAY.slice(0, 4)), Number(TODAY.slice(5, 7))]; st.sel = TODAY;
  }
  commit(st);
}

console.log('\nScenario: tab tap while browsing (App route is stale, no remount)');
hash = '#/calendar'; st = mount(undefined); commit(st);
step(st, 15);                      check('browse to Nov 2027', st, [2027, 11], TODAY);
hash = '#/calendar'; onHash(st);   check('tap Calendar tab -> today', st, [2026, 8], TODAY);
step(st, 15);                      check('browse away again', st, [2027, 11], TODAY);
hash = '#/calendar/2027-03-09'; onHash(st);
                                   check('deep link mid-browse', st, [2027, 3], '2027-03-09');

// ---- Food tab (Nutrition): same defect, day-only view ----
function nMount() { return { date: readHashDate(hash) ?? TODAY }; }
const nCommit = (st) => { hash = `#/nutrition/${st.date}`; };
function nShift(st, n) {
  const d = new Date(st.date + 'T00:00:00');
  d.setDate(d.getDate() + n);
  st.date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  nCommit(st);
}
function nOnHash(st) {
  const d = readHashDate(hash);
  if (d) st.date = d;
  else if (hashPage(hash) === 'nutrition') st.date = TODAY;
  nCommit(st);
}
function nCheck(label, st, want) {
  const ok = st.date === want;
  if (!ok) fail++;
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${label.padEnd(46)} date=${st.date} hash=${hash}`);
}

console.log('\nScenario: Food tab browsing back through past days');
hash = '#/nutrition';
let n = nMount(); nCommit(n);      nCheck('open Food tab', n, TODAY);
nShift(n, -1);                     nCheck('back one day', n, '2026-08-24');
n = nMount();                      nCheck('REMOUNT (revalidation)', n, '2026-08-24');
n = nMount();                      nCheck('REMOUNT again', n, '2026-08-24');
nShift(n, -5);                     nCheck('back five more days', n, '2026-08-19');
n = nMount();                      nCheck('REMOUNT deep in the past', n, '2026-08-19');
hash = '#/nutrition'; nOnHash(n);  nCheck('tap Food tab -> today', n, TODAY);
nShift(n, -3);                     nCheck('browse away again', n, '2026-08-22');
hash = '#/nutrition/2026-08-20'; nOnHash(n);
                                   nCheck('deep link to a day', n, '2026-08-20');

console.log('\nEdge cases: readHashDate');
for (const [h, want] of [['#/nutrition', null], ['#/nutrition/2026-08-20', '2026-08-20'],
                         ['#/nutrition/2026-08', null], ['#/nutrition/junk', null],
                         ['#/calendar/2026-08-20', '2026-08-20']]) {
  const got = readHashDate(h);
  const ok = got === want;
  if (!ok) fail++;
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${h.padEnd(26)} -> ${JSON.stringify(got)}`);
}

console.log(fail === 0 ? '\nALL PASS' : `\n${fail} FAILURES`);
process.exit(fail ? 1 : 0);
