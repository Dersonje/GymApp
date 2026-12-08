// every new exercise (237 + OED import) -> final profile; report unknown names / leftovers
import { readFileSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { activationProfile, PROFILE_IDS } from '../../../web/src/activation.mjs';
const S = process.env.SCRATCH ?? '/tmp/gymapp-research';
const X = new Map(JSON.parse(readFileSync(S + '/dl-oed/all.json')).exercises.map((e) => [e.id, e]));
const oedNames = JSON.parse(readFileSync(S + '/import-ids.json')).map((id) => X.get(id).text.en.name);
const now = new DatabaseSync(process.env.GYM_DB /* path to a gym.db copy */, { readOnly: true });
const old = new Set(new DatabaseSync(process.env.GYM_OLD_DB /* the pre-expansion library snapshot */, { readOnly: true }).prepare('SELECT id FROM exercises').all().map((r) => r.id));
const fedNew = now.prepare('SELECT id, name FROM exercises').all().filter((e) => !old.has(e.id)).map((e) => e.name);
const all = new Set([...oedNames, ...fedNew]);
const route = {}; const bad = [];
for (const l of readFileSync(S + '/routing.txt', 'utf8').trim().split('\n')) {
  const [t, ns] = l.split('\t');
  if (!t.startsWith('NEW:') && !PROFILE_IDS.includes(t)) bad.push('unknown profile ' + t);
  for (const n of ns.split('; ')) { if (!all.has(n)) bad.push('not a new exercise: ' + n); if (route[n]) bad.push('twice: ' + n); route[n] = t; }
}
const final = {}; const left = [];
for (const n of all) { const t = route[n] ?? activationProfile(n)?.id; if (!t) left.push(n); else final[n] = t; }
writeFileSync(S + '/final-routing.json', JSON.stringify({ final, overrides: route }));
console.log('new exercises', all.size, '| overrides', Object.keys(route).length, '| NEW-profile members', Object.values(final).filter((t) => t.startsWith('NEW:')).length, 'in', new Set(Object.values(final).filter((t) => t.startsWith('NEW:'))).size, 'new profiles');
console.log('problems:', bad); console.log('still unrouted:', left);
