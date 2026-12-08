#!/usr/bin/env python3
"""Turn the agents' out/*.json (+ verified.json key map) into proposed.json in gen.mjs's decisions
format, and print a compact review of every movement.   merge.py [group ...] [--quiet]"""
import glob, json, os, re, sys
R = os.path.dirname(os.path.abspath(__file__))
V = json.load(open(R + "/verified.json")) if os.path.exists(R + "/verified.json") else {"papers": {}, "keymap": {}}
existing = {l.split(" | ")[0] for l in open(R + "/papers-existing.txt")}
prof = {}
for l in open(R + "/profiles.txt"):
    p = l.rstrip("\n").split(" | ")
    prof[p[0]] = dict(evidence=p[1], credits={m.rsplit(" ", 1)[0]: float(m.rsplit(" ", 1)[1]) for m in p[5].split(", ")})
names = {l.split(": ", 1)[0]: l.rstrip("\n").split(": ", 1)[1].split("; ") for l in open(R + "/names.txt")}
MUSCLES = {"abdominals", "abductors", "adductors", "biceps", "calves", "chest", "forearms", "glutes", "hamstrings", "lats", "lower back",
           "middle back", "neck", "quadriceps", "traps", "triceps", "front delt", "side delt", "rear delt"}
only = [a for a in sys.argv[1:] if not a.startswith("--")]
quiet = "--quiet" in sys.argv
out = {"profiles": {}, "added": [], "dropped": [], "notes": []}
issues = []
for f in sorted(glob.glob(R + "/out/*.json")):
    g = os.path.basename(f)[:-5]
    if only and g not in only: continue
    d = json.load(open(f))
    km = lambda k: V["keymap"].get(f"{g}/{k}", k)
    ok = lambda k: k in V["papers"] or k in existing
    if not quiet: print(f"\n################ {g}  ({len(d.get('movements', []))} movements, {len(d.get('papers', {}))} papers)")
    for m in d.get("movements", []):
        pid = m["profile"]; new = pid.startswith("NEW:"); pid = pid[4:] if new else pid
        cr = {k: v for k, v in (m.get("credits") or {}).items() if v}
        for k, v in cr.items():
            if k not in MUSCLES: issues.append(f"{g}/{pid}: unknown muscle '{k}'")
            if not (0 < v <= 1) or abs(v * 20 - round(v * 20)) > 1e-9: issues.append(f"{g}/{pid}: credit {k}={v} not a 0.05 step in (0,1]")
        def ln(x, kind):
            x = x or {}
            ps = [km(k) for k in x.get("papers") or []]
            bad = [k for k in ps if not ok(k)]
            if bad: issues.append(f"{g}/{pid}: {kind} cites unverified {bad}")
            st = x.get("status", "none")
            ps = [k for k in ps if ok(k)]
            if st != "none" and not ps: issues.append(f"{g}/{pid}: {kind} status {st} with no usable paper"); st = "none"
            r = {"status": st, "papers": ps}
            if kind == "growth":
                r["measured"] = [x2 for x2 in (x.get("measured") or []) if x2 in cr] if st == "direct" else []
                for x2 in x.get("measured") or []:
                    if x2 not in MUSCLES: issues.append(f"{g}/{pid}: measured unknown muscle '{x2}'")
            return r
        e = {"credits": cr, "growth": ln(m.get("growth"), "growth"), "emg": ln(m.get("emg"), "emg"), "note": m.get("note") or None,
             "_group": g, "_conf": m.get("confidence"), "_gsum": (m.get("growth") or {}).get("summary"), "_esum": (m.get("emg") or {}).get("summary")}
        ap = m.get("applies_to")
        if new or (ap and pid in prof and set(ap) != set(names.get(pid, []))):
            e.update(id=pid if new else None, names=ap or [], _from=None if new else pid)
            out["added"].append(e)
            cur = {} if new else prof[pid]["credits"]
        else:
            if pid not in prof: issues.append(f"{g}: unknown profile '{pid}'"); continue
            if pid in out["profiles"]: issues.append(f"{g}/{pid}: appears twice without applies_to")
            out["profiles"][pid] = e; cur = prof[pid]["credits"]
        if quiet: continue
        ch = []
        for k in sorted(set(cur) | set(cr), key=lambda k: -(cr.get(k, 0))):
            a, b = cur.get(k), cr.get(k)
            if a != b: ch.append(f"{k} {a if a is not None else '—'}→{b if b is not None else '∅'}")
        tag = ("NEW " if new else "SPLIT of " + pid + " " if e.get("names") is not None and not new and "names" in e else "")
        print(f"\n■ {tag}{pid}  [growth:{e['growth']['status']} {e['growth']['papers']} measured={e['growth'].get('measured')}]  [emg:{e['emg']['status']} {e['emg']['papers']}]  conf={m.get('confidence')}")
        if "names" in e: print(f"   names({len(e['names'])}): " + "; ".join(e["names"]))
        print("   credits: " + ", ".join(f"{k} {v}" for k, v in cr.items()))
        if ch and not new: print("   CHANGED: " + ", ".join(ch))
        for c in m.get("changes") or []:
            if not new: print(f"     · {c.get('muscle')} {c.get('from')}→{c.get('to')} [{km(c.get('paper')) if c.get('paper') else '-'}] {str(c.get('why'))[:230]}")
        if e["_gsum"]: print("   G: " + e["_gsum"][:260])
        if e["_esum"]: print("   E: " + e["_esum"][:260])
        if e["note"]: print("   note: " + e["note"])
    for u in d.get("unresolved") or []:
        out["notes"].append(f"{g}: {u}")
        if not quiet: print("   UNRESOLVED: " + str(u)[:400])
json.dump(out, open(R + "/proposed.json", "w"), indent=1, ensure_ascii=False)
print(f"\n{len(out['profiles'])} profile updates, {len(out['added'])} new/split entries, {len(issues)} issues")
for i in issues: print("  ISSUE " + i)
