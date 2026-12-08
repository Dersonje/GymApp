# Evidence pass, December 2026

Provenance for the growth / EMG statuses and credits in `web/src/activation.mjs` and the papers added to
`web/src/muscleData.ts` on 2026-12-03.

- `agents/*.json` — raw output of the ten research agents (one per movement family): every paper with the
  verbatim quote that supports its finding, every movement with its proposed credits and the reason for each change.
- `verified.json` — each paper re-fetched from PubMed (or Crossref when not indexed): citation rebuilt from that
  record, quote checked against the abstract / open-access full text, flags where the match was not verbatim.
- `decisions.json` — what was applied, after review (`finalize.py` holds the overrides and why).
- `activation.before.mjs` — the credits file as it was before the pass.
- `BRIEF.md`, `tools/`, `verify.py`, `merge.py`, `finalize.py`, `gen.mjs`, `route.mjs` — the brief the agents
  worked to and the scripts used. They ran from a scratch directory and are kept for reference, not wired to run from here.

Limits: most papers were read as abstracts only; several relevant papers have no DOI and were left out (listed under
`unresolved` in the agent files); credits for movements with no study of their own remain estimates.
