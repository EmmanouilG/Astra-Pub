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