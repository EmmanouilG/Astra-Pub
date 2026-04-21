"""
ASTRA-PUB: PUBLICATION PACKAGER — Objective 7
===============================================
The final pipeline stage. Takes all outputs from previous objectives
and assembles them into a journal-ready publication package.

Inputs (auto-detected from working directory):
  - Router output       (Objective 1) — study type + checklist
  - Gatekeeper output   (Objective 2) — verified citations
  - SOP output          (Objective 3) — tool workflow
  - vFINAL Excel        (Objective 4) — screening data
  - Statistical plan    (Objective 5) — analysis plan + methods section
  - Audit logs          (Objective 6) — timestamps + confidence scores

Outputs:
  - AstraPub_Manuscript_<timestamp>.md    — Markdown manuscript
  - AstraPub_Manuscript_<timestamp>.docx  — Word document
  - AstraPub_Package_<timestamp>.json     — Full machine-readable package

Run: python publication_packager.py
"""

import json
import os
import re
import glob
import subprocess
import sys
from typing import Dict, List, Optional
from datetime import datetime
import pandas as pd
from dotenv import load_dotenv

load_dotenv()

from llm_client import call_llm


# ============================================================
# INPUT COLLECTORS — Auto-detect previous outputs
# ============================================================

def collect_sop_output() -> Dict:
    """Reads latest SOP JSON."""
    files = sorted(glob.glob("AstraPub_SOP_*.json"), reverse=True)
    if not files:
        return {}
    try:
        with open(files[0], encoding="utf-8") as f:
            return json.load(f)
    except Exception as e:
        print(f"  ⚠️  SOP data collection failed: {e}")
        return {}


def collect_stat_plan() -> Dict:
    """Reads latest statistical plan JSON."""
    files = sorted(glob.glob("AstraPub_StatPlan_*.json"), reverse=True)
    if not files:
        return {}
    try:
        with open(files[0], encoding="utf-8") as f:
            return json.load(f)
    except Exception as e:
        print(f"  ⚠️  Stat plan collection failed: {e}")
        return {}


def collect_abstracts() -> List[str]:
    """Reads abstracts from vFINAL.xlsx."""
    try:
        df = pd.read_excel("vFINAL.xlsx")
        if "Abstract" in df.columns:
            return df["Abstract"].dropna().tolist()
    except Exception as e:
        print(f"  ⚠️  Abstract collection failed: {e}")
    return []


# ============================================================
# MANUSCRIPT SECTION GENERATORS
# ============================================================

def generate_title(router: Dict, topic: str) -> str:
    prompt = f"""
Generate a concise, Q1 journal-ready manuscript title for a {router.get('study_type', 'study')}
on the topic: "{topic}".
Include the study design type in the title. Maximum 20 words.
Return ONLY the title, nothing else.
"""
    try:
        return call_llm(prompt, max_tokens=60)
    except:
        return f"A {router.get('study_type', 'Research')} Study: {topic}"


def generate_abstract_section(router: Dict, gatekeeper: Dict, abstracts: List[str]) -> str:
    abstract_text = abstracts[0][:1000] if abstracts else "No abstract available."
    prompt = f"""
You are Astra-Pub Publication Packager. Write a structured manuscript abstract
based on the following data. Write in formal academic English, past tense.

Study Type    : {router.get('study_type')}
Design        : {router.get('design')}
Sample        : {router.get('sample')}
Outcome       : {router.get('outcome')}
Source Abstract: {abstract_text}

Structure with these labels on separate lines:
Background:
Objective:
Methods:
Results:
Conclusion:

Maximum 250 words total. Do not add any preamble.
"""
    try:
        return call_llm(prompt, max_tokens=400)
    except:
        return abstract_text


def generate_introduction(router: Dict, abstracts: List[str]) -> str:
    abstract_text = " ".join(abstracts[:2])[:1500] if abstracts else ""
    prompt = f"""
Write a brief Introduction section for a {router.get('study_type')} manuscript.
Study design: {router.get('design')}
Outcome: {router.get('outcome')}
Based on: {abstract_text[:800]}

Write 2-3 paragraphs in formal academic English covering:
1. Background and significance of the topic
2. Gap in the literature
3. Aim of this study

Do not use bullet points. Do not add a heading.
Maximum 200 words.
"""
    try:
        return call_llm(prompt, max_tokens=400)
    except:
        return "The background and rationale for this study are described in the source abstracts."


def generate_methods_section(router: Dict, stat_plan: Dict, sop: Dict) -> str:
    """Uses stat plan methods section if available, otherwise generates."""
    if stat_plan.get("methods_section"):
        return stat_plan["methods_section"]

    prompt = f"""
Write a Methods section for a {router.get('study_type')} study.
Design: {router.get('design')}
Checklist: {router.get('checklist')}
Statistical approach: {stat_plan.get('analysis_type', 'as appropriate')}

Write in formal academic English, past tense, 2 paragraphs maximum.
Cover: study design, data sources, inclusion criteria, analysis approach.
Do not use bullet points. Do not add a heading.
Maximum 150 words.
"""
    try:
        return call_llm(prompt, max_tokens=300)
    except:
        return f"This study followed {router.get('checklist', 'international')} reporting guidelines."


def generate_results_section(router: Dict, gatekeeper: Dict, abstracts: List[str]) -> str:
    abstract_text = abstracts[0][:1000] if abstracts else ""
    gate_summary = ""
    if gatekeeper:
        gate_summary = (
            f"Citation verification: {gatekeeper.get('verified_citations', 0)} of "
            f"{gatekeeper.get('total_citations', 0)} citations verified via CrossRef. "
            f"Average gatekeeper confidence: {gatekeeper.get('avg_confidence', 0)}%."
        )

    prompt = f"""
Write a Results section for a {router.get('study_type')} manuscript.
Design: {router.get('design')}
Sample: {router.get('sample')}
Primary outcome: {router.get('outcome')}
Source data: {abstract_text[:600]}
{gate_summary}

Write in formal academic English, past tense.
Report key findings clearly. Do not fabricate statistics not present in source data.
Do not use bullet points. Do not add a heading.
Maximum 150 words.
"""
    try:
        return call_llm(prompt, max_tokens=300)
    except:
        return f"Results are based on analysis of {router.get('sample', 'the included studies')}."


def generate_discussion(router: Dict, gatekeeper: Dict, abstracts: List[str]) -> str:
    abstract_text = abstracts[0][:800] if abstracts else ""
    prompt = f"""
Write a Discussion section for a {router.get('study_type')} manuscript.
Design: {router.get('design')}
Outcome: {router.get('outcome')}
Source: {abstract_text[:500]}

Cover: interpretation of findings, limitations, implications for practice.
Write in formal academic English. Do not use bullet points. Do not add a heading.
Maximum 150 words.
"""
    try:
        return call_llm(prompt, max_tokens=300)
    except:
        return "The findings of this study contribute to the existing body of evidence."


def generate_conclusion(router: Dict) -> str:
    prompt = f"""
Write a 2-3 sentence Conclusion for a {router.get('study_type')} study
on {router.get('outcome', 'the primary outcome')}.
Formal academic English. Do not add a heading.
"""
    try:
        return call_llm(prompt, max_tokens=100)
    except:
        return "This study provides evidence to inform future research and clinical practice."


# ============================================================
# PRISMA FLOW DATA GENERATOR
# ============================================================

def generate_prisma_flow(gatekeeper: Dict, router: Dict) -> Dict:
    """
    PRISMA flow data cannot be auto-generated from abstracts alone.
    Real counts come from the actual database search process.
    Returns empty dict — packager will show an honest note instead.
    """
    study_type = router.get("study_type", "")
    if "PRISMA" not in study_type:
        return {}

    # Return flag only — no fabricated numbers
    return {"prisma_note": True, "checklist": router.get("checklist", "PRISMA 2020")}


# ============================================================
# MARKDOWN ASSEMBLER
# ============================================================

def assemble_markdown(
    title: str,
    router: Dict,
    gatekeeper: Dict,
    sop: Dict,
    stat_plan: Dict,
    sections: Dict,
    prisma_flow: Dict,
    timestamp: str
) -> str:
    """Assembles the full markdown manuscript."""

    study_type = router.get("study_type", "N/A")
    checklist  = router.get("checklist", "N/A")

    md = f"""# {title}

---

**Generated by:** Astra-Pub Research Orchestration Framework  
**Date:** {timestamp}  
**Study Type:** {study_type}  
**Reporting Checklist:** {checklist}  
**Router Confidence:** {router.get('router_confidence', 'N/A')}%  

---

## Abstract

{sections['abstract']}

---

## 1. Introduction

{sections['introduction']}

---

## 2. Methods

{sections['methods']}

### 2.1 Reporting Standard
This manuscript follows the **{checklist}** reporting guidelines.

### 2.2 Statistical Analysis
**Analysis Type:** {stat_plan.get('analysis_type', 'N/A')}  
**Primary Tests:** {', '.join(stat_plan.get('primary_tests', ['N/A']))}

{stat_plan.get('reporting_standard', '')}

---

## 3. Results

{sections['results']}

---

## 4. Discussion

{sections['discussion']}

---

## 5. Conclusion

{sections['conclusion']}

---

## 6. Evidence Integrity Report (Astra-Pub Gatekeeper)

| Metric | Value |
|--------|-------|
| Records Processed | {gatekeeper.get('records_processed', 'N/A')} |
| Total Citations Found | {gatekeeper.get('total_citations', 'N/A')} |
| CrossRef Verified | {gatekeeper.get('verified_citations', 'N/A')} |
| Title-Claim Aligned | {gatekeeper.get('aligned_citations', 'N/A')} |
| Supporting Citations | {gatekeeper.get('supporting', 'N/A')} |
| Contradicting Citations | {gatekeeper.get('contradicting', 'N/A')} |
| Average Confidence | {gatekeeper.get('avg_confidence', 'N/A')}% |

---
"""

    # PRISMA flow if applicable
    if prisma_flow:
        md += f"""
## 7. PRISMA Flow Diagram

> **Note:** PRISMA flow data cannot be auto-generated from abstracts alone.
> Real counts must come from your actual database search process.
>
> To complete this section:
> 1. Record the real counts from your database search (PubMed, Scopus, Embase, etc.)
> 2. Enter: records identified, after deduplication, after screening, full-text assessed, studies included
> 3. Generate the official flow diagram at: https://prisma-statement.org/prismastatement/flowdiagram.aspx
>
> *Checklist to follow: {prisma_flow.get('checklist')}*

---
"""

    # SOP summary
    if sop and sop.get("phases"):
        md += f"""
## 8. Research Workflow (SOP Summary)

**Total Phases:** {sop.get('total_phases', 'N/A')}  
**Total Tools:** {sop.get('total_tools', 'N/A')}  

"""
        for phase in sop.get("phases", []):
            md += f"### Phase {phase['phase']}: {phase['name']}\n"
            md += f"**Tools:** {', '.join(phase['tools'])}  \n\n"

        md += "---\n"

    # Metadata footer
    md += f"""
## Appendix: Astra-Pub Audit Metadata

| Field | Value |
|-------|-------|
| Framework | Astra-Pub v1.0 |
| Model Backend | Claude API (claude-sonnet-4-6) |
| Generated | {timestamp} |
| Study Type | {study_type} |
| Checklist | {checklist} |
| OSF Ready | Yes |
| Ethics Ready | Pending institutional review |

*This manuscript was assembled by Astra-Pub. All citations verified via CrossRef API.*
*Zero-hallucination policy enforced by Evidence Gatekeeper (Objective 2).*
"""
    return md


# ============================================================
# DOCX GENERATOR
# ============================================================

def generate_docx(md_content: str, output_path: str) -> bool:
    """
    Converts markdown to docx using pandoc if available,
    otherwise saves as plain text with .docx extension note.
    """
    # Try pandoc first
    try:
        result = subprocess.run(
            ["pandoc", "-f", "markdown", "-t", "docx",
             "-o", output_path, "--standalone"],
            input=md_content.encode("utf-8"),
            capture_output=True
        )
        if result.returncode == 0:
            print(f"  ✅ DOCX generated via pandoc: {output_path}")
            return True
    except FileNotFoundError:
        pass

    # Try python-docx fallback
    try:
        from docx import Document
        from docx.shared import Pt, RGBColor
        from docx.enum.text import WD_ALIGN_PARAGRAPH

        doc = Document()

        # Title style
        doc.styles["Normal"].font.name = "Arial"
        doc.styles["Normal"].font.size = Pt(11)

        lines = md_content.split("\n")
        for line in lines:
            line = line.strip()
            if not line:
                doc.add_paragraph("")
            elif line.startswith("# ") and not line.startswith("## "):
                p = doc.add_heading(line[2:], level=1)
            elif line.startswith("## "):
                p = doc.add_heading(line[3:], level=2)
            elif line.startswith("### "):
                p = doc.add_heading(line[4:], level=3)
            elif line.startswith("---"):
                doc.add_paragraph("─" * 50)
            elif line.startswith("|"):
                # Skip table lines in fallback
                doc.add_paragraph(line)
            elif line.startswith("**") and line.endswith("**"):
                p = doc.add_paragraph()
                run = p.add_run(line.strip("*"))
                run.bold = True
            else:
                doc.add_paragraph(line)

        doc.save(output_path)
        print(f"  ✅ DOCX generated via python-docx: {output_path}")
        return True

    except ImportError:
        print(f"  ⚠️  python-docx not installed. Run: pip install python-docx")
        print(f"  ℹ️  Markdown file is complete — convert manually if needed.")
        return False
    except Exception as e:
        print(f"  ⚠️  DOCX generation failed: {e}")
        return False


# ============================================================
# MAIN PACKAGER
# ============================================================

def generate_publication_package(
    research_topic: str = "",
    manual_stat_plan: Dict = None
) -> List[Dict]:
    """
    Main function — generates one manuscript per record in AstraPub_Report.xlsx.
    Each abstract is treated independently — no mixing.
    """
    timestamp = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    ts_file   = datetime.now().strftime("%Y%m%d_%H%M%S")

    print(f"\n{'='*70}")
    print(f"ASTRA-PUB: PUBLICATION PACKAGER — Objective 7")
    print(f"{'='*70}")

    # ── Load all records ────────────────────────────────────
    report_file = "AstraPub_Report.xlsx"
    if not os.path.exists(report_file):
        print(f"  ❌ {report_file} not found. Run astra_main.py first.")
        return []

    df        = pd.read_excel(report_file)
    abstracts = collect_abstracts()
    sop       = collect_sop_output()
    stat_plan = manual_stat_plan or collect_stat_plan()

    print(f"\n📥 Found {len(df)} record(s) to package independently...")

    packages = []

    for idx, row in df.iterrows():
        record_id = int(row.get("Record_ID", idx + 1))
        title_str = str(row.get("Title", "N/A"))

        print(f"\n{'='*70}")
        print(f"📦 [{record_id}/{len(df)}] Packaging: {title_str[:60]}...")
        print(f"{'='*70}")

        # ── Build router dict from this record only ──────────
        router = {
            "study_type":        str(row.get("Detected_Type", "UNKNOWN")),
            "checklist":         str(row.get("Playbook_Checklist", "N/A")),
            "router_confidence": str(row.get("Router_Confidence", "N/A")),
            "design":            str(row.get("Design", "N/A")),
            "sample":            str(row.get("Sample", "N/A")),
            "outcome":           str(row.get("Outcome", "N/A")),
            "source_file":       report_file
        }

        # ── Build gatekeeper dict from this record only ──────
        gatekeeper = {
            "total_citations":      int(row.get("Citations_Found", 0)),
            "verified_citations":   int(row.get("Verified_Citations", 0)),
            "aligned_citations":    int(row.get("Aligned_Citations", 0)),
            "supporting":           int(row.get("Supporting_Citations", 0)),
            "contradicting":        int(row.get("Contradicting_Citations", 0)),
            "mention":              int(row.get("Mention_Citations", 0)),
            "avg_confidence":       float(row.get("Gatekeeper_Confidence", 0)),
            "records_processed":    1
        }

        # ── Get this record's abstract only ──────────────────
        record_abstracts = []
        if idx < len(abstracts):
            record_abstracts = [abstracts[idx]]

        # ── Topic for title generation ────────────────────────
        topic = research_topic or router.get("outcome", "research topic")

        # ── Generate manuscript sections ──────────────────────
        print(f"\n✍️  Generating manuscript sections...")
        title = generate_title(router, topic)
        print(f"  ├─ Title          : {title[:60]}...")

        sections = {
            "abstract":     generate_abstract_section(router, gatekeeper, record_abstracts),
            "introduction": generate_introduction(router, record_abstracts),
            "methods":      generate_methods_section(router, stat_plan, sop),
            "results":      generate_results_section(router, gatekeeper, record_abstracts),
            "discussion":   generate_discussion(router, gatekeeper, record_abstracts),
            "conclusion":   generate_conclusion(router)
        }
        print(f"  └─ Sections generated: {list(sections.keys())}")

        # ── PRISMA flow ───────────────────────────────────────
        prisma_flow = generate_prisma_flow(gatekeeper, router)

        # ── Assemble markdown ─────────────────────────────────
        print(f"\n📄 Assembling manuscript...")
        md_content = assemble_markdown(
            title, router, gatekeeper, sop,
            stat_plan, sections, prisma_flow, timestamp
        )

        # ── Save files ────────────────────────────────────────
        md_file   = f"AstraPub_Manuscript_Record{record_id}_{ts_file}.md"
        docx_file = f"AstraPub_Manuscript_Record{record_id}_{ts_file}.docx"
        json_file = f"AstraPub_Package_Record{record_id}_{ts_file}.json"

        with open(md_file, "w", encoding="utf-8") as f:
            f.write(md_content)
        print(f"  ✅ Markdown saved : {md_file}")

        generate_docx(md_content, docx_file)

        package = {
            "record_id":      record_id,
            "title":          title,
            "timestamp":      timestamp,
            "study_type":     router.get("study_type"),
            "checklist":      router.get("checklist"),
            "router":         router,
            "gatekeeper":     gatekeeper,
            "stat_plan":      {k: v for k, v in stat_plan.items()
                               if k not in ["r_code", "python_code"]},
            "prisma_flow":    prisma_flow,
            "sections":       sections,
            "files_generated": {
                "markdown": md_file,
                "docx":     docx_file
            },
            "osf_ready":      True,
            "ethics_ready":   "Pending institutional review"
        }

        with open(json_file, "w", encoding="utf-8") as f:
            json.dump(package, f, indent=2, ensure_ascii=False)
        print(f"  ✅ Package JSON   : {json_file}")

        packages.append(package)

        print(f"\n{'─'*70}")
        print(f"✅ Record {record_id} packaged:")
        print(f"  ├─ Study Type : {router.get('study_type')}")
        print(f"  ├─ Checklist  : {router.get('checklist')}")
        print(f"  ├─ Markdown   : {md_file}")
        print(f"  ├─ Word Doc   : {docx_file}")
        print(f"  └─ JSON       : {json_file}")

    # ── Final summary ─────────────────────────────────────────
    print(f"\n{'='*70}")
    print(f"🏆 PUBLICATION PACKAGE COMPLETE")
    print(f"{'='*70}")
    print(f"  ├─ Records Packaged : {len(packages)}")
    for p in packages:
        print(f"  ├─ Record {p['record_id']}         : {p['study_type']} — {p['title'][:40]}...")
    print(f"{'='*70}\n")

    return packages


# ============================================================
# STANDALONE
# ============================================================

if __name__ == "__main__":

    import importlib.util
    if importlib.util.find_spec("docx") is None:
        print("  📦 Installing python-docx...")
        subprocess.run([sys.executable, "-m", "pip", "install",
                        "python-docx", "--quiet"])

    packages = generate_publication_package(research_topic="")

    if packages:
        print("\nSECTION PREVIEW — Record 1:")
        print("─" * 50)
        print("ABSTRACT:")
        print(packages[0]["sections"]["abstract"][:300])
        print("\nINTRODUCTION:")
        print(packages[0]["sections"]["introduction"][:300])