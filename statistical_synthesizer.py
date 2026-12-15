import json
import re
from typing import Dict, List
from llm_client import call_llm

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
            "Funnel plot + Egger's test for publication bias — only if ≥10 studies (Cochrane §10.4.3.1)",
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
        "icc_model":         "ICC (2,1) — two-way mixed model, absolute agreement — for reliability of outcome measures",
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
# OUTCOME TYPE MAP PER RESEARCH TYPE
# ============================================================

OUTCOME_TYPE_MAP = {
    "SYSTEMATIC_REVIEW": "mixed",
    "META_ANALYSIS":      "mixed",
    "SCOPING_REVIEW":     "mixed",
    "UMBRELLA_REVIEW":    "mixed",
    "RCT":                "mixed",
    "COHORT_STUDY":       "mixed"   # time-to-event, rate or risk — chosen by the outcome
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
        "Assess publication bias with a funnel plot and Egger's test ONLY if ≥10 studies (Cochrane §10.4.3.1); with fewer, the tests are underpowered — omit them or report the funnel descriptively. Egger's is also unreliable for OR/RR; prefer Harbord's or Peto's test for binary outcomes",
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

def select_base_plan(research_type: str) -> Dict:
    """
    Selects the base statistical analysis template
    for the given research type.
    """
    # A COMPLETED RCT (CONSORT) is analysed exactly like an RCT (the trial's own
    # ANCOVA/logistic/Cox analysis of the collected data) — reuse the RCT plan.
    if research_type == "RCT_COMPLETED":
        research_type = "RCT"
    template = ANALYSIS_TEMPLATES.get(research_type)
    if not template:
        return ANALYSIS_TEMPLATES["SYSTEMATIC_REVIEW"]
    return dict(template)


# ============================================================
# STEP 2: CUSTOMISE PLAN
# Now uses static maps + one focused Claude call for
# research-specific secondary analyses and considerations.
# ============================================================

def customise_analysis_plan(
    summary:            Dict,
    playbook:           Dict,
    framework_elements: Dict,
    base_plan:          Dict
) -> Dict:
    """
    Customises the statistical plan for the specific research.
    Uses static maps for reliability + Claude for specifics.
    """
    research_type = playbook.get("research_id", "SYSTEMATIC_REVIEW")

    # Get reliable static values
    outcome_type      = OUTCOME_TYPE_MAP.get(research_type, "mixed")
    recommended_sw    = SOFTWARE_MAP.get(research_type, "R")
    rationale         = RATIONALE_MAP.get(research_type, "Selected based on research design.")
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
Primary method: {base_plan.get('primary_method')}

Base your answer ONLY on the research details above. Do not invent or state any study data, effect size, or specific sample-size figure.

Return ONLY valid JSON:
{{"specific_considerations": ["consideration 1 specific to this research", "consideration 2 specific to this research"], "sample_size_note": "one sentence describing the APPROACH to determining sample size (what it depends on, e.g. expected effect size, power, number of studies) — do NOT state a specific number"}}"""

    specific_considerations = considerations.copy()
    sample_size_note = f"For {playbook.get('research_label', 'this research type')}, consult a statistician to determine required sample size based on expected effect size and desired power."

    try:
        raw = call_llm(prompt, max_tokens=300)
        json_match = re.search(r'\{.*\}', raw, re.DOTALL)
        if json_match:
            result = json.loads(json_match.group())
            if result.get("specific_considerations"):
                specific_considerations = result["specific_considerations"] + considerations
            if result.get("sample_size_note"):
                sample_size_note = result["sample_size_note"]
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
    """
    Generates a basic R code template for the analysis.
    """
    if research_type == "RCT_COMPLETED":
        research_type = "RCT"   # same single-trial analysis template as the RCT
    if research_type == "META_ANALYSIS":
        return """# Astra-Pub: Meta-Analysis R Template
# Install: install.packages(c("meta", "metafor", "dmetar"))

library(meta)
library(metafor)

# Load your extracted data (from vFINAL Excel)
# data <- read.xlsx("AstraPub_vFINAL.xlsx", sheet = "Data_Extraction")

# ── Pick the model that matches YOUR outcome type ──
#   Binary outcome (events / N, e.g. incidence) -> metabin (OR / RR)
#   Continuous outcome (means / SDs)             -> metacont (SMD / MD)

# ── Binary outcomes (OR / RR) ──
m.bin <- metabin(
  event.e = events_intervention,
  n.e     = n_intervention,
  event.c = events_control,
  n.c     = n_control,
  studlab = study_id,
  data    = data,
  sm      = "OR",          # or "RR" for risk ratio
  method  = "MH",          # Mantel-Haenszel (preferred for sparse / rare events)
  method.tau = "DL",       # DerSimonian-Laird
  random  = TRUE
)

# ── Continuous outcomes (SMD / MD) ──
m.cont <- metacont(
  n.e = n_intervention,
  mean.e = mean_intervention,
  sd.e = sd_intervention,
  n.c = n_control,
  mean.c = mean_control,
  sd.c = sd_control,
  studlab = study_id,
  data = data,
  sm = "SMD",          # or "MD" for mean difference
  method.tau = "DL",   # DerSimonian-Laird
  random = TRUE
)

# Set `m` to the model matching your outcome (binary -> m.bin, continuous -> m.cont)
m <- m.bin

# ── Forest plot ──
forest(m)

# ── Funnel plot + Egger's test — ONLY if >=10 studies ──
# With fewer than 10 studies these are underpowered and misleading
# (Cochrane Handbook section 10.4.3.1). For binary (OR / RR) outcomes prefer
# Harbord's or Peto's test over Egger's.
if (m$k >= 10) {
  funnel(m)
  metabias(m, method.bias = "egger")
} else {
  message("Publication-bias tests skipped: fewer than 10 studies (k = ", m$k, ").")
}

# ── Heterogeneity ──
# I2, tau2 and the Q-test are in: m$I2, m$tau2, m$Q, m$pval.Q

# ── Sensitivity analysis ──
metainf(m, pooled = "random")
"""

    elif research_type == "RCT":
        return """# Astra-Pub: RCT Analysis R Template
# Install: install.packages(c("lme4", "emmeans", "irr", "mice", "survival"))

library(lme4)
library(emmeans)
library(irr)       # for ICC
library(mice)      # for multiple imputation
library(survival)  # for Cox / Kaplan-Meier (time-to-event outcomes)

# Pick the model matching YOUR primary outcome type:
#   continuous    -> ANCOVA / Linear Mixed Model
#   binary        -> logistic (OR) or log-binomial (RR)
#   time-to-event -> Cox proportional hazards (HR)

# Load data (from vFINAL Excel)
# data <- read.xlsx("AstraPub_vFINAL.xlsx", sheet = "Data_Extraction")

# ── Primary Analysis: ANCOVA ──
model_ancova <- lm(outcome_post ~ outcome_pre + group, data = data)
summary(model_ancova)
emmeans(model_ancova, ~ group)

# ── Linear Mixed Model (repeated measures) ──
model_lmm <- lmer(
  outcome ~ time * group + (1 | participant_id),
  data = data_long,
  REML = TRUE
)
summary(model_lmm)

# Binary outcome: logistic regression (odds ratio)
model_logit <- glm(event ~ group, data = data, family = binomial)
exp(cbind(OR = coef(model_logit), confint(model_logit)))

# Binary outcome: log-binomial regression (risk ratio)
# if convergence fails, use modified Poisson (family = poisson) with robust SEs
model_rr <- glm(event ~ group, data = data, family = binomial(link = "log"))
exp(cbind(RR = coef(model_rr), confint(model_rr)))

# Time-to-event outcome: Cox proportional hazards (hazard ratio)
model_cox <- coxph(Surv(time, event) ~ group, data = data)
summary(model_cox)
survfit(Surv(time, event) ~ group, data = data)   # Kaplan-Meier curves

# ── ICC (reliability) — two-way mixed, absolute agreement ──
icc_data <- data[, c("rater1_score", "rater2_score")]
icc(icc_data, model = "twoway", type = "agreement", unit = "single")

# ── Missing Data: Multiple Imputation ──
imp <- mice(data, m = 5, method = "pmm", seed = 123)
fit <- with(imp, lm(outcome_post ~ outcome_pre + group))
pool(fit)
"""

    elif research_type == "COHORT_STUDY":
        return """# Astra-Pub: Cohort Study R Template
# Install: install.packages(c("survival", "survminer", "tableone"))

library(survival)
library(survminer)
library(tableone)

# Load data
# data <- read.xlsx("AstraPub_vFINAL.xlsx", sheet = "Data_Extraction")

# ── Table 1: Baseline characteristics ──
vars <- c("age", "sex", "bmi", "exposure")
table1 <- CreateTableOne(vars = vars, strata = "group", data = data)
print(table1, smd = TRUE)

# ── Kaplan-Meier survival curves ──
km_fit <- survfit(Surv(time, event) ~ group, data = data)
ggsurvplot(km_fit, data = data, risk.table = TRUE, pval = TRUE)

# ── Follow-up time (STROBE 14c) ──
summary(data$time); sum(data$time)   # average and total person-time

# Pick the block that matches the outcome (STROBE 16a: unadjusted AND adjusted).

# ── (a) Time-to-event: Cox regression → hazard ratio ──
cox_unadj <- coxph(Surv(time, event) ~ exposure, data = data)
cox_adj   <- coxph(Surv(time, event) ~ exposure + age + sex + bmi, data = data)
summary(cox_adj)
cox.zph(cox_adj)   # proportional hazards assumption

# ── (b) Event rates: Poisson with a person-time offset → incidence rate ratio ──
pois_adj <- glm(event ~ exposure + age + sex + bmi + offset(log(time)),
                family = poisson, data = data)
exp(cbind(IRR = coef(pois_adj), confint.default(pois_adj)))
# Over-dispersed counts: MASS::glm.nb(event ~ exposure + ... + offset(log(time)), data = data)

# ── (c) Risk over a fixed period: modified Poisson → risk ratio ──
# library(sandwich); library(lmtest)
rr_adj <- glm(event ~ exposure + age + sex + bmi, family = poisson, data = data)
# coeftest(rr_adj, vcov = vcovHC(rr_adj, type = "HC0"))   # robust SEs

# ── Absolute risk / rate difference (STROBE 16c) ──
rates <- aggregate(cbind(event, time) ~ exposure, data = data, FUN = sum)
rates$rate_per_1000py <- 1000 * rates$event / rates$time
rates
"""

    elif research_type == "SYSTEMATIC_REVIEW":
        return """# Astra-Pub: Systematic Review R Template
# For descriptive analysis and narrative synthesis support

library(readxl)
library(dplyr)
library(ggplot2)
library(tableone)

# Load extraction data
# data <- read_xlsx("AstraPub_vFINAL.xlsx", sheet = "Data_Extraction")

# ── Study characteristics ──
table(data$study_design)
table(data$country)
summary(data$year)
summary(data$sample_size)

# ── Table 1: Study characteristics ──
vars <- c("year", "study_design", "sample_size", "country")
CreateTableOne(vars = vars, data = data)

# ── Publication trend ──
ggplot(data, aes(x = year)) +
  geom_histogram(binwidth = 1, fill = "steelblue", colour = "white") +
  labs(title = "Publication Trend", x = "Year", y = "Count") +
  theme_minimal()

# ── Risk of bias summary ──
# table(data$risk_of_bias)

# ── Outcome summary by study ──
data %>%
  group_by(study_design) %>%
  summarise(
    n_studies    = n(),
    mean_n       = mean(sample_size, na.rm = TRUE),
    median_year  = median(year, na.rm = TRUE)
  )
"""

    elif research_type == "SCOPING_REVIEW":
        return """# Astra-Pub: Scoping Review R Template

library(readxl)
library(dplyr)
library(ggplot2)
library(janitor)   # clean_names(): make the vFINAL headers R-friendly

# Load charting data. The vFINAL workbook's charting sheet is named "Extraction".
# That sheet has a 4-row title banner + 1 blank row, so the real column headers are
# on row 6 -> skip = 5 lands read_xlsx on them. clean_names() then converts headers
# like "Country / setting" -> country_setting so the references below resolve.
data <- read_xlsx("AstraPub_vFINAL.xlsx", sheet = "Extraction", skip = 5) %>% clean_names()

# ── Frequency counts (map the breadth of the evidence) ──
table(data$study_design)
table(data$country_setting)

# ── Publication trend ──
# 'year' is not a separate charting column; derive it from the citation first:
# data <- data %>% mutate(year = as.integer(stringr::str_extract(citation, "[0-9]{4}")))
# ggplot(data, aes(x = year)) +
#   geom_bar(fill = "steelblue") +
#   labs(title = "Sources by Year", x = "Year", y = "Count") +
#   theme_minimal()

# ── Thematic categorisation ──
# Add a 'theme' column during charting, then tabulate:
# table(data$theme)

# ── Country mapping ──
data %>% count(country_setting, sort = TRUE)

# ── Reproducibility: analysis software + package versions ──
# Scoping reviews report HOW charted data were handled/summarised (PRISMA-ScR
# Item 13) and, per PRISMA 2020 / data-availability best practice, where/how the
# analysis is reproducible. Paste this output into the manuscript to state the
# exact software and package versions used.
sessionInfo()
"""

    elif research_type == "UMBRELLA_REVIEW":
        return """# Astra-Pub: Umbrella Review R Template
# The unit of synthesis is each INCLUDED REVIEW, not primary studies —
# no statistical re-pooling of primary data. This template covers what
# PRIOR 2022 asks an overview to report: the risk of bias / quality of each
# review (Item 18a — here AMSTAR 2 confidence), the extent of primary-study
# overlap (Item 17 — here the CCA), and certainty of evidence (Item 21 —
# here a GRADE summary-of-findings table). PRIOR does not mandate these
# particular tools; they are common choices.

library(readxl)
library(dplyr)
library(ggplot2)

# Load extraction data (one row per included review)
# data <- read_xlsx("AstraPub_vFINAL.xlsx", sheet = "Data_Extraction")

# ── AMSTAR-2 confidence tabulation ──
table(data$amstar2_confidence)
data %>%
  count(amstar2_confidence) %>%
  mutate(pct = round(100 * n / sum(n), 1))

# ── Corrected Covered Area (CCA) — primary study overlap ──
# Build the citation matrix from a long table with ONE ROW PER (review,
# primary study) pair, e.g. columns review_id and primary_study_id:
# overlap_long <- read_xlsx("AstraPub_vFINAL.xlsx", sheet = "Overlap")
overlap_matrix <- as.matrix(table(overlap_long$review_id, overlap_long$primary_study_id))
overlap_matrix[overlap_matrix > 1] <- 1   # a study counts once per review
# CCA = (N - r) / (r * c - r) * 100
# N = total citations (sum of 1s in the review x primary-study matrix)
# r = number of UNIQUE PRIMARY STUDIES, c = number of included reviews.
# (Pieper 2014: the correction subtracts r because each unique primary study
#  appears at least once.) overlap_matrix: rows = reviews, cols = primary
# studies, cells = 0/1 — so r = ncol (studies) and n_reviews = nrow (reviews).
r <- ncol(overlap_matrix)         # unique primary studies
n_reviews <- nrow(overlap_matrix) # included reviews (named, not `c`, which would mask base R's c())
N <- sum(overlap_matrix)
cca <- (N - r) / (r * n_reviews - r) * 100
cca  # Pieper et al. 2014 thresholds: slight <5%, moderate 5-10%, high 10-15%, very high >15%
# (CCA measures overlap, not heterogeneity.)

# Per-primary-study citation frequency (identifies heavily shared studies)
colSums(overlap_matrix) %>% sort(decreasing = TRUE)

# ── Structured narrative synthesis across reviews ──
# PRIOR/JBI: synthesise NARRATIVELY and tabulate the reviews side by side — do
# NOT vote-count or pool effect estimates across overlapping reviews (that
# double-counts the shared primary trials; see the CCA above). Present each
# review's effect estimate next to its AMSTAR-2 confidence and GRADE certainty,
# and read agreement in light of the overlap, not as independent corroboration.
# AMSTAR-2 confidence is ordinal — make it an ordered factor so desc() sorts by
# severity (High → Critically low), not alphabetically (its default for a string).
amstar2_levels <- c("Critically low confidence", "Low confidence",
                    "Moderate confidence", "High confidence")
data %>%
  mutate(amstar2_confidence = factor(amstar2_confidence, levels = amstar2_levels, ordered = TRUE)) %>%
  arrange(condition_domain, desc(amstar2_confidence)) %>%
  select(citation, condition_domain, overall_effect_estimate,
         amstar2_confidence, certainty_of_evidence)

# ── GRADE summary-of-findings table ──
grade_table <- data.frame(
  outcome              = character(),
  n_reviews            = integer(),
  amstar2_confidence   = character(),
  certainty_of_evidence = character(),   # GRADE: High / Moderate / Low / Very low
  summary_effect        = character()
)
# Populate one row per outcome/condition domain, then:
# print(grade_table)
"""

    else:
        return """# Astra-Pub: Descriptive Analysis R Template

library(readxl)
library(dplyr)
library(ggplot2)

# Load extraction data
# data <- read_xlsx("AstraPub_vFINAL.xlsx", sheet = "Data_Extraction")

# ── Study characteristics ──
table(data$study_design)
summary(data$year)
summary(data$sample_size)

# ── Publication trend ──
ggplot(data, aes(x = year)) +
  geom_histogram(binwidth = 1, fill = "steelblue") +
  labs(title = "Publication Trend", x = "Year", y = "Count")

# ── Summary table ──
data %>%
  group_by(study_design) %>%
  summarise(n = n(), mean_sample = mean(sample_size, na.rm = TRUE))
"""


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
    framework_elements: Dict
) -> Dict:
    """
    Main function — generates the complete statistical analysis plan.
    """
    print(f"\n{'='*60}")
    print(f"ASTRA-PUB: STATISTICAL SYNTHESIZER — Objective 5")
    print(f"{'='*60}")

    research_type = playbook.get("research_id", "SYSTEMATIC_REVIEW")
    checklist     = playbook.get("checklist", "PRISMA 2020")

    print(f"  Research Type : {playbook.get('research_label')}")
    print(f"  Checklist     : {checklist}")
    print(f"{'='*60}\n")

    # Step 1: Select base plan
    print("📊 Selecting base analysis plan...")
    base_plan = select_base_plan(research_type)
    print(f"  ✅ Base method: {base_plan.get('primary_method')}")

    # Step 2: Customise
    print("🔍 Customising plan for your specific research...")
    customisation = customise_analysis_plan(
        summary, playbook, framework_elements, base_plan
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

    result = run_statistical_synthesizer(test_summary, test_playbook, test_framework)
    print(json.dumps(result, indent=2, ensure_ascii=False))