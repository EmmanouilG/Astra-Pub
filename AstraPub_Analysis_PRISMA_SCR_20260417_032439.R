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
cat("Study Design Distribution:\n")
print(table(data$study_design))

cat("\nCountry Distribution:\n")
print(sort(table(data$country), decreasing=TRUE))

cat("\nPublication Year Trend:\n")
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