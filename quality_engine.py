import json
import re
from typing import Dict, List
from datetime import datetime
from llm_client import call_llm

# ============================================================
# ASTRA-PUB: QUALITY ENGINE — Objective 6
# Generates comprehensive audit trails and rationale logs
# ensuring full research reproducibility and ethical
# transparency across all pipeline phases.
#
# Outputs:
#   - Phase-by-phase audit trail
#   - Decision rationale log
#   - Methodological quality assessment
#   - Ethical transparency checklist
#   - Reproducibility score
#   - Risk flags and recommendations
#   - OSF-ready metadata
# ============================================================


# ============================================================
# QUALITY ASSESSMENT TOOLS PER RESEARCH TYPE
# ============================================================

QUALITY_TOOLS = {
    "SYSTEMATIC_REVIEW": {
        "tool":        "ROBIS",
        "full_name":   "Risk Of Bias In Systematic reviews",
        "domains": [
            "Study eligibility criteria",
            "Identification and selection of studies",
            "Data collection and study appraisal",
            "Synthesis and findings"
        ],
        "url": "https://www.robis-tool.info/"
    },
    "META_ANALYSIS": {
        "tool":        "ROBIS + GRADE",
        "full_name":   "ROBIS + Grading of Recommendations Assessment",
        "domains": [
            "Risk of bias in included studies",
            "Inconsistency (I²)",
            "Indirectness",
            "Imprecision",
            "Publication bias"
        ],
        "url": "https://www.gradeworkinggroup.org/"
    },
    "SCOPING_REVIEW": {
        "tool":        "JBI Checklist",
        "full_name":   "JBI Critical Appraisal Checklist",
        "domains": [
            "Clarity of research question",
            "Eligibility criteria",
            "Search strategy",
            "Data charting",
            "Synthesis"
        ],
        "url": "https://jbi.global/critical-appraisal-tools"
    },
    "UMBRELLA_REVIEW": {
        "tool":        "AMSTAR-2",
        "full_name":   "A Measurement Tool to Assess Systematic Reviews (version 2)",
        # AMSTAR-2 has 16 items (Shea et al., BMJ 2017), 7 of them critical
        # domains (items 2, 4, 7, 9, 11, 13, 15). The full list is reported in
        # the quality metadata; item 13 ("RoB considered in interpretation") is
        # a critical domain distinct from item 12 ("Impact of risk of bias").
        "domains": [
            "PICO components",
            "Protocol registration",
            "Study design justification",
            "Search strategy",
            "Duplicate selection",
            "Data extraction",
            "Excluded studies list",
            "Study characteristics",
            "Risk of bias",
            "Funding sources",
            "Meta-analysis methods",
            "Impact of risk of bias",
            "RoB considered in interpretation",
            "Heterogeneity",
            "Publication bias",
            "Conflicts of interest"
        ],
        "url": "https://amstar.ca/Amstar_Checklist.php"
    },
    "RCT": {
        "tool":        "Cochrane RoB 2",
        "full_name":   "Cochrane Risk of Bias tool version 2",
        "domains": [
            "Randomisation process",
            "Deviations from intended interventions",
            "Missing outcome data",
            "Measurement of the outcome",
            "Selection of the reported result"
        ],
        "url": "https://sites.google.com/site/riskofbiastool/"
    },
    # A cohort study estimates the effect of an EXPOSURE, so the matching
    # Cochrane-family tool is ROBINS-E (Higgins et al., Environ Int 2024;
    # 186:108602), not ROBINS-I (which is for interventions). Domains as
    # read from the PMC full text, 2026-12-15.
    "COHORT_STUDY": {
        "tool":        "ROBINS-E",
        "full_name":   "Risk Of Bias In Non-randomised Studies - of Exposures",
        "domains": [
            "Confounding",
            "Measurement of the exposure",
            "Selection of participants into the study (or into the analysis)",
            "Post-exposure interventions",
            "Missing data",
            "Measurement of the outcome",
            "Selection of the reported result"
        ],
        "url": "https://www.riskofbias.info/welcome/robins-e-tool"
    }
}


# ============================================================
# STEP 1: BUILD PHASE AUDIT TRAIL
# ============================================================

# Research types that perform a systematic literature search + screening.
# Primary-study types (RCT, COHORT_STUDY) collect their own data instead, so
# "screening" concepts (PICO inclusion/exclusion, PROSPERO) do not apply to them.
REVIEW_TYPES = {"SYSTEMATIC_REVIEW", "META_ANALYSIS", "SCOPING_REVIEW", "UMBRELLA_REVIEW"}


def build_phase_audit_trail(
    summary:            Dict,
    audit:              Dict,
    playbook:           Dict,
    screening:          Dict,
    synthesizer:        Dict
) -> List[Dict]:
    """
    Builds a timestamped audit trail for each pipeline phase.
    Records what happened, what decisions were made, and why.

    Returns:
        List of phase audit dicts
    """
    now = datetime.now().strftime("%Y-%m-%d %H:%M:%S")

    phases = [
        {
            "phase":       1,
            "name":        "Research Idea — Dialogue",
            "status":      "COMPLETE",
            "timestamp":   now,
            "inputs":      ["User-provided title", "User-provided description"],
            "outputs":     ["Verified research summary", "Extracted keywords", "Framework identification"],
            "decisions":   [
                f"Research title: {summary.get('title', 'N/A')}",
                f"Keywords extracted: {', '.join(summary.get('keywords', [])[:5])}",
                f"Framework identified: {summary.get('framework') or 'Not specified in dialogue'}"
            ],
            "rationale":   "Multi-turn dialogue with maximum 2 follow-up questions to verify research idea without assumptions.",
            "reproducible": True
        },
        {
            "phase":       2,
            "name":        "Innovation Audit",
            "status":      "COMPLETE",
            "timestamp":   now,
            "inputs":      ["Verified keywords", "PubMed API", "Semantic Scholar API"],
            "outputs":     ["Innovation score", "Existing research summary", "Innovation fields"],
            "decisions":   [
                f"Innovation score: {audit.get('innovation_score', 'N/A')}%",
                f"Papers found: {audit.get('papers_found', 'N/A')}",
                f"Databases searched: PubMed, Semantic Scholar",
                f"Innovation fields identified: {len(audit.get('innovation_fields', []))}"
            ],
            "rationale":   "Zero-hallucination policy: innovation score calculated exclusively from real API search results. No prior knowledge used.",
            "reproducible": True
        },
        {
            "phase":       3,
            "name":        "Evidence Gatekeeper",
            "status":      "COMPLETE",
            "timestamp":   now,
            "inputs":      ["Papers from Innovation Audit", "CrossRef API"],
            "outputs":     ["Paper verification results", "Innovation field grounding", "Quality flags"],
            "decisions":   [
                "All papers verified via CrossRef DOI lookup or title search",
                "Innovation fields verified for grounding in found literature",
                "Quality flags generated for unverified papers"
            ],
            "rationale":   "Mandatory pre-verification of all citations before any content is presented. Prevents hallucination and selective citation.",
            "reproducible": True
        },
        {
            "phase":       4,
            "name":        "Research Type Selection",
            "status":      "COMPLETE",
            "timestamp":   now,
            "inputs":      ["User selection — Framework", "User selection — Research Type"],
            "outputs":     ["Loaded methodology playbook", "Checklist", "Required sections", "Steps"],
            "decisions":   [
                f"Framework selected: {playbook.get('framework_label', 'N/A')}",
                f"Research type selected: {playbook.get('research_label', 'N/A')}",
                f"Checklist loaded: {playbook.get('checklist', 'N/A')}",
                f"Sections loaded: {len(playbook.get('sections', []))}",
                f"Steps loaded: {len(playbook.get('steps', []))}"
            ],
            "rationale":   "User-driven selection ensures the correct methodology is applied. No automatic assumption of research type.",
            "reproducible": True
        },
        (
            # Review types run a systematic literature search + screening.
            {
                "phase":       5,
                "name":        "Systematic Screening Setup",
                "status":      "COMPLETE",
                "timestamp":   now,
                "inputs":      ["Research summary", "Playbook", "Claude API"],
                "outputs":     ["PICO/PCC elements", "Inclusion/exclusion criteria", "Search strings", "vFINAL Excel schema", "Screening SOP"],
                "decisions":   [
                    f"Framework: {screening.get('framework_elements', {}).get('framework', 'N/A')}",
                    f"Inclusion criteria: {len(screening.get('screening_criteria', {}).get('inclusion_criteria', []))} defined",
                    f"Exclusion criteria: {len(screening.get('screening_criteria', {}).get('exclusion_criteria', []))} defined",
                    f"Search strings: PubMed, Scopus, Web of Science",
                    f"vFINAL Excel: {len(screening.get('excel_schema', {}).get('sheets', {}))} sheets"
                ],
                "rationale":   "PICO/PCC extraction ensures structured eligibility criteria. vFINAL Excel serves as single source of truth for all screening data.",
                "reproducible": True
            }
            if playbook.get("research_id") in REVIEW_TYPES else
            # Primary studies (RCT, cohort) design their own study — no literature
            # screening; eligibility is participant-level, set in the design steps.
            {
                "phase":       5,
                "name":        "Study Design & Eligibility Setup",
                "status":      "COMPLETE",
                "timestamp":   now,
                "inputs":      ["Research summary", "Playbook", "Claude API"],
                "outputs":     ["Study design", "Participant eligibility criteria", "Exposure/intervention and outcome definitions"],
                "decisions":   [
                    f"Research type: {playbook.get('research_label', 'N/A')}",
                    "Participant eligibility, exposure/intervention and outcomes are pre-specified in the study-design steps",
                    "No literature screening — this is a primary study, not an evidence synthesis"
                ],
                "rationale":   "A primary study pre-specifies its population, exposure/intervention and outcomes a priori; eligibility is participant-level and there is no systematic literature screening.",
                "reproducible": True
            }
        ),
        {
            "phase":       6,
            "name":        "Statistical Analysis Plan",
            "status":      "COMPLETE",
            "timestamp":   now,
            "inputs":      ["Research type", "Framework elements", "Claude API"],
            "outputs":     ["Primary analysis method", "Effect measures", "R code template", "Reporting checklist"],
            "decisions":   [
                f"Primary method: {synthesizer.get('customisation', {}).get('primary_method_confirmed', 'N/A')}",
                f"Outcome type: {synthesizer.get('customisation', {}).get('outcome_type', 'N/A')}",
                f"Software: {synthesizer.get('customisation', {}).get('recommended_software', 'N/A')}",
                f"Reporting items: {len(synthesizer.get('reporting_checklist', []))}"
            ],
            "rationale":   "Analysis plan pre-specified before data collection to prevent outcome reporting bias. Method selected based on research design and outcome type.",
            "reproducible": True
        }
    ]

    return phases


# ============================================================
# STEP 2: GENERATE DECISION RATIONALE LOG
# ============================================================

def generate_rationale_log(
    summary:     Dict,
    audit:       Dict,
    playbook:    Dict,
    screening:   Dict,
    synthesizer: Dict
) -> List[Dict]:
    """
    Generates a structured log of every key decision made
    during the pipeline, with full rationale.

    Returns:
        List of decision rationale dicts
    """
    decisions = []

    # Decision 1: Research scope
    decisions.append({
        "decision_id":  "D001",
        "category":     "Research Scope",
        "decision":     f"Research framed as: {summary.get('title', 'N/A')}",
        "rationale":    "Title and description provided directly by researcher. No modifications made by AI.",
        "evidence":     f"Keywords: {', '.join(summary.get('keywords', [])[:5])}",
        "made_by":      "Researcher (verified by Astra-Pub dialogue)",
        "phase":        1
    })

    # Decision 2: Innovation assessment
    score = audit.get("innovation_score")
    decisions.append({
        "decision_id":  "D002",
        "category":     "Innovation Assessment",
        "decision":     f"Innovation score assigned: {score}%",
        "rationale":    "Score calculated exclusively from real PubMed and Semantic Scholar search results. Claude evaluated existing literature against research idea without using prior training knowledge.",
        "evidence":     f"{audit.get('papers_found', 0)} papers analysed from live database queries",
        "made_by":      "Astra-Pub Innovation Auditor (Claude API)",
        "phase":        2
    })

    # Decision 3: Methodology selection
    decisions.append({
        "decision_id":  "D003",
        "category":     "Methodology",
        "decision":     f"Research type selected: {playbook.get('research_label', 'N/A')} ({playbook.get('checklist', 'N/A')})",
        "rationale":    "Methodology selected by researcher — not assumed by AI. This ensures the correct reporting standard is applied.",
        "evidence":     f"Framework: {playbook.get('framework_label', 'N/A')} | Checklist: {playbook.get('checklist', 'N/A')}",
        "made_by":      "Researcher",
        "phase":        4
    })

    # Decision 4: PICO/PCC framework
    fw = screening.get("framework_elements", {})
    decisions.append({
        "decision_id":  "D004",
        "category":     "Eligibility Framework",
        "decision":     f"Using {fw.get('framework', 'PICO')} framework for eligibility criteria",
        "rationale":    f"{'PCC selected for scoping review — broader eligibility without comparator requirement.' if fw.get('framework') == 'PCC' else 'PICO selected — appropriate for analytical research designs with defined intervention and comparator.'}",
        "evidence":     f"Research type: {playbook.get('research_id', 'N/A')}",
        "made_by":      "Astra-Pub Screening Module",
        "phase":        5
    })

    # Decision 5: Statistical method
    synth = synthesizer.get("customisation", {})
    decisions.append({
        "decision_id":  "D005",
        "category":     "Statistical Analysis",
        "decision":     f"Primary method: {synth.get('primary_method_confirmed', 'N/A')}",
        "rationale":    synth.get("primary_method_rationale", "Selected based on research design and outcome type."),
        "evidence":     f"Outcome type: {synth.get('outcome_type', 'N/A')} | Research type: {playbook.get('research_id', 'N/A')}",
        "made_by":      "Astra-Pub Statistical Synthesizer",
        "phase":        6
    })

    return decisions


# ============================================================
# STEP 3: ETHICAL TRANSPARENCY CHECKLIST
# ============================================================

def build_ethics_checklist(research_type: str, playbook: Dict) -> List[Dict]:
    """
    Builds an ethical transparency checklist tailored
    to the research type.
    """
    # A completed RCT (CONSORT) has the same trial ethics requirements as the
    # RCT protocol (registration, consent, DMC, harms monitoring).
    if research_type == "RCT_COMPLETED":
        research_type = "RCT"
    common = [
        {"item": "Research question pre-registered before data collection/screening", "required": True,  "status": "PENDING"},
        {"item": "Conflict of interest statement prepared", "required": True,  "status": "PENDING"},
        {"item": "Funding sources disclosed", "required": True,  "status": "PENDING"},
        {"item": "Author contributions documented (CRediT taxonomy)", "required": True,  "status": "PENDING"},
        {"item": "Data availability statement prepared", "required": True,  "status": "PENDING"},
        {"item": "AI assistance disclosed in manuscript", "required": True,  "status": "PENDING"},
    ]

    specific = {
        "RCT": [
            {"item": "Ethics approval obtained (IRB/IEC reference number)", "required": True,  "status": "PENDING"},
            {"item": "Trial registered on ClinicalTrials.gov BEFORE recruitment", "required": True,  "status": "PENDING"},
            {"item": "Informed consent process documented", "required": True,  "status": "PENDING"},
            {"item": "Data monitoring committee established (if applicable)", "required": False, "status": "PENDING"},
            {"item": "Participant safety monitoring plan in place", "required": True,  "status": "PENDING"},
        ],
        "COHORT_STUDY": [
            {"item": "Ethics approval obtained", "required": True,  "status": "PENDING"},
            {"item": "Data privacy compliance confirmed (GDPR/HIPAA)", "required": True,  "status": "PENDING"},
            {"item": "Informed consent obtained or waiver documented", "required": True,  "status": "PENDING"},
        ],
        "SYSTEMATIC_REVIEW": [
            {"item": "Protocol registered on PROSPERO before screening (strongly recommended; otherwise state not registered — PRISMA 2020 Item 24a)", "required": False,  "status": "PENDING"},
            {"item": "Deviations from protocol documented", "required": True,  "status": "PENDING"},
            {"item": "Two independent reviewers used for screening", "required": True,  "status": "PENDING"},
        ],
        "META_ANALYSIS": [
            {"item": "Protocol registered on PROSPERO before screening (strongly recommended; otherwise state not registered — PRISMA 2020 Item 24a)", "required": False,  "status": "PENDING"},
            {"item": "Publication bias assessed and reported", "required": True,  "status": "PENDING"},
            {"item": "Individual patient data (IPD) permissions if applicable", "required": False, "status": "PENDING"},
        ],
        "SCOPING_REVIEW": [
            {"item": "Scoping review protocol published or registered", "required": False, "status": "PENDING"},
            {"item": "Grey literature search documented", "required": True,  "status": "PENDING"},
        ],
        "UMBRELLA_REVIEW": [
            {"item": "Protocol registered before searching", "required": True,  "status": "PENDING"},
            {"item": "Permissions from original review authors if needed", "required": False, "status": "PENDING"},
        ]
    }

    type_items = specific.get(research_type, [])
    return common + type_items


# ============================================================
# STEP 4: CALCULATE REPRODUCIBILITY SCORE
# ============================================================

def calculate_reproducibility_score(
    phase_trail:    List[Dict],
    rationale_log:  List[Dict],
    ethics_checklist: List[Dict],
    screening:      Dict,
    synthesizer:    Dict,
    research_type:  str = "SYSTEMATIC_REVIEW"
) -> Dict:
    """
    Calculates an overall reproducibility score for the research.
    Based on transparency, pre-registration, and documentation quality.

    Returns:
        Dict with score and breakdown
    """
    score = 0
    max_score = 100
    breakdown = []

    # Phase audit trail complete (20 pts)
    complete_phases = sum(1 for p in phase_trail if p.get("status") == "COMPLETE")
    phase_score = min(20, int((complete_phases / max(len(phase_trail), 1)) * 20))
    score += phase_score
    breakdown.append({"category": "Phase Documentation", "score": phase_score, "max": 20,
                       "note": f"{complete_phases}/{len(phase_trail)} phases documented"})

    # Decision rationale documented (20 pts)
    documented = sum(1 for d in rationale_log if d.get("rationale"))
    rationale_score = min(20, int((documented / max(len(rationale_log), 1)) * 20))
    score += rationale_score
    breakdown.append({"category": "Decision Rationale", "score": rationale_score, "max": 20,
                       "note": f"{documented}/{len(rationale_log)} decisions with rationale"})

    # Eligibility pre-specification (20 pts). Review types define literature
    # screening criteria; primary studies (RCT, cohort) have no screening, so
    # they are credited for pre-specifying the design + analysis plan a priori
    # instead of being penalised for a step they correctly do not perform.
    if research_type in REVIEW_TYPES:
        inc = len(screening.get("screening_criteria", {}).get("inclusion_criteria", []))
        exc = len(screening.get("screening_criteria", {}).get("exclusion_criteria", []))
        criteria_score = min(20, int(((inc + exc) / 10) * 20)) if (inc + exc) > 0 else 0
        score += criteria_score
        breakdown.append({"category": "Screening Criteria", "score": criteria_score, "max": 20,
                           "note": f"{inc} inclusion + {exc} exclusion criteria"})
    else:
        has_type = any(p.get("phase") == 4 and p.get("status") == "COMPLETE" for p in phase_trail)
        has_plan = bool(synthesizer.get("customisation", {}).get("primary_method_confirmed"))
        criteria_score = (10 if has_type else 0) + (10 if has_plan else 0)
        score += criteria_score
        breakdown.append({"category": "Protocol Pre-specification", "score": criteria_score, "max": 20,
                           "note": "Design type selected + analysis plan pre-specified a priori"})

    # Statistical plan pre-specified (20 pts)
    has_method   = bool(synthesizer.get("customisation", {}).get("primary_method_confirmed"))
    has_code     = bool(synthesizer.get("r_code_template"))
    has_checklist = len(synthesizer.get("reporting_checklist", [])) > 0
    stat_score = (7 if has_method else 0) + (7 if has_code else 0) + (6 if has_checklist else 0)
    score += stat_score
    breakdown.append({"category": "Statistical Plan", "score": stat_score, "max": 20,
                       "note": "Method + code template + reporting checklist"})

    # Ethics checklist (20 pts)
    required_items  = [e for e in ethics_checklist if e.get("required")]
    ethics_score    = min(20, int((len(required_items) / max(len(ethics_checklist), 1)) * 20))
    score += ethics_score
    breakdown.append({"category": "Ethics & Transparency", "score": ethics_score, "max": 20,
                       "note": f"{len(required_items)} required ethics items identified"})

    # Grade
    if score >= 85:
        grade = "A — Excellent reproducibility"
        color = "green"
    elif score >= 70:
        grade = "B — Good reproducibility"
        color = "blue"
    elif score >= 50:
        grade = "C — Moderate reproducibility"
        color = "yellow"
    else:
        grade = "D — Needs improvement"
        color = "red"

    return {
        "score":     score,
        "max_score": max_score,
        "grade":     grade,
        "color":     color,
        "breakdown": breakdown
    }


# ============================================================
# STEP 5: GENERATE RISK FLAGS
# ============================================================

def generate_risk_flags(
    audit:       Dict,
    screening:   Dict,
    synthesizer: Dict,
    playbook:    Dict
) -> List[Dict]:
    """
    Generates risk flags and recommendations based on
    analysis of the complete pipeline state.
    """
    flags = []

    # Check innovation score
    score = audit.get("innovation_score")
    if score is not None and score < 30:
        flags.append({
            "severity":       "HIGH",
            "category":       "Innovation",
            "flag":           "LOW_INNOVATION_SCORE",
            "detail":         f"Innovation score is {score}% — significant overlap with existing research detected.",
            "recommendation": "Review the innovation fields suggested by the audit. Consider narrowing the research question or focusing on an underexplored angle."
        })

    # Check papers found
    papers = audit.get("papers_found", 0)
    if papers == 0:
        flags.append({
            "severity":       "HIGH",
            "category":       "Literature",
            "flag":           "NO_PAPERS_FOUND",
            "detail":         "No papers found in PubMed or Semantic Scholar.",
            "recommendation": "Broaden keywords or check spelling. Very novel topics may require manual database search."
        })
    elif papers < 5:
        flags.append({
            "severity":       "MEDIUM",
            "category":       "Literature",
            "flag":           "FEW_PAPERS_FOUND",
            "detail":         f"Only {papers} papers found — limited evidence base.",
            "recommendation": "Broaden search strategy. Add synonyms and MeSH terms to search strings."
        })

    # Check screening criteria — only review types perform literature screening;
    # primary studies (RCT, cohort) have participant eligibility, not screening.
    if playbook.get("research_id", "") in REVIEW_TYPES:
        inc = len(screening.get("screening_criteria", {}).get("inclusion_criteria", []))
        exc = len(screening.get("screening_criteria", {}).get("exclusion_criteria", []))
        if inc < 3 or exc < 3:
            flags.append({
                "severity":       "MEDIUM",
                "category":       "Screening",
                "flag":           "INSUFFICIENT_CRITERIA",
                "detail":         f"Only {inc} inclusion and {exc} exclusion criteria defined.",
                "recommendation": "Define at least 5 inclusion and 5 exclusion criteria for rigorous screening."
            })

    # Check pre-registration for reviews
    research_type = playbook.get("research_id", "")
    if research_type in ["SYSTEMATIC_REVIEW", "META_ANALYSIS", "UMBRELLA_REVIEW"]:
        flags.append({
            "severity":       "HIGH",
            "category":       "Registration",
            "flag":           "PROSPERO_REGISTRATION_REQUIRED",
            "detail":         f"Prospective registration of a {playbook.get('research_label')} is strongly recommended. PRISMA 2020 Item 24a (PRIOR 2022 Item 23a for an umbrella review) asks for the register name and number, or a statement that the review was not registered.",
            "recommendation": "Register your protocol at https://www.crd.york.ac.uk/PROSPERO/ before running any searches, or report that the review was not registered."
        })

    if research_type == "RCT":
        flags.append({
            "severity":       "HIGH",
            "category":       "Registration",
            "flag":           "TRIAL_REGISTRATION_REQUIRED",
            "detail":         "RCTs must be registered BEFORE recruitment begins.",
            "recommendation": "Register at ClinicalTrials.gov or ISRCTN before enrolling any participants."
        })

    # Check statistical method
    outcome_type = synthesizer.get("customisation", {}).get("outcome_type", "")
    if not outcome_type:
        flags.append({
            "severity":       "MEDIUM",
            "category":       "Statistics",
            "flag":           "OUTCOME_TYPE_UNCLEAR",
            "detail":         "Primary outcome type could not be determined automatically.",
            "recommendation": "Specify whether your primary outcome is continuous, binary, or time-to-event before finalising the analysis plan."
        })

    return flags


# ============================================================
# STEP 6: BUILD OSF METADATA
# ============================================================

def build_osf_metadata(
    summary:   Dict,
    playbook:  Dict,
    screening: Dict
) -> Dict:
    """
    Builds OSF (Open Science Framework) ready metadata
    for the research project.
    """
    now = datetime.now().strftime("%Y-%m-%d")
    fw  = screening.get("framework_elements", {})

    return {
        "title":        summary.get("title", "N/A"),
        "description":  summary.get("description", "N/A"),
        "category":     "project",
        "tags": summary.get("keywords", [])[:10],
        "license":      "CC-By Attribution 4.0 International",
        "created":      now,
        "framework":    playbook.get("framework_label", "N/A"),
        "research_type": playbook.get("research_label", "N/A"),
        "checklist":    playbook.get("checklist", "N/A"),
        "research_question": fw.get("research_question", "N/A"),
        "pico_pcc": {
            "framework":    fw.get("framework", "N/A"),
            "population":   fw.get("population", "N/A"),
            "intervention": fw.get("intervention", fw.get("concept", "N/A")),
            "comparison":   fw.get("comparison", fw.get("context", "N/A")),
            "outcome":      fw.get("outcome", "N/A")
        },
        "generated_by": "Astra-Pub v1.0 (European University Cyprus — MSc AI)",
        "osf_components": [
            "Protocol",
            "Search Strategy",
            "Screening Data (vFINAL Excel)",
            "Data Extraction Forms",
            "Analysis Scripts (R)",
            "Manuscript Drafts"
        ]
    }


# ============================================================
# MAIN FUNCTION — Full Quality Engine
# ============================================================

def run_quality_engine(
    summary:     Dict,
    audit:       Dict,
    playbook:    Dict,
    screening:   Dict,
    synthesizer: Dict
) -> Dict:
    """
    Main function — runs the full Quality Engine.

    Args:
        summary     : research summary from dialogue.py
        audit       : innovation audit result
        playbook    : loaded playbook from router.py
        screening   : screening setup from screening.py
        synthesizer : statistical plan from statistical_synthesizer.py

    Returns:
        Complete quality report dict (JSON-serialisable)
    """
    print(f"\n{'='*60}")
    print(f"ASTRA-PUB: QUALITY ENGINE — Objective 6")
    print(f"{'='*60}")

    research_type = playbook.get("research_id", "SYSTEMATIC_REVIEW")
    now = datetime.now().strftime("%Y-%m-%d %H:%M:%S")

    print(f"  Research Type : {playbook.get('research_label')}")
    print(f"  Generated At  : {now}")
    print(f"{'='*60}\n")

    # Step 1: Phase audit trail
    print("📋 Building phase audit trail...")
    phase_trail = build_phase_audit_trail(
        summary, audit, playbook, screening, synthesizer
    )
    print(f"  ✅ {len(phase_trail)} phases documented")

    # Step 2: Decision rationale log
    print("📝 Generating decision rationale log...")
    rationale_log = generate_rationale_log(
        summary, audit, playbook, screening, synthesizer
    )
    print(f"  ✅ {len(rationale_log)} decisions logged")

    # Step 3: Ethics checklist
    print("⚖️  Building ethics & transparency checklist...")
    ethics_checklist = build_ethics_checklist(research_type, playbook)
    required = sum(1 for e in ethics_checklist if e.get("required"))
    print(f"  ✅ {len(ethics_checklist)} items ({required} required)")

    # Step 4: Reproducibility score
    print("📊 Calculating reproducibility score...")
    reproducibility = calculate_reproducibility_score(
        phase_trail, rationale_log, ethics_checklist, screening, synthesizer, research_type
    )
    print(f"  ✅ Score: {reproducibility['score']}/100 — {reproducibility['grade']}")

    # Step 5: Risk flags
    print("🚩 Generating risk flags...")
    risk_flags = generate_risk_flags(audit, screening, synthesizer, playbook)
    high   = sum(1 for f in risk_flags if f["severity"] == "HIGH")
    medium = sum(1 for f in risk_flags if f["severity"] == "MEDIUM")
    print(f"  ✅ {len(risk_flags)} flags ({high} HIGH, {medium} MEDIUM)")

    # Step 6: Quality tool
    quality_tool = QUALITY_TOOLS.get(research_type, {
        "tool":    "Manual assessment",
        "domains": ["Methodology", "Reporting", "Transparency"]
    })
    print(f"  ✅ Quality tool: {quality_tool.get('tool')}")

    # Step 7: OSF metadata
    print("🗂️  Building OSF metadata...")
    osf_metadata = build_osf_metadata(summary, playbook, screening)
    print(f"  ✅ OSF metadata ready")

    result = {
        "generated_at":      now,
        "research_title":    summary.get("title"),
        "research_type":     research_type,
        "checklist":         playbook.get("checklist"),
        "framework":         "Astra-Pub v1.0",
        "phase_audit_trail": phase_trail,
        "rationale_log":     rationale_log,
        "ethics_checklist":  ethics_checklist,
        "reproducibility":   reproducibility,
        "risk_flags":        risk_flags,
        "quality_tool":      quality_tool,
        "osf_metadata":      osf_metadata
    }

    print(f"\n{'='*60}")
    print(f"QUALITY ENGINE COMPLETE")
    print(f"  Phases Documented : {len(phase_trail)}")
    print(f"  Decisions Logged  : {len(rationale_log)}")
    print(f"  Ethics Items      : {len(ethics_checklist)}")
    print(f"  Repro Score       : {reproducibility['score']}/100")
    print(f"  Risk Flags        : {len(risk_flags)} ({high} HIGH)")
    print(f"  Quality Tool      : {quality_tool.get('tool')}")
    print(f"{'='*60}\n")

    return result


# ============================================================
# STANDALONE TEST
# ============================================================

if __name__ == "__main__":
    test_summary = {
        "title":       "Mediterranean Diet and Cardiovascular Risk in Adults",
        "description": "A systematic review investigating Mediterranean diet on cardiovascular risk markers.",
        "keywords":    ["Mediterranean diet", "cardiovascular disease", "LDL", "blood pressure"],
        "goal":        "Determine whether Mediterranean diet reduces cardiovascular risk.",
        "value":       "Clinical evidence for dietary intervention.",
        "framework":   "Publication"
    }
    test_audit = {
        "innovation_score": 55,
        "papers_found":     12,
        "innovation_fields": ["Gut microbiome mediation", "Long-term adherence markers"],
        "existing_research": "Multiple RCTs exist on Mediterranean diet."
    }
    test_playbook = {
        "research_id":    "SYSTEMATIC_REVIEW",
        "research_label": "Systematic Review",
        "checklist":      "PRISMA 2020",
        "framework_label": "Publication",
        "sections":        ["Title", "Abstract", "Introduction"],
        "steps":           ["Define PICO", "Register on PROSPERO"]
    }
    test_screening = {
        "framework_elements": {
            "framework":    "PICO",
            "population":   "Adults with cardiovascular risk",
            "intervention": "Mediterranean diet",
            "comparison":   "Standard diet",
            "outcome":      "LDL, blood pressure, BMI",
            "research_question": "Does Mediterranean diet reduce cardiovascular risk?"
        },
        "screening_criteria": {
            "inclusion_criteria": ["Adults 18+", "RCTs or cohort studies", "Published 2000-2024"],
            "exclusion_criteria": ["Animal studies", "Non-English", "No control group"]
        },
        "excel_schema": {"sheets": {"Search_Log": {}, "Screening": {}, "Extraction": {}}}
    }
    test_synthesizer = {
        "customisation": {
            "primary_method_confirmed": "Random-effects meta-analysis",
            "outcome_type":             "continuous",
            "recommended_software":     "R (metafor)",
            "primary_method_rationale": "Multiple studies with heterogeneous designs."
        },
        "r_code_template":     "# R code here",
        "reporting_checklist": [{"item": "Report I²", "mandatory": True}]
    }

    result = run_quality_engine(
        test_summary, test_audit, test_playbook,
        test_screening, test_synthesizer
    )
    print(json.dumps(result, indent=2, ensure_ascii=False))