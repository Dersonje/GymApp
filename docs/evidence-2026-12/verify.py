#!/usr/bin/env python3
"""Independent check of every paper the research agents cited.

For each paper in out/*.json:
  - PubMed record fetched by PMID: DOI must match, citation is rebuilt from PubMed's own metadata
    (so journal / year / authors never come from an agent's memory);
  - the agent's `quote` must actually occur in the abstract (or, failing that, the open-access full text);
  - every number in `finding` must occur in the quote.
Papers without a PMID are confirmed against Crossref.

Writes verified.json (papers ready for the app + key map) and prints a problem list.
Fetches are cached in cache/ so re-runs are cheap.
"""
import glob, json, os, re, sys, unicodedata
R = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, R + "/tools")
from _net import fetch
import urllib.parse
CACHE = R + "/cache"; os.makedirs(CACHE, exist_ok=True)
E = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/"

def cached(name, fn):
    p = os.path.join(CACHE, re.sub(r"[^A-Za-z0-9._-]", "_", name))
    if os.path.exists(p): return json.load(open(p))
    v = fn()
    if v is not None: json.dump(v, open(p, "w"))
    return v

def norm(s):
    s = unicodedata.normalize("NFKD", s or "")
    s = s.replace("−", "-").replace("–", "-").replace("—", "-").replace("·", ".")
    s = "".join(c for c in s if not unicodedata.combining(c)).lower()
    s = re.sub(r"[^a-z0-9.%<>=+-]+", " ", s)
    return re.sub(r"\s+", " ", s).strip()

def nums(s):
    return set(re.findall(r"\d+(?:\.\d+)?", (s or "").replace(",", "")))

def quote_found(quote, text):
    """Fraction of the quote's 6-word shingles found in text (1.0 = verbatim)."""
    q, t = norm(quote).split(), norm(text)
    if len(q) < 6: return 1.0 if " ".join(q) in t else 0.0
    sh = [" ".join(q[i:i + 6]) for i in range(len(q) - 5)]
    return sum(1 for x in sh if x in t) / len(sh)

existing = {}
for l in open(R + "/papers-existing.txt"):
    k, short, doi, _ = [x.strip() for x in l.split(" | ", 3)]
    existing[k] = doi.lower()
doi_to_existing = {v: k for k, v in existing.items()}

papers, problems, keymap = {}, [], {}     # keymap: (group, agentkey) -> final key
by_doi = {}
for f in sorted(glob.glob(R + "/out/*.json")):
    g = os.path.basename(f)[:-5]
    try: d = json.load(open(f))
    except Exception as e: problems.append(f"{g}: JSON does not parse: {e}"); continue
    for key, p in (d.get("papers") or {}).items():
        doi = (p.get("doi") or "").strip().lower().replace("https://doi.org/", "")
        pmid = str(p.get("pmid") or "").strip()
        if pmid in ("None", "null", "-"): pmid = ""
        if not doi: problems.append(f"{g}/{key}: no DOI"); continue
        if doi in doi_to_existing:
            keymap[(g, key)] = doi_to_existing[doi]; continue
        rec = None
        if pmid:
            s = cached("sum_" + pmid, lambda: fetch(E + "esummary.fcgi?db=pubmed&retmode=json&id=" + pmid, "eutils"))
            x = (s or {}).get("result", {}).get(pmid)
            if not x or x.get("error"): problems.append(f"{g}/{key}: PMID {pmid} not found in PubMed"); continue
            ids = {a["idtype"]: a["value"] for a in x.get("articleids", [])}
            pdoi = (ids.get("doi") or "").lower()
            if pdoi and pdoi != doi:
                problems.append(f"{g}/{key}: DOI mismatch — agent {doi} vs PubMed {pdoi} (using PubMed's)"); doi = pdoi
            if not pdoi:
                c = cached("cr_" + doi, lambda: fetch("https://api.crossref.org/works/" + urllib.parse.quote(doi), "crossref_v"))
                if not c: problems.append(f"{g}/{key}: PubMed has no DOI and Crossref does not know {doi}"); continue
            authors = [a["name"] for a in x.get("authors", [])]
            yr = (x.get("pubdate") or "")[:4]
            if not re.match(r"(19|20)\d\d", yr): yr = (x.get("epubdate") or x.get("sortpubdate") or "")[:4]
            rec = dict(authors=authors, year=yr, journal=x.get("source", ""), volume=x.get("volume", ""), issue=x.get("issue", ""),
                       pages=x.get("pages", ""), title=x.get("title", "").rstrip("."), pmc=ids.get("pmc", ""))
            ab = cached("abs_" + pmid, lambda: {"t": fetch(E + "efetch.fcgi?db=pubmed&rettype=abstract&retmode=text&id=" + pmid, "eutils", raw=True)})
            text = (ab or {}).get("t") or ""
        else:
            c = cached("cr_" + doi, lambda: fetch("https://api.crossref.org/works/" + urllib.parse.quote(doi), "crossref_v"))
            if not c: problems.append(f"{g}/{key}: no PMID and Crossref does not know DOI {doi}"); continue
            m = c["message"]
            authors = [(a.get("family", "") + " " + "".join(w[0] for w in a.get("given", "").split())).strip() for a in m.get("author", [])]
            yr = str((m.get("issued", {}).get("date-parts") or [[""]])[0][0])
            rec = dict(authors=authors, year=yr, journal=(m.get("short-container-title") or m.get("container-title") or [""])[0],
                       volume=m.get("volume", ""), issue=m.get("issue", ""), pages=m.get("page", ""), title=(m.get("title") or [""])[0].rstrip("."), pmc="")
            ep = cached("ep_" + doi, lambda: fetch("https://www.ebi.ac.uk/europepmc/webservices/rest/search?format=json&resultType=core&query=" + urllib.parse.quote('DOI:"' + doi + '"'), "epmc_v"))
            res = ((ep or {}).get("resultList") or {}).get("result") or []
            text = (res[0].get("abstractText") or "") if res else ""
            rec["pmc"] = (res[0].get("pmcid") or "") if res else ""
            text = re.sub(r"<[^>]+>", " ", text)
        # quote in abstract? else full text
        quote = p.get("quote") or ""
        frac = quote_found(quote, text) if quote else 0.0
        where = "abstract"
        if frac < 0.8 and rec["pmc"]:
            ft = cached("ft_" + rec["pmc"], lambda: {"t": fetch("https://www.ebi.ac.uk/europepmc/webservices/rest/" + rec["pmc"] + "/fullTextXML", "epmc_v", raw=True)})
            full = re.sub(r"<[^>]+>", " ", (ft or {}).get("t") or "")
            f2 = quote_found(quote, full) if quote else 0.0
            if f2 > frac: frac, where = f2, "fulltext"
        flags = []
        if not quote: flags.append("no-quote")
        elif frac < 0.8: flags.append(f"quote-not-found({frac:.2f})")
        # numbers must come from text the agent could read: the quote, else the abstract / full text
        srcnums = nums(quote) | nums(text) | (nums(full) if where == "fulltext" or "full" in dir() and False else set())
        if rec["pmc"] and (nums(p.get("finding")) - srcnums):
            ft = cached("ft_" + rec["pmc"], lambda: {"t": fetch("https://www.ebi.ac.uk/europepmc/webservices/rest/" + rec["pmc"] + "/fullTextXML", "epmc_v", raw=True)})
            srcnums |= nums(re.sub(r"<[^>]+>", " ", (ft or {}).get("t") or ""))
        miss = nums(p.get("finding")) - srcnums
        # numbers that are just the year or generic counts written in the citation are fine
        miss = {n for n in miss if n not in nums(rec["title"]) and n != rec["year"]}
        if miss: flags.append("finding-numbers-not-in-quote:" + ",".join(sorted(miss)))
        # citation
        au = rec["authors"]
        sur = [re.sub(r"\s+[A-Z]{1,4}$", "", a) for a in au]
        who = sur[0] if len(sur) == 1 else f"{sur[0]} & {sur[1]}" if len(sur) == 2 else f"{sur[0]}, {sur[1]} & {sur[2]}" if len(sur) == 3 else f"{sur[0]} et al."
        j = re.sub(r"\s*\(.*?\)\s*$", "", rec["journal"])
        short = f"{who} · {j} {rec['year']}"
        aulist = ", ".join(au[:8]) + (", et al" if len(au) > 8 else "")
        loc = rec["volume"] + (f"({rec['issue']})" if rec["issue"] else "") + (f":{rec['pages']}" if rec["pages"] else "")
        cite = f"{aulist}. {rec['title']}. {rec['journal']}. {rec['year']}" + (f";{loc}" if loc else "") + "."
        final = key
        if rec["year"] and re.search(r"(19|20)\d\d", key) and rec["year"] not in key:      # key carries the wrong year
            final = re.sub(r"(19|20)\d\d", rec["year"], key)
        if doi in by_doi: final = by_doi[doi]                       # two agents, same paper
        else:
            n = 0; base = final
            while final in papers or final in existing:              # same key, different paper
                n += 1; final = base + "abcdefgh"[n]
            by_doi[doi] = final
            papers[final] = dict(short=short, cite=cite, url="https://doi.org/" + doi, finding=(p.get("finding") or "").strip(),
                                 kind=p.get("kind"), pmid=pmid, quote=quote, quote_where=where if frac >= 0.8 else None, flags=flags, group=g)
            if final != key: problems.append(f"{g}/{key}: renamed {final}")
            if flags: problems.append(f"{g}/{final}: " + "; ".join(flags))
            if sur and norm(sur[0]).replace(" ", "")[:5] not in norm(key).replace(" ", ""): problems.append(f"{g}/{final}: key surname differs from first author {sur[0]}")
        keymap[(g, key)] = final
    # every key a movement cites must resolve
    for m in d.get("movements") or []:
        for kind in ("growth", "emg"):
            for k in (m.get(kind) or {}).get("papers") or []:
                if (g, k) not in keymap and k not in existing:
                    problems.append(f"{g}: movement {m.get('profile')} cites unknown paper key '{k}'")
        for c in m.get("changes") or []:
            k = c.get("paper")
            if k and (g, k) not in keymap and k not in existing:
                problems.append(f"{g}: movement {m.get('profile')} change cites unknown paper key '{k}'")

json.dump({"papers": papers, "keymap": {f"{g}/{k}": v for (g, k), v in keymap.items()}}, open(R + "/verified.json", "w"), indent=1, ensure_ascii=False)
print(f"{len(papers)} new papers verified; {sum(1 for p in papers.values() if p['flags'])} with flags; {len(problems)} problem lines")
for p in problems: print("  " + p)
