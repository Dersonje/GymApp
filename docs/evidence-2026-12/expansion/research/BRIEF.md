# Research brief — evidence for exercise → muscle credits

## What this is for

A personal gym-tracking app keeps a library of about 1,400 exercises. For each exercise it stores how much ONE working
set counts toward each muscle's weekly hypertrophy volume ("credits"), and shows where those numbers come from.
The owner trains by these numbers, so they must rest on real studies, and every citation must be real.

The model lives in `<repo>/web/src/activation.mjs` (read its header comment and the rules for
your movements). Exercises are grouped into movement **profiles**; a profile's credits apply to every exercise
its name-regex matches. Exercises with no profile fall back to library tags (primary muscle 1.0, secondary 0.5).

Today each profile carries ONE evidence label (growth / emg / estimate). The owner wants two independent
categories per movement instead — **Muscle Growth** (a longitudinal training study measured hypertrophy from
this movement) and **EMG** (a study measured muscle activity during this movement) — and wants every movement
that lacks either one researched. That is your job for the movements in your assignment file.

## Your deliverable

For EVERY profile and EVERY unprofiled exercise in your assignment file:

1. **Growth**: find longitudinal training studies (≥4 weeks) that measured muscle size (MRI, ultrasound
   thickness, CSA, DXA of a limb, or at least girth) after training THIS movement. Record which muscles were
   measured and what happened — including muscles that were measured and did NOT grow.
2. **EMG**: find studies that measured surface/fine-wire EMG of named muscles during THIS movement, ideally
   normalised (%MVIC) or compared between exercises/muscles.
3. **Credits**: propose the credit map, changing a current number only where a study supports the change.
4. If a movement that exists already has papers of one kind cited, you still need to check the other kind, and
   you may add better papers of the same kind.

"This movement" means the same joint action in a comparable position, any implement (a machine or cable version
counts; a pulldown counts for a pull-up). That is `"direct"`. A clearly related but different movement used to
infer (a squat study for a lunge) is `"analog"` — say which movement it really was. Nothing usable after a
real search is `"none"`, and that is a legitimate, useful result: list the queries you tried.

## The credit scale (keep it consistent with the rest of the library)

- 1.00 = a full direct set for that muscle. 0.50 = the set counts as half a set. Steps of 0.05, range (0, 1].
- Anchors already in the library: bench press — chest 1.0, front delt 0.5, triceps 0.4 (growth studies);
  barbell row — middle back 1.0, lats 0.8, biceps 0.45 (a row grew the elbow flexors about half as much as a
  curl); back squat — quadriceps 1.0, glutes 0.85, adductors 0.8, hamstrings 0.1 (MRI: hamstrings did not
  grow); lateral raise — side delt 1.0, front delt 0.25, rear delt 0.25; standing calf raise — calves 1.0,
  seated calf raise — calves 0.4 (seated grew far less).
- Growth data outranks EMG. EMG amplitude is not growth (hip thrusts out-EMG squats on the glutes yet grow them
  about equally), so EMG can rank muscles within a movement and nudge an assisting muscle's credit, but it
  should not push an assisting muscle near 1.0 by itself.
- A muscle that a growth study measured and found NOT to grow from the movement should end up ≤ 0.15.
- The muscle the movement is for normally stays at 1.0 unless growth data says it is a weak stimulus for it
  (the seated calf raise is the precedent). Isometric / timed / explosive work may deserve well under 1.0 for
  everything if the evidence says it is a poor hypertrophy stimulus per set — say so.
- Allowed muscle names (exactly these): abdominals, abductors (glute med/min/TFL), adductors, biceps (all
  elbow flexors incl. brachialis), calves, chest, forearms (wrist/finger flexors and extensors AND
  brachioradialis), glutes (glute max), hamstrings, lats, lower back (erectors), middle back (rhomboids,
  mid/lower traps), neck, quadriceps, traps (upper traps), triceps, front delt, side delt, rear delt.
  Never use "shoulders" — always split into the three deltoid heads.
- If one profile lumps movements the evidence says differ (e.g. `forearm-isolation` covers wrist-flexion
  curls, wrist-extension curls, pronation/supination, finger curls, pinches and a wrist roller), propose a
  split: several movement entries with the same `profile` id plus a new `NEW:<id>`, each with `applies_to`
  listing the exact library exercise names it should cover.
- For unprofiled exercises, group them into as few sensible `NEW:<kebab-id>` profiles as the evidence
  supports (or say they belong under an existing profile id), with `applies_to` listing exact names. Every
  exercise in your assignment must appear in exactly one movement entry.

## Citation rules — these are strict

A previous research pass with a weaker model produced wrong journals and wrong years, and every citation had
to be re-checked by hand. So:

- **Never cite from memory.** A paper may appear in your output only if you fetched its record in this session
  with the tools below. Copy the PMID and DOI from the fetched record.
- Every paper needs a DOI. If it is not in PubMed, confirm the DOI with `doi.py`. No DOI → do not cite it (you
  may mention it in `unresolved`).
- `finding` must be supported by text you actually read (the abstract, or open-access full text). Put the
  supporting sentence(s) verbatim in `quote`. Every number in `finding` must appear in `quote`.
- Prefer primary studies. A systematic review/meta-analysis is fine as support (`kind: "review"`), but a
  movement only counts as having growth or EMG data when a primary study of it exists.
- If the abstract does not say what you need (EMG values are often only in the Results), try
  `epmc.py --full <PMCID> '<regex>'` for open-access full text. If you still cannot read the number, do not
  invent it — describe the direction of the finding only.
- Existing papers are listed in `papers-existing.txt` (key | short | DOI | finding). Reuse those keys instead
  of re-adding the same paper. You may cite an existing key for a movement it is not attached to yet.

## Tools (all rate-limited and shared with nine other agents — just call them, don't parallelise heavily)

Run from any directory with `python3`:

- `python3 TOOLS/pm.py "<PubMed query>" [max]` — PubMed search (use field tags like `[tiab]`, quoted phrases,
  AND/OR). Start here.
- `python3 TOOLS/abs.py PMID[,PMID...]` — citation block + abstract. Read every paper you cite with this.
- `python3 TOOLS/epmc.py "<query>" [max]` — Europe PMC search (works best with quoted phrases; use it when
  PubMed misses a journal). `python3 TOOLS/epmc.py --full PMC123 '<regex>'` — open-access full text, filtered.
- `python3 TOOLS/doi.py <doi>` / `python3 TOOLS/doi.py --find "<title>"` — Crossref, for papers not in PubMed.

`TOOLS` = `<scratchpad>/research/tools`

Budget: roughly 3–8 searches per movement. Batch abstracts (several PMIDs per `abs.py` call). Do not use any
other network source, and do not modify anything under `<repo>` — this is read-only research.

## Output — write ONE JSON file, then reply briefly

Write strict JSON (parseable by `python3 -m json.tool`) to
`<scratchpad>/research/out/<your-group>.json`:

```json
{
  "group": "<your-group>",
  "papers": {
    "andrushko2018": {
      "pmid": "29357520",
      "doi": "10.1152/japplphysiol.00971.2017",
      "kind": "growth",
      "finding": "Four weeks of eccentric wrist-flexion training, 3 days a week, grew the trained wrist flexors 7.1% (ultrasound thickness) against -3.7% in controls.",
      "quote": "Muscle thickness differed between groups for the immobilized (training: 2.8% vs. control: -3.2%; P = 0.01) and nonimmobilized wrist flexors (training: 7.1% vs. control: -3.7%; P = 0.02).",
      "source_read": "abstract"
    }
  },
  "movements": [
    {
      "profile": "forearm-isolation",
      "applies_to": ["Palms-Up Barbell Wrist Curl Over A Bench", "Seated Palm-Up Barbell Wrist Curl"],
      "growth": { "status": "direct", "papers": ["andrushko2018"], "measured": ["forearms"], "summary": "one sentence" },
      "emg": { "status": "none", "papers": [], "summary": "one sentence" },
      "searches": ["(\"wrist curl\"[tiab]) AND (electromyograph*[tiab] OR EMG[tiab])"],
      "credits": { "forearms": 1.0 },
      "changes": [],
      "note": "Text for the exercise's library card, ≤ 40 words, plain language, or null.",
      "confidence": "medium"
    }
  ],
  "unresolved": ["anything you could not settle, or a paper you believe exists but could not fetch"]
}
```

Field rules:
- paper key: first author's surname lowercased (ASCII) + year, e.g. `kubo2019`; add a letter if it collides.
- `kind`: `growth` (longitudinal, size measured) | `emg` | `biomech` (moment arms, modelling) | `review`.
- `source_read`: `abstract` or `fulltext`.
- `profile`: an existing id from your assignment, or `NEW:<kebab-id>`. `applies_to` is required for NEW
  profiles and for splits; omit it when the entry covers the whole existing profile.
- `growth.status` / `emg.status`: `direct` | `analog` | `none`. `papers` lists keys (yours or existing).
  `growth.measured` = muscles (allowed names) whose size a direct growth study of this movement measured.
- `credits`: the COMPLETE proposed map (not just the changes). `changes`: one item per number that differs
  from today — `{ "muscle", "from", "to", "paper", "why" }` (`from` is null for a new muscle or new profile).
- `searches`: required whenever a status is `none`.
- `confidence`: `high` (direct growth data on the main muscles) | `medium` | `low`.

Then reply with at most 200 words: how many movements got growth data / EMG data / neither, the three to five
most consequential credit changes, and anything in `unresolved`. The JSON file is the deliverable; do not paste
it into your reply.

## Addendum for this pass (December 2026, library expansion)

- The December pass above is done; its results are in `activation.mjs` and `papers-existing.txt`. This pass covers
  only NEW profiles for exercises just added to the library (cable/machine/band/kettlebell work and an open dataset
  of bodyweight, gymnastics and conditioning movements). Your assignment file is
  `RESEARCH/assign/<your-group>.txt`; every entry is `NEW:<id>` with its exact member names — keep the id and the
  names exactly as given (do not move names between profiles; if one clearly belongs elsewhere, say so in
  `unresolved`).
- `papers-existing.txt` lines are `key | short | DOI | kind | finding`. Reuse those keys wherever they apply — an
  existing growth study of a closely related movement is the usual `analog` evidence.
- The dataset tags in the assignment are hints only; use the allowed muscle names from the brief, never
  "shoulders", never hip flexors / serratus / rotator cuff / tibialis (untracked — a movement that trains only
  untracked muscles gets small or empty credits and a note saying so; `{}` is allowed, as `arm-drill` does).
- Isometric holds, gymnastics skills, throws, slams and combination movements ("lunge to curl") are legitimate
  profiles: search properly, and where no study exists, say `none` and estimate conservatively from the nearest
  measured movement, explaining in the note. A combination set credits each part as roughly one set of a light
  version of it (the weaker part limits the load).
- `RESEARCH` = `<scratchpad>/research`. Do not read or write anything else under
  that scratchpad except your own output file, and do not modify `<repo>`.
