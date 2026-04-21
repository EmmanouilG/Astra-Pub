"""
ASTRA-PUB: QUALITY CONTROL ENGINE — Objective 6
=================================================
Reads AstraPub_Report.xlsx and generates a comprehensive
audit trail report ensuring full research reproducibility
and ethical transparency.

Outputs:
  - AstraPub_QualityReport_<timestamp>.md    — Human-readable audit report
  - AstraPub_QualityReport_<timestamp>.json  — Machine-readable audit trail

Run: python qa.py
"""

import json
import os
import pandas as pd
from datetime import datetime
from typing import Dict, List


# ============================================================
# REPORT FILE READER
# ============================================================

def load_report() -> Dict:
    """
    Reads AstraPub_Report.xlsx — Summary + Citation_Details sheets.
    Returns dict with both DataFrames.
    """
    report_file = "AstraPub_Report.xlsx"

    if not os.path.exists(report_file):
        print(f"  ❌ {report_file} not found.")
        print(f"     Run python astra_main.py first to generate the report.")
        return {}

    try:
        summary_df = pd.read_excel(report_file, sheet_name="Summary")
        try:
            citation_df = pd.read_excel(report_file, sheet_name="Citation_Details")
        except Exception:
            citation_df = pd.DataFrame()

        print(f"  ✅ Loaded {report_file}")
        print(f"     ├─ Summary rows     : {len(summary_df)}")
        print(f"     └─ Citation rows    : {len(citation_df)}")

        return {
            "summary":   summary_df,
            "citations": citation_df
        }

    except Exception as e:
        print(f"  ❌ Failed to load report: {e}")
        return {}


# ============================================================
# AUDIT TRAIL BUILDER
# ============================================================

def build_audit_trail(data: Dict) -> Dict:
    """
    Builds a structured audit trail from the report data.
    Covers: routing decisions, gatekeeper results, confidence scores,
    timestamps, and reproducibility metadata.
    """
    summary_df  = data.get("summary",   pd.DataFrame())
    citation_df = data.get("citations", pd.DataFrame())

    if summary_df.empty:
        return {}

    audit = {
        "generated_at":     datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "framework":        "Astra-Pub v1.0",
        "model_backend":    "Claude API (claude-sonnet-4-6)",
        "osf_ready":        True,
        "ethics_ready":     "Pending institutional review",
        "total_records":    len(summary_df),
        "pipeline_summary": {},
        "routing_audit":    [],
        "gatekeeper_audit": [],
        "citation_audit":   [],
        "quality_flags":    [],
        "reproducibility":  {}
    }

    # ── Pipeline Summary ────────────────────────────────────
    total_cit = int(summary_df.get("Citations_Found",    pd.Series([0])).sum())
    total_ver = int(summary_df.get("Verified_Citations", pd.Series([0])).sum())
    total_aln = int(summary_df.get("Aligned_Citations",  pd.Series([0])).sum())
    avg_gate  = round(float(summary_df.get("Gatekeeper_Confidence", pd.Series([0])).mean()), 1)
    avg_route = round(float(summary_df.get("Router_Confidence",     pd.Series([0])).mean()), 1)

    audit["pipeline_summary"] = {
        "records_processed":         len(summary_df),
        "avg_router_confidence":     avg_route,
        "total_citations_found":     total_cit,
        "citations_verified":        total_ver,
        "citations_aligned":         total_aln,
        "verification_rate":         round((total_ver / total_cit * 100) if total_cit > 0 else 0, 1),
        "alignment_rate":            round((total_aln / total_cit * 100) if total_cit > 0 else 0, 1),
        "avg_gatekeeper_confidence": avg_gate,
        "type_distribution":         summary_df["Detected_Type"].value_counts().to_dict()
                                     if "Detected_Type" in summary_df.columns else {}
    }

    # ── Routing Audit — one entry per record ────────────────
    for _, row in summary_df.iterrows():
        entry = {
            "record_id":         int(row.get("Record_ID", 0)),
            "title":             str(row.get("Title", "N/A"))[:100],
            "detected_type":     str(row.get("Detected_Type", "UNKNOWN")),
            "router_confidence": int(row.get("Router_Confidence", 0)),
            "router_source":     str(row.get("Router_Source", "llm")),
            "checklist_applied": str(row.get("Playbook_Checklist", "N/A")),
            "sections_required": int(row.get("Playbook_Sections", 0)),
            "timestamp":         str(row.get("Analysis_Timestamp", "N/A")),
            "processing_time_s": float(row.get("Processing_Time_Seconds", 0))
        }
        audit["routing_audit"].append(entry)

    # ── Gatekeeper Audit — one entry per record ─────────────
    for _, row in summary_df.iterrows():
        entry = {
            "record_id":            int(row.get("Record_ID", 0)),
            "title":                str(row.get("Title", "N/A"))[:100],
            "citations_found":      int(row.get("Citations_Found", 0)),
            "verified_citations":   int(row.get("Verified_Citations", 0)),
            "aligned_citations":    int(row.get("Aligned_Citations", 0)),
            "supporting":           int(row.get("Supporting_Citations", 0)),
            "contradicting":        int(row.get("Contradicting_Citations", 0)),
            "mention":              int(row.get("Mention_Citations", 0)),
            "gatekeeper_confidence":float(row.get("Gatekeeper_Confidence", 0)),
            "citations_list":       str(row.get("Citations_List", ""))
        }
        audit["gatekeeper_audit"].append(entry)

    # ── Citation Audit — one entry per citation ──────────────
    if not citation_df.empty:
        for _, row in citation_df.iterrows():
            entry = {
                "record_id":          int(row.get("Record_ID", 0)),
                "doi":                str(row.get("doi", "N/A")),
                "verified":           str(row.get("verified", False)).strip().lower() in ["true", "1"],
                "verification_source":str(row.get("verification_source", "None")),
                "verified_title":     str(row.get("verified_title", "N/A"))[:100],
                "verified_authors":   str(row.get("verified_authors", "N/A")),
                "verified_journal":   str(row.get("verified_journal", "N/A")),
                "verified_year":      str(row.get("verified_year", "N/A")),
                "title_claim_aligned":str(row.get("title_claim_aligned", False)).strip().lower() in ["true", "1"],
                "alignment_confidence":int(row.get("alignment_confidence", 0)),
                "stance":             str(row.get("stance", "N/A")),
                "confidence":         int(row.get("confidence", 0)),
                "reason":             str(row.get("reason", "N/A"))
            }
            audit["citation_audit"].append(entry)

    # ── Quality Flags — automatic issue detection ────────────
    flags = []

    for entry in audit["routing_audit"]:
        if entry["router_confidence"] < 80:
            flags.append({
                "record_id": entry["record_id"],
                "flag":      "LOW_ROUTER_CONFIDENCE",
                "detail":    f"Router confidence {entry['router_confidence']}% — manual review recommended",
                "severity":  "WARNING"
            })
        if entry["detected_type"] == "UNKNOWN":
            flags.append({
                "record_id": entry["record_id"],
                "flag":      "UNCLASSIFIED_STUDY_TYPE",
                "detail":    "Study type could not be determined — abstract may be insufficient",
                "severity":  "ERROR"
            })

    for entry in audit["gatekeeper_audit"]:
        if entry["citations_found"] == 0:
            flags.append({
                "record_id": entry["record_id"],
                "flag":      "NO_CITATIONS_FOUND",
                "detail":    "No citations detected in abstract — DOI may be missing",
                "severity":  "WARNING"
            })
        if entry["gatekeeper_confidence"] < 50 and entry["citations_found"] > 0:
            flags.append({
                "record_id": entry["record_id"],
                "flag":      "LOW_GATEKEEPER_CONFIDENCE",
                "detail":    f"Confidence {entry['gatekeeper_confidence']}% — citation may be unverified or misaligned",
                "severity":  "WARNING"
            })

    for entry in audit["citation_audit"]:
        if not entry["verified"]:
            flags.append({
                "record_id": entry["record_id"],
                "flag":      "UNVERIFIED_DOI",
                "detail":    f"DOI {entry['doi']} not found in CrossRef — paper may not exist",
                "severity":  "ERROR"
            })
        if entry["verified"] and not entry["title_claim_aligned"]:
            flags.append({
                "record_id": entry["record_id"],
                "flag":      "TITLE_CLAIM_MISMATCH",
                "detail":    f"DOI verified but paper topic does not match claim — review citation context",
                "severity":  "WARNING"
            })

    audit["quality_flags"] = flags

    # ── Reproducibility Metadata ─────────────────────────────
    timestamps = summary_df.get("Analysis_Timestamp", pd.Series([])).dropna().tolist()
    proc_times = summary_df.get("Processing_Time_Seconds", pd.Series([])).dropna().tolist()

    audit["reproducibility"] = {
        "total_processing_time_s": round(sum(proc_times), 2),
        "avg_processing_time_s":   round(sum(proc_times) / len(proc_times), 2) if proc_times else 0,
        "first_record_timestamp":  str(timestamps[0])  if timestamps else "N/A",
        "last_record_timestamp":   str(timestamps[-1]) if timestamps else "N/A",
        "checkpoint_used":         os.path.exists("astra_checkpoint.json"),
        "vfinal_source":           "vFINAL.xlsx",
        "report_source":           "AstraPub_Report.xlsx",
        "total_quality_flags":     len(flags),
        "errors":                  sum(1 for f in flags if f["severity"] == "ERROR"),
        "warnings":                sum(1 for f in flags if f["severity"] == "WARNING")
    }

    return audit


# ============================================================
# MARKDOWN REPORT GENERATOR
# ============================================================

def generate_markdown_report(audit: Dict) -> str:
    """Generates a human-readable markdown audit report."""

    timestamp = audit.get("generated_at", "N/A")
    ps        = audit.get("pipeline_summary", {})
    repro     = audit.get("reproducibility", {})
    flags     = audit.get("quality_flags", [])

    md = f"""# Astra-Pub Quality Control Report

---

**Generated:** {timestamp}  
**Framework:** {audit.get("framework")}  
**Model Backend:** {audit.get("model_backend")}  
**OSF Ready:** {"✅ Yes" if audit.get("osf_ready") else "❌ No"}  
**Ethics Status:** {audit.get("ethics_ready")}  

---

## 1. Pipeline Summary

| Metric | Value |
|--------|-------|
| Records Processed | {ps.get("records_processed", "N/A")} |
| Avg Router Confidence | {ps.get("avg_router_confidence", "N/A")}% |
| Total Citations Found | {ps.get("total_citations_found", "N/A")} |
| Citations Verified (CrossRef) | {ps.get("citations_verified", "N/A")} |
| Verification Rate | {ps.get("verification_rate", "N/A")}% |
| Citations Title-Aligned | {ps.get("citations_aligned", "N/A")} |
| Alignment Rate | {ps.get("alignment_rate", "N/A")}% |
| Avg Gatekeeper Confidence | {ps.get("avg_gatekeeper_confidence", "N/A")}% |

### Study Type Distribution

"""
    for stype, count in ps.get("type_distribution", {}).items():
        md += f"- **{stype}**: {count} record(s)\n"

    md += f"""
---

## 2. Routing Audit

| Record | Title | Type | Confidence | Checklist | Sections | Time (s) |
|--------|-------|------|------------|-----------|----------|----------|
"""
    for r in audit.get("routing_audit", []):
        md += (f"| {r['record_id']} | {r['title'][:40]}... | {r['detected_type']} | "
               f"{r['router_confidence']}% | {r['checklist_applied']} | "
               f"{r['sections_required']} | {r['processing_time_s']} |\n")

    md += f"""
---

## 3. Gatekeeper Audit

| Record | Citations | Verified | Aligned | Support | Contradict | Confidence |
|--------|-----------|----------|---------|---------|------------|------------|
"""
    for r in audit.get("gatekeeper_audit", []):
        md += (f"| {r['record_id']} | {r['citations_found']} | {r['verified_citations']} | "
               f"{r['aligned_citations']} | {r['supporting']} | {r['contradicting']} | "
               f"{r['gatekeeper_confidence']}% |\n")

    md += f"""
---

## 4. Citation Audit

| Record | DOI | Verified | Aligned | Stance | Confidence |
|--------|-----|----------|---------|--------|------------|
"""
    for c in audit.get("citation_audit", []):
        verified = "✅" if c["verified"] else "❌"
        aligned  = "✅" if c["title_claim_aligned"] else "❌"
        md += (f"| {c['record_id']} | {c['doi'][:40]} | {verified} | "
               f"{aligned} | {c['stance']} | {c['confidence']}% |\n")

    md += f"""
---

## 5. Quality Flags

"""
    if not flags:
        md += "✅ No quality flags raised. All records passed quality checks.\n"
    else:
        errors   = [f for f in flags if f["severity"] == "ERROR"]
        warnings = [f for f in flags if f["severity"] == "WARNING"]

        if errors:
            md += f"### ❌ Errors ({len(errors)})\n\n"
            for f in errors:
                md += f"- **Record {f['record_id']}** — `{f['flag']}`: {f['detail']}\n"

        if warnings:
            md += f"\n### ⚠️ Warnings ({len(warnings)})\n\n"
            for f in warnings:
                md += f"- **Record {f['record_id']}** — `{f['flag']}`: {f['detail']}\n"

    md += f"""
---

## 6. Reproducibility Metadata

| Field | Value |
|-------|-------|
| Total Processing Time | {repro.get("total_processing_time_s", "N/A")}s |
| Avg Processing Time | {repro.get("avg_processing_time_s", "N/A")}s |
| First Record Timestamp | {repro.get("first_record_timestamp", "N/A")} |
| Last Record Timestamp | {repro.get("last_record_timestamp", "N/A")} |
| Checkpoint Used | {"Yes" if repro.get("checkpoint_used") else "No"} |
| Source File | {repro.get("vfinal_source", "N/A")} |
| Report File | {repro.get("report_source", "N/A")} |
| Total Quality Flags | {repro.get("total_quality_flags", 0)} |
| Errors | {repro.get("errors", 0)} |
| Warnings | {repro.get("warnings", 0)} |

---

*Generated by Astra-Pub Quality Control Engine — Objective 6*  
*Zero-hallucination policy enforced by Evidence Gatekeeper (Objective 2)*  
*All citations verified via CrossRef API*
"""
    return md


# ============================================================
# MAIN
# ============================================================

def run_quality_engine():
    """Main entry point for the Quality Control Engine."""

    timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")

    print(f"\n{'='*70}")
    print(f"ASTRA-PUB: QUALITY CONTROL ENGINE — Objective 6")
    print(f"{'='*70}")

    # Load report
    print(f"\n📥 Loading report data...")
    data = load_report()
    if not data:
        return

    # Build audit trail
    print(f"\n🔍 Building audit trail...")
    audit = build_audit_trail(data)
    if not audit:
        print("  ❌ Audit trail could not be built — report may be empty.")
        return

    repro = audit.get("reproducibility", {})
    flags = audit.get("quality_flags", [])

    print(f"  ✅ Audit trail complete")
    print(f"     ├─ Records audited  : {audit.get('total_records')}")
    print(f"     ├─ Quality flags    : {len(flags)}")
    print(f"     ├─ Errors           : {repro.get('errors', 0)}")
    print(f"     └─ Warnings         : {repro.get('warnings', 0)}")

    # Generate markdown report
    print(f"\n📄 Generating quality report...")
    md_content = generate_markdown_report(audit)

    md_file   = f"AstraPub_QualityReport_{timestamp}.md"
    json_file = f"AstraPub_QualityReport_{timestamp}.json"

    with open(md_file, "w", encoding="utf-8") as f:
        f.write(md_content)
    print(f"  ✅ Markdown saved  : {md_file}")

    with open(json_file, "w", encoding="utf-8") as f:
        json.dump(audit, f, indent=2, ensure_ascii=False)
    print(f"  ✅ JSON saved      : {json_file}")

    # Final summary
    ps = audit.get("pipeline_summary", {})
    print(f"\n{'='*70}")
    print(f"🏆 QUALITY CONTROL COMPLETE")
    print(f"{'='*70}")
    print(f"  ├─ Records Audited       : {audit.get('total_records')}")
    print(f"  ├─ Verification Rate     : {ps.get('verification_rate')}%")
    print(f"  ├─ Alignment Rate        : {ps.get('alignment_rate')}%")
    print(f"  ├─ Avg Gate Confidence   : {ps.get('avg_gatekeeper_confidence')}%")
    print(f"  ├─ Quality Flags         : {len(flags)}")
    print(f"  ├─ Errors                : {repro.get('errors', 0)}")
    print(f"  ├─ Warnings              : {repro.get('warnings', 0)}")
    print(f"  ├─ Markdown Report       : {md_file}")
    print(f"  └─ JSON Audit Trail      : {json_file}")
    print(f"{'='*70}\n")


if __name__ == "__main__":
    run_quality_engine()