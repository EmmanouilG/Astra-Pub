# ASTRA-PUB — PROGRESS HANDOFF (resume point)

**Next session: upload this file, say "continue from the progress file", and paste the
specific file we're working on.** This is the single source of truth for project state.

---

## ⭐ WHAT WE ACHIEVED (verified, banked, committed)
Two huge sessions of real progress. The HARD, CENTRAL deliverables are real and verified —
not "looks done", but tested end-to-end with artifacts inspected.

- **14-step Systematic Review spine — COMPLETE.** Every step page reconciled: right
  "Step X of 14" label, correct markStepComplete number, review slot, Option C buttons,
  all routing to /playbook. The navigator gates correctly.
- **Objective 1 (Publication Router) — DONE.** Research-type → playbook loads.
- **Objective 2 (Evidence Gatekeeper) — DONE.** CrossRef verification + downloadable
  verified-citations Excel. Working.
- **Objective 4 (vFINAL Excel, single source of truth) — DONE & VERIFIED.**
  vfinal_export.py (3 sheets: Screening/Access/Extraction) + /extraction/vfinal.xlsx route
  (tested /docs 200, file inspected) + rebuilt /extraction page (real studies×fields table,
  access dropdown, editable columns, Excel download). Resolved the extraction↔synthesis overlap.
- **Objective 7 (Publication Packager) — BACKEND DONE & VERIFIED.** packager_export.py
  (3 converters: docx via python-docx, pdf + png via matplotlib) + FOUR routes, every one
  tested /docs 200 with the real downloaded file inspected:
    • /packager/manuscript   → Manuscript.docx        (full IMRaD, 30 headings, PICO table)
    • /packager/cover_letter  → Cover_Letter.docx
    • /packager/checklist     → PRISMA_Checklist.pdf   (15 items)
    • /packager/flow_diagram  → PRISMA_Flow_Diagram.png (full 4-stage PRISMA diagram)

That means 4 of 7 objectives are solid (1, 2, 4, 7-backend), plus 5 and 6 partially built.

---

## 🔧 WHAT'S MISSING — PRIORITISED TODO (paste-and-go for next session)

### 🟥 TIER 1 — The three the student cares about most (THESIS-FAITHFULNESS)
These make Astra-Pub the full framework the proposal promises, not a Systematic-Review-only
demo. Each is a fresh-head feature build — tackle ONE per focused session, same discipline
(build → standalone test → route → /docs → frontend → verify).

1. **Obj 3 — Tool Orchestrator as a real SOP (not just "optional assists").**
   Thesis wording: "Unify 150+ research tools into a single Standard Operating Procedure (SOP)
   to orchestrate external applications step-by-step." Currently tools are mentioned as optional
   assists scattered across steps. NEEDS: a formal, explicit SOP surface — per-phase step-by-step
   tool instructions (Zotero → Rayyan → scite → vFINAL Excel), presented as an orchestrated
   sequence, with the vFINAL Excel positioned as the source-of-truth hub. Decide: a dedicated
   /sop page? An orchestrator panel on the navigator? Map each of the 14 steps to its tool SOP.

2. **Other research types beyond Systematic Review (Router breadth).**
   Thesis names PRISMA-ScR, CONSORT (RCT), STROBE (cohort), Grant/Horizon. Registry
   (frontend/app/lib/stepRegistry.js) already has PLACEHOLDERS (steps: null) for
   META_ANALYSIS / SCOPING_REVIEW / UMBRELLA_REVIEW / RCT / COHORT_STUDY. NEEDS: define the
   step arrays for at least CONSORT (RCT) and PRISMA-ScR (scoping), reusing the same page
   components where the methodology overlaps. publication_packager.py ALREADY has CONSORT flow
   diagram + RCT/cohort methods templates — so the backend partly supports this already.
   Start with ONE new type fully (suggest RCT/CONSORT), end-to-end, then the next.

3. **Mobile App (explicit thesis deliverable).**
   Contract page 4 lists "Web and Mobile App" as a deliverable. Currently web only (Next.js).
   NEEDS a decision + plan: (a) responsive PWA of the existing Next.js app (fastest path,
   reuses everything), or (b) a React Native / Expo wrapper, or (c) Capacitor wrap of the web
   app. RECOMMENDATION TO DISCUSS: PWA/responsive first (lowest cost, satisfies "mobile app"
   for demo), native only if the supervisor wants a true app-store build. This is a planning
   conversation before any code.

### 🟧 TIER 2 — Finish the in-flight objectives
4. **Obj 6 — Final Peer Review** (the whole-review check at 14/14).
   buildFinalReviewPrompt ALREADY EXISTS in researchStore.js. Navigator (/playbook) has a
   locked "Final Peer Review" card to unlock when all 14 steps done. Build a page/modal that
   gathers all step data, calls /review/step with that prompt, shows the verdict (mirror the
   per-step review UI + Option C). This is the smallest of the feature builds.
5. **Obj 5 (Statistical Synthesizer)** — page + /synthesizer/run exist; confirm it's complete
   end-to-end and produces the analysis plan the thesis describes (ICC/mixed models etc.).

### 🟨 TIER 3 — Quick verification (NOT building — just clicking, low risk)
6. Click the real **vFINAL download button** on /extraction (step 8) in the browser.
7. Click the four **packager download buttons** on /packager (step 14) in the browser.
   (Both backends are proven via /docs; these confirm the page buttons trigger them.)

### 🟦 TIER 4 — Cleanups (housekeeping, none blocking)
- **Confirm .env is gitignored** (protects the API key) — do this one soon.
- Remove committed test artifacts and add to .gitignore: TEST_Manuscript.docx,
  TEST_Checklist.pdf, TEST_Flow.png, Manuscript.docx, Cover_Letter.docx, PRISMA_Checklist.pdf,
  PRISMA_Flow_Diagram.png, AstraPub_vFINAL*.xlsx, *_verified_citations.xlsx,
  AstraPub_Evidence_*.json/.md, route_test.xlsx, check_*.py.
- Old dead code in researchStore.js (bypassed 9-step STEPS array + getStepsWithStatus +
  buildReviewPrompt). Navigator ignores them. Remove eventually.
- Duplicate /prospero page — retire (use /registration). Confirm /dashboard role.
- /search/generate doesn't exist (step 3 manual Boolean fallback works — non-blocking).
- Packager inefficiency: each of the 4 routes re-runs the full packager incl. Claude calls.
  Optimise to run once + return all files. Correctness first; parked.

---

## WHAT THE APP IS
Astra-Pub: MSc AI thesis (European University Cyprus, supervisor Dr. George Panayiotou,
presentation 12/02/2027). An agentic AI assistant that guides a researcher through conducting
a real piece of research, step by methodological step. Deliverables per contract:
Web AND Mobile App + "detailed operational code". Grading: objectives/deliverables 65-85%,
report 10-25%, presentation 5-10%.

- Frontend: Next.js (Turbopack) at C:\Users\rodri\Astra-Pub\frontend, `npm run dev` (:3000)
- Backend: Python FastAPI at C:\Users\rodri\Astra-Pub, `python api.py` (:8000)
- venv: `& .\.venv\Scripts\Activate.ps1`. Verified model string: claude-sonnet-4-6.
- Installed libs: openpyxl, python-docx 1.2.0, matplotlib 3.10.9. (fpdf2 NOT used — PDF via
  matplotlib.)

## CORE MODEL (locked)
User picks a research type → app shows THAT type's methodology steps. Each step = REAL data-
entry work, never "acknowledge only", with per-step Claude peer review; final peer review at
the end. App OWNS the data (vFINAL Excel = single source of truth); Zotero/Rayyan/scite are
OPTIONAL assists. Discovery phase (chat→audit→Evidence Gatekeeper) is a PRE-phase, NOT a
numbered step (never calls markStepComplete).

## OPTION C TWO-BUTTON PATTERN (every step page)
Once a step has content + checklist: "🔍 Request Peer Review" (purple, optional, repeatable)
+ "✓ Verify & Complete Step" (green, user's authority, always available). Review NEVER gates
completion.

## 14-STEP SPINE (SYSTEMATIC_REVIEW) — all DONE
Numbering source of truth = frontend/app/lib/stepRegistry.js.
1 PICO→/pico ; 2 Register→/registration ; 3 Search strategy→/search ; 4 Search & dedup→
/literature ; 5 Title/abstract→/screening ; 6 Resolve conflicts→/screening ; 7 Full-text→
/screening (one page marks 5,6,7) ; 8 Extraction vFINAL→/extraction ; 9 Risk-of-bias→/quality ;
10 Synthesise→/synthesizer ; 11 PRISMA flow→/reporting ; 12 Manuscript→/reporting (one page
marks 11,12) ; 13 folded ; 14 Assemble package→/packager ; → FINAL PEER REVIEW (locked card,
Obj 6, not built).

## VERIFIED BACKEND ROUTES (from api.py)
GET / ; POST /dialogue/start ; /dialogue/continue ; GET /frameworks ; /research-types ;
POST /audit/run ; /gatekeeper/run ; /gatekeeper/citations.xlsx ; /playbook/load ;
/screening/run ; /extraction/vfinal.xlsx (Obj4) ; /synthesizer/run ; /quality/run ;
/packager/run ; /packager/manuscript ; /packager/cover_letter ; /packager/checklist ;
/packager/flow_diagram (Obj7, all verified) ; /review/step (model claude-sonnet-4-6).
DOES NOT EXIST: /search/generate (manual fallback works).

## KEY FILES
- frontend/app/lib/stepRegistry.js   — 14-step definition + placeholders for other types
- frontend/app/lib/researchStore.js  — createResearch, markStepComplete, saveStepData,
  saveStepReview, getResearch, buildFinalReviewPrompt (for Obj 6)
- frontend/app/playbook/page.js      — navigator (reads registry, gates steps, locked final card)
- step pages: pico, registration, search, literature, screening, quality, extraction (rebuilt),
  synthesizer, reporting, packager
- Backend root: api.py, vfinal_export.py, packager_export.py, citation_export.py,
  publication_packager.py, database_search.py, evidence_gatekeeper.py, innovation_audit.py,
  quality_engine.py, screening.py, statistical_synthesizer.py, router.py, llm_client.py, dialogue.py

## TEMPLATE PATTERN FOR FILE EXPORTS (proven 3×: citation/vfinal/packager)
Self-documenting output; three functions (build_* / save_* / *_bytes); __main__ standalone test.
Routes stream via fastapi Response + Content-Disposition attachment. Workflow that works:
build module + standalone test FIRST, verify, THEN route (test /docs), THEN frontend.

## STANDARD TEST CASE
Title: "The Effect of Mediterranean Diet on Cardiovascular Disease Risk in Adults: A Systematic Review"
SR, MedDiet vs CVD markers (BP/LDL/BMI), adults 40-70, RCTs+cohort.
Packager /docs test body (works for all four packager routes):
{"summary":{"title":"Docs manuscript test","description":"A systematic review test.","keywords":["test"],"goal":"Test goal","value":"Test value"},"audit":{"innovation_score":50,"papers_found":5,"innovation_fields":[],"existing_research":"Some prior work."},"playbook":{"research_id":"SYSTEMATIC_REVIEW","research_label":"Systematic Review","checklist":"PRISMA 2020","framework_label":"Publication"},"screening":{"framework_elements":{"framework":"PICO","population":"Adults","intervention":"Diet","comparison":"Standard","outcome":"LDL"},"screening_criteria":{"inclusion_criteria":["Adults 18+"],"exclusion_criteria":["Animal studies"]},"search_strings":{}},"synthesizer":{"base_plan":{},"customisation":{}},"quality":{"risk_flags":[],"ethics_checklist":[],"osf_metadata":{}}}

## WORKING STYLE
ONE feature at a time; paste terminal/UI output to verify before moving on. Build backend +
standalone test first, verify, then route (test /docs), then frontend. Give COMPLETE files to
paste, not hand-edits. Evidence over assumption — verify routes against pasted source, never
invent route/function/library names, verify library APIs before writing. Follow the thesis
(PDF) faithfully "as professors do it".

## NEXT SESSION SUGGESTED START
Pick ONE Tier-1 item (Obj 3 SOP, a new research type, or Mobile App planning) OR knock out
Tier-2 Obj 6 (Final Peer Review — smallest). Recommend starting with **Obj 6 Final Peer Review**
(quickest win, finishes the SR flow), then **Mobile App planning** (decision, not code), then
the heavier Obj 3 SOP and new research types.
To start: re-confirm api.py routes; for Obj 6 paste researchStore.js (buildFinalReviewPrompt)
and frontend/app/playbook/page.js (locked card).
