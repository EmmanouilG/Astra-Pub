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