import requests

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

print("Calling download route /gatekeeper/citations.xlsx ...")
resp = requests.post(f"{BASE}/gatekeeper/citations.xlsx", json={
    "summary": summary, "audit": audit,
}, timeout=300)

print("  status:", resp.status_code)
print("  content-type:", resp.headers.get("content-type"))
print("  content-disposition:", resp.headers.get("content-disposition"))
print("  bytes received:", len(resp.content))

with open("DOWNLOADED_citations.xlsx", "wb") as f:
    f.write(resp.content)
print("  saved as DOWNLOADED_citations.xlsx")