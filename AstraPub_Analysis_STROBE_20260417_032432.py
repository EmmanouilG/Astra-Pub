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