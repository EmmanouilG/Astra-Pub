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
print("\nTop Countries:")
print(df["country"].value_counts().head(10))
print("\nYear Range:", df["year"].min(), "–", df["year"].max())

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