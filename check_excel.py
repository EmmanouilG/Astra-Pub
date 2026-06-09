import requests
from citation_export import save_citations_excel

BASE = "http://localhost:8000"

summary = {
    "title": "The Effect of Mediterranean Diet on Cardiovascular Disease Risk in Adults: A Systematic Review",
    "description": "A systematic review on Mediterranean diet and cardiovascular risk markers.",
    "keywords": ["Mediterranean diet", "cardiovascular disease", "LDL cholesterol", "blood pressure"],
    "goal": "Determine whether Mediterranean diet reduces cardiovascular risk.",
}

print("Running audit...")
audit = requests.post(f"{BASE}/audit/run", json={
    "summary": summary,
    "databases": ["pubmed", "semantic_scholar", "scopus", "cochrane"],
}, timeout=180).json()
print("  papers:", audit.get("papers_found"))

print("Running gatekeeper (CrossRef verification)...")
gk = requests.post(f"{BASE}/gatekeeper/run", json={
    "summary": summary, "audit": audit,
}, timeout=300).json()

print("Generating Excel from REAL verified citations...")
out = save_citations_excel(gk, "REAL_verified_citations.xlsx", raw_papers=audit.get("_raw_papers"))
print("OK: wrote", out)