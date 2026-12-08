# Library audit, 2026-12-07

What was checked: every card in the 1,397-exercise library (tags, equipment, profile routing, rep class), all 152 movement profiles (credits, statuses, notes), and all 297 cited papers (PAPERS + REP_PAPERS).

How:
- Every paper was re-fetched from PubMed or Crossref (records.json). Metadata mismatches: 0 real ones (metacheck.py; 3 flags were benign).
- 2 Haiku reviewers checked the cards: cards-*.flags.tsv.
- 1 Sonnet reviewer checked the profiles: profiles.flags.json.
- 3 Sonnet reviewers checked each paper's finding and every place it is used, against its abstract: cites-*.flags.json.

Fixes applied (apply-fixes.mjs, scripts/tag-fixes-20261207.mjs):
- 9 reroutes, where the card describes a different movement than its name suggests:
  - Flutter Kicks → superman (prone)
  - Leg Lift → glute-kickback
  - Smith Machine Hip Raise → lying-leg-raise
  - Bent Over Low-Pulley Side Lateral → rear-delt-raise
  - 3 Russian twists → trunk-rotation
  - Crab Toe Touch → moving-plank
  - Barbell Snatch Balance → squat
- 10 rep-class moves (hip adductions → iso_lower; pistols and balance squats → unilateral or bodyweight).
- 10 DB tag or equipment fixes (none programmed).
- 33 paper findings rewritten to say only what the abstract (or the verified full text, for li2025) says.
- kubo2007 measured no muscle size: removed from all growth lines, reclassified as biomech, and kept as basis for hop.
- 25 off-movement paper citations removed from "direct" lines. Each line kept other direct studies, except lying-lateral-raise EMG, which became analog.
- 5 credit changes:
  - suspended push-up abs 0.7
  - jump calves 0.15
  - hop calves 0.15
  - close-grip press triceps 0.5
  - chest dip triceps 0.6
- 30 profile notes rewritten or added (estimate notes where no study exists).
- Rep rationales:
  - zourdos2016 replaced by halperin2022.
  - helms2016 and schoenfeld2016 dropped where they did not support the clause.
  - lopez2021 dropped from timed_hold.
  - "light loads work as well" narrowed to ≥40% 1RM (Lasevicius 2018).

Flags rejected, and why:
- Implement variants count as the same movement (brief rule). This covers seated vs bent-over rows, inverted rows, the leg-press calf raise, and the split squat for lunges. Pulldown counts as direct for pull-ups.
- Claims the reviewer could not see in the abstract but that are in it, or in the full text: curl and pushdown percentages, hip-abduction, li2025 circumference numbers, caterisano2002.
- Card "mismatches" where the card text matches the name in context, for example Neck Press, Wind Sprints and Chair Squat.
- schoenfeld2021 "practical claims": the rationales present these as reasoning, not as findings.

Verification:
- 17/17 test files pass.
- Routing diff over all exercises shows only the 9 intended reroutes.
- No programmed exercise's credits changed.
- The routine fingerprint (templates, slots, schedule, workouts, sets) is unchanged.
- DB backup: data/backups/pre-audit-20261207.db.

Note: expansion/merge.mjs regenerates the expansion block. If it is re-run, re-apply apply-fixes.mjs (routing.txt is already updated).

Note (repo cleanup, Dec 2026): the DB corrections from `scripts/tag-fixes-20261207.mjs` now live in
`library/overrides.json` and are applied by every `bin/gym library-install`.
