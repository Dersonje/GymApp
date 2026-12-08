// localDate() (web/src/dates.ts) is the one formatter for "the local calendar
// day" — api.ts todayStr, the offline warm-up, Nutrition's day stepper and
// Today's week strip all go through it. It must give the LOCAL day, not the
// UTC one, which is what toISOString() would give in a US evening.
//
// Run: node scripts/dates.test.mjs
process.env.TZ = 'America/Los_Angeles';
const { localDate } = await import('../web/src/dates.ts');

let fail = 0;
const check = (label, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) { fail++; console.log(`  FAIL ${label}\n       got ${JSON.stringify(got)} want ${JSON.stringify(want)}`); }
  else console.log(`  ok   ${label}`);
};

const evening = new Date(2026, 11, 1, 23, 30); // 1 Dec, 23:30 Pacific = 2 Dec in UTC
check('late evening stays on the local day', localDate(evening), '2026-12-01');
check('…where the UTC day has already flipped', evening.toISOString().slice(0, 10), '2026-12-02');
check('zero-padded month and day', localDate(new Date(2027, 0, 5)), '2027-01-05');
check('defaults to now', localDate(), localDate(new Date()));

console.log(fail ? `\n${fail} FAILED` : '\nall passed');
process.exit(fail ? 1 : 0);
