#!/usr/bin/env python3
"""Crossref — for papers that are NOT in PubMed.
  doi.py 10.xxxx/yyyy            confirm a DOI exists; prints authors, year, journal, volume, pages, title
  doi.py --find "<title words>"  look a paper up by title; prints the top matches with their DOIs"""
import sys, os, urllib.parse
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _net import fetch
def line(m):
    au = ", ".join((a.get("family", "") + " " + "".join(w[0] for w in a.get("given", "").split())).strip() for a in m.get("author", [])[:6])
    yr = (m.get("issued", {}).get("date-parts") or [[None]])[0][0]
    return f'{m.get("DOI")} | {au} | {yr} | {(m.get("container-title") or [""])[0]} {m.get("volume","")}({m.get("issue","")}):{m.get("page","")} | {(m.get("title") or [""])[0][:200]}'
if sys.argv[1] == "--find":
    d = fetch("https://api.crossref.org/works?rows=5&query.bibliographic=" + urllib.parse.quote(sys.argv[2]), "crossref")
    for m in (d or {}).get("message", {}).get("items", []): print("  " + line(m))
else:
    d = fetch("https://api.crossref.org/works/" + urllib.parse.quote(sys.argv[1]), "crossref")
    print(line(d["message"]) if d else "DOI NOT FOUND: " + sys.argv[1])
