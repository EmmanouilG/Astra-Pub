import requests

BASE = "http://localhost:8000"

summary = {
    "title": "The Effect of Mediterranean Diet on Cardiovascular Disease Risk in Adults: A Systematic Review",
    "description": "A systematic review on Mediterranean diet and cardiovascular risk markers.",
    "keywords": ["Mediterranean diet", "cardiovascular disease", "LDL cholesterol", "blood pressure"],
    "goal": "Determine whether Mediterranean diet reduces cardiovascular risk.",
}

print("STEP 1: running audit to get papers...")
audit_resp = requests.post(f"{BASE}/audit/run", json={
    "summary": summary,
    "databases": ["pubmed", "semantic_scholar", "scopus", "cochrane"],
}, timeout=180)
audit = audit_resp.json()
print("  audit status:", audit_resp.status_code)
print("  papers_found:", audit.get("papers_found"))
print("  _raw_papers present?:", "_raw_papers" in audit, "count:", len(audit.get("_raw_papers", [])))

print("\nSTEP 2: calling /gatekeeper/run with that audit...")
gk_resp = requests.post(f"{BASE}/gatekeeper/run", json={
    "summary": summary,
    "audit": audit,
}, timeout=300)
print("  gatekeeper status:", gk_resp.status_code)

gk = gk_resp.json()
pv = gk.get("paper_verification", {})
print("\n--- VERIFICATION RESULTS ---")
print("  total papers:", pv.get("total_papers"))
print("  verified:", pv.get("verified"))
print("  unverified:", pv.get("unverified"))
print("  verification rate:", pv.get("verification_rate"))
print("\nDONE")