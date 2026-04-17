import anthropic
import pandas as pd
import json
import re
import os
import time
from typing import List, Dict
from datetime import datetime

# Import improved modules
from router import publication_router
from gatekeeper import evidence_gatekeeper, extract_doi

# ============================================================
# ASTRA-PUB: MAIN ORCHESTRATOR — Objectives 1, 2, 4, 6
# Pipeline: Router → Metadata → Citation Extraction → Gatekeeper
# Output:   AstraPub_Final_Report_<timestamp>.xlsx (2 sheets)
#           Sheet 1 — Summary per abstract
#           Sheet 2 — Citation-level gatekeeper details
# Model backend: Claude API (claude-sonnet-4-20250514)
# ============================================================

CHECKPOINT_FILE = "astra_checkpoint.json"


# ============================================================
# CLAUDE API CALL
# ============================================================

def call_llm(prompt: str, max_tokens: int = 500) -> str:
    """
    Calls Claude API. Uses ANTHROPIC_API_KEY from environment.
    """
    client = anthropic.Anthropic(api_key=os.environ.get("ANTHROPIC_API_KEY"))
    response = client.messages.create(
        model="claude-sonnet-4-5",
        max_tokens=max_tokens,
        messages=[{"role": "user", "content": prompt}]
    )
    return response.content[0].text.strip()


# ============================================================
# CITATION EXTRACTION — Objective 2
# ============================================================

def extract_citations_from_abstract(abstract: str) -> List[str]:
    """
    Extracts citations from abstract using Claude with regex fallback.
    """
    prompt = f"""
Extract all academic citations from the abstract below.
Focus ONLY on citations in THIS abstract. Do not use prior knowledge.
Include DOI if available. DOI format: 10.xxxx/xxxxx

Abstract: {abstract[:2000]}

Return ONLY a JSON array of citation strings.
Example: ["Cherkin et al., 2016, DOI: 10.1001/jama.2016.2323", "Smith & Jones, 2023"]
If no citations found, return: []
"""
    try:
        raw = call_llm(prompt, max_tokens=400)
        json_match = re.search(r'\[.*\]', raw, re.DOTALL)
        if json_match:
            citations = json.loads(json_match.group())
            valid = [
                c for c in citations
                if c and len(c) > 10
                and not any(kw in c.lower() for kw in [
                    'please provide', 'based on the research',
                    'i would identify', 'i am ready'
                ])
            ]
            if valid:
                return valid

    except Exception as e:
        print(f"  ⚠️  LLM citation extraction failed: {e}")

    return _regex_citation_fallback(abstract)


def _regex_citation_fallback(abstract: str) -> List[str]:
    """Rule-based citation extraction fallback."""
    patterns = [
        r'[A-Z][a-zA-Z\-]+(?:\s+et\s+al\.?)?,\s+(?:19|20)\d{2}(?:,\s+DOI:\s+10\.\d+/[\w\./-]+)?',
        r'[A-Z][a-zA-Z\-]+\s+&\s+[A-Z][a-zA-Z\-]+,\s+(?:19|20)\d{2}',
        r'DOI:\s*10\.\d+/\S+'
    ]

    matches = []
    for pattern in patterns:
        found = re.findall(pattern, abstract)
        matches.extend(found)

    cleaned = []
    seen = set()
    skip_kw = [
        'medline', 'scopus', 'pubmed', 'cochrane',
        'january', 'february', 'march', 'april', 'may',
        'june', 'july', 'august', 'september', 'october',
        'november', 'december'
    ]
    for m in matches:
        m = ' '.join(m.split())
        if any(kw in m.lower() for kw in skip_kw):
            continue
        if len(m) < 10:
            continue
        if m not in seen:
            seen.add(m)
            cleaned.append(m)

    return cleaned


# ============================================================
# METADATA EXTRACTION
# ============================================================

def extract_research_metadata(abstract: str, detected_type: str = None) -> Dict:
    """
    Extracts Design, Sample, and Outcome from abstract.
    Uses detected_type to enforce consistency with router output.
    """
    consistency_rule = ""
    if detected_type:
        t = detected_type.upper()
        if "PRISMA_SCR" in t:
            consistency_rule = "CRITICAL: This is a SCOPING REVIEW (PRISMA-ScR). Design MUST be 'Scoping Review'. Never output RCT or Meta-analysis."
        elif "PRISMA" in t:
            consistency_rule = "CRITICAL: This is a SYSTEMATIC REVIEW. Design MUST be 'Systematic Review' or 'Systematic Review with Meta-analysis'. Never output RCT."
        elif "CONSORT" in t:
            consistency_rule = "CRITICAL: This is an RCT. Design MUST be 'Randomized Controlled Trial'."
        elif "STROBE" in t:
            consistency_rule = "CRITICAL: This is a COHORT/OBSERVATIONAL study. Design MUST be 'Cohort Study' or similar observational design."
        elif "HORIZON" in t:
            consistency_rule = "CRITICAL: This is a GRANT PROPOSAL. Design MUST be 'Grant Proposal'."

    prompt = f"""
Analyze this abstract and extract the following in JSON format.
{consistency_rule}

Fields required:
- Design: Overall study design (one concise phrase)
- Sample: Number of participants or studies with counts
- Outcome: Primary outcome measure

Abstract: {abstract[:2000]}

Return ONLY valid JSON:
{{"Design": "...", "Sample": "...", "Outcome": "..."}}
"""
    try:
        raw = call_llm(prompt, max_tokens=200)
        json_match = re.search(r'\{.*\}', raw, re.DOTALL)
        if json_match:
            extracted = json.loads(json_match.group())
            return {
                "Design":  extracted.get("Design",  "N/A"),
                "Sample":  extracted.get("Sample",  "N/A"),
                "Outcome": extracted.get("Outcome", "N/A")
            }
    except Exception as e:
        print(f"  ⚠️  Metadata extraction error: {e}")

    return {"Design": "N/A", "Sample": "N/A", "Outcome": "N/A"}


# ============================================================
# FULL ANALYSIS PIPELINE — Objectives 1 + 2
# ============================================================

def astra_full_analysis(abstract: str) -> Dict:
    """
    Orchestrates Router → Metadata → Citation Extraction → Gatekeeper.
    Returns a flat dict ready for Excel output.
    """
    result = {}

    # STEP 1: Publication Router (Objective 1)
    print(f"  📌 Step 1: Running Publication Router...")
    router_result   = publication_router(abstract)
    detected_type   = router_result["type"]
    router_conf     = router_result["confidence"]
    router_source   = router_result["source"]
    playbook        = router_result["playbook"]

    result["Detected_Type"]       = detected_type
    result["Router_Confidence"]   = router_conf
    result["Router_Source"]       = router_source
    result["Playbook_Checklist"]  = playbook.get("checklist", "N/A")
    result["Playbook_Sections"]   = len(playbook.get("sections", []))
    print(f"  📌 Detected: {detected_type} ({router_conf}% confidence via {router_source})")

    # STEP 2: Metadata Extraction
    print(f"  📌 Step 2: Extracting metadata...")
    metadata = extract_research_metadata(abstract, detected_type)
    result.update(metadata)

    # STEP 3: Citation Extraction + Gatekeeper (Objective 2)
    print(f"  📌 Step 3: Extracting citations...")
    citations = extract_citations_from_abstract(abstract)
    total_citations = len(citations)
    print(f"  📌 Found {total_citations} citation(s)")

    if total_citations > 5:
        print(f"  ⚠️  {total_citations - 5} citations beyond first 5 stored in Citation_Details sheet")

    gate_results = []

    if citations:
        sentences = re.split(r'(?<=[.!?])\s+', abstract)

        for cit in citations:
            # Improved context matching: use author+year pattern
            author_year = re.search(r'[A-Z][a-z]+.*?\d{4}', cit)
            pattern = author_year.group()[:15] if author_year else cit[:20]
            context = next(
                (s for s in sentences if pattern in s),
                abstract[:500]
            )

            try:
                gate_result = evidence_gatekeeper(context, cit)
                gate_results.append(gate_result)
            except Exception as e:
                gate_results.append({
                    "verified": False,
                    "stance": "unknown",
                    "confidence": 0,
                    "title_claim_aligned": False,
                    "explanation": f"Error: {e}"
                })

            time.sleep(0.5)  # Polite rate limiting for CrossRef

    # Aggregate gatekeeper stats
    verified_count   = sum(1 for r in gate_results if r.get("verified"))
    aligned_count    = sum(1 for r in gate_results if r.get("title_claim_aligned"))
    support_count    = sum(1 for r in gate_results if r.get("stance") == "support")
    contradict_count = sum(1 for r in gate_results if r.get("stance") == "contradict")
    mention_count    = sum(1 for r in gate_results if r.get("stance") == "mention")
    avg_confidence   = (
        sum(r.get("confidence", 0) for r in gate_results) / len(gate_results)
        if gate_results else 0
    )

    result.update({
        "Citations_Found":          total_citations,
        "Verified_Citations":       verified_count,
        "Aligned_Citations":        aligned_count,
        "Supporting_Citations":     support_count,
        "Contradicting_Citations":  contradict_count,
        "Mention_Citations":        mention_count,
        "Gatekeeper_Confidence":    round(avg_confidence, 1),
        "Citations_List":           " | ".join(citations[:5]),
        "Gatekeeper_Details":       gate_results  # kept as list for Excel sheet
    })

    return result


# ============================================================
# CHECKPOINT HELPERS — Objective 6 (reproducibility)
# ============================================================

def load_checkpoint() -> List[Dict]:
    """Loads previously processed results from checkpoint file."""
    if os.path.exists(CHECKPOINT_FILE):
        try:
            with open(CHECKPOINT_FILE, "r", encoding="utf-8") as f:
                data = json.load(f)
                print(f"  ♻️  Checkpoint found: {len(data)} record(s) already processed.")
                return data
        except Exception as e:
            print(f"  ⚠️  Checkpoint load failed: {e}. Starting fresh.")
    return []


def save_checkpoint(results: List[Dict]) -> None:
    """Saves current results to checkpoint file after each record."""
    try:
        # Gatekeeper_Details is a list of dicts — serialise safely
        serialisable = []
        for r in results:
            row = dict(r)
            row["Gatekeeper_Details"] = r.get("Gatekeeper_Details", [])
            serialisable.append(row)
        with open(CHECKPOINT_FILE, "w", encoding="utf-8") as f:
            json.dump(serialisable, f, ensure_ascii=False, indent=2)
    except Exception as e:
        print(f"  ⚠️  Checkpoint save failed: {e}")


# ============================================================
# EXCEL OUTPUT — Two sheets
# ============================================================

def save_to_excel(final_results: List[Dict], output_file: str) -> None:
    """
    Saves results to Excel with two sheets:
      Sheet 1 — Summary (one row per abstract)
      Sheet 2 — Citation_Details (one row per citation)
    """
    # Build Summary sheet
    summary_rows = []
    for r in final_results:
        row = {k: v for k, v in r.items() if k != "Gatekeeper_Details"}
        summary_rows.append(row)

    summary_df = pd.DataFrame(summary_rows)

    # Reorder priority columns
    priority_cols = [
        "Record_ID", "Title", "Detected_Type", "Router_Confidence",
        "Playbook_Checklist", "Playbook_Sections",
        "Design", "Sample", "Outcome",
        "Citations_Found", "Verified_Citations", "Aligned_Citations",
        "Supporting_Citations", "Contradicting_Citations", "Mention_Citations",
        "Gatekeeper_Confidence", "Citations_List",
        "Analysis_Timestamp", "Processing_Time_Seconds"
    ]
    existing_priority = [c for c in priority_cols if c in summary_df.columns]
    other_cols        = [c for c in summary_df.columns if c not in priority_cols]
    summary_df        = summary_df[existing_priority + other_cols]

    # Build Citation_Details sheet
    detail_rows = []
    for r in final_results:
        for detail in r.get("Gatekeeper_Details", []):
            flat = {"Record_ID": r.get("Record_ID")}
            flat.update(detail)
            detail_rows.append(flat)

    with pd.ExcelWriter(output_file, engine="openpyxl") as writer:
        summary_df.to_excel(writer, sheet_name="Summary", index=False)
        if detail_rows:
            pd.DataFrame(detail_rows).to_excel(writer, sheet_name="Citation_Details", index=False)

    print(f"  ✅ Saved: {output_file}")


# ============================================================
# MAIN PROCESS — Objectives 4 + 6
# ============================================================

def process_research():
    print("=" * 70)
    print("ASTRA-PUB: Advanced Research Orchestration Framework")
    print("=" * 70)
    print(f"  ├─ router.py       ✅ loaded")
    print(f"  ├─ gatekeeper.py   ✅ loaded")
    print(f"  └─ Model backend   ✅ Claude API (claude-sonnet-4-20250514)")
    print("=" * 70)

    try:
        # Load Excel
        file_path = "vFINAL.xlsx"
        print(f"\n📂 Reading {file_path}...")
        df = pd.read_excel(file_path)

        # Validate required columns
        required_columns = ["Abstract"]
        for col in required_columns:
            if col not in df.columns:
                print(f"❌ ERROR: Column '{col}' not found.")
                print(f"   Columns present: {list(df.columns)}")
                return

        # Preserve Title if available
        has_title = "Title" in df.columns

        # Data Cleaning
        df = df.dropna(subset=["Abstract"])
        df["Abstract"] = df["Abstract"].astype(str)
        df = df[df["Abstract"].str.strip() != ""]
        df = df[df["Abstract"].str.len() > 100]

        bad_phrases = [
            'please provide', 'based on the research',
            'i would identify', "i'm ready", 'click or tap',
            'enter text', 'this document', 'project contract'
        ]
        mask = ~df["Abstract"].str.lower().str.contains(
            '|'.join(bad_phrases), na=False
        )
        df = df[mask].reset_index(drop=True)

        total = len(df)
        print(f"✅ Found {total} valid abstract(s) to analyze\n")

        if total == 0:
            print("❌ No valid abstracts found. Please check your vFINAL.xlsx")
            return

        # Load checkpoint — resume from where we left off
        final_results  = load_checkpoint()
        processed_ids  = {r["Record_ID"] for r in final_results}

        start_total = time.time()

        for idx, row in df.iterrows():
            record_num = idx + 1

            # Skip already processed
            if record_num in processed_ids:
                print(f"  ⏭️  Skipping record {record_num} (already processed)")
                continue

            print(f"\n{'='*70}")
            print(f"🚀 [{record_num}/{total}] Analyzing Abstract...")
            print(f"{'='*70}")

            abstract_text = str(row["Abstract"])
            preview = abstract_text[:120] + "..." if len(abstract_text) > 120 else abstract_text
            print(f"📝 Preview: {preview}\n")

            start_record = time.time()
            analysis     = astra_full_analysis(abstract_text)
            duration     = round(time.time() - start_record, 2)

            # Add audit fields
            analysis["Record_ID"]                = record_num
            analysis["Title"]                    = str(row.get("Title", "N/A")) if has_title else "N/A"
            analysis["Analysis_Timestamp"]       = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
            analysis["Processing_Time_Seconds"]  = duration

            final_results.append(analysis)

            # Save checkpoint after every record
            save_checkpoint(final_results)

            # Console report
            print(f"\n{'─'*50}")
            print(f"📊 RESULTS FOR RECORD {record_num}:")
            print(f"  ├─ Detected Type    : {analysis.get('Detected_Type')} ({analysis.get('Router_Confidence')}%)")
            print(f"  ├─ Checklist        : {analysis.get('Playbook_Checklist')}")
            print(f"  ├─ Design           : {analysis.get('Design')}")
            print(f"  ├─ Sample           : {analysis.get('Sample')}")
            print(f"  ├─ Outcome          : {analysis.get('Outcome')}")
            print(f"  ├─ Citations        : {analysis.get('Citations_Found')} found / {analysis.get('Verified_Citations')} verified / {analysis.get('Aligned_Citations')} aligned")
            print(f"  ├─ Stance           : ✅ {analysis.get('Supporting_Citations')} support | ❌ {analysis.get('Contradicting_Citations')} contradict | 💬 {analysis.get('Mention_Citations')} mention")
            print(f"  ├─ Confidence       : {analysis.get('Gatekeeper_Confidence')}%")
            print(f"  └─ Time             : {duration}s")

        # Save final Excel output — timestamped filename
        timestamp   = datetime.now().strftime("%Y%m%d_%H%M%S")
        output_file = f"AstraPub_Final_Report_{timestamp}.xlsx"
        save_to_excel(final_results, output_file)

        # Clean up checkpoint on success
        if os.path.exists(CHECKPOINT_FILE):
            os.remove(CHECKPOINT_FILE)
            print(f"  🗑️  Checkpoint cleared.")

        # Final summary
        total_time   = round(time.time() - start_total, 2)
        results_df   = pd.DataFrame([
            {k: v for k, v in r.items() if k != "Gatekeeper_Details"}
            for r in final_results
        ])

        print(f"\n{'='*70}")
        print(f"🏆 COMPLETE — Audit trail saved to: {output_file}")
        print(f"{'='*70}")
        print(f"  ├─ Records Processed : {total}")
        print(f"  ├─ Total Time        : {total_time}s")
        print(f"  ├─ Avg per Record    : {round(total_time / max(total, 1), 2)}s")

        if "Detected_Type" in results_df.columns:
            print(f"  ├─ Type Distribution:")
            for dtype, count in results_df["Detected_Type"].value_counts().items():
                print(f"  │    └─ {dtype}: {count}")

        if "Citations_Found" in results_df.columns:
            total_cit = results_df["Citations_Found"].sum()
            total_ver = results_df["Verified_Citations"].sum()
            total_aln = results_df["Aligned_Citations"].sum()
            if total_cit > 0:
                ver_rate = (total_ver / total_cit) * 100
                aln_rate = (total_aln / total_cit) * 100
                print(f"  └─ Gatekeeper:")
                print(f"       ├─ Total Citations    : {total_cit}")
                print(f"       ├─ Verified           : {total_ver} ({ver_rate:.1f}%)")
                print(f"       └─ Title-Claim Aligned: {total_aln} ({aln_rate:.1f}%)")

        print("=" * 70)

    except FileNotFoundError:
        print("❌ ERROR: vFINAL.xlsx not found.")
        print("   Please ensure the file is in the same folder as astra_main.py")
    except Exception as e:
        print(f"❌ Critical Error: {e}")
        import traceback
        traceback.print_exc()


if __name__ == "__main__":
    process_research()
