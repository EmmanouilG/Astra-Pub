"""
ASTRA-PUB: STATISTICAL SYNTHESIZER — Objective 5
==================================================
Selects rigorous analysis plans based on research design and generates
ready-to-run R and Python code suitable for Q1 journal submission.

For each study type:
  PRISMA     → Meta-analysis: pooled effects, I², heterogeneity, forest plot
  PRISMA_SCR → Descriptive mapping: frequency tables, thematic analysis
  CONSORT    → RCT analysis: t-test/ANCOVA, NNT, power analysis
  STROBE     → Observational: Cox regression, logistic regression, HR
  HORIZON    → Not applicable (grant proposal — no statistical analysis)

Output per analysis:
  1. Recommended statistical approach (written methods section)
  2. R code (ready to run)
  3. Python code (ready to run)
  4. Q1 journal reporting standards

Run: python statistical_synthesizer.py
"""

import anthropic
import json
import os
import re
from typing import Dict
from datetime import datetime

# ============================================================
# CLAUDE API CALL
# ============================================================

def call_llm(prompt: str, max_tokens: int = 2000) -> str:
    client = anthropic.Anthropic(api_key=os.environ.get("ANTHROPIC_API_KEY"))
    response = client.messages.create(
        model="claude-sonnet-4-5",
        max_tokens=max_tokens,
        messages=[{"role": "user", "content": prompt}]
    )
    return response.content[0].text.strip()


# ============================================================
# STATIC ANALYSIS TEMPLATES — One per study type
# Contains: approach, R code, Python code, reporting standards
# ============================================================

ANALYSIS_TEMPLATES = {

    "PRISMA": {
        "analysis_type": "Meta-Analysis",
        "primary_tests": ["Pooled effect size (OR/SMD/MD)", "Heterogeneity (I², Q-test, tau²)", "Publication bias (Egger's test, funnel plot)"],
        "r_code": '''
# ============================================================
# ASTRA-PUB: Meta-Analysis Code (PRISMA 2020)
# Package: meta, metafor
# ============================================================

# Install if needed:
# install.packages(c("meta", "metafor", "dmetar"))

library(meta)
library(metafor)

# ── 1. Load your data from vFINAL Excel ────────────────────
# Required columns: author, year, n_treatment, n_control,
#                   mean_treatment, sd_treatment,
#                   mean_control, sd_control
# For binary outcomes use: events_treatment, n_treatment,
#                           events_control, n_control

data <- read.csv("vFINAL_extraction.csv")

# ── 2. Continuous outcomes (SMD) ───────────────────────────
meta_smd <- metacont(
  n.e    = n_treatment,
  mean.e = mean_treatment,
  sd.e   = sd_treatment,
  n.c    = n_control,
  mean.c = mean_control,
  sd.c   = sd_control,
  studlab = paste(author, year),
  data    = data,
  sm      = "SMD",          # Standardised Mean Difference
  method.smd = "Hedges",    # Hedges g (preferred for small samples)
  random  = TRUE,           # Random effects model
  fixed   = FALSE
)

# ── 3. Binary outcomes (OR) ────────────────────────────────
# meta_or <- metabin(
#   event.e = events_treatment,
#   n.e     = n_treatment,
#   event.c = events_control,
#   n.c     = n_control,
#   studlab = paste(author, year),
#   data    = data,
#   sm      = "OR",
#   method  = "MH",         # Mantel-Haenszel
#   random  = TRUE
# )

# ── 4. Results summary ─────────────────────────────────────
summary(meta_smd)
# Key outputs:
#   SMD [95% CI], p-value
#   I² (heterogeneity %), tau² (between-study variance)
#   Q-test p-value

# ── 5. Forest plot ─────────────────────────────────────────
forest(meta_smd,
  sortvar  = TE,            # Sort by effect size
  label.e  = "Treatment",
  label.c  = "Control",
  col.diamond = "steelblue",
  main = "Forest Plot — Meta-Analysis"
)

# ── 6. Publication bias ────────────────────────────────────
funnel(meta_smd, main = "Funnel Plot")
metabias(meta_smd, method.bias = "Egger")  # Egger's test

# ── 7. Subgroup analysis (if applicable) ──────────────────
# meta_sub <- update(meta_smd, subgroup = data$subgroup_var)
# forest(meta_sub)

# ── 8. Sensitivity analysis ────────────────────────────────
# Leave-one-out
metainf(meta_smd)
''',
        "python_code": '''
# ============================================================
# ASTRA-PUB: Meta-Analysis Code (PRISMA 2020)
# Package: pymare, scipy, matplotlib
# ============================================================

# pip install pandas numpy scipy matplotlib pymare

import pandas as pd
import numpy as np
from scipy import stats
import matplotlib.pyplot as plt
import matplotlib.patches as mpatches

# ── 1. Load data ────────────────────────────────────────────
df = pd.read_csv("vFINAL_extraction.csv")
# Required columns: author, year, effect_size, se (standard error)
# OR: n_treatment, mean_treatment, sd_treatment,
#     n_control,   mean_control,   sd_control

# ── 2. Calculate SMD (Hedges g) if raw data available ──────
def hedges_g(n1, m1, s1, n2, m2, s2):
    """Calculate Hedges g effect size."""
    pooled_sd = np.sqrt(((n1-1)*s1**2 + (n2-1)*s2**2) / (n1+n2-2))
    d = (m1 - m2) / pooled_sd
    # Correction factor J
    df_val = n1 + n2 - 2
    J = 1 - (3 / (4*df_val - 1))
    g = d * J
    se = np.sqrt((n1+n2)/(n1*n2) + g**2/(2*(n1+n2-2)))
    return g, se

# ── 3. Random Effects Meta-Analysis (DerSimonian-Laird) ────
def random_effects_meta(effects, ses):
    """DerSimonian-Laird random effects meta-analysis."""
    weights_fe  = 1 / ses**2                    # Fixed-effect weights
    theta_fe    = np.sum(weights_fe * effects) / np.sum(weights_fe)

    # Q statistic (heterogeneity)
    Q = np.sum(weights_fe * (effects - theta_fe)**2)
    df = len(effects) - 1
    p_Q = 1 - stats.chi2.cdf(Q, df)

    # I² statistic
    C = np.sum(weights_fe) - np.sum(weights_fe**2) / np.sum(weights_fe)
    tau2 = max(0, (Q - df) / C)                 # Between-study variance
    I2 = max(0, (Q - df) / Q * 100)

    # Random effects weights
    weights_re  = 1 / (ses**2 + tau2)
    theta_re    = np.sum(weights_re * effects) / np.sum(weights_re)
    se_re       = np.sqrt(1 / np.sum(weights_re))
    ci_lower    = theta_re - 1.96 * se_re
    ci_upper    = theta_re + 1.96 * se_re
    z           = theta_re / se_re
    p_value     = 2 * (1 - stats.norm.cdf(abs(z)))

    return {
        "pooled_effect": round(theta_re, 3),
        "ci_lower":      round(ci_lower, 3),
        "ci_upper":      round(ci_upper, 3),
        "p_value":       round(p_value, 4),
        "I2":            round(I2, 1),
        "tau2":          round(tau2, 4),
        "Q":             round(Q, 3),
        "Q_p":           round(p_Q, 4)
    }

# ── 4. Run analysis ─────────────────────────────────────────
effects = df["effect_size"].values
ses     = df["se"].values
results = random_effects_meta(effects, ses)

print("=" * 50)
print("META-ANALYSIS RESULTS")
print("=" * 50)
print(f"Pooled Effect (SMD): {results['pooled_effect']} "
      f"[{results['ci_lower']}, {results['ci_upper']}]")
print(f"p-value: {results['p_value']}")
print(f"I²: {results['I2']}%  tau²: {results['tau2']}")
print(f"Q: {results['Q']}  Q p-value: {results['Q_p']}")

# ── 5. Forest Plot ──────────────────────────────────────────
def forest_plot(df, results):
    fig, ax = plt.subplots(figsize=(10, len(df)*0.5 + 2))
    y_pos   = list(range(len(df), 0, -1))

    for i, (_, row) in enumerate(df.iterrows()):
        ci_l = row["effect_size"] - 1.96 * row["se"]
        ci_u = row["effect_size"] + 1.96 * row["se"]
        ax.plot([ci_l, ci_u], [y_pos[i], y_pos[i]], "b-", linewidth=1.5)
        ax.plot(row["effect_size"], y_pos[i], "bs", markersize=8)

    # Pooled diamond
    diamond_x = [results["ci_lower"], results["pooled_effect"],
                 results["ci_upper"], results["pooled_effect"]]
    diamond_y = [0, 0.3, 0, -0.3]
    ax.fill(diamond_x, diamond_y, color="steelblue")

    ax.axvline(x=0, color="black", linestyle="--", linewidth=0.8)
    ax.set_yticks(y_pos)
    ax.set_yticklabels([f"{r.author} ({r.year})" for _, r in df.iterrows()])
    ax.set_xlabel("Effect Size (SMD)")
    ax.set_title(f"Forest Plot  |  I²={results['I2']}%  "
                 f"SMD={results['pooled_effect']} [{results['ci_lower']}, {results['ci_upper']}]")
    plt.tight_layout()
    plt.savefig("forest_plot.png", dpi=300, bbox_inches="tight")
    plt.show()
    print("  ✅ Forest plot saved: forest_plot.png")

forest_plot(df, results)

# ── 6. Egger Test (Publication Bias) ───────────────────────
def eggers_test(effects, ses):
    """Egger's test for publication bias."""
    precision = 1 / ses
    slope, intercept, r, p, se = stats.linregress(precision, effects / ses)
    print(f"Egger's test: intercept={intercept:.3f}, p={p:.4f}")
    if p < 0.05:
        print("  ⚠️  Significant publication bias detected")
    else:
        print("  ✅ No significant publication bias")

eggers_test(effects, ses)
''',
        "reporting_standard": "Report: pooled SMD/OR [95% CI], I² (%), tau², Q-test p-value, Egger's test. Interpret I²: <25% low, 25-75% moderate, >75% high heterogeneity. PRISMA 2020 compliant."
    },

    "PRISMA_SCR": {
        "analysis_type": "Descriptive Mapping & Thematic Synthesis",
        "primary_tests": ["Frequency tables by study design", "Thematic categorization", "Evidence gap mapping"],
        "r_code": '''
# ============================================================
# ASTRA-PUB: Scoping Review Analysis (PRISMA-ScR)
# No meta-analysis — descriptive mapping only
# ============================================================

library(tidyverse)
library(ggplot2)

# ── 1. Load charted data ────────────────────────────────────
data <- read.csv("vFINAL_extraction.csv")
# Columns: author, year, country, study_design, population, key_findings

# ── 2. Frequency tables ─────────────────────────────────────
cat("Study Design Distribution:\\n")
print(table(data$study_design))

cat("\\nCountry Distribution:\\n")
print(sort(table(data$country), decreasing=TRUE))

cat("\\nPublication Year Trend:\\n")
print(table(data$year))

# ── 3. Publication trend plot ──────────────────────────────
ggplot(data, aes(x=year)) +
  geom_bar(fill="steelblue") +
  labs(title="Publication Trend Over Time",
       x="Year", y="Number of Studies") +
  theme_minimal()

# ── 4. Study design pie chart ──────────────────────────────
design_counts <- as.data.frame(table(data$study_design))
ggplot(design_counts, aes(x="", y=Freq, fill=Var1)) +
  geom_bar(stat="identity", width=1) +
  coord_polar("y") +
  labs(title="Study Design Distribution", fill="Design") +
  theme_void()
''',
        "python_code": '''
# ============================================================
# ASTRA-PUB: Scoping Review Analysis (PRISMA-ScR)
# No meta-analysis — descriptive mapping only
# ============================================================

import pandas as pd
import matplotlib.pyplot as plt

# ── 1. Load data ────────────────────────────────────────────
df = pd.read_csv("vFINAL_extraction.csv")

# ── 2. Frequency tables ─────────────────────────────────────
print("Study Design Distribution:")
print(df["study_design"].value_counts())
print("\\nTop Countries:")
print(df["country"].value_counts().head(10))
print("\\nYear Range:", df["year"].min(), "–", df["year"].max())

# ── 3. Publication trend ────────────────────────────────────
df["year"].value_counts().sort_index().plot(
    kind="bar", color="steelblue",
    title="Publication Trend Over Time"
)
plt.xlabel("Year")
plt.ylabel("Number of Studies")
plt.tight_layout()
plt.savefig("publication_trend.png", dpi=300)
plt.show()

# ── 4. Study design distribution ───────────────────────────
df["study_design"].value_counts().plot(
    kind="pie", autopct="%1.1f%%",
    title="Study Design Distribution"
)
plt.tight_layout()
plt.savefig("study_designs.png", dpi=300)
plt.show()
print("  ✅ Charts saved.")
''',
        "reporting_standard": "Report: total studies charted, study design frequencies, geographic distribution, publication year range. Narrative synthesis only — no pooled statistics. PRISMA-ScR 2018 compliant."
    },

    "CONSORT": {
        "analysis_type": "RCT Analysis",
        "primary_tests": ["Primary outcome: t-test or ANCOVA", "Effect size: Cohen's d", "NNT (Number Needed to Treat)", "Power analysis"],
        "r_code": '''
# ============================================================
# ASTRA-PUB: RCT Analysis (CONSORT 2010)
# ============================================================

library(effsize)
library(pwr)

# ── 1. Load data ────────────────────────────────────────────
data <- read.csv("vFINAL_RCT.csv")
# Columns: participant_id, group (treatment/control),
#          outcome_baseline, outcome_followup, covariates

# ── 2. Primary outcome — ANCOVA (preferred over t-test for RCTs)
model <- lm(outcome_followup ~ group + outcome_baseline, data=data)
summary(model)
# Report: group coefficient, 95% CI, p-value

# ── 3. Cohen's d effect size ───────────────────────────────
treatment <- data$outcome_followup[data$group == "treatment"]
control   <- data$outcome_followup[data$group == "control"]
cohen.d(treatment, control)

# ── 4. NNT (for binary outcomes) ──────────────────────────
# CER <- mean(data$event[data$group == "control"])
# EER <- mean(data$event[data$group == "treatment"])
# ARR <- CER - EER
# NNT <- 1 / ARR
# cat("NNT:", round(NNT, 1))

# ── 5. Power analysis (post-hoc) ───────────────────────────
pwr.t.test(
  n   = nrow(data)/2,
  d   = NULL,         # Cohen d — fill from step 3
  sig.level = 0.05,
  power = 0.80,
  type = "two.sample"
)
''',
        "python_code": '''
# ============================================================
# ASTRA-PUB: RCT Analysis (CONSORT 2010)
# ============================================================

import pandas as pd
import numpy as np
from scipy import stats
from statsmodels.formula.api import ols

# ── 1. Load data ────────────────────────────────────────────
df = pd.read_csv("vFINAL_RCT.csv")

# ── 2. ANCOVA — primary outcome ────────────────────────────
model   = ols("outcome_followup ~ C(group) + outcome_baseline", data=df).fit()
print(model.summary())

# ── 3. Cohen d ─────────────────────────────────────────────
tx  = df[df["group"]=="treatment"]["outcome_followup"]
ctrl= df[df["group"]=="control"]["outcome_followup"]
pooled_sd = np.sqrt((tx.std()**2 + ctrl.std()**2) / 2)
d = (tx.mean() - ctrl.mean()) / pooled_sd
print(f"Cohen d = {d:.3f}")
print(f"Interpretation: {'small' if abs(d)<0.5 else 'medium' if abs(d)<0.8 else 'large'}")

# ── 4. Independent t-test ───────────────────────────────────
t_stat, p_val = stats.ttest_ind(tx, ctrl)
print(f"t={t_stat:.3f}, p={p_val:.4f}")
ci = stats.t.interval(0.95, len(tx)+len(ctrl)-2,
                       loc=tx.mean()-ctrl.mean(),
                       scale=stats.sem(np.concatenate([tx,ctrl])))
print(f"95% CI: [{ci[0]:.3f}, {ci[1]:.3f}]")
''',
        "reporting_standard": "Report: group means ± SD, mean difference [95% CI], p-value, Cohen's d. Use ANCOVA adjusting for baseline. Report power and sample size justification. CONSORT 2010 compliant."
    },

    "STROBE": {
        "analysis_type": "Observational / Cohort Analysis",
        "primary_tests": ["Cox proportional hazards regression (time-to-event)", "Logistic regression (binary outcomes)", "Hazard Ratio with 95% CI", "Kaplan-Meier survival curves"],
        "r_code": '''
# ============================================================
# ASTRA-PUB: Cohort / Observational Analysis (STROBE 2007)
# ============================================================

library(survival)
library(survminer)
library(tableone)

# ── 1. Load data ────────────────────────────────────────────
data <- read.csv("vFINAL_cohort.csv")
# Columns: time, event (1=occurred, 0=censored),
#          exposure, age, sex, bmi, smoking (confounders)

# ── 2. Table 1 — Baseline characteristics ─────────────────
vars     <- c("age", "sex", "bmi", "smoking")
table1   <- CreateTableOne(vars=vars, strata="exposure", data=data)
print(table1, smd=TRUE)   # SMD for balance assessment

# ── 3. Kaplan-Meier survival curve ─────────────────────────
km_fit   <- survfit(Surv(time, event) ~ exposure, data=data)
ggsurvplot(km_fit,
  data     = data,
  pval     = TRUE,
  conf.int = TRUE,
  risk.table = TRUE,
  title    = "Kaplan-Meier Survival Curve"
)

# ── 4. Cox proportional hazards model ──────────────────────
cox_model <- coxph(
  Surv(time, event) ~ exposure + age + sex + bmi + smoking,
  data = data
)
summary(cox_model)
# Report: HR [95% CI], p-value for each predictor

# ── 5. Check proportional hazards assumption ───────────────
cox.zph(cox_model)  # p < 0.05 = violation of assumption

# ── 6. Logistic regression (binary outcome) ────────────────
# log_model <- glm(event ~ exposure + age + sex + bmi,
#                  data=data, family=binomial)
# exp(cbind(OR=coef(log_model), confint(log_model)))
''',
        "python_code": '''
# ============================================================
# ASTRA-PUB: Cohort / Observational Analysis (STROBE 2007)
# ============================================================

import pandas as pd
import numpy as np
from lifelines import CoxPHFitter, KaplanMeierFitter
import matplotlib.pyplot as plt

# ── 1. Load data ────────────────────────────────────────────
df = pd.read_csv("vFINAL_cohort.csv")
# Columns: time, event, exposure, age, sex, bmi, smoking

# ── 2. Kaplan-Meier curves ──────────────────────────────────
kmf = KaplanMeierFitter()
fig, ax = plt.subplots(figsize=(8, 5))

for group in df["exposure"].unique():
    mask = df["exposure"] == group
    kmf.fit(df[mask]["time"], df[mask]["event"], label=f"Exposure={group}")
    kmf.plot_survival_function(ax=ax, ci_show=True)

ax.set_title("Kaplan-Meier Survival Curves")
ax.set_xlabel("Time")
ax.set_ylabel("Survival Probability")
plt.tight_layout()
plt.savefig("km_curve.png", dpi=300)
plt.show()
print("  ✅ KM curve saved: km_curve.png")

# ── 3. Cox proportional hazards ────────────────────────────
cph = CoxPHFitter()
cph.fit(df[["time","event","exposure","age","sex","bmi","smoking"]],
        duration_col="time", event_col="event")
cph.print_summary()
# Key output: exp(coef) = Hazard Ratio, [0.95 lower, 0.95 upper], p

# ── 4. Logistic regression (binary outcome) ─────────────────
from statsmodels.formula.api import logit
log_model = logit("event ~ exposure + age + sex + bmi", data=df).fit()
print(log_model.summary())
# Odds Ratios:
import numpy as np
print("Odds Ratios:")
print(np.exp(log_model.params))
''',
        "reporting_standard": "Report: HR [95% CI], adjusted and unadjusted estimates, Kaplan-Meier curves, log-rank test p-value. Include Table 1 baseline characteristics with SMD. STROBE 2007 compliant."
    },

    "HORIZON": {
        "analysis_type": "Not Applicable — Grant Proposal",
        "primary_tests": ["No statistical analysis required", "Power calculation for proposed study", "Budget justification figures"],
        "r_code": "# No statistical analysis required for grant proposals.\n# Include power analysis for the PROPOSED study design instead.\n\nlibrary(pwr)\n# Example: power calculation for proposed RCT\npwr.t.test(d=0.5, sig.level=0.05, power=0.80, type='two.sample')\n# Outputs required sample size per group",
        "python_code": "# No statistical analysis required for grant proposals.\nfrom scipy.stats import norm\nimport numpy as np\n\n# Power calculation for proposed study\ndef sample_size(effect_size, alpha=0.05, power=0.80):\n    z_alpha = norm.ppf(1 - alpha/2)\n    z_beta  = norm.ppf(power)\n    n = ((z_alpha + z_beta) / effect_size) ** 2\n    return int(np.ceil(n))\n\nn = sample_size(effect_size=0.5)\nprint(f'Required sample size per group: {n}')",
        "reporting_standard": "Include power analysis justifying proposed sample size. Report expected effect size from pilot data or literature. Horizon Europe compliant."
    }
}


# ============================================================
# CORE FUNCTION — Statistical Synthesizer
# ============================================================

def statistical_synthesizer(
    study_type: str,
    research_topic: str = "",
    sample_size: int = None,
    outcome_type: str = "continuous"
) -> Dict:
    """
    Generates a complete statistical analysis plan.

    Args:
        study_type    : from router (PRISMA, PRISMA_SCR, CONSORT, STROBE, HORIZON)
        research_topic: used to personalise the written methods section
        sample_size   : optional — used for power analysis commentary
        outcome_type  : "continuous", "binary", or "time-to-event"

    Returns:
        Dict with analysis_type, methods_section, r_code, python_code, reporting_standard
    """
    if study_type not in ANALYSIS_TEMPLATES:
        return {
            "error": f"No analysis plan for study type: {study_type}",
            "supported": list(ANALYSIS_TEMPLATES.keys())
        }

    template = ANALYSIS_TEMPLATES[study_type]

    # Generate AI-written methods section
    methods_section = _generate_methods_section(
        study_type, research_topic, template, sample_size, outcome_type
    )

    return {
        "study_type":         study_type,
        "research_topic":     research_topic or "Not specified",
        "analysis_type":      template["analysis_type"],
        "primary_tests":      template["primary_tests"],
        "outcome_type":       outcome_type,
        "sample_size":        sample_size,
        "methods_section":    methods_section,
        "r_code":             template["r_code"].strip(),
        "python_code":        template["python_code"].strip(),
        "reporting_standard": template["reporting_standard"],
        "generated_at":       datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    }


def _generate_methods_section(
    study_type: str,
    topic: str,
    template: Dict,
    sample_size: int,
    outcome_type: str
) -> str:
    """
    Uses Claude to write a Q1 journal-ready methods section.
    """
    sample_info = f"Sample size: {sample_size}" if sample_size else "Sample size: not specified"
    tests = ", ".join(template["primary_tests"])

    prompt = f"""
You are Astra-Pub Statistical Synthesizer. Write a concise, Q1 journal-ready
statistical methods section for the following study.

Study Type    : {study_type} ({template['analysis_type']})
Research Topic: {topic if topic else 'General study'}
Outcome Type  : {outcome_type}
{sample_info}
Statistical Tests: {tests}

Requirements:
- Write in past tense, third person, formal academic English
- Include software recommendation (R or Python)
- Include significance threshold (α = 0.05)
- Include effect size measure appropriate for this design
- Maximum 150 words
- Do NOT use bullet points — write as continuous prose
"""
    try:
        return call_llm(prompt, max_tokens=300)
    except Exception as e:
        print(f"  ⚠️  Methods section generation failed: {e}")
        return f"Statistical analysis was conducted using {template['analysis_type']} methods appropriate for {study_type} study designs. Significance was set at α = 0.05."


# ============================================================
# DISPLAY FUNCTION
# ============================================================

def display_analysis_plan(plan: Dict) -> None:
    """Prints the analysis plan in readable format."""

    if "error" in plan:
        print(f"❌ {plan['error']}")
        return

    print(f"\n{'='*70}")
    print(f"ASTRA-PUB: STATISTICAL ANALYSIS PLAN")
    print(f"{'='*70}")
    print(f"  Study Type      : {plan['study_type']}")
    print(f"  Analysis Type   : {plan['analysis_type']}")
    print(f"  Topic           : {plan['research_topic']}")
    print(f"  Outcome Type    : {plan['outcome_type']}")
    print(f"  Generated       : {plan['generated_at']}")
    print(f"{'='*70}")

    print(f"\n📊 PRIMARY STATISTICAL TESTS:")
    for test in plan["primary_tests"]:
        print(f"   • {test}")

    print(f"\n📝 METHODS SECTION (Q1 Journal Ready):")
    print(f"{'─'*50}")
    print(f"{plan['methods_section']}")

    print(f"\n{'─'*50}")
    print(f"📋 REPORTING STANDARD:")
    print(f"   {plan['reporting_standard']}")

    print(f"\n{'─'*50}")
    print(f"💻 R CODE: (saved to file)")
    print(f"💻 PYTHON CODE: (saved to file)")
    print(f"{'='*70}\n")


# ============================================================
# SAVE FUNCTION
# ============================================================

def save_analysis_plan(plan: Dict) -> str:
    """Saves full analysis plan to JSON and code files."""
    timestamp   = datetime.now().strftime("%Y%m%d_%H%M%S")
    study_type  = plan.get("study_type", "UNKNOWN")

    # Save JSON (full plan)
    json_file = f"AstraPub_StatPlan_{study_type}_{timestamp}.json"
    save_dict = {k: v for k, v in plan.items()
                 if k not in ["r_code", "python_code"]}
    with open(json_file, "w", encoding="utf-8") as f:
        json.dump(save_dict, f, indent=2, ensure_ascii=False)

    # Save R code
    r_file = f"AstraPub_Analysis_{study_type}_{timestamp}.R"
    with open(r_file, "w", encoding="utf-8") as f:
        f.write(plan["r_code"])

    # Save Python code
    py_file = f"AstraPub_Analysis_{study_type}_{timestamp}.py"
    with open(py_file, "w", encoding="utf-8") as f:
        f.write(plan["python_code"])

    print(f"  📄 Plan saved   : {json_file}")
    print(f"  📄 R code saved : {r_file}")
    print(f"  📄 Py code saved: {py_file}")
    return json_file


# ============================================================
# STANDALONE TEST
# ============================================================

if __name__ == "__main__":
    print("=" * 70)
    print("STATISTICAL SYNTHESIZER TEST — Objective 5")
    print("=" * 70)

    tests = [
        {
            "study_type":     "PRISMA",
            "research_topic": "mindfulness-based interventions for anxiety in adolescents",
            "sample_size":    None,
            "outcome_type":   "continuous"
        },
        {
            "study_type":     "CONSORT",
            "research_topic": "CBT vs mindfulness for depression",
            "sample_size":    120,
            "outcome_type":   "continuous"
        },
        {
            "study_type":     "STROBE",
            "research_topic": "cardiovascular risk in type 2 diabetes",
            "sample_size":    5102,
            "outcome_type":   "time-to-event"
        },
        {
            "study_type":     "PRISMA_SCR",
            "research_topic": "digital health tools for mental health",
            "sample_size":    None,
            "outcome_type":   "descriptive"
        }
    ]

    for i, t in enumerate(tests, 1):
        print(f"\n[Test {i}] {t['study_type']} — {t['research_topic']}")
        plan = statistical_synthesizer(**t)
        display_analysis_plan(plan)
        save_analysis_plan(plan)

    print("=" * 70)
    print("STATISTICAL SYNTHESIZER TEST COMPLETE")
    print("=" * 70)