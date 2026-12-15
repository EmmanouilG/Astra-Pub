import json
import re
from typing import Dict, List
from datetime import datetime
from llm_client import call_llm

# ============================================================
# ASTRA-PUB: PUBLICATION PACKAGER — Objective 7
# Generates the complete journal-ready publication package.
#
# Outputs (all Markdown + downloadable):
#   1. Full manuscript draft (section by section)
#   2. PRISMA / CONSORT flow diagram data
#   3. Extraction table (from vFINAL Excel schema)
#   4. OSF-ready metadata file
#   5. Cover letter template
#   6. Author checklist (per reporting standard)
#   7. Package index (manifest)
# ============================================================


# ============================================================
# DATABASE NAMING — derive what was ACTUALLY searched
# ============================================================
# The databases reported in the Methods section and the PRISMA flow
# diagram must reflect the databases the researcher actually searched —
# never a hardcoded list. The authoritative source available here is the
# set of per-database search strings (screening["search_strings"]); its
# keys are the database ids that were searched (minus the non-database
# "notes" key). This mirrors the frontend's getDatabaseLabel map and
# packager_export._DATABASE_LABELS.
_DATABASE_LABELS = {
    "pubmed": "PubMed", "scopus": "Scopus", "web_of_science": "Web of Science",
    "ieee": "IEEE Xplore", "acm": "ACM Digital Library", "embase": "Embase",
    "cochrane": "Cochrane Library", "psycinfo": "PsycINFO", "eric": "ERIC",
    "cinahl": "CINAHL", "business_source": "Business Source",
}


def _searched_database_labels(strings: Dict) -> List[str]:
    """Display names of the databases actually searched, from the keys of the
    per-database search strings. Excludes the non-database 'notes' key.
    Returns [] when nothing is recorded (caller then avoids naming any)."""
    if not strings:
        return []
    return [_DATABASE_LABELS.get(k, k) for k in strings.keys() if k != "notes"]


def _grammatical_list(items: List[str]) -> str:
    """Join a list into readable prose: 'A', 'A and B', 'A, B, and C'."""
    items = [i for i in items if i]
    if not items:
        return ""
    if len(items) == 1:
        return items[0]
    if len(items) == 2:
        return f"{items[0]} and {items[1]}"
    return ", ".join(items[:-1]) + f", and {items[-1]}"


# ============================================================
# SECTION GENERATORS
# ============================================================

def generate_title_page(summary: Dict, playbook: Dict) -> str:
    """Generates the manuscript title page in Markdown."""
    now = datetime.now().strftime("%B %Y")
    return f"""# {summary.get('title', 'Research Title')}

**Framework:** {playbook.get('framework_label', 'N/A')}
**Research Type:** {playbook.get('research_label', 'N/A')}
**Reporting Standard:** {playbook.get('checklist', 'N/A')}
**Prepared with:** Astra-Pub v1.0 — European University Cyprus, MSc AI
**Date:** {now}

---

*[Author Name(s)]*
*[Institutional Affiliation(s)]*
*[Corresponding Author Email]*
*[ORCiD(s)]*

---
"""


def generate_abstract(summary: Dict, playbook: Dict, synthesizer: Dict) -> str:
    """
    Uses Claude to generate a structured abstract
    following the checklist requirements.
    """
    research_type = playbook.get("research_id", "SYSTEMATIC_REVIEW")
    checklist     = playbook.get("checklist", "PRISMA 2020")
    method        = synthesizer.get("customisation", {}).get("primary_method_confirmed", "N/A")

    # Structured abstract format per research type
    if research_type in ["RCT"]:
        abstract_format = "Background | Objectives | Methods (design, participants, intervention, outcomes) | Results | Conclusions | Trial Registration"
    elif research_type in ["SYSTEMATIC_REVIEW", "META_ANALYSIS", "SCOPING_REVIEW", "UMBRELLA_REVIEW"]:
        abstract_format = "Background | Objectives | Eligibility Criteria | Data Sources | Results | Conclusions | Registration"
    else:
        abstract_format = "Background | Objectives | Methods | Results | Conclusions"

    prompt = f"""
You are Astra-Pub manuscript writer. Generate a structured abstract draft.

Research Title: {summary.get('title')}
Description: {summary.get('description')}
Goal: {summary.get('goal')}
Value: {summary.get('value')}
Research Type: {playbook.get('research_label')}
Checklist: {checklist}
Primary Method: {method}
Keywords: {', '.join(summary.get('keywords', [])[:6])}

Required abstract format: {abstract_format}

RULES:
- Write 250-300 words maximum
- Use the structured format with bold headers for each section
- Keep it factual — this is a DRAFT for the researcher to complete
- Mark placeholders with [PLACEHOLDER] where data is not yet available
- Do NOT fabricate results or statistics
- The review's results do NOT yet exist. Keep the entire Results section as [PLACEHOLDER], and do not presume or imply a direction of findings anywhere.
- Conclusions must be CONDITIONAL (e.g., "If ginger is found more effective than placebo, then ...") and must never assert that the intervention is effective, safe, equivalent, or recommended before results are available.

Return the abstract as plain text (no JSON), using **Section:** format.
"""

    try:
        raw = call_llm(prompt, max_tokens=600)
        return f"## Abstract\n\n{raw}\n\n**Keywords:** {', '.join(summary.get('keywords', [])[:6])}\n\n---\n"
    except Exception as e:
        return f"## Abstract\n\n*[Abstract to be written following {checklist} structured format: {abstract_format}]*\n\n**Keywords:** {', '.join(summary.get('keywords', [])[:6])}\n\n---\n"


def generate_introduction(summary: Dict, audit: Dict, playbook: Dict) -> str:
    """
    Uses Claude to generate the introduction section.
    """
    prompt = f"""
You are Astra-Pub manuscript writer. Generate an Introduction section draft.

Research Title: {summary.get('title')}
Description: {summary.get('description')}
Goal: {summary.get('goal')}
Value: {summary.get('value')}
Research Type: {playbook.get('research_label')}
Innovation Score: {audit.get('innovation_score')}%
Existing Research Summary: {audit.get('existing_research', 'N/A')[:400]}
Innovation Fields: {'; '.join(audit.get('innovation_fields', [])[:3])}

Write an Introduction with these subsections:
1. Background (what is known about this topic — base this ONLY on the Description, Value, and Existing Research Summary provided above; do NOT add facts, figures, mechanisms, or claims from your own training knowledge)
2. Rationale (why this research is needed — reference the gap shown in the existing-research summary)
3. Objectives (what this study aims to do)

RULES:
- Write approximately 400-500 words total
- Use academic language appropriate for a Q1 journal
- Do NOT use outside knowledge or invent facts, statistics, study names, mechanisms, or citations. Every factual claim must trace to the information provided above; for any claim that would need a supporting reference, write the claim followed by [CITATION NEEDED] rather than naming or inventing a source.
- Mark citations as [CITATION NEEDED] — do not fabricate references
- Mark data placeholders as [PLACEHOLDER]
- Be factual and grounded in what the researcher described

Return as plain text with ## subsection headers.
"""

    try:
        raw = call_llm(prompt, max_tokens=800)
        return f"## Introduction\n\n{raw}\n\n---\n"
    except Exception as e:
        return f"## Introduction\n\n### Background\n\n*[To be written]*\n\n### Rationale\n\n*[To be written]*\n\n### Objectives\n\n*[To be written]*\n\n---\n"


def _extraction_and_appraisal_methods(research_type: str) -> str:
    """Type-specific data-collection and appraisal subsections for the
    fallback Methods. A scoping review CHARTS data and has no appraisal step in
    Astra-Pub (PRISMA-ScR Items 12/16 are optional, "if done"), so it must not
    get "Data Extraction" or "Risk of Bias Assessment" sections."""
    if research_type == "SCOPING_REVIEW":
        return """### Data Charting

Data were charted from each included source of evidence using a standardised charting form (vFINAL Excel); the charted items are listed in the charting form.

### Critical Appraisal

A formal critical appraisal of individual sources of evidence was not conducted. PRISMA-ScR treats critical appraisal as optional (Items 12 and 16, reported only if done).
"""
    tool = QUALITY_TOOLS_SIMPLE.get(research_type, "the appropriate tool for each study design")
    return f"""### Data Extraction

A standardised extraction form (vFINAL Excel) will be used. Data will be extracted independently by two reviewers and cross-checked.

### Risk of Bias Assessment

Risk of bias will be assessed using {tool} (see Quality Engine report).
"""


def generate_methods(
    summary:            Dict,
    playbook:           Dict,
    screening:          Dict,
    synthesizer:        Dict
) -> str:
    """
    Generates the Methods section from structured pipeline data.
    Does not use Claude — built from verified data only.
    """
    fw           = screening.get("framework_elements", {})
    criteria     = screening.get("screening_criteria", {})
    strings      = screening.get("search_strings", {})
    base_plan    = synthesizer.get("base_plan", {})
    custom       = synthesizer.get("customisation", {})
    checklist    = playbook.get("checklist", "N/A")
    research_type = playbook.get("research_id", "SYSTEMATIC_REVIEW")

    inc_list = "\n".join([f"- {c}" for c in criteria.get("inclusion_criteria", [])])
    exc_list = "\n".join([f"- {c}" for c in criteria.get("exclusion_criteria", [])])

    # Build PICO/PCC table
    if fw.get("framework") == "PCC":
        framework_table = f"""| Component | Description |
|-----------|-------------|
| **Population (P)** | {fw.get('population', 'N/A')} |
| **Concept (C)** | {fw.get('concept', 'N/A')} |
| **Context (C)** | {fw.get('context', 'N/A')} |
"""
    else:
        framework_table = f"""| Component | Description |
|-----------|-------------|
| **Population (P)** | {fw.get('population', 'N/A')} |
| **Intervention (I)** | {fw.get('intervention', 'N/A')} |
| **Comparison (C)** | {fw.get('comparison', 'N/A')} |
| **Outcome (O)** | {fw.get('outcome', 'N/A')} |
"""

    # Statistical methods text
    stat_text = f"""The primary analysis will use **{custom.get('primary_method_confirmed', base_plan.get('primary_method', 'N/A'))}**.

{custom.get('primary_method_rationale', '')}

Effect measures: {', '.join(base_plan.get('effect_measures', ['N/A'])[:3])}.

Statistical analyses will be conducted using {custom.get('recommended_software', 'R')}.
"""

    # ICC note if applicable
    icc_note = ""
    if base_plan.get("icc_model"):
        icc_note = f"\n**Reliability Assessment:** {base_plan.get('icc_model')}.\n"

    mixed_note = ""
    if base_plan.get("mixed_model"):
        mixed_note = f"\n**Secondary Analysis:** {base_plan.get('mixed_model')}.\n"

    # Research-type-specific methods subsections
    if research_type in ["SYSTEMATIC_REVIEW", "META_ANALYSIS", "SCOPING_REVIEW", "UMBRELLA_REVIEW"]:
        searched_dbs = _searched_database_labels(strings)
        info_sources = (
            f"The following databases were searched: {_grammatical_list(searched_dbs)}. "
            "Grey literature and reference lists were searched where appropriate."
            if searched_dbs else
            "The databases searched, with the exact search string for each, are "
            "listed in the Search Strategy below. Grey literature and reference "
            "lists were searched where appropriate."
        )
        # Emit one search-string block per database ACTUALLY searched (the
        # keys of `strings`), not a fixed PubMed/Scopus/Web-of-Science triple.
        search_blocks = "\n\n".join(
            f"**{_DATABASE_LABELS.get(db_id, db_id)}:**\n```\n"
            f"{(strings.get(db_id) or '[Search string to be finalised]').strip()}\n```"
            for db_id in strings.keys() if db_id != "notes"
        ) or "*[Search strings to be finalised]*"
        type_methods = f"""
### Information Sources

{info_sources}

### Search Strategy

The search strings were developed using {fw.get('framework', 'PICO')} elements and validated MeSH terms.

{search_blocks}

{strings.get('notes', '')}

### Study Selection

Records identified through database searches will be imported into Zotero and deduplicated. Title and abstract screening will be conducted independently by two reviewers using Rayyan. Full-text screening will be conducted for all records passing the initial screen. Conflicts will be resolved by discussion or a third reviewer.

{_extraction_and_appraisal_methods(research_type)}"""
    elif research_type == "RCT":
        # A completed trial (CONSORT 2025) is reported in the past tense; a
        # protocol (SPIRIT 2025) in the future tense. The registry is a
        # placeholder: ICMJE accepts ClinicalTrials.gov or any WHO ICTRP primary
        # registry, so the template must not assume ClinicalTrials.gov.
        completed = "CONSORT" in str(checklist)
        was, will = ("was", "were") if completed else ("will be", "will be")
        type_methods = f"""
### Trial Design

This {"was" if completed else "is"} a [parallel/crossover] randomised controlled trial. The trial {"was" if completed else "is"} registered at [REGISTRY NAME] (registration number: [PLACEHOLDER]; date of registration: [PLACEHOLDER]).

### Participants

**Setting:** [PLACEHOLDER — describe recruitment setting]

**Randomisation:** Participants {will} randomly allocated using [method — e.g. computer-generated random numbers]. Allocation concealment {was if completed else will} ensured using [sealed envelopes/centralised randomisation].

**Blinding:** [Describe blinding approach — single/double/open-label]

### Interventions

**Intervention Group:** [PLACEHOLDER — describe intervention]
**Control Group:** [PLACEHOLDER — describe control/comparator]

### Outcomes

**Primary Outcome:** [PLACEHOLDER]
**Secondary Outcomes:** [PLACEHOLDER]
**Timepoints:** [PLACEHOLDER]
**Harms:** [PLACEHOLDER — how harms {"were" if completed else "will be"} defined and assessed]

### Sample Size

Sample size calculation (a priori): [PLACEHOLDER — include power, alpha, effect size assumptions]
"""
    elif research_type == "COHORT_STUDY":
        type_methods = f"""
### Study Design

This is a [prospective/retrospective] cohort study conducted in [PLACEHOLDER — setting].

### Participants

**Exposure variable:** {fw.get('intervention', '[PLACEHOLDER]')}
**Outcome measure:** {fw.get('outcome', '[PLACEHOLDER]')}
**Follow-up duration:** [PLACEHOLDER]

### Confounders

The following confounders will be measured and adjusted for: [PLACEHOLDER — list pre-specified confounders].

### Statistical Methods — Additional Detail

Unadjusted and adjusted estimates will be reported. The proportional hazards assumption will be verified using Schoenfeld residuals. Missing data will be handled using [complete case analysis/multiple imputation].
"""
    else:
        type_methods = "\n*[Methods to be completed based on research design]*\n"

    return f"""## Methods

This study is reported following the **{checklist}** reporting guidelines.

### {fw.get('framework', 'PICO')} Framework

**Research Question:** {fw.get('research_question', summary.get('title', 'N/A'))}

{framework_table}

### Eligibility Criteria

**Inclusion Criteria:**

{inc_list if inc_list else '- [To be defined]'}

**Exclusion Criteria:**

{exc_list if exc_list else '- [To be defined]'}

{type_methods}

### Statistical Analysis

{stat_text}{icc_note}{mixed_note}

---
"""


def generate_results_template(playbook: Dict, screening: Dict) -> str:
    """
    Generates a Results section template with placeholders.
    Cannot be auto-filled — data must come from actual study.
    """
    research_type = playbook.get("research_id", "SYSTEMATIC_REVIEW")
    checklist     = playbook.get("checklist", "N/A")

    if research_type in ["SYSTEMATIC_REVIEW", "META_ANALYSIS", "SCOPING_REVIEW"]:
        return f"""## Results

### Study Selection

The database searches identified [PLACEHOLDER] records. After duplicate removal, [PLACEHOLDER] records remained. Following title/abstract screening, [PLACEHOLDER] records were assessed for full-text eligibility. A total of [PLACEHOLDER] studies were included in the {playbook.get('research_label', 'review')}.

*[Insert {checklist} flow diagram here — see PRISMA Flow Data file]*

### Study Characteristics

*[Insert Table 1 — Study Characteristics here — generated from vFINAL Excel]*

{"" if research_type == "SCOPING_REVIEW" else "### Risk of Bias" + chr(10) + chr(10) + "*[Insert risk of bias summary — assessed using " + QUALITY_TOOLS_SIMPLE.get(research_type, "appropriate tool") + "]*" + chr(10)}
### Synthesis of Results

*[Insert narrative synthesis / forest plot / thematic categories here]*

---
"""
    elif research_type == "RCT" and "CONSORT" not in str(checklist):
        # A SPIRIT protocol has no results.
        return """## Results

Not applicable — this is a trial protocol. Results will be reported according to CONSORT 2025 when the trial is complete.

---
"""
    elif research_type == "RCT":
        return f"""## Results

### Participant Flow

*[Insert participant flow diagram here]*

### Baseline Characteristics

*[Insert Table 1 — Baseline characteristics by group (descriptive only; no significance tests of baseline differences)]*

### Primary Outcome

*[Insert primary outcome results by group — numbers analysed, result per group, effect estimate with 95% CI; for binary outcomes both absolute and relative effects (CONSORT 2025 Item 26)]*

### Secondary Outcomes

*[Insert secondary outcome results]*

### Adverse Events

*[Insert adverse event summary]*

---
"""
    else:
        return f"""## Results

*[Results section to be completed after data collection/analysis]*

*[Refer to Statistical Analysis Plan in the Quality Engine report for guidance]*

---
"""


def generate_discussion_template(summary: Dict, audit: Dict, playbook: Dict) -> str:
    """
    Generates a Discussion section template using Claude.
    """
    prompt = f"""
You are Astra-Pub manuscript writer. Generate a Discussion section framework.

Research Title: {summary.get('title')}
Research Type: {playbook.get('research_label')}
Checklist: {playbook.get('checklist')}
Innovation Score: {audit.get('innovation_score')}%
Existing Research: {audit.get('existing_research', 'N/A')[:300]}
Innovation Fields: {'; '.join(audit.get('innovation_fields', [])[:3])}

Generate a Discussion FRAMEWORK with:
1. Summary of main findings (placeholder)
2. Comparison with existing literature (reference the existing research above)
3. Strengths of this study
4. Limitations
5. Implications for practice/policy
6. Future research directions

RULES:
- Write approximately 300-400 words
- Mark actual results as [PLACEHOLDER]
- Do not fabricate statistics or citations
- Mark citations as [CITATION NEEDED]
- Use academic language
- The review's results do NOT yet exist. Do not presume or imply any direction of effect (benefit, harm, or equivalence); keep the direction and magnitude of effect as [PLACEHOLDER].
- Frame "Summary of main findings" and "Implications for practice/policy" CONDITIONALLY (e.g., "If the synthesis finds a benefit, then ..."). Never state or imply that the intervention is effective, safe, well tolerated, or should be adopted or incorporated into guidelines before results are available.
- "Strengths" must describe only the review's methodology (e.g., PRISMA adherence, comprehensive search, risk-of-bias assessment), not its findings.

Return as plain text with ### subsection headers.
"""

    try:
        raw = call_llm(prompt, max_tokens=700)
        return f"## Discussion\n\n{raw}\n\n---\n"
    except Exception as e:
        return f"""## Discussion

### Summary of Findings
*[To be written after results are available]*

### Comparison with Existing Literature
*[Compare findings with the {audit.get('papers_found', 0)} papers identified in the Innovation Audit]*

### Strengths
*[To be written]*

### Limitations
*[To be written]*

### Implications
*[To be written]*

### Future Research
*[To be written]*

---
"""


def generate_conclusions(summary: Dict, playbook: Dict) -> str:
    """Generates a brief conclusions placeholder."""
    return f"""## Conclusions

*[To be written after results are available. Conclusions should directly address the research question: {summary.get('goal', 'N/A')}]*

*[Ensure conclusions are supported by data and do not overstate findings.]*

---
"""


def generate_references_section() -> str:
    """Generates the references placeholder."""
    return """## References

*[References to be added using Zotero. Format according to target journal style.]*

*[All references must be verified via CrossRef — see Evidence Gatekeeper report.]*

---
"""


# ============================================================
# FLOW DIAGRAM DATA
# ============================================================

QUALITY_TOOLS_SIMPLE = {
    "SYSTEMATIC_REVIEW": "Cochrane RoB 2 / ROBIS",
    "META_ANALYSIS":     "Cochrane RoB 2 / GRADE",
    "SCOPING_REVIEW":    "Not conducted (optional under PRISMA-ScR Items 12/16)",
    "UMBRELLA_REVIEW":   "AMSTAR-2",
    "RCT":               "Cochrane RoB 2",
    "COHORT_STUDY":      "ROBINS-E"
}


def generate_flow_diagram_data(playbook: Dict, screening: Dict) -> Dict:
    """
    Generates structured flow diagram data for PRISMA / CONSORT.
    Returns JSON data the frontend can render as a diagram.
    """
    research_type = playbook.get("research_id", "SYSTEMATIC_REVIEW")
    checklist     = playbook.get("checklist", "PRISMA 2020")

    if research_type in ["SYSTEMATIC_REVIEW", "META_ANALYSIS", "SCOPING_REVIEW", "UMBRELLA_REVIEW"]:
        # All four share the same identification/screening/eligibility/included
        # box structure, but "PRISMA" was previously hardcoded as the diagram
        # type for all of them — mislabelling Scoping Review's PRISMA-ScR 2018
        # and Umbrella Review's PRIOR 2022 diagrams as generic PRISMA.
        type_label = {
            "SCOPING_REVIEW":  "PRISMA-ScR",
            "UMBRELLA_REVIEW": "PRIOR",
        }.get(research_type, "PRISMA")
        # Name the databases ACTUALLY searched in the identification-box note,
        # not a hardcoded list.
        db_note = ", ".join(_searched_database_labels(screening.get("search_strings", {}))) or "See search strategy"
        return {
            "type":     type_label,
            "standard": checklist,
            "stages": [
                {
                    "id":    "identification",
                    "label": "Identification",
                    "boxes": [
                        {"id": "db_search",   "label": "Records identified from databases",           "count": "[N]", "note": db_note},
                        {"id": "registers",   "label": "Records identified from registers",           "count": "[N]", "note": "ClinicalTrials.gov, WHO ICTRP"},
                        {"id": "other",       "label": "Records identified via other methods",        "count": "[N]", "note": "Grey literature, hand/citation searching"},
                        {"id": "duplicates",  "label": "Duplicate records removed",                   "count": "[N]", "note": "Removed before screening"}
                    ]
                },
                {
                    "id":    "screening",
                    "label": "Screening",
                    "boxes": [
                        {"id": "screened",     "label": "Records screened",                           "count": "[N]", "note": ""},
                        {"id": "excl_screen",  "label": "Records excluded",                           "count": "[N]", "note": ""},
                        {"id": "sought",       "label": "Reports sought for retrieval",               "count": "[N]", "note": ""},
                        {"id": "not_retrieved","label": "Reports not retrieved",                      "count": "[N]", "note": ""},
                        {"id": "fulltext",     "label": "Reports assessed for eligibility",           "count": "[N]", "note": ""},
                        {"id": "excl_ft",      "label": "Reports excluded",                           "count": "[N]", "note": "With reasons (n per reason)"}
                    ]
                },
                {
                    "id":    "included",
                    "label": "Included",
                    "boxes": [
                        {"id": "included",     "label": "Studies included in review",                 "count": "[N]", "note": ""}
                    ]
                }
            ]
        }

    elif research_type == "RCT":
        return {
            "type":     "Participant",
            "standard": checklist,
            "stages": [
                {
                    "id":    "enrollment",
                    "label": "Enrolment",
                    "boxes": [
                        {"id": "assessed",   "label": "Assessed for eligibility",     "count": "[N]", "note": ""},
                        {"id": "excluded",   "label": "Excluded",                     "count": "[N]", "note": "Not meeting criteria / Declined / Other"},
                        {"id": "randomised", "label": "Randomised",                   "count": "[N]", "note": ""}
                    ]
                },
                {
                    "id":    "allocation",
                    "label": "Allocation",
                    "boxes": [
                        {"id": "intervention", "label": "Intervention group",         "count": "[N]", "note": "Received intervention / Did not receive"},
                        {"id": "control",      "label": "Control group",              "count": "[N]", "note": "Received control / Did not receive"}
                    ]
                },
                {
                    "id":    "followup",
                    "label": "Follow-up",
                    "boxes": [
                        {"id": "lost_int",  "label": "Lost to follow-up (intervention)", "count": "[N]", "note": ""},
                        {"id": "lost_ctrl", "label": "Lost to follow-up (control)",      "count": "[N]", "note": ""}
                    ]
                },
                {
                    "id":    "analysis",
                    "label": "Analysis",
                    "boxes": [
                        {"id": "analysed_int",  "label": "Analysed (intervention)",  "count": "[N]", "note": "Excluded from analysis with reasons"},
                        {"id": "analysed_ctrl", "label": "Analysed (control)",       "count": "[N]", "note": "Excluded from analysis with reasons"}
                    ]
                }
            ]
        }

    else:
        return {
            "type":     "GENERIC",
            "standard": checklist,
            "stages":   [
                {"id": "start",    "label": "Study Population",   "boxes": [{"id": "pop", "label": "Total population identified", "count": "[N]", "note": ""}]},
                {"id": "eligible", "label": "Eligible",           "boxes": [{"id": "eli", "label": "Met eligibility criteria",    "count": "[N]", "note": ""}]},
                {"id": "included", "label": "Included",           "boxes": [{"id": "inc", "label": "Included in analysis",        "count": "[N]", "note": ""}]}
            ]
        }


# ============================================================
# COVER LETTER
# ============================================================

def generate_cover_letter(summary: Dict, playbook: Dict) -> str:
    """Generates a cover letter template."""
    now = datetime.now().strftime("%B %d, %Y")
    return f"""# Cover Letter Template

{now}

**To the Editor,**
*[Journal Name]*

Dear Editor,

We are pleased to submit our manuscript titled:

**"{summary.get('title', '[Title]')}"**

for consideration for publication in *[Journal Name]*.

**Research Type:** {playbook.get('research_label', 'N/A')}
**Reporting Standard:** {playbook.get('checklist', 'N/A')}

*[Briefly describe the research question and its importance — 2-3 sentences]*

*[Describe the key findings — 2-3 sentences. Do not include until results are available.]*

*[Explain why this manuscript is appropriate for this journal — 1-2 sentences]*

We confirm that:
- This manuscript has not been published elsewhere
- It is not under consideration by another journal
- *[Confirm that all authors have approved the manuscript]*
- *[State the competing interests of every author, or that there are none]*
- *[State which AI tools were used in preparing the manuscript, and for what]*
- [Any additional confirmations required by the journal]

We look forward to your response.

Yours sincerely,

*[Corresponding Author Name]*
*[Title, Institution]*
*[Email]*
*[Phone]*

---
"""


# ============================================================
# AUTHOR CHECKLIST
# ============================================================

def generate_author_checklist(playbook: Dict, quality: Dict) -> str:
    """
    Generates a pre-submission author checklist
    combining the reporting standard with quality engine flags.
    """
    checklist  = playbook.get("checklist", "N/A")
    risk_flags = quality.get("risk_flags", [])
    ethics     = quality.get("ethics_checklist", [])

    high_flags = [f for f in risk_flags if f["severity"] == "HIGH"]

    checklist_items = [
        f"- [ ] Manuscript follows **{checklist}** reporting guidelines",
        f"- [ ] All {checklist} checklist items completed",
        f"- [ ] Flow diagram ({checklist}) generated and inserted",
        "- [ ] All references verified via CrossRef (Evidence Gatekeeper report)",
        "- [ ] Statistical analysis completed and results inserted",
        "- [ ] Tables formatted per target journal guidelines",
        "- [ ] Abstract within word limit (check journal requirements)",
        "- [ ] Supplementary materials prepared (search strings, extraction form)",
        "- [ ] AI assistance disclosed in manuscript",
        "- [ ] Conflict of interest statement included",
        "- [ ] Data availability statement included",
        "- [ ] Author contributions (CRediT) completed",
        "- [ ] Cover letter prepared",
        "- [ ] Manuscript formatted per journal guidelines",
        "- [ ] Submission system account created",
    ]

    # Add ethics items
    for e in ethics[:6]:
        if e.get("required"):
            checklist_items.append(f"- [ ] {e['item']}")

    # Add high priority flags as reminders
    flag_text = ""
    if high_flags:
        flag_text = "\n## ⚠️ High Priority Reminders\n\n"
        for f in high_flags:
            flag_text += f"- **{f['flag']}**: {f['recommendation']}\n"

    return f"""# Pre-Submission Author Checklist

**Reporting Standard:** {checklist}
**Generated by:** Astra-Pub v1.0

## Manuscript Checklist

{chr(10).join(checklist_items)}

{flag_text}

---
"""


# ============================================================
# PACKAGE MANIFEST
# ============================================================

def generate_manifest(summary: Dict, playbook: Dict, files: List[str]) -> str:
    """Generates the publication package manifest/index."""
    now = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    return f"""# Astra-Pub Publication Package — Manifest

**Research Title:** {summary.get('title', 'N/A')}
**Framework:** {playbook.get('framework_label', 'N/A')}
**Research Type:** {playbook.get('research_label', 'N/A')}
**Checklist:** {playbook.get('checklist', 'N/A')}
**Generated:** {now}
**Generated by:** Astra-Pub v1.0 — European University Cyprus, MSc AI

---

## Package Contents

| File | Description | Status |
|------|-------------|--------|
| `manuscript.md` | Full manuscript draft with placeholders | Draft — complete with data |
| `flow_diagram.json` | PRISMA/CONSORT flow diagram data | Fill counts from vFINAL Excel |
| `cover_letter.md` | Cover letter template | Complete before submission |
| `author_checklist.md` | Pre-submission checklist | Complete all items before submission |
| `osf_metadata.json` | OSF project metadata | Ready for OSF upload |
| `AstraPub_vFINAL.xlsx` | Screening & extraction data | Fill during screening phase |

---

## Next Steps

1. **Complete screening** using the vFINAL Excel and Rayyan
2. **Run statistical analysis** using the R code template (Statistical Synthesizer)
3. **Fill placeholders** in `manuscript.md` with actual results
4. **Generate flow diagram** using the counts from `flow_diagram.json`
5. **Complete author checklist** before submission
6. **Register on OSF** using `osf_metadata.json`
7. **Submit** via the target journal's submission system

---

*Astra-Pub v1.0 | European University Cyprus | MSc Artificial Intelligence*
"""


# ============================================================
# MAIN FUNCTION — Full Publication Packager
# ============================================================

def run_publication_packager(
    summary:     Dict,
    audit:       Dict,
    playbook:    Dict,
    screening:   Dict,
    synthesizer: Dict,
    quality:     Dict
) -> Dict:
    """
    Main function — generates the complete publication package.

    Args:
        summary     : research summary from dialogue.py
        audit       : innovation audit result
        playbook    : loaded playbook from router.py
        screening   : screening setup from screening.py
        synthesizer : statistical plan from statistical_synthesizer.py
        quality     : quality engine report from quality_engine.py

    Returns:
        Dict with all package components as strings + metadata
        (JSON-serialisable — frontend handles download)
    """
    # The fallback generators branch on playbook["research_id"]; a completed RCT
    # (CONSORT) reuses the RCT trial content, so normalise the id for them while
    # keeping the CONSORT checklist label (playbook["checklist"]) intact.
    if playbook.get("research_id") == "RCT_COMPLETED":
        playbook = {**playbook, "research_id": "RCT"}
    print(f"\n{'='*60}")
    print(f"ASTRA-PUB: PUBLICATION PACKAGER — Objective 7")
    print(f"{'='*60}")

    print(f"  Research Type : {playbook.get('research_label')}")
    print(f"  Checklist     : {playbook.get('checklist')}")
    print(f"{'='*60}\n")

    # 1. Title page
    print("📄 Generating title page...")
    title_page = generate_title_page(summary, playbook)
    print("  ✅ Title page ready")

    # 2. Abstract
    print("📄 Generating abstract...")
    abstract = generate_abstract(summary, playbook, synthesizer)
    print("  ✅ Abstract ready")

    # 3. Introduction
    print("📄 Generating introduction...")
    introduction = generate_introduction(summary, audit, playbook)
    print("  ✅ Introduction ready")

    # 4. Methods
    print("📄 Generating methods section...")
    methods = generate_methods(summary, playbook, screening, synthesizer)
    print("  ✅ Methods ready")

    # 5. Results template
    print("📄 Generating results template...")
    results = generate_results_template(playbook, screening)
    print("  ✅ Results template ready")

    # 6. Discussion
    print("📄 Generating discussion framework...")
    discussion = generate_discussion_template(summary, audit, playbook)
    print("  ✅ Discussion ready")

    # 7. Conclusions
    print("📄 Generating conclusions placeholder...")
    conclusions = generate_conclusions(summary, playbook)
    print("  ✅ Conclusions ready")

    # 8. References
    references = generate_references_section()

    # Assemble full manuscript
    manuscript = (
        title_page +
        abstract +
        introduction +
        methods +
        results +
        discussion +
        conclusions +
        references
    )

    # 9. Flow diagram data
    print("📊 Generating flow diagram data...")
    flow_diagram = generate_flow_diagram_data(playbook, screening)
    print(f"  ✅ {flow_diagram.get('type')} flow diagram data ready")

    # 10. Cover letter
    print("✉️  Generating cover letter...")
    cover_letter = generate_cover_letter(summary, playbook)
    print("  ✅ Cover letter ready")

    # 11. Author checklist
    print("✅ Generating author checklist...")
    author_checklist = generate_author_checklist(playbook, quality)
    print("  ✅ Author checklist ready")

    # 12. OSF metadata
    osf_metadata = quality.get("osf_metadata", {})

    # 13. Manifest
    files = [
        "manuscript.md",
        "flow_diagram.json",
        "cover_letter.md",
        "author_checklist.md",
        "osf_metadata.json",
        "AstraPub_vFINAL.xlsx"
    ]
    manifest = generate_manifest(summary, playbook, files)

    result = {
        "research_title":   summary.get("title"),
        "research_type":    playbook.get("research_id"),
        "checklist":        playbook.get("checklist"),
        "generated_at":     datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "files": {
            "manuscript":       manuscript,
            "flow_diagram":     flow_diagram,
            "cover_letter":     cover_letter,
            "author_checklist": author_checklist,
            "osf_metadata":     osf_metadata,
            "manifest":         manifest
        },
        "stats": {
            "manuscript_sections": 7,
            "manuscript_words":    len(manuscript.split()),
            "flow_stages":         len(flow_diagram.get("stages", [])),
            "checklist_items":     author_checklist.count("- [ ]"),
        }
    }

    print(f"\n{'='*60}")
    print(f"PUBLICATION PACKAGER COMPLETE")
    print(f"  Manuscript Sections : {result['stats']['manuscript_sections']}")
    print(f"  Manuscript Words    : ~{result['stats']['manuscript_words']}")
    print(f"  Flow Diagram Type   : {flow_diagram.get('type')}")
    print(f"  Checklist Items     : {result['stats']['checklist_items']}")
    print(f"  Files in Package    : {len(files)}")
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
        "innovation_score":  55,
        "papers_found":      12,
        "innovation_fields": ["Gut microbiome mediation", "Long-term adherence"],
        "existing_research": "Multiple RCTs exist on Mediterranean diet."
    }
    test_playbook = {
        "research_id":     "SYSTEMATIC_REVIEW",
        "research_label":  "Systematic Review",
        "checklist":       "PRISMA 2020",
        "framework_label": "Publication",
        "sections":        ["Title", "Abstract", "Introduction"],
        "steps":           ["Define PICO", "Register on PROSPERO"]
    }
    test_screening = {
        "framework_elements": {
            "framework":        "PICO",
            "population":       "Adults with cardiovascular risk",
            "intervention":     "Mediterranean diet",
            "comparison":       "Standard diet",
            "outcome":          "LDL, blood pressure, BMI",
            "research_question":"Does Mediterranean diet reduce cardiovascular risk?"
        },
        "screening_criteria": {
            "inclusion_criteria": ["Adults 18+", "RCTs or cohort studies", "Published 2000-2024"],
            "exclusion_criteria": ["Animal studies", "Non-English", "No control group"]
        },
        "search_strings": {
            "pubmed":         "(\"Mediterranean diet\"[MeSH]) AND (\"cardiovascular disease\"[MeSH])",
            "scopus":         "TITLE-ABS-KEY(Mediterranean diet AND cardiovascular)",
            "web_of_science": "TS=(Mediterranean diet AND cardiovascular disease)"
        },
        "excel_schema": {"sheets": {"Search_Log": {}, "Screening": {}, "Extraction": {}}}
    }
    test_synthesizer = {
        "base_plan": {
            "primary_method":  "Random-effects meta-analysis",
            "effect_measures": ["SMD", "MD"],
            "heterogeneity":   "I², Q-test",
            "software":        ["R (metafor)"],
            "icc_model":       None,
            "mixed_model":     "Mixed-effects for subgroup analysis",
            "key_tests":       ["Forest plot", "Funnel plot"]
        },
        "customisation": {
            "primary_method_confirmed":  "Narrative synthesis (insufficient homogeneity for meta-analysis)",
            "outcome_type":              "continuous",
            "recommended_software":      "R + NVivo",
            "primary_method_rationale":  "High heterogeneity expected across included studies."
        },
        "r_code_template":     "# R code here",
        "reporting_checklist": [{"item": "Report I²", "mandatory": True}]
    }
    test_quality = {
        "risk_flags": [
            {"severity": "HIGH", "flag": "PROSPERO_REGISTRATION_REQUIRED",
             "recommendation": "Register on PROSPERO before screening."}
        ],
        "ethics_checklist": [
            {"item": "Protocol registered on PROSPERO", "required": True, "status": "PENDING"}
        ],
        "osf_metadata": {"title": "Mediterranean Diet Review", "tags": ["diet", "cardiovascular"]}
    }

    result = run_publication_packager(
        test_summary, test_audit, test_playbook,
        test_screening, test_synthesizer, test_quality
    )

    print(f"\nPackage generated:")
    print(f"  Manuscript words : {result['stats']['manuscript_words']}")
    print(f"  Checklist items  : {result['stats']['checklist_items']}")
    print(f"  Flow diagram     : {result['files']['flow_diagram']['type']}")