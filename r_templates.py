# ============================================================
# ASTRA-PUB: R CODE TEMPLATES — Objective 5
# ------------------------------------------------------------
# One template per research type, holding only the code for the chosen type of
# primary outcome. The templates follow the files Astra-Pub really produces:
#   - the workbook AstraPub_vFINAL.xlsx has the sheets Screening, Access and
#     Extraction; the column headers of each sheet are on row 6 (skip = 5);
#   - a trial or a cohort study analyses its own participant data, which is
#     never in that workbook, so those templates read the researcher's data file.
# ============================================================

READ_WORKBOOK = '''library(readxl)
library(dplyr)
library(janitor)   # clean_names(): "Country / setting" becomes country_setting

# The sheet "Extraction" has its column headers on row 6, so skip = 5.
# In a submission package the same workbook is called vFINAL_Extraction.xlsx.
data <- read_excel("AstraPub_vFINAL.xlsx", sheet = "Extraction", skip = 5) %>% clean_names()
'''

SESSION = '''
# ── Software versions, to report in the manuscript ──
sessionInfo()
'''

# ── Reviews: numbers per study ─────────────────────────────────
# For each outcome type: the columns to add as extraction fields, the meta
# call (pooling) and the metafor call (effect per study, no pooling).
REVIEW_OUTCOMES = {
    "binary": {
        "what": "yes/no outcome: events and participants in each arm",
        "columns": ["events_intervention", "n_intervention", "events_control", "n_control"],
        "pool": '''m <- metabin(event.e = events_intervention, n.e = n_intervention,
             event.c = events_control,      n.c = n_control,
             studlab = citation, data = data,
             sm = "RR",            # risk ratio; use "OR" for the odds ratio
             method = "MH", method.tau = "DL", common = FALSE, random = TRUE)''',
        "each": '''es <- escalc(measure = "RR",   # risk ratio; use "OR" for the odds ratio
             ai = events_intervention, n1i = n_intervention,
             ci = events_control,      n2i = n_control,
             slab = citation, data = data)''',
        "bias": '''# Yes/no outcome: Harbord's or Peters' test, not Egger's (Cochrane Handbook, chapter 13)
  metabias(m, method.bias = "Peters")''',
        "ratio": True,
    },
    "continuous": {
        "what": "measurement: mean, standard deviation and participants in each arm",
        "columns": ["mean_intervention", "sd_intervention", "n_intervention", "mean_control", "sd_control", "n_control"],
        "pool": '''m <- metacont(n.e = n_intervention, mean.e = mean_intervention, sd.e = sd_intervention,
              n.c = n_control,      mean.c = mean_control,      sd.c = sd_control,
              studlab = citation, data = data,
              sm = "MD",           # same scale in all studies; use "SMD" for different scales
              method.tau = "DL", common = FALSE, random = TRUE)''',
        "each": '''es <- escalc(measure = "MD",   # same scale in all studies; use "SMD" for different scales
             m1i = mean_intervention, sd1i = sd_intervention, n1i = n_intervention,
             m2i = mean_control,      sd2i = sd_control,      n2i = n_control,
             slab = citation, data = data)''',
        "bias": '  metabias(m, method.bias = "Egger")',
        "ratio": False,
    },
    "time_to_event": {
        "what": "time to event: hazard ratio with its 95% confidence interval, as reported",
        "columns": ["hr", "hr_low", "hr_high"],
        "before": '''# The analysis needs the log hazard ratio and its standard error.
data <- data %>% mutate(log_hr = log(hr), se_log_hr = (log(hr_high) - log(hr_low)) / (2 * qnorm(0.975)))
''',
        "pool": '''m <- metagen(TE = log_hr, seTE = se_log_hr, studlab = citation, data = data,
             sm = "HR", method.tau = "DL", common = FALSE, random = TRUE)''',
        "each": '''es <- escalc(measure = "GEN", yi = log_hr, sei = se_log_hr, slab = citation, data = data)''',
        "bias": '  metabias(m, method.bias = "Egger")',
        "ratio": True,
    },
    "rate": {
        "what": "events over time: events and person-time in each arm",
        "columns": ["events_intervention", "time_intervention", "events_control", "time_control"],
        "pool": '''m <- metainc(event.e = events_intervention, time.e = time_intervention,
             event.c = events_control,      time.c = time_control,
             studlab = citation, data = data,
             sm = "IRR", method = "MH", method.tau = "DL", common = FALSE, random = TRUE)''',
        "each": '''es <- escalc(measure = "IRR",
             x1i = events_intervention, t1i = time_intervention,
             x2i = events_control,      t2i = time_control,
             slab = citation, data = data)''',
        "bias": '  metabias(m, method.bias = "Egger")',
        "ratio": True,
    },
}


def _numbers(outcome: dict) -> str:
    names = ", ".join(f'"{c}"' for c in outcome["columns"])
    return f'''
# ── Numbers per study ({outcome["what"]}) ──
# These columns are not in the workbook by default. Add them as fields in the
# data extraction step, with exactly these names, and enter numbers only.
num <- c({names})
stopifnot("Add the number columns in the extraction step first" = all(num %in% names(data)))
data <- data %>% mutate(across(all_of(num), as.numeric))
{outcome.get("before", "")}'''


def _meta_analysis(kind: str) -> str:
    if kind not in REVIEW_OUTCOMES:
        return ("# Astra-Pub: Meta-Analysis R Template\n# Choose the type of the primary outcome on the analysis step "
                "to get the pooling code for it.\n\n" + READ_WORKBOOK + "\nglimpse(data)\n" + SESSION)
    o = REVIEW_OUTCOMES[kind]
    return f'''# Astra-Pub: Meta-Analysis R Template
# install.packages(c("readxl", "dplyr", "janitor", "meta"))

{READ_WORKBOOK}library(meta)
{_numbers(o)}
# ── Random-effects meta-analysis (DerSimonian-Laird) ──
{o["pool"]}
summary(m)         # pooled effect, 95% CI, I2, tau2 and the Q test

# ── Forest plot ──
forest(m)

# ── Funnel plot and test for small-study effects: only with 10 studies or more ──
if (m$k >= 10) {{
  funnel(m)
{"  " if not o["bias"].startswith("  ") else ""}{o["bias"]}
}} else {{
  message("Fewer than 10 studies (k = ", m$k, "): no test for publication bias.")
}}

# ── Sensitivity analysis: leave one study out ──
metainf(m, pooled = "random")
{SESSION}'''


def _systematic_review(kind: str) -> str:
    effect = ""
    if kind in REVIEW_OUTCOMES:
        o = REVIEW_OUTCOMES[kind]
        back = "transf = exp, " if o["ratio"] else ""
        line = "refline = 1" if o["ratio"] else "refline = 0"
        effect = f'''{_numbers(o)}
# ── Effect of each study, side by side and NOT pooled ──
library(metafor)
{o["each"]}
summary(es{", transf = exp" if o["ratio"] else ""})   # effect and 95% CI of each study
forest(es$yi, es$vi, slab = data$citation, {back}{line})
'''
    return f'''# Astra-Pub: Systematic Review R Template (narrative synthesis)
# install.packages(c("readxl", "dplyr", "janitor", "stringr", "ggplot2", "metafor"))

{READ_WORKBOOK}library(stringr)
library(ggplot2)

# ── Study characteristics ──
data %>% count(study_design, sort = TRUE)
data %>% count(country_setting, sort = TRUE)
data %>% count(risk_of_bias_judgement)

# ── Publication year (taken from the citation) ──
data <- data %>% mutate(year = as.integer(str_extract(citation, "(19|20)[0-9]{{2}}")))
ggplot(filter(data, !is.na(year)), aes(x = year)) +
  geom_bar(fill = "steelblue") +
  labs(title = "Included studies by year", x = "Year", y = "Studies")
{effect}{SESSION}'''


SCOPING = f'''# Astra-Pub: Scoping Review R Template (descriptive, no effect estimates)
# install.packages(c("readxl", "dplyr", "janitor"))

{READ_WORKBOOK}
# ── Frequency counts (map the breadth of the evidence) ──
data %>% count(study_design, sort = TRUE)
data %>% count(country_setting, sort = TRUE)

# ── Thematic categorisation ──
# Add a field called "theme" in the charting step, then:
# data %>% count(theme, sort = TRUE)
{SESSION}'''


UMBRELLA = f'''# Astra-Pub: Umbrella Review R Template
# The unit is each INCLUDED REVIEW. Nothing is pooled again, because reviews
# share primary studies. PRIOR 2022 asks for the quality of each review (Item
# 18a, here AMSTAR 2), the overlap of primary studies (Item 17, here the CCA)
# and the certainty of evidence (Item 21). These tools are common choices.
# install.packages(c("readxl", "dplyr", "janitor"))

{READ_WORKBOOK}
# Shorter names for the default fields of an umbrella review
data <- data %>% rename(
  amstar2   = starts_with("methodological_quality"),
  effect    = starts_with("overall_effect"),
  certainty = starts_with("certainty"))

# ── AMSTAR 2 confidence of the included reviews ──
data %>% count(amstar2) %>% mutate(percent = round(100 * n / sum(n), 1))

# ── Reviews side by side (no pooling, no vote counting) ──
data %>% select(citation, effect, amstar2, certainty) %>% arrange(amstar2)

# ── Corrected Covered Area (CCA): overlap of primary studies ──
# Make a file overlap.csv with one row for each review and primary study it
# includes, and two columns: review_id, primary_study_id.
overlap <- read.csv("overlap.csv")
m <- table(overlap$review_id, overlap$primary_study_id) > 0
N <- sum(m)         # inclusions, counting a study once in every review
r <- ncol(m)        # unique primary studies
k <- nrow(m)        # reviews
cca <- 100 * (N - r) / (r * k - r)
cca                 # Pieper 2014: 0-5 slight, 6-10 moderate, 11-15 high, over 15 very high
sort(colSums(m), decreasing = TRUE)   # studies that appear in many reviews
{SESSION}'''


# ── Primary studies: one row per participant ───────────────────
TRIAL_OUTCOMES = {
    "continuous": '''# ── Primary analysis: ANCOVA, adjusted for the baseline value ──
# columns: group, outcome_post, outcome_pre
fit <- lm(outcome_post ~ outcome_pre + group, data = data)
summary(fit)
confint(fit)        # the row for group is the adjusted mean difference

# ── Missing data: multiple imputation, as a sensitivity analysis ──
library(mice)
imp <- mice(data[, c("group", "outcome_pre", "outcome_post")], m = 20, seed = 123)
summary(pool(with(imp, lm(outcome_post ~ outcome_pre + group))), conf.int = TRUE)

# Repeated measurements instead of one follow-up (one row per visit):
# library(lme4); lmer(outcome ~ time * group + (1 | participant_id), data = data_long)
''',
    "binary": '''# ── Primary analysis: risk ratio (modified Poisson with robust standard errors) ──
# columns: group, event (0/1)
library(sandwich); library(lmtest)
fit <- glm(event ~ group, family = poisson, data = data)
v   <- vcovHC(fit, type = "HC0")
coeftest(fit, vcov = v)
exp(cbind(RR = coef(fit), coefci(fit, vcov = v)))

# ── Odds ratio (logistic regression) ──
fit_or <- glm(event ~ group, family = binomial, data = data)
exp(cbind(OR = coef(fit_or), confint(fit_or)))

# ── Absolute effect: risk difference with 95% CI ──
tab <- table(data$group, data$event)
tab
prop.test(tab[, "1"], rowSums(tab), correct = FALSE)
''',
    "time_to_event": '''# ── Primary analysis: Cox regression (hazard ratio) ──
# columns: group, time, event (1 = event, 0 = censored)
library(survival)
fit <- coxph(Surv(time, event) ~ group, data = data)
summary(fit)
cox.zph(fit)        # check of the proportional hazards assumption

# ── Kaplan-Meier curves ──
km <- survfit(Surv(time, event) ~ group, data = data)
plot(km, col = 1:2, xlab = "Time", ylab = "Without the event")
legend("bottomleft", levels(data$group), col = 1:2, lty = 1)
''',
    "rate": '''# ── Primary analysis: Poisson regression with person-time (rate ratio) ──
# columns: group, events (number per participant), time (time observed)
fit <- glm(events ~ group + offset(log(time)), family = poisson, data = data)
exp(cbind(IRR = coef(fit), confint(fit)))
deviance(fit) / df.residual(fit)   # well above 1: use the negative binomial model below
library(MASS)
fit_nb <- glm.nb(events ~ group + offset(log(time)), data = data)
exp(cbind(IRR = coef(fit_nb), confint(fit_nb)))
''',
}


def _trial(kind: str) -> str:
    return f'''# Astra-Pub: Randomised Trial R Template
# One row per participant, from YOUR trial data file. This data is not in the
# Astra-Pub workbook. Change the file name and the column names to yours.
# Include everyone as randomised, in the group they were assigned to.

data <- read.csv("trial_data.csv")
data$group <- factor(data$group)   # the first level is the comparator

# ── Baseline characteristics by arm: describe, do not test ──
by(data, data$group, summary)

{TRIAL_OUTCOMES.get(kind, "# Choose the type of the primary outcome on the analysis step to get its code." + chr(10))}{SESSION}'''


COHORT_OUTCOMES = {
    "time_to_event": '''# ── Cox regression: hazard ratio, unadjusted and adjusted (STROBE 16a) ──
library(survival)
unadj <- coxph(Surv(time, event) ~ exposure, data = data)
adj   <- coxph(Surv(time, event) ~ exposure + age + sex, data = data)   # add your confounders
summary(unadj); summary(adj)
cox.zph(adj)        # check of the proportional hazards assumption

# ── Kaplan-Meier curves ──
km <- survfit(Surv(time, event) ~ exposure, data = data)
plot(km, col = 1:2, xlab = "Time", ylab = "Without the event")
''',
    "rate": '''# ── Poisson regression with person-time: rate ratio (STROBE 16a) ──
unadj <- glm(event ~ exposure + offset(log(time)), family = poisson, data = data)
adj   <- glm(event ~ exposure + age + sex + offset(log(time)), family = poisson, data = data)   # add your confounders
exp(cbind(IRR = coef(unadj), confint(unadj)))
exp(cbind(IRR = coef(adj),   confint(adj)))
# Counts that vary more than Poisson allows: MASS::glm.nb with the same formula
''',
    "binary": '''# ── Modified Poisson regression: risk ratio over a fixed period (STROBE 16a) ──
library(sandwich); library(lmtest)
rr <- function(fit) exp(cbind(RR = coef(fit), coefci(fit, vcov = vcovHC(fit, type = "HC0"))))
rr(glm(event ~ exposure, family = poisson, data = data))                    # unadjusted
rr(glm(event ~ exposure + age + sex, family = poisson, data = data))        # add your confounders
# Use this only when everyone was followed for the same period.
''',
    "continuous": '''# ── Linear regression: mean difference, unadjusted and adjusted (STROBE 16a) ──
# column: outcome (the measurement at follow-up)
unadj <- lm(outcome ~ exposure, data = data)
adj   <- lm(outcome ~ exposure + age + sex, data = data)   # add your confounders
summary(adj)
confint(unadj); confint(adj)
# Repeated measurements: a linear mixed model, lme4::lmer(outcome ~ time * exposure + (1 | id), ...)
''',
}


def _cohort(kind: str) -> str:
    absolute = '''
# ── Absolute rates (STROBE 16c) ──
rates <- aggregate(cbind(event, time) ~ exposure, data = data, FUN = sum)
rates$per_1000 <- 1000 * rates$event / rates$time
rates
''' if kind in ("time_to_event", "rate") else ""
    return f'''# Astra-Pub: Cohort Study R Template
# One row per participant, from YOUR cohort data file. This data is not in the
# Astra-Pub workbook. Change the file name and the column names to yours:
# exposure, event (0/1), time (follow-up), and your confounders (here age, sex).

data <- read.csv("cohort_data.csv")
data$exposure <- factor(data$exposure)   # the first level is the unexposed group

# ── Characteristics by exposure, and follow-up time (STROBE 14) ──
by(data, data$exposure, summary)
summary(data$time); sum(data$time)       # average and total person-time

{COHORT_OUTCOMES.get(kind, "# Choose the type of the outcome on the analysis step to get its code." + chr(10))}{absolute}{SESSION}'''


def r_template(research_type: str, outcome_type: str = "") -> str:
    if research_type in ("RCT", "RCT_COMPLETED"):
        return _trial(outcome_type)
    if research_type == "COHORT_STUDY":
        return _cohort(outcome_type)
    if research_type == "META_ANALYSIS":
        return _meta_analysis(outcome_type)
    if research_type == "SCOPING_REVIEW":
        return SCOPING
    if research_type == "UMBRELLA_REVIEW":
        return UMBRELLA
    return _systematic_review(outcome_type)
