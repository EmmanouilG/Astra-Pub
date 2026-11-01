# CLAUDE.md — Astra-Pub

Astra-Pub is Rodrigo's MSc AI thesis project (supervisor: Dr. Panayiotou). Current work:
validate each research type end-to-end so the app is deliverable to the professor
**without bugs he would hit**. The user's bar: "work good enough to deliver; no bugs/issues."

- **Deliverable (verified end-to-end):** Scoping (PRISMA-ScR 2018), Umbrella (PRIOR 2022) — final packages saved in `~/Downloads` (Submission_Package.zip etc.).
- **Remaining to validate:** RCT (SPIRIT 2025 — in progress), Meta (PRISMA 2020 + MOOSE), Cohort (STROBE 2007), SR (PRISMA 2020). Verified per-type oracles are in auto-memory.

---

## ⚠ MANDATORY — verify BEFORE you suggest or apply ANY fix

This is the #1 rule on this project. The user has asked for it many times. Before diagnosing
any issue, and before suggesting OR applying any bug fix, run this gate **out loud, with real
tool calls**, and never skip a step:

1. **CHECK (read the real code).** Read the ACTUAL code path end-to-end — the READ side AND the
   WRITE / side-effect side, plus every dependent path (persistence, export, download, re-open).
   A partial read is not a check. **Never diagnose from memory or from an auto-memory note** —
   memory is a pointer to re-verify, never a fact.
2. **REVIEW (reproduce it live).** Reproduce the actual failure with a real tool call (curl the
   endpoint, run the Python directly, inspect live state). Confirm the ROOT CAUSE empirically;
   do not assert a hypothesis as the cause.
3. **CONFIRM (cross-reference).** Cross-check against authoritative web sources AND the applicable
   methodological standard (PRISMA / PRISMA-ScR / PRIOR / SPIRIT / STROBE / MOOSE — the real
   published text, fetched live). State explicitly what is VERIFIED vs. still ASSUMED.
4. **PROPOSE.** Only then propose the fix — say what will change and why — and get the go-ahead
   before editing. The user approves each commit.
5. **VERIFY AFTER (test the fix).** diff + a behavioral/unit test of the changed logic + the real
   operation end-to-end. Not "should work now" — show it works, then confirm live.

**Hard bans:**
- Never say "good to go" / "it's fine" / "safe to do X" without having TESTED the actual operation
  end-to-end. (The 2026-11-01 "adding a 3rd project is fine" miss came from checking only the
  display path and not the write/quota path — do not repeat that class of error.)
- No fabrication: no invented citations, numbers, DOIs, registrations, or standards; no
  from-memory assertions about code behavior or methodology without re-verifying.
- Fix bugs IN CODE (ships via GitHub/Vercel to every user) — never a local console-only workaround.

---

## Git
- Commit only when the user approves (they approve each commit); don't push without explicit OK.
- Commit message attribution: `Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>`

## Known constraint (do not re-diagnose from scratch — but DO re-verify before acting)
- localStorage caps the app at ~2 completed projects (~2 MB each; ~5 MB browser quota); the
  Innovation Audit persists its full ~1500-paper yield (`_raw_papers`). Quota failures now surface
  honestly (`safeSetItem` → `STORAGE_FULL`; commit `d33cea9`) instead of the old misleading
  "API is running". A self-healing compaction is DESIGNED but NOT built — building it first
  requires verifying every export/download path (`citation_export.py` aligns to `_raw_papers`).
  Deferred per the user; keep ≤2 projects for now.
