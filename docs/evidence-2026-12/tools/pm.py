#!/usr/bin/env python3
"""PubMed search.   pm.py "<pubmed query>" [max=12]
Prints: PMID year first-author | journal | title   (sorted by relevance)"""
import sys, os, urllib.parse
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _net import fetch
E = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/"
q = sys.argv[1]; n = sys.argv[2] if len(sys.argv) > 2 else "12"
d = fetch(E + "esearch.fcgi?db=pubmed&retmode=json&sort=relevance&retmax=" + n + "&term=" + urllib.parse.quote(q), "eutils")
if not d: print("SEARCH FAILED — retry"); sys.exit(1)
r = d["esearchresult"]; print("### " + q + "  (hits: " + r.get("count", "?") + ")")
if r.get("idlist"):
    s = fetch(E + "esummary.fcgi?db=pubmed&retmode=json&id=" + ",".join(r["idlist"]), "eutils")
    s = s["result"] if s else {"uids": []}
    for i in s["uids"]:
        x = s[i]; a = x["authors"][0]["name"] if x.get("authors") else "?"
        print("  " + i + " " + x.get("pubdate", "")[:4] + " " + a + " | " + x.get("source", "") + " | " + x.get("title", "")[:200])
