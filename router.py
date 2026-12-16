import json
import re
from typing import Dict
from llm_client import call_llm

# ============================================================
# ASTRA-PUB: ROUTER — Phase 4
# Two-level selection:
#   Level 1: Framework (Publication / BSc / MSc / PhD / Grant)
#   Level 2: Research Type (Systematic Review / RCT / etc.)
# Loads the appropriate combined playbook for the selection.
# ============================================================

# ============================================================
# LEVEL 1 — FRAMEWORKS
# ============================================================

FRAMEWORKS = {
    "1": {
        "id":          "PUBLICATION",
        "label":       "Publication",
        "description": "Independent research intended for journal submission"
    },
    "2": {
        "id":          "BSC",
        "label":       "BSc Senior Project",
        "description": "Undergraduate thesis or final year project"
    },
    "3": {
        "id":          "MSC",
        "label":       "MSc Thesis",
        "description": "Master's degree thesis or research project"
    },
    "4": {
        "id":          "PHD",
        "label":       "PhD Dissertation",
        "description": "Doctoral research dissertation"
    },
    "5": {
        "id":          "GRANT",
        "label":       "Grant Application",
        "description": "Funding application (e.g., Horizon Europe, NIH, etc.)"
    }
}

# ============================================================
# LEVEL 2 — RESEARCH TYPES + PLAYBOOKS
# ============================================================

RESEARCH_TYPES = {
    "1": {
        "id":        "SYSTEMATIC_REVIEW",
        "label":     "Systematic Review",
        "checklist": "PRISMA 2020",
        "playbook": {
            "checklist": "PRISMA 2020",
            "sections": [
                "Title",
                "Abstract",
                "Introduction — Rationale & Objectives",
                "Eligibility Criteria (PICO)",
                "Information Sources (databases searched)",
                "Search Strategy (full search string)",
                "Study Selection (screening process)",
                "Data Extraction (extraction form)",
                "Risk of Bias Assessment",
                "Results — Study Selection (PRISMA flow diagram)",
                "Results — Study Characteristics",
                "Results — Risk of Bias",
                "Results — Synthesis",
                "Discussion",
                "Conclusions",
                "Registration & Protocol"
            ],
            "steps": [
                "Define PICO (Population, Intervention, Comparison, Outcome)",
                "Register protocol on PROSPERO before starting",
                "Build search string using MeSH terms and Boolean operators",
                "Search: PubMed, Scopus, Web of Science, Cochrane Library",
                "Import results to Zotero — remove duplicates",
                "Screen titles/abstracts in Rayyan (two independent reviewers)",
                "Resolve conflicts between reviewers",
                "Full-text screening of remaining records",
                "Extract data using standardised extraction form into vFINAL Excel",
                "Assess risk of bias using Cochrane RoB 2 tool",
                "Synthesise results (narrative or meta-analysis)",
                "Generate PRISMA 2020 flow diagram",
                "Write manuscript following PRISMA 2020 checklist",
                "Submit for peer review"
            ]
        }
    },
    "2": {
        "id":        "META_ANALYSIS",
        "label":     "Meta-Analysis",
        "checklist": "PRISMA 2020 + MOOSE",
        "playbook": {
            "checklist": "PRISMA 2020 + MOOSE",
            "sections": [
                "Title",
                "Abstract",
                "Introduction",
                "Eligibility Criteria",
                "Search Strategy",
                "Study Selection",
                "Data Extraction",
                "Statistical Methods (heterogeneity, pooled effects)",
                "Risk of Bias",
                "Results — Forest Plot",
                "Results — Funnel Plot (publication bias)",
                "Sensitivity Analysis",
                "Discussion",
                "Conclusions"
            ],
            "steps": [
                "Define PICO and inclusion/exclusion criteria",
                "Register on PROSPERO",
                "Search multiple databases systematically",
                "Screen and select studies (PRISMA flow)",
                "Extract effect sizes: OR, RR, SMD, MD with 95% CI",
                "Assess heterogeneity (I², Q-test, tau²)",
                "Run random-effects meta-analysis (DerSimonian-Laird)",
                "Generate forest plot and funnel plot",
                "Test for publication bias (Egger's test)",
                "Conduct sensitivity and subgroup analyses",
                "Write manuscript following PRISMA 2020 + MOOSE"
            ]
        }
    },
    "3": {
        "id":        "SCOPING_REVIEW",
        "label":     "Scoping Review",
        "checklist": "PRISMA-ScR 2018",
        "playbook": {
            "checklist": "PRISMA-ScR 2018",
            "sections": [
                "Title",
                "Abstract",
                "Introduction",
                "Protocol & Registration",
                "Eligibility Criteria (PCC framework)",
                "Information Sources",
                "Search Strategy",
                "Charting the Data",
                "Results — Study Selection",
                "Results — Characteristics of Sources",
                "Summary of Evidence",
                "Limitations",
                "Conclusions"
            ],
            "steps": [
                "Define research question using PCC (Population, Concept, Context)",
                "Build broad search string — scoping reviews use wider criteria",
                "Search PubMed, Scopus, Web of Science + grey literature",
                "Import to Zotero, remove duplicates",
                "Screen in Rayyan (one or two reviewers)",
                "Chart data using standardised extraction form",
                "No formal quality assessment required",
                "Narrative synthesis only — no pooled statistics",
                "Generate PRISMA-ScR flow diagram",
                "Write manuscript following PRISMA-ScR 2018 checklist"
            ]
        }
    },
    "4": {
        "id":        "UMBRELLA_REVIEW",
        "label":     "Umbrella Review",
        "checklist": "PRIOR 2022",
        "playbook": {
            "checklist": "PRIOR 2022",
            "sections": [
                "Title",
                "Abstract",
                "Introduction",
                "Eligibility Criteria",
                "Search Strategy",
                "Study Selection",
                "Data Extraction",
                "Quality Assessment (AMSTAR-2)",
                "Results — Overlap Assessment",
                "Results — Synthesis",
                "Discussion",
                "Conclusions"
            ],
            "steps": [
                "Define review question — umbrella reviews synthesise systematic reviews",
                "Search for existing systematic reviews and meta-analyses only",
                "Assess quality using AMSTAR-2 tool",
                "Assess overlap between reviews (corrected covered area)",
                "Synthesise evidence across reviews",
                "Write manuscript following PRIOR 2022 guidelines"
            ]
        }
    },
    "5": {
        "id":        "RCT",
        "label":     "Randomized Controlled Trial (RCT)",
        "checklist": "SPIRIT 2025",
        "playbook": {
            "checklist": "SPIRIT 2025",
            # Follows the SPIRIT 2025 checklist: a protocol has no results or discussion.
            "sections": [
                "Title & Structured Summary",
                "Protocol Version",
                "Roles & Responsibilities",
                "Open Science — Registration, Protocol & Analysis Plan Access, Data Sharing, Funding & COI, Dissemination",
                "Introduction — Background, Rationale & Objectives",
                "Methods — Patient & Public Involvement",
                "Methods — Trial Design",
                "Methods — Trial Setting & Eligibility Criteria",
                "Methods — Intervention & Comparator",
                "Methods — Outcomes",
                "Methods — Harms (definition & planned assessment)",
                "Methods — Participant Timeline",
                "Methods — Sample Size & Recruitment",
                "Methods — Randomisation (sequence generation, allocation concealment, implementation)",
                "Methods — Blinding",
                "Methods — Data Collection & Management",
                "Methods — Statistical Methods",
                "Methods — Data & Trial Monitoring",
                "Ethics — Approval, Amendments, Consent, Confidentiality, Post-trial Care"
            ],
            "steps": [
                "Register trial BEFORE recruitment on ClinicalTrials.gov",
                "Obtain ethics approval",
                "Calculate sample size with power analysis (α=0.05, power=0.80)",
                "Generate allocation sequence (sealedenvelope.com)",
                "Implement allocation concealment",
                "Recruit and randomise participants",
                "Collect outcome data at defined timepoints",
                "Record all adverse events",
                "Analyse by primary-outcome type (continuous: ANCOVA; binary: logistic/log-binomial regression; time-to-event: Cox regression), intention-to-treat",
                "Generate planned participant flow diagram",
                "Write manuscript following SPIRIT 2025 checklist"
            ]
        }
    },
    "6": {
        "id":        "COHORT_STUDY",
        "label":     "Cohort Study",
        "checklist": "STROBE 2007",
        "playbook": {
            "checklist": "STROBE 2007",
            "sections": [
                "Title",
                "Abstract",
                "Introduction",
                "Study Design",
                "Setting",
                "Participants",
                "Variables",
                "Data Sources & Measurement",
                "Bias",
                "Statistical Methods",
                "Results — Participants",
                "Results — Descriptive Data",
                "Results — Outcome Data",
                "Results — Main Results",
                "Discussion",
                "Limitations",
                "Conclusions",
                "Funding"
            ],
            "steps": [
                "Define study design: prospective or retrospective cohort",
                "Define exposure variables and outcome measures",
                "Define and document all potential confounders",
                "Collect data at baseline and follow-up timepoints",
                "Analyse using Cox regression or logistic regression",
                "Generate Kaplan-Meier curves if time-to-event outcome",
                "Report adjusted and unadjusted estimates",
                "Write manuscript following STROBE 2007 checklist"
            ]
        }
    },
    "7": {
        "id":        "RCT_COMPLETED",
        "label":     "Completed Randomized Controlled Trial (CONSORT)",
        "checklist": "CONSORT 2025",
        "playbook": {
            "checklist": "CONSORT 2025",
            "sections": [
                "Title",
                "Abstract",
                "Open Science — Registration, Protocol, Data Sharing, Funding & COI",
                "Introduction — Background & Objectives",
                "Methods — Trial Design",
                "Methods — Participants & Settings",
                "Methods — Interventions (as delivered)",
                "Methods — Outcomes",
                "Methods — Harms Definition",
                "Methods — Sample Size",
                "Methods — Randomisation & Blinding",
                "Methods — Statistical Methods",
                "Results — Participant Flow (CONSORT flow diagram)",
                "Results — Recruitment",
                "Results — Baseline Data",
                "Results — Outcomes & Estimation",
                "Results — Harms",
                "Discussion — Interpretation, Limitations, Generalisability"
            ],
            "steps": [
                "Confirm the trial was prospectively registered (registry, number, date)",
                "State where the protocol and statistical analysis plan can be accessed",
                "Report the actual participant flow per arm (randomised, treated, analysed; losses and exclusions with reasons)",
                "Report recruitment and follow-up dates, and why the trial ended",
                "Present a baseline characteristics table for each group",
                "Report each outcome per group with effect estimate and 95% confidence interval",
                "Report all important harms in each group",
                "Interpret results balancing benefits and harms; state limitations and generalisability",
                "Write manuscript following the CONSORT 2025 (30-item) checklist"
            ]
        }
    }
}

# ============================================================
# FRAMEWORK-SPECIFIC REQUIREMENTS
# ============================================================

FRAMEWORK_REQUIREMENTS = {
    "PUBLICATION": {
        "extra_steps": [
            "Select target journal and review author guidelines",
            "Format manuscript according to journal requirements",
            "Prepare cover letter",
            "Submit via journal submission system"
        ]
    },
    "BSC": {
        "extra_steps": [
            "Follow university/department formatting guidelines",
            "Submit interim report to supervisor",
            "Find panel member for presentation",
            "Submit draft report 10 weeks before presentation",
            "Prepare 25-minute presentation + Q&A"
        ]
    },
    "MSC": {
        "extra_steps": [
            "Follow university/department formatting guidelines",
            "Submit interim report to supervisor",
            "Find panel member for presentation",
            "Submit draft report 10 weeks before presentation",
            "Prepare 25-minute presentation + Q&A"
        ]
    },
    "PHD": {
        "extra_steps": [
            "Follow university doctoral guidelines",
            "Submit to supervisory committee",
            "Ethics approval (institutional review board)",
            "Prepare for viva voce examination",
            "Submit final bound thesis"
        ]
    },
    "GRANT": {
        "extra_steps": [
            "Identify funding call and eligibility criteria",
            "Form consortium if required",
            "Register on funding portal (e.g., Funding & Tenders Portal)",
            "Write Excellence, Impact, and Implementation sections",
            "Prepare budget justification",
            "Submit before deadline"
        ]
    }
}


# ============================================================
# DISPLAY FUNCTIONS
# ============================================================

def display_frameworks():
    """Displays Level 1 framework options."""
    print(f"\n{'='*60}")
    print(f"SELECT YOUR RESEARCH FRAMEWORK")
    print(f"{'='*60}")
    for key, fw in FRAMEWORKS.items():
        print(f"  {key}. {fw['label']}")
        print(f"     {fw['description']}")
    print(f"{'='*60}")


def display_research_types():
    """Displays Level 2 research type options."""
    print(f"\n{'='*60}")
    print(f"SELECT YOUR RESEARCH TYPE")
    print(f"{'='*60}")
    for key, rt in RESEARCH_TYPES.items():
        print(f"  {key}. {rt['label']}")
        print(f"     Checklist: {rt['checklist']}")
    print(f"{'='*60}")


def display_playbook(combined: Dict):
    """Displays the loaded combined playbook."""
    print(f"\n{'='*60}")
    print(f"PLAYBOOK LOADED")
    print(f"{'='*60}")
    print(f"  Framework  : {combined['framework_label']}")
    print(f"  Research   : {combined['research_label']}")
    print(f"  Checklist  : {combined['checklist']}")
    print(f"\n📋 REQUIRED SECTIONS ({len(combined['sections'])}):")
    for i, section in enumerate(combined['sections'], 1):
        print(f"  {i:2}. {section}")
    print(f"\n📌 STEPS TO FOLLOW ({len(combined['steps'])}):")
    for i, step in enumerate(combined['steps'], 1):
        print(f"  {i:2}. {step}")
    if combined.get("framework_steps"):
        print(f"\n🏛️  FRAMEWORK-SPECIFIC REQUIREMENTS:")
        for step in combined["framework_steps"]:
            print(f"    → {step}")
    print(f"{'='*60}\n")


# ============================================================
# CORE ROUTER FUNCTION
# ============================================================

def load_playbook(framework_key: str, research_type_key: str) -> Dict:
    """
    Loads the combined playbook for a framework + research type combination.

    Args:
        framework_key    : "1"-"5" (from FRAMEWORKS)
        research_type_key: "1"-"6" (from RESEARCH_TYPES)

    Returns:
        Combined playbook dict with all sections and steps
    """
    framework     = FRAMEWORKS.get(framework_key)
    research_type = RESEARCH_TYPES.get(research_type_key)

    if not framework:
        return {"error": f"Invalid framework selection: {framework_key}"}
    if not research_type:
        return {"error": f"Invalid research type selection: {research_type_key}"}

    # Get framework-specific extra steps
    fw_requirements = FRAMEWORK_REQUIREMENTS.get(framework["id"], {})
    framework_steps = fw_requirements.get("extra_steps", [])

    combined = {
        "framework_id":    framework["id"],
        "framework_label": framework["label"],
        "research_id":     research_type["id"],
        "research_label":  research_type["label"],
        "checklist":       research_type["checklist"],
        "sections":        research_type["playbook"]["sections"],
        "steps":           research_type["playbook"]["steps"],
        "framework_steps": framework_steps
    }

    return combined


def run_router(summary: Dict = None) -> Dict:
    """
    Interactive router — guides user through Level 1 + Level 2 selection.

    Args:
        summary: research summary from dialogue.py (optional)
                 Used to pre-fill framework if already known.

    Returns:
        Combined playbook dict
    """
    print(f"\n{'='*60}")
    print(f"ASTRA-PUB: RESEARCH TYPE ROUTER — Phase 4")
    print(f"{'='*60}")

    # Check if framework already known from dialogue
    framework_key = None
    if summary and summary.get("framework"):
        fw_map = {
            "publication": "1",
            "bsc":         "2",
            "msc":         "3",
            "phd":         "4",
            "grant":       "5"
        }
        detected = summary["framework"].lower()
        for keyword, key in fw_map.items():
            if keyword in detected:
                framework_key = key
                print(f"\n  ✅ Framework detected from input: {FRAMEWORKS[key]['label']}")
                break

    # Level 1 — Framework selection
    if not framework_key:
        display_frameworks()
        while True:
            framework_key = input("\nYour choice (1-5): ").strip()
            if framework_key in FRAMEWORKS:
                break
            print("  ⚠️  Please enter a number between 1 and 5.")

    # Level 2 — Research type selection
    display_research_types()
    while True:
        research_type_key = input("\nYour choice (1-6): ").strip()
        if research_type_key in RESEARCH_TYPES:
            break
        print("  ⚠️  Please enter a number between 1 and 6.")

    # Load combined playbook
    combined = load_playbook(framework_key, research_type_key)

    if "error" in combined:
        print(f"  ❌ {combined['error']}")
        return combined

    display_playbook(combined)
    return combined


# ============================================================
# STANDALONE TEST
# ============================================================

if __name__ == "__main__":
    print("=" * 60)
    print("ROUTER TEST — Phase 4")
    print("=" * 60)

    test_summary = {
        "framework": "Publication"
    }

    result = run_router(test_summary)
    print(f"\nPlaybook loaded for: {result.get('framework_label')} + {result.get('research_label')}")
    print(f"Checklist: {result.get('checklist')}")
    print(f"Sections : {len(result.get('sections', []))}")
    print(f"Steps    : {len(result.get('steps', []))}")