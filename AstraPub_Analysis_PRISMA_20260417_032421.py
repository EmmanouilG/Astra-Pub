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