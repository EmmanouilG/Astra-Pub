import json
import re
from typing import Dict, List
from llm_client import call_llm
from r_templates import r_template

# ============================================================
# ASTRA-PUB: STATISTICAL SYNTHESIZER — Objective 5
# Selects the appropriate statistical analysis plan based on
# the research design and extracted framework elements.
#
# Outputs:
#   - Primary analysis method with justification
#   - Software recommendations (R / SPSS / Stata / Python)
#   - Effect size measures
#   - Heterogeneity assessment (for reviews)
#   - Sensitivity & subgroup analysis plan
#   - Reporting standards per checklist
#   - Step-by-step analysis plan
# ============================================================


# ============================================================
# STATIC ANALYSIS TEMPLATES PER RESEARCH TYPE
# ============================================================

ANALYSIS_TEMPLATES = {

    "SYSTEMATIC_REVIEW": {
        "primary_method":    "Narrative synthesis",
        "effect_measures":   ["Descriptive summaries", "Vote counting (if applicable)"],
        "heterogeneity":     "Not applicable for narrative synthesis",
        "software":          ["Excel", "NVivo (qualitative synthesis)"],
        "reporting":         "SWiM guidelines (Synthesis Without Meta-Analysis)",
        "icc_model":         None,
        "mixed_model":       None,
        "key_tests": [
            "Descriptive statistics for study characteristics",
            "Tabular summary of findings",
            "Narrative comparison across studies"
        ]
    },

    "META_ANALYSIS": {
        "primary_method":    "Random-effects meta-analysis (DerSimonian-Laird)",
        "effect_measures":   ["Odds Ratio (OR)", "Risk Ratio (RR)", "Standardised Mean Difference (SMD)", "Mean Difference (MD)"],
        "heterogeneity":     "I² statistic, Q-test (Cochran), τ² (tau-squared)",
        "software":          ["R (meta, metafor packages)", "RevMan 5", "Stata (metan command)"],
        "reporting":         "PRISMA 2020 + MOOSE",
        "icc_model":         None,
        "mixed_model":       "Mixed-effects model for subgroup moderator analysis",
        "key_tests": [
            "Pooled effect size with 95% CI",
            "Forest plot generation",
            "Funnel plot + a test for small-study effects — only if ≥10 studies (Cochrane Handbook, chapter 13)",
            "I² > 75% → investigate heterogeneity sources",
            "Sensitivity analysis (leave-one-out)",
            "Subgroup analysis by study characteristics"
        ]
    },

    "SCOPING_REVIEW": {
        "primary_method":    "Descriptive and thematic analysis",
        "effect_measures":   ["Frequency counts", "Proportions", "Thematic categories"],
        "heterogeneity":     "Not applicable",
        "software":          ["R (readxl, dplyr, ggplot2)", "NVivo"],
        "reporting":         "PRISMA-ScR 2018",
        "icc_model":         None,
        "mixed_model":       None,
        "key_tests": [
            "Descriptive statistics of included sources",
            "Publication trend analysis (by year)",
            "Charting by country, study design, population",
            "Thematic categorisation of findings"
        ]
    },

    "UMBRELLA_REVIEW": {
        "primary_method":    "Synthesis of systematic review findings",
        "effect_measures":   ["Pooled estimates from included reviews", "Range of effect sizes"],
        # CCA measures primary-study OVERLAP across reviews, not heterogeneity.
        "heterogeneity":     "Not applicable — no re-pooling; primary-study overlap is quantified separately with the Corrected Covered Area (CCA)",
        "software":          ["Excel", "R (readxl, dplyr, ggplot2)", "AMSTAR 2 checklist (item ratings and an overall confidence rating — not a score)"],
        "reporting":         "PRIOR 2022",
        "icc_model":         None,
        "mixed_model":       None,
        "key_tests": [
            "AMSTAR 2 appraisal of each included review (overall confidence rating; AMSTAR 2 is not intended to generate an overall score)",
            "Primary-study overlap: citation matrix and Corrected Covered Area (CCA) (PRIOR 2022 Items 9b, 17)",
            "Narrative synthesis across reviews",
            "Evidence grading (GRADE if applicable)"
        ]
    },

    "RCT": {
        "primary_method":    "Baseline/covariate-adjusted between-group analysis, chosen by outcome type (continuous: ANCOVA; binary: logistic or log-binomial regression; time-to-event: Cox regression); intention-to-treat",
        "effect_measures":   ["Mean Difference (MD)", "Cohen's d", "Odds Ratio (OR)", "Risk Ratio (RR)", "Hazard Ratio (HR)", "Number Needed to Treat (NNT)"],
        "heterogeneity":     "Not applicable for single RCT",
        "software":          ["SPSS", "R (lme4, emmeans)", "Stata", "SAS"],
        "reporting":         "SPIRIT 2025 (protocol); CONSORT 2025 at completed-trial report stage",
        "icc_model":         "ICC (2,1) — two-way random-effects model, absolute agreement, single rater — for reliability of outcome measures",
        "mixed_model":       "Linear Mixed Model (LMM) for repeated measures outcomes",
        "key_tests": [
            # CONSORT 2025 E&E (Hopewell et al., BMJ 2025; PMC11995452), Item 16a:
            # "There is no value in conducting and reporting a post hoc
            # calculation of statistical power"; Item 25: significance testing
            # of baseline differences "is not recommended and should not be
            # reported". Neither belongs in the analysis plan.
            "A priori sample size calculation (stated assumptions; no post hoc power)",
            "Baseline characteristics by arm (Table 1) — descriptive only, no significance tests",
            "Primary analysis by outcome type — continuous: ANCOVA (outcome ~ baseline + group); binary: logistic/log-binomial regression (OR/RR); time-to-event: Cox regression (HR)",
            "Primary analysis population defined (all randomised participants, in the group assigned — CONSORT 2025 Item 21b); any per-protocol analysis as a sensitivity analysis",
            "Missing data handling: Multiple Imputation (MI) or Mixed Model",
            "Adverse event frequency reporting",
            "Subgroup analyses if pre-specified"
        ]
    },

    "COHORT_STUDY": {
        # Chosen by the outcome, not fixed to Cox: a cohort can report hazards,
        # incidence rates over person-time, or risks over a fixed period.
        # STROBE 2007 (E&E, PMC2020496): 12a methods incl. confounder control;
        # 16a unadjusted AND adjusted estimates with precision; 16c consider
        # translating relative risk into absolute risk; 14c follow-up time.
        "primary_method":    "Chosen by the outcome — time-to-event: Cox proportional hazards regression (HR); events over person-time: Poisson or negative-binomial regression with a log person-time offset (incidence rate ratio); risk over a fixed period: log-binomial / modified-Poisson regression (RR) or logistic regression (OR). Unadjusted and confounder-adjusted estimates with 95% CIs.",
        "effect_measures":   ["Hazard Ratio (HR)", "Incidence Rate Ratio (IRR)", "Risk Ratio (RR)", "Odds Ratio (OR)", "Absolute risk / risk difference over a stated period", "95% Confidence Interval"],
        "heterogeneity":     "Not applicable for single cohort",
        "software":          ["R (survival, MASS, sandwich)", "SPSS", "Stata", "SAS"],
        "reporting":         "STROBE 2007",
        "icc_model":         "ICC if measuring inter-rater reliability of exposure classification",
        "mixed_model":       "Linear Mixed Model for longitudinal continuous outcomes",
        "key_tests": [
            "Descriptive statistics (Table 1 — characteristics by exposure group)",
            "Follow-up time summarised — average and total person-time (STROBE 14c)",
            "Number of outcome events or summary measures over time (STROBE 15)",
            "Unadjusted estimate (Cox / Poisson / log-binomial, by outcome type)",
            "Confounder-adjusted model with the pre-specified confounders, stating which and why (STROBE 16a)",
            "Absolute risk or rate difference for a meaningful time period, where relevant (STROBE 16c)",
            "Time-to-event outcomes only: Kaplan-Meier curves and proportional-hazards check (Schoenfeld residuals)",
            "Loss to follow-up and missing data handling (STROBE 12c, 12d); sensitivity analysis (complete cases vs imputed)"
        ]
    }
}


# ============================================================
# OUTCOME TYPE (chosen by the researcher)
# The method, the effect measure, the tests and the R code follow from it.
# ============================================================

OUTCOME_LABELS = {
    "binary":        "Yes/no (an event happens or not)",
    "continuous":    "Measurement (a score or a value)",
    "time_to_event": "Time to event",
    "rate":          "Number of events over time",
}

# Scoping and umbrella reviews estimate no effect of their own.
NO_OUTCOME_TYPE = {"SCOPING_REVIEW", "UMBRELLA_REVIEW"}

# Effect measures: Cochrane Handbook, chapter 6 (6.4.1, 6.5.1, 6.7.1, 6.8.1).
EFFECTS = {
    "binary":        ["Risk Ratio (RR)", "Odds Ratio (OR)", "Risk Difference (RD)"],
    "continuous":    ["Mean Difference (MD)", "Standardised Mean Difference (SMD)"],
    "time_to_event": ["Hazard Ratio (HR)"],
    "rate":          ["Incidence Rate Ratio (IRR)"],
}

_SMALL_STUDY = "Funnel plot and {test} for small-study effects — only if ≥10 studies (Cochrane Handbook, chapter 13)"
_META_TESTS = [
    "Pooled {effect} with 95% CI, and a forest plot",
    "Heterogeneity: I², τ² and Cochran's Q",
    _SMALL_STUDY,
    "Sensitivity analysis (leave-one-out)",
    "Subgroup analysis by study characteristics, if pre-specified",
]
_TRIAL_TESTS = [
    "A priori sample size calculation (stated assumptions; no post hoc power)",
    "Baseline characteristics by arm (Table 1) — descriptive only, no significance tests",
    "{main}",
    "Primary analysis population defined (all randomised participants, in the group assigned — CONSORT 2025 Item 21b); any per-protocol analysis as a sensitivity analysis",
    "Missing data handling, pre-specified",
    "Adverse event frequency reporting",
    "Subgroup analyses if pre-specified",
]
_COHORT_TESTS = [
    "Characteristics by exposure group (Table 1)",
    "Follow-up time summarised — average and total person-time (STROBE 14c)",
    "{main} — unadjusted, and adjusted for the pre-specified confounders, stating which and why (STROBE 16a)",
    "{extra}",
    "Loss to follow-up and missing data handling (STROBE 12c, 12d); sensitivity analysis (complete cases vs imputed)",
]

# (method, why it fits this outcome, tests)
OUTCOME_PLANS = {
    "SYSTEMATIC_REVIEW": {
        kind: ("Narrative synthesis",
               f"Results are reported per study as {effect}, which is the effect measure for this type of outcome, and compared without pooling (SWiM). "
               "If the studies turn out to be similar enough to pool, a meta-analysis can be considered.",
               ["Descriptive statistics for study characteristics", "Tabular summary of findings",
                f"{effect[0].upper() + effect[1:]} with 95% CI of each study, side by side and not pooled",
                "Narrative comparison across studies"])
        for kind, effect in (("binary", "risk ratio or odds ratio"), ("continuous", "mean difference or standardised mean difference"),
                             ("time_to_event", "hazard ratio"), ("rate", "incidence rate ratio"))
    },
    "META_ANALYSIS": {
        kind: (f"Random-effects meta-analysis (DerSimonian-Laird) of {effect}s",
               f"{why} A random-effects model is used because some real variation between studies is expected across populations and settings.",
               [t.format(effect=effect, test=test) for t in _META_TESTS])
        for kind, effect, test, why in (
            ("binary", "risk ratio", "Harbord's or Peters' test", "The outcome is yes/no, so each study gives events and participants per arm."),
            ("continuous", "mean difference", "Egger's test", "The outcome is a measurement, so each study gives a mean and a standard deviation per arm. If the studies use different scales, the standardised mean difference is used instead."),
            ("time_to_event", "hazard ratio", "Egger's test", "The outcome is a time to event, so the log hazard ratio of each study and its standard error are pooled."),
            ("rate", "incidence rate ratio", "Egger's test", "The outcome is a number of events over time, so each study gives events and person-time per arm."))
    },
    "RCT": {
        kind: (method + "; all randomised participants in the group assigned", why, [t.format(main=method) for t in _TRIAL_TESTS])
        for kind, method, why in (
            ("binary", "Modified Poisson regression for the risk ratio, with the odds ratio (logistic regression) and the risk difference",
             "The outcome is yes/no. The risk ratio and the risk difference give the relative and the absolute effect."),
            ("continuous", "ANCOVA (outcome at follow-up, adjusted for the baseline value)",
             "The outcome is a measurement. Adjusting for the baseline value increases power and accounts for chance imbalance between the arms. With repeated measurements a linear mixed model is used."),
            ("time_to_event", "Cox proportional hazards regression with Kaplan-Meier curves",
             "The outcome is a time to event, and participants without the event are censored. The proportional hazards assumption is checked."),
            ("rate", "Poisson regression with person-time (negative binomial if the counts vary more than Poisson allows)",
             "The outcome is a number of events during the time each participant was observed."))
    },
    "COHORT_STUDY": {
        kind: (method, why, [t.format(main=method, extra=extra) for t in _COHORT_TESTS])
        for kind, method, why, extra in (
            ("binary", "Modified Poisson regression (risk ratio)",
             "The outcome is yes/no over a fixed period that is the same for everyone.",
             "Absolute risks per exposure group, where relevant (STROBE 16c)"),
            ("continuous", "Linear regression (mean difference)",
             "The outcome is a measurement at follow-up. With repeated measurements a linear mixed model is used.",
             "Check of the regression assumptions"),
            ("time_to_event", "Cox proportional hazards regression (hazard ratio)",
             "The outcome is a time to event, and follow-up differs between participants.",
             "Kaplan-Meier curves and proportional hazards check (Schoenfeld residuals); absolute rates (STROBE 16c)"),
            ("rate", "Poisson or negative binomial regression with person-time (incidence rate ratio)",
             "The outcome is a number of events over person-time.",
             "Absolute rates per 1,000 units of person-time (STROBE 16c)"))
    },
}

SOFTWARE_MAP = {
    "SYSTEMATIC_REVIEW": "R + NVivo",
    "META_ANALYSIS":      "R (metafor, meta packages)",
    "SCOPING_REVIEW":     "R (readxl, dplyr, ggplot2) + NVivo",
    "UMBRELLA_REVIEW":    "Excel + R (readxl, dplyr, ggplot2)",
    "RCT":                "R (lme4, emmeans) or SPSS",
    "COHORT_STUDY":       "R (survival, MASS) or Stata"
}

RATIONALE_MAP = {
    "SYSTEMATIC_REVIEW": "Narrative synthesis is appropriate when the included studies are too heterogeneous for meaningful statistical pooling. That heterogeneity may stem from differences in populations, comparators, or outcome-measurement instruments — not study design alone (a review may include only RCTs yet still be unpoolable). When pooling is not justified, the SWiM (Synthesis Without Meta-Analysis) framework provides a structured, transparent approach to narrative synthesis.",
    "META_ANALYSIS":      "Random-effects meta-analysis (DerSimonian-Laird) is appropriate when pooling effect sizes from multiple studies. This model accounts for both within-study and between-study variance, which is expected when synthesising findings across different populations and settings.",
    "SCOPING_REVIEW":     "Descriptive and thematic analysis is the standard approach for scoping reviews, which aim to map the extent of evidence rather than synthesise effect sizes. Frequency counts, proportions, and thematic categorisation are used to characterise the literature.",
    "UMBRELLA_REVIEW":    "Synthesis of existing systematic review findings, with the methodological quality of each review appraised (AMSTAR 2 is widely used; PRIOR 2022 Item 11a asks for the method, not a specific tool). Primary-study overlap is described (PRIOR 2022 Item 17), commonly quantified with the Corrected Covered Area (CCA).",
    "RCT":                "The primary analysis is chosen by the type of the primary outcome. For a continuous outcome, ANCOVA adjusting for the baseline value is recommended, as it increases power and accounts for baseline imbalance (Linear Mixed Models for repeated-measures designs). For a binary outcome, logistic regression (odds ratio), or log-binomial / modified-Poisson regression (risk ratio), with the risk difference and NNT reported. For a time-to-event outcome, Cox proportional-hazards regression (hazard ratio) with Kaplan-Meier estimates. All analyses follow the intention-to-treat principle.",
    "COHORT_STUDY":       "The model follows the outcome: Cox proportional hazards regression for time-to-event outcomes, Poisson or negative-binomial regression with a person-time offset for event rates, and log-binomial or modified-Poisson regression (risk ratio) or logistic regression (odds ratio) for risks over a fixed period. Unadjusted and confounder-adjusted estimates with their precision are reported (STROBE 2007 Item 16a), and relative estimates are translated into absolute risks where relevant (Item 16c)."
}

SECONDARY_ANALYSES_MAP = {
    "SYSTEMATIC_REVIEW": [
        "Subgroup analysis by study design (RCT vs observational studies)",
        "Subgroup analysis by age subgroup within the target population",
        "Sensitivity analysis excluding studies with high risk of bias"
    ],
    "META_ANALYSIS": [
        "Subgroup analysis by study design and population characteristics",
        "Sensitivity analysis (leave-one-out) to assess influence of individual studies",
        "Meta-regression to explore sources of heterogeneity"
    ],
    "SCOPING_REVIEW": [
        "Publication trend analysis by year and country",
        "Thematic categorisation of intervention types",
        "Mapping of outcome measures used across included studies"
    ],
    "UMBRELLA_REVIEW": [
        "GRADE evidence rating for each outcome",
        "Overlap assessment using Corrected Covered Area (CCA)",
        "Sensitivity analysis restricted to high-quality reviews (AMSTAR-2 ≥ moderate)"
    ],
    "RCT": [
        "Per-protocol analysis alongside intention-to-treat (ITT)",
        "Subgroup analyses by baseline characteristics (if pre-specified)",
        "Sensitivity analysis using multiple imputation for missing data"
    ],
    "COHORT_STUDY": [
        "Adjusted analysis with all pre-specified confounders",
        "Sensitivity analysis restricted to complete cases",
        "Subgroup analysis by exposure level or duration"
    ]
}

CONSIDERATIONS_MAP = {
    "SYSTEMATIC_REVIEW": [
        "Heterogeneity across study designs may limit comparability — document clearly in narrative synthesis",
        "Risk of bias must be assessed using appropriate tool (ROBIS for systematic reviews, RoB 2 for RCTs)",
        "Follow SWiM reporting guidelines for narrative synthesis transparency"
    ],
    "META_ANALYSIS": [
        "I² > 75% indicates substantial heterogeneity — investigate sources before pooling",
        "Assess publication bias with a funnel plot and a statistical test only with 10 studies or more (Cochrane Handbook, chapter 13). For a yes/no outcome use Harbord's or Peters' test instead of Egger's",
        "Use random-effects rather than fixed-effects model given expected between-study heterogeneity"
    ],
    "SCOPING_REVIEW": [
        "No formal quality assessment required for scoping reviews",
        "Document grey literature search strategy explicitly",
        "Charting table must capture all relevant data fields defined a priori"
    ],
    "UMBRELLA_REVIEW": [
        "Assess overlap between included reviews using Corrected Covered Area (CCA) — high overlap (>15%) requires careful interpretation",
        "AMSTAR-2 quality assessment is mandatory for each included review",
        "Do not pool effect sizes across reviews — synthesise narratively"
    ],
    "RCT": [
        "Ensure randomisation sequence and allocation concealment are documented",
        "Handle missing data using pre-specified method (multiple imputation preferred over complete case)",
        "Report both ITT and per-protocol analyses"
    ],
    "COHORT_STUDY": [
        "Document and adjust for all pre-specified confounders in adjusted model",
        "If a Cox model is used, verify the proportional hazards assumption (Schoenfeld residuals)",
        "Summarise follow-up time (average and total person-time) and report loss to follow-up",
        "Report both unadjusted and adjusted effect estimates"
    ]
}


# ============================================================
# STEP 1: SELECT BASE ANALYSIS PLAN
# ============================================================

def select_base_plan(research_type: str, outcome_type: str = "") -> Dict:
    """
    Selects the base statistical analysis template for the research type and,
    when the researcher has chosen one, the type of the primary outcome.
    """
    # A COMPLETED RCT (CONSORT) is analysed exactly like an RCT (the trial's own
    # ANCOVA/logistic/Cox analysis of the collected data) — reuse the RCT plan.
    if research_type == "RCT_COMPLETED":
        research_type = "RCT"
    template = dict(ANALYSIS_TEMPLATES.get(research_type) or ANALYSIS_TEMPLATES["SYSTEMATIC_REVIEW"])
    plan = OUTCOME_PLANS.get(research_type, {}).get(outcome_type)
    if plan:
        template["primary_method"], template["rationale"], template["key_tests"] = plan
        template["effect_measures"] = EFFECTS[outcome_type]
        if outcome_type != "continuous":
            template["icc_model"] = template["mixed_model"] = None   # for measurements only
    return template


# ============================================================
# STEP 2: CUSTOMISE PLAN
# Now uses static maps + one focused Claude call for
# research-specific secondary analyses and considerations.
# ============================================================

def customise_analysis_plan(
    summary:            Dict,
    playbook:           Dict,
    framework_elements: Dict,
    base_plan:          Dict,
    outcome_type:       str = ""
) -> Dict:
    """
    Customises the statistical plan for the specific research.
    Uses static maps for reliability + Claude for specifics.
    """
    research_type = playbook.get("research_id", "SYSTEMATIC_REVIEW")

    # Get reliable static values
    recommended_sw    = SOFTWARE_MAP.get(research_type, "R")
    rationale         = base_plan.get("rationale") or RATIONALE_MAP.get(research_type, "Selected based on research design.")
    secondary         = SECONDARY_ANALYSES_MAP.get(research_type, [])
    considerations    = CONSIDERATIONS_MAP.get(research_type, [])

    # Try Claude for research-specific customisation
    population   = framework_elements.get("population", "N/A")
    intervention = framework_elements.get("intervention", framework_elements.get("concept", "N/A"))
    outcome      = framework_elements.get("outcome", "N/A")

    prompt = f"""You are a biostatistician. Give 2 specific statistical considerations for this exact research.

Research: {summary.get('title')}
Type: {research_type}
Population: {population}
Intervention: {intervention}
Outcome: {outcome}
Type of the primary outcome: {OUTCOME_LABELS.get(outcome_type, "not chosen yet" if research_type not in NO_OUTCOME_TYPE else "not applicable")}
Primary method: {base_plan.get('primary_method')}

Base your answer ONLY on the research details above. Do not invent or state any study data, effect size, or specific sample-size figure.

Return ONLY valid JSON:
{{"specific_considerations": ["consideration 1 specific to this research", "consideration 2 specific to this research"], "sample_size_note": "one sentence describing the APPROACH to determining sample size (what it depends on, e.g. expected effect size, power, number of studies) — do NOT state a specific number"}}"""

    specific_considerations = considerations.copy()
    sample_size_note = f"For {playbook.get('research_label', 'this research type')}, consult a statistician to determine required sample size based on expected effect size and desired power."

    try:
        raw = call_llm(prompt, max_tokens=1500)
        json_match = re.search(r'\{.*\}', raw, re.DOTALL)
        if json_match:
            result = json.loads(json_match.group())
            if result.get("specific_considerations"):
                specific_considerations = result["specific_considerations"] + considerations
            if result.get("sample_size_note"):
                sample_size_note = result["sample_size_note"]
        else:
            print("  ⚠️  No usable answer from Claude, using the standard considerations")
    except Exception as e:
        print(f"  ⚠️  Claude customisation failed, using static maps: {e}")

    return {
        "outcome_type":               outcome_type,
        "primary_method_confirmed":   base_plan.get("primary_method"),
        "primary_method_rationale":   rationale,
        "secondary_analyses":         secondary,
        "specific_considerations":    specific_considerations[:5],
        "recommended_software":       recommended_sw,
        "sample_size_note":           sample_size_note
    }


# ============================================================
# STEP 3: GENERATE R CODE TEMPLATE
# ============================================================

def generate_r_code_template(research_type: str, customisation: Dict) -> str:
    """The R template for this research type and outcome type (r_templates.py)."""
    return r_template(research_type, customisation.get("outcome_type", ""))


# ============================================================
# STEP 4: BUILD REPORTING CHECKLIST
# ============================================================

def build_reporting_checklist(research_type: str, checklist: str) -> List[Dict]:
    """
    Builds a statistical reporting checklist specific to
    the research type and methodology standard.
    """
    is_completed_rct = research_type == "RCT_COMPLETED"
    if research_type == "RCT_COMPLETED":
        research_type = "RCT"   # trial-level statistical reporting, same as the RCT
    if research_type == "UMBRELLA_REVIEW":
        # An overview of reviews re-reports the reviews' results; it runs no
        # new inferential tests, so p-value / test-specification items do not
        # apply (PRIOR 2022 Items 15a, 19a).
        common = [
            {"item": "Report the number of records screened, assessed and included, ideally with a flow diagram (PRIOR 2022 Item 15a)", "mandatory": True},
            {"item": "State analysis software and version used", "mandatory": False},
        ]
    elif research_type == "SCOPING_REVIEW":
        # Scoping reviews map the breadth of evidence descriptively/thematically —
        # they never compute p-values, effect sizes, or run inferential statistical
        # tests, so those "common" items would misrepresent PRISMA-ScR requirements.
        common = [
            {"item": "Report number of sources at each stage of the PRISMA-ScR flow", "mandatory": True},
            {"item": "State analysis software and version used", "mandatory": True},
        ]
    else:
        common = [
            {"item": "If p-values are reported, give exact values (not just p<0.05)", "mandatory": False},
            {"item": "Report effect sizes with 95% confidence intervals", "mandatory": True},
            {"item": "Specify all statistical tests used a priori", "mandatory": True},
            {"item": "Report number of participants at each analysis stage", "mandatory": True},
            {"item": "State statistical software and version used", "mandatory": True},
        ]

    specific = {
        "META_ANALYSIS": [
            {"item": "Report I² statistic for heterogeneity", "mandatory": True},
            {"item": "Report τ² (tau-squared) estimate", "mandatory": True},
            {"item": "Report forest plot with individual and pooled estimates", "mandatory": True},
            {"item": "Report funnel plot and publication bias test (only if ≥10 studies)", "mandatory": False},
            {"item": "Report sensitivity analysis results", "mandatory": True},
            {"item": "Report subgroup analyses if conducted", "mandatory": False},
        ],
        "RCT": [
            {"item": f"Report the {'actual' if is_completed_rct else 'planned'} participant flow diagram", "mandatory": True},
            {"item": "Report baseline characteristics (Table 1)", "mandatory": True},
            {"item": "Report primary and secondary outcomes", "mandatory": True},
            {"item": "Define who is included in each analysis and in which group, e.g. all randomised participants (CONSORT 2025 Item 21b)", "mandatory": True},
            {"item": "Report adverse events", "mandatory": True},
            {"item": "Report ICC if reliability was assessed", "mandatory": False},
        ],
        "COHORT_STUDY": [
            {"item": "Report unadjusted and confounder-adjusted estimates with their precision (STROBE 16a)", "mandatory": True},
            {"item": "Make clear which confounders were adjusted for and why (STROBE 16a)", "mandatory": True},
            {"item": "Summarise follow-up time — average and total (STROBE 14c)", "mandatory": True},
            {"item": "Report numbers of outcome events or summary measures over time (STROBE 15)", "mandatory": True},
            {"item": "Consider translating relative risk into absolute risk for a meaningful time period (STROBE 16c)", "mandatory": False},
            {"item": "Report Kaplan-Meier curves for time-to-event outcomes", "mandatory": False},
            {"item": "Report the proportional hazards assumption check, if a Cox model was used", "mandatory": False},
            {"item": "Report missing data handling and how loss to follow-up was addressed (STROBE 12c, 12d)", "mandatory": True},
        ],
        "SYSTEMATIC_REVIEW": [
            {"item": "Report PRISMA flow diagram counts", "mandatory": True},
            {"item": "Report study characteristics table", "mandatory": True},
            {"item": "Report risk of bias assessment", "mandatory": True},
            {"item": "Report narrative synthesis following SWiM guidelines", "mandatory": True},
        ],
        "SCOPING_REVIEW": [
            {"item": "Report PRISMA-ScR flow diagram counts", "mandatory": True},
            {"item": "Report charting table of included sources", "mandatory": True},
            {"item": "Report thematic categorisation", "mandatory": True},
        ],
        "UMBRELLA_REVIEW": [
            {"item": "Report the risk of bias / quality assessment of each included review, e.g. AMSTAR 2 overall confidence ratings (PRIOR 2022 Item 18a)", "mandatory": True},
            {"item": "Report the extent of primary-study overlap across reviews, e.g. citation matrix and CCA (PRIOR 2022 Item 17)", "mandatory": True},
            {"item": "Report certainty of evidence for each outcome, collected or assessed anew, e.g. GRADE (PRIOR 2022 Item 21)", "mandatory": True},
            {"item": "Report each review's summary estimate and its precision where meta-analyses were done (PRIOR 2022 Item 19a)", "mandatory": True},
        ]
    }

    type_items = specific.get(research_type, [])
    return common + type_items


# ============================================================
# MAIN FUNCTION — Full Statistical Synthesizer
# ============================================================

def run_statistical_synthesizer(
    summary:            Dict,
    playbook:           Dict,
    framework_elements: Dict,
    outcome_type:       str = ""
) -> Dict:
    """
    Main function — generates the complete statistical analysis plan.
    `outcome_type` is one of OUTCOME_LABELS, chosen by the researcher.
    """
    print(f"\n{'='*60}")
    print(f"ASTRA-PUB: STATISTICAL SYNTHESIZER — Objective 5")
    print(f"{'='*60}")

    research_type = playbook.get("research_id", "SYSTEMATIC_REVIEW")
    checklist     = playbook.get("checklist", "PRISMA 2020")
    if research_type in NO_OUTCOME_TYPE:
        outcome_type = "not_applicable"
    elif outcome_type not in OUTCOME_LABELS:
        outcome_type = ""   # not chosen: the plan stays general and says so

    print(f"  Research Type : {playbook.get('research_label')}")
    print(f"  Checklist     : {checklist}")
    print(f"{'='*60}\n")

    # Step 1: Select base plan
    print("📊 Selecting base analysis plan...")
    base_plan = select_base_plan(research_type, outcome_type)
    print(f"  ✅ Base method: {base_plan.get('primary_method')}")

    # Step 2: Customise
    print("🔍 Customising plan for your specific research...")
    customisation = customise_analysis_plan(
        summary, playbook, framework_elements, base_plan, outcome_type
    )
    print(f"  ✅ Outcome type: {customisation.get('outcome_type')}")
    print(f"  ✅ Method: {customisation.get('primary_method_confirmed')}")
    print(f"  ✅ Software: {customisation.get('recommended_software')}")

    # Step 3: Generate R code template
    print("💻 Generating R code template...")
    r_code = generate_r_code_template(research_type, customisation)
    print(f"  ✅ R code template ready")

    # Step 4: Build reporting checklist
    print("📋 Building statistical reporting checklist...")
    reporting_checklist = build_reporting_checklist(research_type, checklist)
    mandatory = sum(1 for item in reporting_checklist if item["mandatory"])
    print(f"  ✅ {len(reporting_checklist)} items ({mandatory} mandatory)")

    result = {
        "research_title":   summary.get("title"),
        "research_type":    research_type,
        "checklist":        checklist,
        "base_plan": {
            "primary_method":  base_plan.get("primary_method"),
            "effect_measures": base_plan.get("effect_measures", []),
            "heterogeneity":   base_plan.get("heterogeneity"),
            "software":        base_plan.get("software", []),
            "icc_model":       base_plan.get("icc_model"),
            "mixed_model":     base_plan.get("mixed_model"),
            "key_tests":       base_plan.get("key_tests", [])
        },
        "customisation":         customisation,
        "r_code_template":       r_code,
        "reporting_checklist":   reporting_checklist
    }

    print(f"\n{'='*60}")
    print(f"STATISTICAL SYNTHESIZER COMPLETE")
    print(f"  Primary Method   : {customisation.get('primary_method_confirmed')}")
    print(f"  Outcome Type     : {customisation.get('outcome_type')}")
    print(f"  Software         : {customisation.get('recommended_software')}")
    print(f"  Reporting Items  : {len(reporting_checklist)}")
    print(f"{'='*60}\n")

    return result


# ============================================================
# STANDALONE TEST
# ============================================================

if __name__ == "__main__":
    test_summary = {
        "title": "Mediterranean Diet Adherence and Cardiovascular Disease Risk Reduction in Adults Aged 40-70",
        "description": "A systematic review investigating Mediterranean diet on cardiovascular risk markers.",
        "keywords": ["Mediterranean diet", "cardiovascular disease", "LDL cholesterol", "blood pressure", "BMI"],
        "goal": "To determine whether Mediterranean diet reduces cardiovascular disease risk markers.",
        "value": "Clinical evidence for dietary intervention in cardiovascular prevention.",
        "framework": "Publication"
    }

    test_playbook = {
        "research_id":    "SYSTEMATIC_REVIEW",
        "research_label": "Systematic Review",
        "checklist":      "PRISMA 2020"
    }

    test_framework = {
        "framework":    "PICO",
        "population":   "Adults aged 40-70 with cardiovascular risk factors",
        "intervention": "Mediterranean diet",
        "comparison":   "Western diet",
        "outcome":      "LDL cholesterol, blood pressure, BMI"
    }

    result = run_statistical_synthesizer(test_summary, test_playbook, test_framework, "continuous")
    print(json.dumps(result, indent=2, ensure_ascii=False))