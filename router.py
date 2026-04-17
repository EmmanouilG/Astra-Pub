import anthropic
import re
import os

# ============================================================
# ASTRA-PUB: PUBLICATION ROUTER — Objective 1
# Identifies study type from OVERALL methodology, not keywords.
# Model backend: Claude API (claude-sonnet-4-20250514)
# ============================================================

SUPPORTED_TYPES = [
    "PRISMA",       # Systematic Review / Meta-Analysis
    "PRISMA_SCR",   # Scoping Review (PRISMA-ScR)
    "CONSORT",      # Randomized Controlled Trial
    "STROBE",       # Observational / Cohort / Case-Control
    "HORIZON",      # Grant Proposal
    "UNKNOWN"
]

# Playbooks: required sections per study type (Objective 1 — structural compliance)
PLAYBOOKS = {
    "PRISMA": {
        "checklist": "PRISMA 2020",
        "sections": [
            "Title", "Abstract", "Introduction", "Eligibility Criteria",
            "Information Sources", "Search Strategy", "Study Selection",
            "Data Extraction", "Risk of Bias", "Results",
            "PRISMA Flow Diagram", "Discussion", "Conclusions"
        ]
    },
    "PRISMA_SCR": {
        "checklist": "PRISMA-ScR 2018",
        "sections": [
            "Title", "Abstract", "Introduction", "Protocol Registration",
            "Eligibility Criteria", "Information Sources", "Search Strategy",
            "Charting the Data", "Results", "Summary of Evidence",
            "Limitations", "Conclusions"
        ]
    },
    "CONSORT": {
        "checklist": "CONSORT 2010",
        "sections": [
            "Title", "Abstract", "Trial Design", "Participants",
            "Interventions", "Outcomes", "Randomization",
            "Blinding", "Statistical Methods", "Results",
            "Adverse Events", "Discussion", "Registration"
        ]
    },
    "STROBE": {
        "checklist": "STROBE 2007",
        "sections": [
            "Title", "Abstract", "Introduction", "Study Design",
            "Setting", "Participants", "Variables",
            "Statistical Methods", "Results", "Discussion",
            "Limitations", "Conclusions", "Funding"
        ]
    },
    "HORIZON": {
        "checklist": "Horizon Europe Guidelines",
        "sections": [
            "Excellence", "Impact", "Implementation",
            "Work Packages", "Milestones", "Budget Justification",
            "Ethics", "Team", "Dissemination Plan"
        ]
    }
}


# ============================================================
# CLAUDE API CALL
# ============================================================

def call_llm(prompt: str, max_tokens: int = 100) -> str:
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
# PUBLICATION ROUTER
# ============================================================

def publication_router(research_description: str) -> dict:
    """
    Identifies publication type based on OVERALL methodology.

    Returns a dict with:
      - type        : e.g. "PRISMA"
      - confidence  : 0–100 (LLM-reported or fallback estimate)
      - source      : "llm" or "fallback"
      - playbook    : loaded checklist and required sections
    """
    if not research_description or len(research_description.strip()) < 50:
        return _build_result("UNKNOWN", 0, "fallback")

    # Warn if truncated
    if len(research_description) > 2000:
        print("  ⚠️  Abstract truncated to 2000 characters for routing.")

    prompt = f"""
You are Astra-Pub Methodological Analyst. Identify the study type based on OVERALL methodology.

STUDY TYPE RULES:
1. PRISMA     → study SEARCHES databases, SCREENS records, SYNTHESIZES multiple existing studies
               (systematic review / meta-analysis WITH pooled statistics)
2. PRISMA_SCR → study MAPS available evidence broadly WITHOUT meta-analysis or pooled effect sizes
               (scoping review — uses PRISMA-ScR checklist, NOT standard PRISMA)
3. CONSORT    → study RANDOMIZES participants to interventions (new RCT being conducted)
4. STROBE     → study FOLLOWS a cohort/group WITHOUT intervention (observational / cohort / case-control)
5. HORIZON    → study is a GRANT PROPOSAL or funding application

KEY DISTINCTIONS:
- "15 RCTs met inclusion criteria, pooled OR=1.4" → PRISMA (reviewing existing studies with meta-analysis)
- "We mapped 42 studies to describe the landscape" → PRISMA_SCR (scoping, no pooled stats)
- "We randomly assigned 1,842 participants" → CONSORT (conducting a new RCT)
- "We followed 5,000 participants over 10 years" → STROBE

Abstract:
{research_description[:2000]}

Return ONLY valid JSON in this exact format:
{{"type": "PRISMA", "confidence": 92}}

Where type is one of: PRISMA, PRISMA_SCR, CONSORT, STROBE, HORIZON
And confidence is 0-100 (your certainty in the classification).
"""
    try:
        raw = call_llm(prompt, max_tokens=60)

        # Parse JSON response
        json_match = re.search(r'\{.*\}', raw, re.DOTALL)
        if json_match:
            import json
            data = json.loads(json_match.group())
            detected = data.get("type", "").upper().strip()
            confidence = int(data.get("confidence", 70))

            # Validate
            if detected in SUPPORTED_TYPES and detected != "UNKNOWN":
                return _build_result(detected, confidence, "llm")

        # If LLM response is unparseable, try extracting type word directly
        for study_type in SUPPORTED_TYPES:
            if study_type in raw.upper():
                return _build_result(study_type, 65, "llm_partial")

        return _keyword_fallback(research_description)

    except Exception as e:
        print(f"  ⚠️  Router LLM error: {e}")
        return _keyword_fallback(research_description)


def _build_result(study_type: str, confidence: int, source: str) -> dict:
    """Builds the standardized router result with playbook loaded."""
    playbook = PLAYBOOKS.get(study_type, {})
    return {
        "type": study_type,
        "confidence": confidence,
        "source": source,
        "playbook": playbook
    }


def load_playbook(study_type: str) -> dict:
    """
    Loads the methodological playbook for a given study type.
    Raises ValueError if type is UNKNOWN or unsupported.
    """
    if study_type == "UNKNOWN" or study_type not in PLAYBOOKS:
        raise ValueError(
            f"Cannot load playbook: study type '{study_type}' is unidentified. "
            f"Please refine the abstract."
        )
    return PLAYBOOKS[study_type]


# ============================================================
# KEYWORD FALLBACK
# ============================================================

def _keyword_fallback(text: str) -> dict:
    """
    Rule-based fallback when LLM fails.
    Uses weighted keyword scoring with tie-break protection.
    """
    text_lower = text.lower()

    keyword_map = {
        "PRISMA": [
            'systematic review', 'meta-analysis', 'literature search',
            'two independent reviewers', 'screened records', 'pooled effect',
            'heterogeneity', 'i²', 'cochrane', 'included studies', 'prisma'
        ],
        "PRISMA_SCR": [
            'scoping review', 'prisma-scr', 'map the evidence',
            'charting the data', 'broad synthesis', 'evidence mapping'
        ],
        "CONSORT": [
            'randomly assigned', 'randomized controlled', 'randomised controlled',
            'parallel-group', 'double-blind', 'placebo-controlled',
            'allocation concealment', 'consort'
        ],
        "STROBE": [
            'cohort study', 'prospective cohort', 'retrospective cohort',
            'followed participants', 'person-years', 'hazard ratio',
            'cox proportional', 'observational study', 'case-control', 'strobe'
        ],
        "HORIZON": [
            'grant proposal', 'funding application', 'horizon europe',
            'research proposal', 'project proposal', 'work package'
        ]
    }

    scores = {
        stype: sum(1 for kw in kws if kw in text_lower)
        for stype, kws in keyword_map.items()
    }

    best_score = max(scores.values())

    if best_score == 0:
        return _build_result("UNKNOWN", 0, "fallback")

    # Tie-break protection — if two types score equally, return UNKNOWN
    top_types = [t for t, s in scores.items() if s == best_score]
    if len(top_types) > 1:
        print(f"  ⚠️  Ambiguous routing: {top_types} tied at score {best_score}. Returning UNKNOWN.")
        return _build_result("UNKNOWN", 0, "fallback_ambiguous")

    # Estimate confidence from score
    confidence = min(40 + (best_score * 10), 70)  # cap fallback confidence at 70
    return _build_result(top_types[0], confidence, "fallback")


# ============================================================
# STANDALONE TEST
# ============================================================

if __name__ == "__main__":
    import json

    test_cases = [
        {
            "label": "Systematic Review + Meta-Analysis (PRISMA)",
            "text": "A systematic review and meta-analysis was conducted. We searched MEDLINE, Cochrane, and Scopus. "
                    "Two independent reviewers screened 3,847 records. 18 RCTs met inclusion criteria. "
                    "Pooled OR was 1.42 with significant heterogeneity (I²=67%)."
        },
        {
            "label": "Scoping Review (PRISMA-ScR)",
            "text": "We conducted a scoping review to map the available evidence on digital health interventions. "
                    "Following PRISMA-ScR guidelines, 42 studies were charted. No meta-analysis was performed. "
                    "The aim was to identify gaps in the literature rather than synthesize effect sizes."
        },
        {
            "label": "RCT (CONSORT)",
            "text": "We randomly assigned 1,842 participants to either mindfulness-based stress reduction or a control group. "
                    "The trial was double-blind and placebo-controlled with allocation concealment."
        },
        {
            "label": "Cohort Study (STROBE)",
            "text": "We followed 5,000 participants prospectively over 10 years. "
                    "Cox proportional hazards models were used to calculate hazard ratios for cardiovascular events."
        },
        {
            "label": "Grant Proposal (HORIZON)",
            "text": "This grant proposal outlines a Horizon Europe funding application. "
                    "The project proposes three work packages with defined milestones and a budget justification."
        }
    ]

    print("=" * 60)
    print("ROUTER TEST — Claude API Backend")
    print("=" * 60)
    for case in test_cases:
        result = publication_router(case["text"])
        status = "✅" if result["type"] != "UNKNOWN" else "❌"
        print(f"\n{status} [{case['label']}]")
        print(f"   Type       : {result['type']}")
        print(f"   Confidence : {result['confidence']}%")
        print(f"   Source     : {result['source']}")
        if result["playbook"]:
            print(f"   Checklist  : {result['playbook'].get('checklist')}")
            print(f"   Sections   : {len(result['playbook'].get('sections', []))} required")
    print("\n" + "=" * 60)
