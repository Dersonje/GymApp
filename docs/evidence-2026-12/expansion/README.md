# Library expansion, 7 December 2026

The library went from 482 to 1,397 exercises: 237 more from free-exercise-db (the equipment filter was dropped,
`scripts/full-library.mjs`) and 678 genuinely new ones from the Open Exercises Dataset (`scripts/import-oed.mjs`,
CC BY 4.0, credited on every `OED_` card). Every new exercise has an evidence profile in `web/src/activation.mjs`
and a rep-range class in `web/src/repRanges.mjs`; every OED exercise has its GIF.

- `dedupe/` — how "genuinely new" was decided: `dedupe.cjs` (exact name/alias match, then equipment-aware
  similarity), `pairs.tsv` (460 borderline pairs with their three closest library names), `verdicts.tsv`
  (DUP/NEW per pair from a model pass; every DUP and a sample of NEW were then reviewed by hand — three DUPs
  were overturned, four missed duplicates were added; see the script's pass 4).
- `routing.txt` — exercises whose family pattern misfiled them, or that no pattern reached, routed by exact
  name to an existing profile or to a `NEW:` profile. Any implement of a movement shares its evidence (the
  Dec 2026 brief). `checkroute.mjs` checks every new exercise lands exactly once.
- `research/` — the 37 new profiles: `BRIEF.md` (the Dec 2026 brief + an addendum for this pass), `assign/`,
  the three agents' `out/*.json` (every paper with its verbatim quote, every search for a "none"), and
  `verified.json` from `../verify.py` (each paper re-fetched from PubMed, citation rebuilt from that record,
  quote checked against the abstract).
- `merge.mjs` + `merge-overrides.json` — research -> rules and PAPERS. Reviews or growth papers cited as EMG were
  moved to `basis`; four findings lost a sample-size number that was not in the checked quote.
- `rrassign.mjs` — rep-range classes: the class the profile's existing members use, adjusted for machine /
  cable / band, bodyweight, kettlebell ballistic and timed (dataset `duration`) work.

Limits: as in the December pass, papers were mostly read as abstracts; 23 of the 37 new profiles have no growth
study of the movement and their credits are conservative estimates, said so on each card.

Note (repo cleanup, Dec 2026): `scripts/full-library.mjs` and `scripts/import-oed.mjs` were folded into
`scripts/library-install.mjs`; `data/oed-import-ids.json` now lives at `library/oed-import-ids.json`.
