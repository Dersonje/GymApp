#!/usr/bin/env python3
"""proposed.json (+ my reviewed overrides below) -> decisions.json and papers_final.json."""
import json, os, re, collections
R = os.path.dirname(os.path.abspath(__file__))
P = json.load(open(R + "/proposed.json")); V = json.load(open(R + "/verified.json"))["papers"]
OLD_KIND = dict(acsm2026='review', schoenfeld2017='review', bazvalle2022='review', pelland2025='review', krauseneto2025='review',
  heaselgrave2019='growth', schoenfeld2019='growth', kassiano2024='growth', larsen2025='growth', chaves2020='growth', pinto2025='growth',
  brandao2020='growth', ogasawara2012='growth', ogasawara2013='growth', kubo2019='growth', plotkin2023='both', mannarino2021='growth',
  gentil2015='growth', bourne2017='growth', maeo2021='growth', maeo2023='growth', kinoshita2023='growth', pedrosa2023='growth',
  campos2020='emg', coratella2022='emg', youdas2010='emg', lehman2004='emg', marchetti2011='emg', rodriguezridao2020='emg',
  mcallister2013='emg', mcallister2014='emg', contreras2015='emg', escamilla2002='emg', kleiber2015='emg', escamilla2006='emg')
names = {l.split(": ", 1)[0]: l.rstrip("\n").split(": ", 1)[1].split("; ") for l in open(R + "/names.txt")}
cur = {n: pid for pid, ns in names.items() for n in ns}
unprof = [l.split(" [")[0] for l in open(R + "/unprofiled.txt").read().splitlines()[1:]]

# ---- reviewed overrides ------------------------------------------------------
SPLIT_NEW_ID = {"Finger Curls": "wrist-flexion-curl", "Rope Climb": "rope-climb"}   # a split entry holding this name is a NEW profile
DROP_PAPERS = {"barbalho2020"}                      # conflicts with the MRI trial; author group has had papers questioned
TO_BASIS = {("pull-up", "paoli2016"), ("bent-over-row", "paoli2016"), ("romanian-deadlift", "bourne2017"),
            ("overhead-press", "lanza2024")}        # real, but not a study of THIS movement
STATUS = {("overhead-press", "growth"): "none"}
CREDITS = {"curl": {"forearms": 0.35}}              # Kobayashi 2026 MRI: curls grew the brachioradialis 13.5-17.6%
MEASURED = {"curl": ["biceps", "forearms"]}
REASSIGN = {"Isometric Wipers": "push-up"}          # library: a side-to-side push-up, chest primary
NOTES = {
  "lying-lateral-raise": "Chest-down on a bench with the arm raised to the side is a rear-delt raise, not a lateral raise: EMG puts the rear delt first and the side delt close behind (Reinold 2004).",
  "close-grip-push-up": "Close hands raise triceps and chest activity compared with wide hands (Cogley 2005; Intziegianni 2026).",
  "curl": "All curl styles grow the arm flexors about equally (incline vs preacher +17.6% vs +19.2%, Kobayashi 2026); incline leans slightly to biceps, preacher to brachialis. The same MRI study found curls grow the brachioradialis too, hence the forearm credit.",
  "deadlift": "Thigh thickness grew in a deadlift-only trial, but in untrained men where even hip thrusts grew quads; quad credit kept modest. Glute and hamstring numbers still rest on EMG. A double-overhand or hook grip works the forearm more than a mixed grip (Pratt 2020).",
}
EXTRA_BASIS = {"deadlift": ["pratt2020"], "loaded-carry": ["wong2024"]}
FINDING = {
  "rutkowskakucharska2018": "Four weeks of slow body-weight curl-up (crunch) training increased MRI cross-sectional area and thickness in most of the trunk muscles measured, including the rectus abdominis. There was no control group.",
  "andersen2026": "Advanced climbers doing five weeks of fingerboard holds to failure, twice a week, gained 0.6 cm of forearm girth (0.8 cm with blood-flow restriction). A pilot with no control group, and girth only.",
  "ebben2009": "Compared hamstring and quadriceps activity across the squat, seated leg curl, stiff-leg deadlift, single-leg stiff-leg deadlift, good morning and Russian curl: the exercises differ in how much they load each.",
  "kubo2007": "Within-subject, 12 weeks, 4 days a week: one leg did hopping and drop jumps, the other heavy calf raises, comparing tendon stiffness and jump performance. Its calf-size result is one of the trials pooled in Arntz 2022.",
  "paoli2016": "Untrained men on a six-exercise programme that included lat pulldowns and seated rows: latissimus dorsi cross-section grew. The closest thing to back-growth data for pulls, but it cannot be credited to any one exercise.",
  "walker2023": "Muscle-up EMG covered a pull phase and a push phase, recording lats, biceps, triceps, pectoralis major, trapezius, serratus and forearm flexors. Ring muscle-ups drew more biceps, forearm and upper-trapezius activity in the pull and more triceps in the push than bar muscle-ups.",
  "arntz2022": "Meta-analysis of controlled trials: jump training grows muscle with a small-to-moderate effect (SMD 0.47), smaller in athletes (0.33) than in non-athletes (0.55).",
}
SECTION = {"forearms-grip": "forearms and grip", "shoulder-raises": "shoulders: odd raises and holds", "pressing": "push-up variants and explosive pushes",
  "pulling": "pulls no pattern describes", "hinges": "leg-curl variants", "squat-hip-calf": "jump squats, bodyweight abduction, balance",
  "core-neck": "core and neck splits", "olympic-strongman": "Olympic lifts, strongman, sleds, conditioning", "plyometrics": "jumps, hops and sprint drills",
  "triceps-biceps": "arms"}

# ---- paper kinds: a paper cited on both sides is 'both' ----------------------
used_g, used_e = collections.Counter(), collections.Counter()
entries = [(pid, e) for pid, e in P["profiles"].items()] + [(a.get("id") or a.get("_from"), a) for a in P["added"]]
for _, e in entries:
    for k in e["growth"]["papers"]: used_g[k] += 1
    for k in e["emg"]["papers"]: used_e[k] += 1
def kind(k):
    base = OLD_KIND.get(k) or V[k]["kind"]
    if base in ("review", "biomech"): return base
    if base == "both" or (base == "growth" and used_e[k]) or (base == "emg" and used_g[k]): return "both"
    return base
cross = sorted({k for k in set(used_g) | set(used_e) if kind(k) == "both" and (OLD_KIND.get(k) or V[k]["kind"]) != "both"})
print("papers cited as BOTH growth and EMG:", cross)

def clean(pid, e):
    cr = dict(e["credits"]); cr.update(CREDITS.get(pid, {}))
    basis = list(EXTRA_BASIS.get(pid, []))
    def side(x, want):
        ps = []
        for k in x["papers"]:
            if k in DROP_PAPERS: continue
            if (pid, k) in TO_BASIS or kind(k) not in (want, "both"): basis.append(k)
            else: ps.append(k)
        st = STATUS.get((pid, want), x["status"])
        if st == "none": basis.extend(ps); ps = []
        elif not ps: st = "none"
        return st, ps
    gs, gp = side(e["growth"], "growth"); es, ep = side(e["emg"], "emg")
    out = {"credits": cr, "growth": {"status": gs, "papers": gp, "measured": [m for m in MEASURED.get(pid, e["growth"].get("measured") or []) if m in cr] if gs == "direct" else []},
           "emg": {"status": es, "papers": ep}}
    b = [k for i, k in enumerate(basis) if k not in gp and k not in ep and k not in basis[:i]]
    if b: out["basis"] = b
    note = NOTES.get(pid, e.get("note"))
    if note: out["note"] = note
    return out

intended, profiles, added = {}, {}, []
for pid, e in P["profiles"].items():
    profiles[pid] = clean(pid, e)
for a in P["added"]:
    ns = [n for n in a["names"] if n not in REASSIGN]
    new_id = a.get("id") or next((v for k, v in SPLIT_NEW_ID.items() if k in a["names"]), None)
    if new_id:
        c = clean(new_id, a); c.update(id=new_id, names=ns, section=SECTION[a["_group"]]); added.append(c)
        for n in ns: intended[n] = new_id
    else:
        pid = a["_from"]
        if pid in profiles: raise SystemExit(f"{pid}: two entries claim to be the remaining profile")
        profiles[pid] = clean(pid, a)
        for n in ns: intended[n] = pid
for n, pid in REASSIGN.items(): intended[n] = pid
for n, pid in cur.items(): intended.setdefault(n, pid)
left = [n for n in unprof if n not in intended and n != "Treadmill Run"]
print("unprofiled exercises still unassigned:", left)
# every split profile's original names must all still land somewhere deliberate
for pid, ns in names.items():
    if pid in P["profiles"]: continue
    claimed = {n for n in ns if any(n in a["names"] for a in P["added"]) or n in REASSIGN}
    if claimed and claimed != set(ns): print(f"  split {pid}: not explicitly assigned -> stay on {pid}:", sorted(set(ns) - claimed))
dropped = [pid for pid in names if pid not in set(intended.values())]
cited = set()
for e in list(profiles.values()) + added:
    cited.update(e["growth"]["papers"]); cited.update(e["emg"]["papers"]); cited.update(e.get("basis", []))
papers = {}
for k in sorted(cited):
    if k in OLD_KIND: continue
    v = V[k]; papers[k] = dict(short=v["short"], cite=v["cite"], url=v["url"], finding=FINDING.get(k, v["finding"]), kind=kind(k))
old_kinds = {k: kind(k) if (k in used_g or k in used_e) else OLD_KIND[k] for k in OLD_KIND}
json.dump({"searched": "Dec 2026", "profiles": profiles, "added": added, "dropped": dropped, "aliases": {}, "intended": intended},
          open(R + "/decisions.json", "w"), indent=1, ensure_ascii=False)
json.dump({"new": papers, "old_kinds": old_kinds}, open(R + "/papers_final.json", "w"), indent=1, ensure_ascii=False)
print(f"{len(profiles)} profile updates, {len(added)} added, dropped {dropped}; {len(papers)} new papers cited (of {len(V)} verified); uncited verified: {len(set(V) - cited)}")
