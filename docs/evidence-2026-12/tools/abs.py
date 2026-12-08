#!/usr/bin/env python3
"""PubMed abstracts.   abs.py PMID[,PMID...]
Prints the citation block (journal, date, volume, pages, DOI, title, authors) and the abstract."""
import sys, os, re
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _net import fetch
E = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=pubmed&rettype=abstract&retmode=text&id="
for i in sys.argv[1].split(","):
    t = fetch(E + i.strip(), "eutils", raw=True) or "(fetch failed — retry)"
    t = re.sub(r"\n(Author information:|Copyright|©|Conflict of interest)(.|\n)*?(?=\n\n|\Z)", "", t)
    t = re.sub(r"\n{2,}", "\n", t).strip()
    print("===== PMID " + i.strip()); print(t[:3200])
