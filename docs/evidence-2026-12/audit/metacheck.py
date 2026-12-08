import json, re, unicodedata, difflib
A = __file__.rsplit("/", 1)[0]
P = json.load(open(A + "/papers.json")); R = json.load(open(A + "/records.json"))
def n(s): return re.sub(r"[^a-z0-9 ]", " ", unicodedata.normalize("NFKD", s or "").encode("ascii", "ignore").decode().lower())
out = []
for k, p in P.items():
    r = R[k]; cite = p["cite"] or ""; flags = []
    yrs = re.findall(r"\b(19\d\d|20\d\d)\b", cite)
    if r.get("year") and r["year"] not in yrs: flags.append(f"year cite {yrs} vs record {r['year']}")
    if r.get("first") and n(r["first"]).split()[:1] and n(r["first"]).split()[0] not in n(cite)[:80]: flags.append(f"first author {r['first']!r} not at start of cite")
    t = n(r.get("title", "")).strip()
    if t:
        best = max((difflib.SequenceMatcher(None, t, n(cite)[i:i + len(t)]).ratio() for i in range(0, max(1, len(n(cite)) - len(t) + 1), 3)), default=0)
        if best < 0.85: flags.append(f"title match {best:.2f}: record '{r['title'][:90]}'")
    sy = re.findall(r"(19\d\d|20\d\d)", p.get("short") or "")
    if r.get("year") and sy and r["year"] not in sy: flags.append(f"short year {sy} vs {r['year']}")
    if flags: out.append((k, flags))
print(len(out), "of", len(P), "citations with metadata flags")
for k, f in out: print(" ", k, "|", " ; ".join(f))
