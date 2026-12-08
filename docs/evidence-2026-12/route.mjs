// Find names the generated rules send to a profile other than the intended one, and record them as aliases.
import { readFileSync, writeFileSync } from 'node:fs';
const R = new URL('.', import.meta.url).pathname;
const D = JSON.parse(readFileSync(R + 'decisions.json', 'utf8'));
const mod = await import(process.argv[2] + '?t=' + Date.now());
const aliases = D.aliases ?? {}; let n = 0; const wrong = [];
for (const [name, want] of Object.entries(D.intended)) {
  const got = mod.activationProfile(name)?.id ?? null;
  if (got !== want) { n++; wrong.push(`${name}: ${got} -> ${want}`); (aliases[want] ??= []).includes(name) || aliases[want].push(name); }
}
D.aliases = aliases;
if (process.argv[3] === '--write') writeFileSync(R + 'decisions.json', JSON.stringify(D, null, 1));
console.log(`${n} misrouted name(s)`); for (const w of wrong) console.log('  ' + w);
