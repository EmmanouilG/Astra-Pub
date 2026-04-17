"""
ASTRA-PUB: TOOL ORCHESTRATOR — Objective 3
===========================================
Unifies 150+ research tools into a single Standard Operating Procedure (SOP).
Given a study type from the Router, generates step-by-step tool instructions
for the entire research workflow.

Tools covered per phase:
  Phase 1 — Search & Discovery    : PubMed, Scopus, Web of Science, Cochrane
  Phase 2 — Reference Management  : Zotero
  Phase 3 — Screening             : Rayyan
  Phase 4 — Quality & Validation  : scite, GRADE
  Phase 5 — Extraction            : vFINAL Excel (single source of truth)
  Phase 6 — Reporting             : PRISMA flow, manuscript sections

Run: python tool_orchestrator.py
"""

import anthropic
import json
import os
from typing import Dict, List
from datetime import datetime

# ============================================================
# CLAUDE API CALL
# ============================================================

def call_llm(prompt: str, max_tokens: int = 1000) -> str:
    client = anthropic.Anthropic(api_key=os.environ.get("ANTHROPIC_API_KEY"))
    response = client.messages.create(
        model="claude-sonnet-4-5",
        max_tokens=max_tokens,
        messages=[{"role": "user", "content": prompt}]
    )
    return response.content[0].text.strip()


# ============================================================
# STATIC SOP TEMPLATES — One per study type
# These define the tool sequence and phase structure
# ============================================================

SOP_TEMPLATES = {

    "PRISMA": {
        "checklist": "PRISMA 2020",
        "phases": [
            {
                "phase": 1,
                "name": "Search & Discovery",
                "tools": ["PubMed", "Scopus", "Web of Science", "Cochrane Library"],
                "steps": [
                    "Define PICO framework (Population, Intervention, Comparison, Outcome)",
                    "Build search string using MeSH terms and Boolean operators (AND/OR/NOT)",
                    "Run search in PubMed: pubmed.ncbi.nlm.nih.gov",
                    "Run search in Scopus: scopus.com",
                    "Run search in Web of Science: webofscience.com",
                    "Run search in Cochrane Library: cochranelibrary.com",
                    "Export all results to RIS/CSV format",
                    "Record search date and number of hits per database in vFINAL Excel"
                ]
            },
            {
                "phase": 2,
                "name": "Reference Management",
                "tools": ["Zotero"],
                "steps": [
                    "Import all exported RIS files into Zotero",
                    "Run automatic duplicate detection in Zotero (Tools → Find Duplicates)",
                    "Merge confirmed duplicates and record count in vFINAL Excel",
                    "Export deduplicated library to CSV for Rayyan import",
                    "Record: total records after deduplication in vFINAL Excel"
                ]
            },
            {
                "phase": 3,
                "name": "Screening",
                "tools": ["Rayyan"],
                "steps": [
                    "Import deduplicated CSV into Rayyan: rayyan.ai",
                    "Set up blind screening with two independent reviewers",
                    "Phase 3a — Title/Abstract screening: apply inclusion/exclusion criteria",
                    "Resolve conflicts between reviewers using Rayyan conflict resolution",
                    "Phase 3b — Full-text screening: retrieve and screen full texts",
                    "Record final included/excluded counts in vFINAL Excel (PRISMA flow)",
                    "Export Rayyan decisions to CSV and save in vFINAL Excel"
                ]
            },
            {
                "phase": 4,
                "name": "Quality Assessment",
                "tools": ["scite", "GRADE", "Cochrane RoB 2"],
                "steps": [
                    "For each included study: check citation context in scite.ai",
                    "Verify each DOI is cited supportingly vs contradictingly (scite Smart Citations)",
                    "Assess risk of bias using Cochrane RoB 2 tool for RCTs",
                    "Apply GRADE framework to assess certainty of evidence",
                    "Record quality scores in vFINAL Excel Quality column"
                ]
            },
            {
                "phase": 5,
                "name": "Data Extraction",
                "tools": ["vFINAL Excel"],
                "steps": [
                    "vFINAL Excel is the SINGLE SOURCE OF TRUTH for all extraction",
                    "Extract per study: Authors, Year, DOI, Design, Sample, Intervention, Outcome",
                    "Extract effect sizes: OR, RR, SMD, MD with 95% CI",
                    "Record heterogeneity measures: I², tau², Q-statistic",
                    "Flag studies with high risk of bias in dedicated column",
                    "Lock vFINAL Excel — no further structural changes after extraction complete"
                ]
            },
            {
                "phase": 6,
                "name": "Reporting",
                "tools": ["PRISMA Flow Diagram", "RevMan", "R (meta package)"],
                "steps": [
                    "Generate PRISMA 2020 flow diagram using extraction counts from vFINAL Excel",
                    "Run meta-analysis in RevMan or R (meta/metafor package)",
                    "Generate forest plot and funnel plot",
                    "Write manuscript following PRISMA 2020 checklist sections",
                    "Submit to Astra-Pub Publication Packager (Objective 7)"
                ]
            }
        ]
    },

    "PRISMA_SCR": {
        "checklist": "PRISMA-ScR 2018",
        "phases": [
            {
                "phase": 1,
                "name": "Search & Discovery",
                "tools": ["PubMed", "Scopus", "Web of Science", "Grey Literature"],
                "steps": [
                    "Define research question using PCC framework (Population, Concept, Context)",
                    "Build broad search string — scoping reviews use wider criteria than systematic reviews",
                    "Run search in PubMed, Scopus, Web of Science",
                    "Include grey literature: Google Scholar, OpenGrey, government reports",
                    "Export all results and record hits per source in vFINAL Excel"
                ]
            },
            {
                "phase": 2,
                "name": "Reference Management",
                "tools": ["Zotero"],
                "steps": [
                    "Import all sources into Zotero",
                    "Remove duplicates using Zotero duplicate detection",
                    "Export deduplicated library for Rayyan",
                    "Record total after deduplication in vFINAL Excel"
                ]
            },
            {
                "phase": 3,
                "name": "Screening",
                "tools": ["Rayyan"],
                "steps": [
                    "Import into Rayyan and screen by title/abstract",
                    "Note: Scoping reviews typically use ONE reviewer but document decisions",
                    "Full-text screening of remaining records",
                    "Record all decisions in vFINAL Excel following PRISMA-ScR flow",
                    "No formal quality assessment required for scoping reviews"
                ]
            },
            {
                "phase": 4,
                "name": "Charting the Data",
                "tools": ["vFINAL Excel"],
                "steps": [
                    "vFINAL Excel is the SINGLE SOURCE OF TRUTH",
                    "Chart per study: Author, Year, Country, Study Design, Population, Key Findings",
                    "Do NOT extract effect sizes — scoping reviews map evidence, not synthesize it",
                    "Identify themes and categories across studies",
                    "Note gaps in the evidence for the discussion section"
                ]
            },
            {
                "phase": 5,
                "name": "Reporting",
                "tools": ["PRISMA-ScR Flow Diagram"],
                "steps": [
                    "Generate PRISMA-ScR flow diagram from vFINAL Excel counts",
                    "Write narrative synthesis — no meta-analysis",
                    "Follow PRISMA-ScR 2018 checklist 20-item reporting guide",
                    "Submit to Astra-Pub Publication Packager (Objective 7)"
                ]
            }
        ]
    },

    "CONSORT": {
        "checklist": "CONSORT 2010",
        "phases": [
            {
                "phase": 1,
                "name": "Trial Design & Registration",
                "tools": ["ClinicalTrials.gov", "WHO ICTRP"],
                "steps": [
                    "Register trial BEFORE recruitment: clinicaltrials.gov",
                    "Obtain ethics approval and record approval number",
                    "Define primary and secondary outcomes a priori",
                    "Calculate required sample size with power analysis",
                    "Record registration number in vFINAL Excel"
                ]
            },
            {
                "phase": 2,
                "name": "Randomization",
                "tools": ["Sealed Envelope", "REDCap"],
                "steps": [
                    "Generate allocation sequence using sealedenvelope.com",
                    "Implement allocation concealment",
                    "Document blinding procedure for participants and assessors",
                    "Record randomization method in vFINAL Excel"
                ]
            },
            {
                "phase": 3,
                "name": "Data Collection",
                "tools": ["REDCap", "vFINAL Excel"],
                "steps": [
                    "Collect outcome data at defined timepoints",
                    "Record all adverse events",
                    "Track participant flow: enrolled, allocated, follow-up, analysed",
                    "Store all data in vFINAL Excel as single source of truth"
                ]
            },
            {
                "phase": 4,
                "name": "Quality & Bias Check",
                "tools": ["scite"],
                "steps": [
                    "Verify all cited supporting evidence via scite.ai",
                    "Check for protocol deviations and document",
                    "Assess risk of performance and detection bias"
                ]
            },
            {
                "phase": 5,
                "name": "Reporting",
                "tools": ["CONSORT Flow Diagram"],
                "steps": [
                    "Generate CONSORT participant flow diagram",
                    "Report following CONSORT 2010 25-item checklist",
                    "Submit to Astra-Pub Publication Packager (Objective 7)"
                ]
            }
        ]
    },

    "STROBE": {
        "checklist": "STROBE 2007",
        "phases": [
            {
                "phase": 1,
                "name": "Study Design & Population",
                "tools": ["vFINAL Excel"],
                "steps": [
                    "Define study design: cohort, case-control, or cross-sectional",
                    "Define study population and eligibility criteria",
                    "Define exposure variables and outcome measures",
                    "Record all definitions in vFINAL Excel before data collection"
                ]
            },
            {
                "phase": 2,
                "name": "Data Collection",
                "tools": ["REDCap", "vFINAL Excel"],
                "steps": [
                    "Collect exposure and outcome data",
                    "Record follow-up periods and loss to follow-up",
                    "Document all potential confounders",
                    "Store in vFINAL Excel as single source of truth"
                ]
            },
            {
                "phase": 3,
                "name": "Quality & Validation",
                "tools": ["scite", "GRADE"],
                "steps": [
                    "Verify cited evidence via scite.ai Smart Citations",
                    "Assess potential sources of bias (selection, information, confounding)",
                    "Apply GRADE framework if applicable"
                ]
            },
            {
                "phase": 4,
                "name": "Reporting",
                "tools": ["STROBE Checklist"],
                "steps": [
                    "Report following STROBE 2007 22-item checklist",
                    "Report adjusted and unadjusted estimates",
                    "Submit to Astra-Pub Publication Packager (Objective 7)"
                ]
            }
        ]
    },

    "HORIZON": {
        "checklist": "Horizon Europe Guidelines",
        "phases": [
            {
                "phase": 1,
                "name": "Proposal Planning",
                "tools": ["Funding & Tenders Portal"],
                "steps": [
                    "Identify call: ec.europa.eu/info/funding-tenders",
                    "Read call text and eligibility criteria carefully",
                    "Form consortium if required",
                    "Register all partners in EU Funding & Tenders Portal"
                ]
            },
            {
                "phase": 2,
                "name": "Literature Foundation",
                "tools": ["PubMed", "Scopus", "Zotero"],
                "steps": [
                    "Search state-of-the-art literature to justify the proposal",
                    "Manage references in Zotero",
                    "Verify all citations via scite.ai",
                    "Store evidence base in vFINAL Excel"
                ]
            },
            {
                "phase": 3,
                "name": "Work Package Design",
                "tools": ["vFINAL Excel"],
                "steps": [
                    "Define Work Packages (WP), tasks, and deliverables",
                    "Create Gantt chart for timeline",
                    "Define milestones and KPIs",
                    "Record all WP details in vFINAL Excel"
                ]
            },
            {
                "phase": 4,
                "name": "Reporting",
                "tools": ["Horizon Europe Template"],
                "steps": [
                    "Write Excellence, Impact, and Implementation sections",
                    "Complete budget justification table",
                    "Submit to Astra-Pub Publication Packager (Objective 7)"
                ]
            }
        ]
    }
}


# ============================================================
# SOP GENERATOR — Core Objective 3 function
# ============================================================

def generate_sop(study_type: str, research_topic: str = "") -> Dict:
    """
    Generates a full Standard Operating Procedure for a given study type.

    Args:
        study_type     : from router output (PRISMA, PRISMA_SCR, CONSORT, STROBE, HORIZON)
        research_topic : optional — used to personalise LLM-enhanced tips

    Returns:
        Full SOP dict with phases, tools, steps, and AI-enhanced tips
    """
    if study_type not in SOP_TEMPLATES:
        return {
            "error": f"No SOP available for study type: {study_type}",
            "supported": list(SOP_TEMPLATES.keys())
        }

    template = SOP_TEMPLATES[study_type]

    # Optionally enhance with Claude tips if topic provided
    ai_tips = {}
    if research_topic:
        ai_tips = _generate_ai_tips(study_type, research_topic, template)

    return {
        "study_type":    study_type,
        "checklist":     template["checklist"],
        "research_topic": research_topic or "Not specified",
        "generated_at":  datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "total_phases":  len(template["phases"]),
        "total_tools":   _count_tools(template),
        "phases":        template["phases"],
        "ai_tips":       ai_tips
    }


def _count_tools(template: Dict) -> int:
    """Counts unique tools across all phases."""
    tools = set()
    for phase in template["phases"]:
        tools.update(phase["tools"])
    return len(tools)


def _generate_ai_tips(study_type: str, topic: str, template: Dict) -> Dict:
    """
    Uses Claude to generate topic-specific tips for each phase.
    """
    phase_names = [p["name"] for p in template["phases"]]

    prompt = f"""
You are Astra-Pub Tool Orchestrator. A researcher is conducting a {study_type} study on:
"{topic}"

For each of the following research phases, provide ONE specific, actionable tip
tailored to this exact research topic. Keep each tip to 1-2 sentences.

Phases: {json.dumps(phase_names)}

Return ONLY valid JSON:
{{
    "Phase Name 1": "Specific tip for this topic",
    "Phase Name 2": "Specific tip for this topic"
}}
"""
    try:
        raw = call_llm(prompt, max_tokens=600)
        import re
        json_match = re.search(r'\{.*\}', raw, re.DOTALL)
        if json_match:
            return json.loads(json_match.group())
    except Exception as e:
        print(f"  ⚠️  AI tips generation failed: {e}")

    return {}


# ============================================================
# DISPLAY SOP — Console output
# ============================================================

def display_sop(sop: Dict) -> None:
    """Prints the SOP in a readable format."""

    if "error" in sop:
        print(f"❌ {sop['error']}")
        return

    print(f"\n{'='*70}")
    print(f"ASTRA-PUB: STANDARD OPERATING PROCEDURE")
    print(f"{'='*70}")
    print(f"  Study Type    : {sop['study_type']}")
    print(f"  Checklist     : {sop['checklist']}")
    print(f"  Topic         : {sop['research_topic']}")
    print(f"  Total Phases  : {sop['total_phases']}")
    print(f"  Total Tools   : {sop['total_tools']}")
    print(f"  Generated     : {sop['generated_at']}")
    print(f"{'='*70}")

    for phase in sop["phases"]:
        print(f"\n📋 PHASE {phase['phase']}: {phase['name'].upper()}")
        print(f"   Tools: {', '.join(phase['tools'])}")
        print(f"   {'─'*50}")
        for i, step in enumerate(phase["steps"], 1):
            print(f"   {i}. {step}")

        # Show AI tip if available
        tip = sop.get("ai_tips", {}).get(phase["name"])
        if tip:
            print(f"\n   💡 AI Tip: {tip}")

    print(f"\n{'='*70}")
    print(f"✅ SOP complete — vFINAL Excel is the single source of truth")
    print(f"{'='*70}\n")


# ============================================================
# SAVE SOP TO JSON — Audit trail (Objective 6)
# ============================================================

def save_sop(sop: Dict, filename: str = None) -> str:
    """Saves SOP to JSON for audit trail."""
    if not filename:
        timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
        filename  = f"AstraPub_SOP_{sop.get('study_type', 'UNKNOWN')}_{timestamp}.json"

    with open(filename, "w", encoding="utf-8") as f:
        json.dump(sop, f, indent=2, ensure_ascii=False)

    print(f"  📄 SOP saved to: {filename}")
    return filename


# ============================================================
# STANDALONE TEST
# ============================================================

if __name__ == "__main__":
    print("=" * 70)
    print("TOOL ORCHESTRATOR TEST — Objective 3")
    print("=" * 70)

    # Test 1: PRISMA with a real research topic
    print("\n[Test 1] PRISMA — with AI-enhanced tips")
    sop1 = generate_sop(
        study_type="PRISMA",
        research_topic="mindfulness-based interventions for anxiety in adolescents"
    )
    display_sop(sop1)
    save_sop(sop1)

    # Test 2: PRISMA_SCR
    print("\n[Test 2] PRISMA_SCR — scoping review")
    sop2 = generate_sop(
        study_type="PRISMA_SCR",
        research_topic="digital health tools for mental health support"
    )
    display_sop(sop2)

    # Test 3: STROBE
    print("\n[Test 3] STROBE — cohort study")
    sop3 = generate_sop(
        study_type="STROBE",
        research_topic="cardiovascular risk factors in type 2 diabetes"
    )
    display_sop(sop3)

    print("=" * 70)
    print("TOOL ORCHESTRATOR TEST COMPLETE")
    print("=" * 70)