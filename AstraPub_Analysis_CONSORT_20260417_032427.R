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