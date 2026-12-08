#!/usr/bin/env python3
"""Europe PMC (covers PubMed plus some journals PubMed lacks, and open-access full text).
  epmc.py "<query>" [max=12]          search; prints  PMID|- PMCID|- DOI year first-author | journal | title
  epmc.py --full PMC1234567 [regex]   open-access full text; with a regex, only the paragraphs matching it
                                      (case-insensitive) — use this to pull the EMG / growth numbers from Results"""
import sys, os, re, urllib.parse
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _net import fetch
B = "https://www.ebi.ac.uk/europepmc/webservices/rest/"
if sys.argv[1] == "--full":
    x = fetch(B + sys.argv[2] + "/fullTextXML", "epmc", raw=True)
    if not x: print("no open-access full text for " + sys.argv[2]); sys.exit(0)
    x = re.sub(r"<(table-wrap|fig)\b", r"\n\n<\1", x)
    paras = re.findall(r"<(?:p|title|td|th|caption)\b[^>]*>(.*?)</(?:p|title|td|th|caption)>", x, flags=re.S)
    paras = [re.sub(r"\s+", " ", re.sub(r"<[^>]+>", "", p)).strip() for p in paras]
    paras = [p for p in paras if p]
    pat = re.compile(sys.argv[3], re.I) if len(sys.argv) > 3 else None
    out = [p for p in paras if (pat.search(p) if pat else True)]
    text = "\n".join(out)
    print(text[:9000] + ("\n… (truncated — narrow the regex)" if len(text) > 9000 else ""))
    sys.exit(0)
q = sys.argv[1]; n = sys.argv[2] if len(sys.argv) > 2 else "12"
d = fetch(B + "search?format=json&resultType=lite&pageSize=" + n + "&query=" + urllib.parse.quote(q), "epmc")
if not d: print("SEARCH FAILED — retry"); sys.exit(1)
print("### " + q + "  (hits: " + str(d.get("hitCount", "?")) + ")")
for x in d.get("resultList", {}).get("result", []):
    a = (x.get("authorString") or "?").split(",")[0]
    print("  " + (x.get("pmid") or "-") + " " + (x.get("pmcid") or "-") + " " + (x.get("doi") or "-") + " " + str(x.get("pubYear", "")) + " " + a + " | " + (x.get("journalTitle") or "") + " | " + (x.get("title") or "")[:200])
