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