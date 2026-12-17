// ============================================================
// Astra-Pub: Research Store v3
// 9-step systematic review pipeline — PRISMA 2020 compliant
// ============================================================

import { STEP_DEPENDENTS_BY_TYPE } from './stepDependencies'
import { getStepsForType } from './stepRegistry'
import { dataForReview } from './declarations'

const INDEX_KEY = 'astrapub_index'

// ── Review types that REQUIRE PROSPERO ───────────────────────
// Only health/clinical intervention reviews
export const PROSPERO_REQUIRED_TYPES = [
  'SYSTEMATIC_REVIEW',      // health-related intervention
  'META_ANALYSIS',
  'UMBRELLA_REVIEW',
  'RAPID_REVIEW',
]

// ── Review types that should use an ALTERNATIVE registry ─────
// Intervention reviews but outside health domain
export const ALTERNATIVE_REGISTRY_TYPES = [
  'SCOPING_REVIEW',         // OSF Registries recommended
  'QUALITATIVE_SYNTHESIS',  // OSF Registries recommended
]

// ── Review types where registration is NOT applicable ────────
export const NO_REGISTRY_TYPES = [
  'METHODOLOGICAL_REVIEW',
  'LITERATURE_REVIEW',
  'INTEGRATIVE_REVIEW',
]

// ── Research types that use a CLINICAL TRIAL registry ─────────
// These are primary studies, not evidence syntheses — PROSPERO/OSF/
// INPLASY do not apply. SPIRIT 2025 Item 4 and CONSORT 2025 Item 2 require the
// trial registry, number and date to be reported; ICMJE requires registration at
// or before first enrolment in ClinicalTrials.gov or a WHO ICTRP primary
// registry (e.g. ISRCTN, EU-CTR). The ICTRP itself is a search portal.
export const CLINICAL_TRIAL_REGISTRY_TYPES = [
  'RCT',
  'RCT_COMPLETED',   // a completed trial was likewise registered in a trial registry
]

// ── Domain types that shift PROSPERO → alternative registry ──
// e.g. a systematic review in software engineering ≠ health SR
export const NON_HEALTH_DOMAINS = [
  'COMPUTER_SCIENCE',
  'ENGINEERING',
  'EDUCATION',
  'SOCIAL_SCIENCES',
  'BUSINESS',
  'LAW',
  'OTHER',
]

// ── Determine registration path for a given review ───────────
export function getRegistrationPath(researchTypeKey, domainKey) {
  if (!researchTypeKey) return 'unknown'

  // Primary studies (RCTs) never go through PROSPERO — they need a
  // clinical trial registry instead, regardless of domain.
  if (CLINICAL_TRIAL_REGISTRY_TYPES.includes(researchTypeKey)) return 'trial_registry'

  // Non-health domain overrides PROSPERO requirement
  if (
    PROSPERO_REQUIRED_TYPES.includes(researchTypeKey) &&
    NON_HEALTH_DOMAINS.includes(domainKey)
  ) {
    return 'alternative' // OSF / INPLASY
  }

  if (PROSPERO_REQUIRED_TYPES.includes(researchTypeKey)) return 'prospero'
  if (ALTERNATIVE_REGISTRY_TYPES.includes(researchTypeKey)) return 'alternative'
  if (NO_REGISTRY_TYPES.includes(researchTypeKey)) return 'none'

  return 'none'
}

export function requiresProspero(researchTypeKey, domainKey) {
  return getRegistrationPath(researchTypeKey, domainKey) === 'prospero'
}

// ── Skip reason per review type / domain ─────────────────────
export function getRegistrationSkipReason(researchTypeKey, domainKey) {
  const path = getRegistrationPath(researchTypeKey, domainKey)

  if (path === 'alternative') {
    const domainReasons = {
      COMPUTER_SCIENCE: 'PROSPERO only accepts health-related reviews. For computer science systematic reviews, OSF Registries or INPLASY are the recommended alternatives.',
      ENGINEERING:      'PROSPERO only accepts health-related reviews. For engineering systematic reviews, OSF Registries or INPLASY are the recommended alternatives.',
      EDUCATION:        'PROSPERO only accepts health-related reviews. For education systematic reviews, OSF Registries or INPLASY are the recommended alternatives.',
      SOCIAL_SCIENCES:  'PROSPERO only accepts health-related reviews. For social science reviews, OSF Registries or INPLASY are the recommended alternatives.',
      BUSINESS:         'PROSPERO only accepts health-related reviews. For business/management reviews, OSF Registries or INPLASY are the recommended alternatives.',
    }
    if (domainKey && domainReasons[domainKey]) return domainReasons[domainKey]

    const typeReasons = {
      SCOPING_REVIEW:        'Scoping reviews are not accepted by PROSPERO. OSF Registries (osf.io/registries) is the recommended alternative for registering scoping review protocols.',
      QUALITATIVE_SYNTHESIS: 'Qualitative evidence syntheses are not accepted by PROSPERO. OSF Registries is the recommended alternative.',
    }
    return typeReasons[researchTypeKey] || 'An alternative registry (OSF Registries or INPLASY) is recommended for this review type.'
  }

  if (path === 'none') {
    const reasons = {
      METHODOLOGICAL_REVIEW: 'Methodological reviews do not require protocol registration.',
      LITERATURE_REVIEW:     'Narrative literature reviews do not require protocol registration.',
      INTEGRATIVE_REVIEW:    'Integrative reviews do not require PROSPERO registration. Consider OSF for transparency.',
    }
    return reasons[researchTypeKey] || 'Protocol registration is not required for this review type.'
  }

  return ''
}

// ── ID generator ──────────────────────────────────────────────
function generateId() {
  return 'r_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7)
}

// ── localStorage helpers ──────────────────────────────────────
function getIndex() {
  try {
    const raw = localStorage.getItem(INDEX_KEY)
    return raw ? JSON.parse(raw) : []
  } catch { return [] }
}

function saveIndex(index) {
  safeSetItem(INDEX_KEY, JSON.stringify(index))
}

function researchKey(id) {
  return `astrapub_research_${id}`
}

// Wraps a localStorage write so a full-quota failure surfaces as a clear,
// catchable STORAGE_FULL error instead of a raw QuotaExceededError that a
// caller (e.g. the audit page) otherwise mistakes for a network/API failure.
// localStorage is shared across ALL research projects, so a large step such
// as the Innovation Audit (which stores its full ~1500-paper yield) can
// exceed the browser quota once several projects accumulate.
function safeSetItem(key, value) {
  const store = (typeof window !== 'undefined' ? window : globalThis).localStorage
  try {
    store.setItem(key, value)
  } catch (e) {
    const full = e && (e.name === 'QuotaExceededError' ||
      e.name === 'NS_ERROR_DOM_QUOTA_REACHED' || e.code === 22 || e.code === 1014)
    if (full) {
      const err = new Error('STORAGE_FULL')
      err.code = 'STORAGE_FULL'
      throw err
    }
    throw e
  }
}

// ============================================================
// READ
// ============================================================

export function getAllResearches() {
  const index = getIndex()
  const researches = []
  for (const id of index) {
    try {
      const raw = localStorage.getItem(researchKey(id))
      if (raw) researches.push(JSON.parse(raw))
    } catch { /* skip corrupted */ }
  }
  return researches.sort((a, b) => b.lastUpdated - a.lastUpdated)
}

export function getResearch(id) {
  try {
    const raw = localStorage.getItem(researchKey(id))
    return raw ? JSON.parse(raw) : null
  } catch { return null }
}

export function isTitleTaken(title, excludeId = null) {
  return getAllResearches().some(r =>
    r.title.trim().toLowerCase() === title.trim().toLowerCase() &&
    r.id !== excludeId
  )
}

// ============================================================
// CREATE
// ============================================================

export function createResearch(title) {
  if (isTitleTaken(title)) return { error: 'A research with this title already exists.' }

  const id  = generateId()
  const now = Date.now()

  const research = {
    id,
    title:           title.trim(),
    createdAt:       now,
    lastUpdated:     now,
    currentStep:     1,
    completedSteps:  [],
    researchTypeKey: null,
    domainKey:       null,
    registrationPath: null, // 'prospero' | 'alternative' | 'none'
    data: {
      setup:        null,  // Step 1: title, type, domain, framework
      pico:         null,  // Step 2: P, I, C, O, research question
      registration: null,  // Step 3: PROSPERO / OSF / INPLASY / skipped
      search:       null,  // Step 4: keywords, databases, boolean strings
      literature:   null,  // Step 5: search counts, deduplication
      screening:    null,  // Step 6: inclusion/exclusion, title/abstract, full-text
      quality:      null,  // Step 7: risk of bias, quality assessment
      extraction:   null,  // Step 8: data extraction, synthesis
      reporting:    null,  // Step 9: PRISMA flow, manuscript, cover letter
    },
    reviews: {},           // stepNumber → last Claude review result
  }

  safeSetItem(researchKey(id), JSON.stringify(research))
  const index = getIndex()
  index.push(id)
  saveIndex(index)

  return { research }
}

// ============================================================
// UPDATE
// ============================================================

export function updateResearch(id, changes) {
  const research = getResearch(id)
  if (!research) return null
  const updated = { ...research, ...changes, lastUpdated: Date.now() }
  safeSetItem(researchKey(id), JSON.stringify(updated))
  return updated
}

export function saveStepData(id, stepKey, data) {
  const research = getResearch(id)
  if (!research) return null
  const now = Date.now()
  const updated = {
    ...research,
    lastUpdated: now,
    data: { ...research.data, [stepKey]: data },
    // When each step was saved, for the audit trail. Projects saved before
    // this existed have no first date, so it is left out instead of guessed.
    stepLog: {
      ...research.stepLog,
      [stepKey]: {
        firstSaved: research.stepLog?.[stepKey]?.firstSaved ?? (research.data?.[stepKey] ? null : now),
        lastSaved: now,
      },
    },
  }
  safeSetItem(researchKey(id), JSON.stringify(updated))
  return updated
}

// Author details and declarations (lib/declarations.js). Funding and competing
// interests also live in the reporting and extraction steps, whose review
// prompts read them there, so a change is written to both places at once.
export function saveDeclarations(id, patch) {
  const research = getResearch(id)
  if (!research) return null
  const data = { ...research.data, declarations: { ...research.data?.declarations, ...patch } }
  if ('funding'   in patch && data.reporting)  data.reporting  = { ...data.reporting,  fundingStatement:  patch.funding }
  if ('conflicts' in patch && data.extraction) data.extraction = { ...data.extraction, conflictStatement: patch.conflicts }
  const updated = { ...research, lastUpdated: Date.now(), data }
  safeSetItem(researchKey(id), JSON.stringify(updated))
  return updated
}

// The cover letter is kept in the reporting step and, once the packager has run,
// in the packager step too (which the package is built from). Update whichever exist.
export function saveCoverLetter(id, coverLetter) {
  const research = getResearch(id)
  if (!research) return null
  const data = { ...research.data }
  if (data.reporting) data.reporting = { ...data.reporting, coverLetter }
  if (data.packager)  data.packager  = { ...data.packager,  cover_letter: coverLetter }
  const updated = { ...research, lastUpdated: Date.now(), data }
  safeSetItem(researchKey(id), JSON.stringify(updated))
  return updated
}

export function saveStepReview(id, stepNumber, reviewResult) {
  const research = getResearch(id)
  if (!research) return null
  const updated = {
    ...research,
    lastUpdated: Date.now(),
    reviews: { ...research.reviews, [stepNumber]: reviewResult }
  }
  safeSetItem(researchKey(id), JSON.stringify(updated))
  return updated
}

export function markStepComplete(id, stepNumber) {
  const research = getResearch(id)
  if (!research) return null

  const completedSteps = research.completedSteps.includes(stepNumber)
    ? research.completedSteps
    : [...research.completedSteps, stepNumber].sort((a, b) => a - b)

  const nextStep = Math.max(research.currentStep, stepNumber + 1)
  // The date of the last confirmation, for the audit trail.
  const completedAt = { ...research.completedAt, [stepNumber]: Date.now() }
  return updateResearch(id, { completedSteps, completedAt, currentStep: nextStep })
}

// ============================================================
// SOFT CROSS-STEP STALENESS WARNINGS
// ============================================================
// A non-blocking, dismissible flag: when a step is saved, every OTHER step
// that reads from it (see lib/stepDependencies.js) — and that already has
// its own saved data — gets flagged so its page can show a "this may need
// a second look" banner. Nothing is locked or uncompleted.

export function markDependentsStale(id, changedStepKey) {
  const research = getResearch(id)
  if (!research) return null
  const typeMap = STEP_DEPENDENTS_BY_TYPE[research.researchTypeKey] || STEP_DEPENDENTS_BY_TYPE.SYSTEMATIC_REVIEW
  const dependents = typeMap[changedStepKey] || []
  if (dependents.length === 0) return research

  const staleSteps = { ...(research.staleSteps || {}) }
  let changed = false
  dependents.forEach(depKey => {
    // Only worth flagging if that step has already been started/saved —
    // nothing to "review" in a step the researcher hasn't reached yet.
    if (research.data?.[depKey]) {
      staleSteps[depKey] = { source: changedStepKey, at: Date.now() }
      changed = true
    }
  })
  if (!changed) return research

  const updated = { ...research, staleSteps }
  safeSetItem(researchKey(id), JSON.stringify(updated))
  return updated
}

export function clearStale(id, stepKey) {
  const research = getResearch(id)
  if (!research?.staleSteps?.[stepKey]) return research
  const staleSteps = { ...research.staleSteps }
  delete staleSteps[stepKey]
  const updated = { ...research, staleSteps }
  safeSetItem(researchKey(id), JSON.stringify(updated))
  return updated
}

export function renameResearch(id, newTitle) {
  if (isTitleTaken(newTitle, id)) return { error: 'A research with this title already exists.' }
  return { research: updateResearch(id, { title: newTitle.trim() }) }
}

// ============================================================
// DELETE
// ============================================================

export function deleteResearch(id) {
  localStorage.removeItem(researchKey(id))
  saveIndex(getIndex().filter(i => i !== id))
}

// Look up a step's number by its registry key, for the given research type.
// Lets prompts reference "(Step N)" accurately instead of hardcoding numbers
// that only hold for one research type's step count/ordering.
function stepNumberFor(researchTypeKey, key) {
  const step = getStepsForType(researchTypeKey).find(s => s.key === key)
  return step ? step.number : '?'
}

// The Final Review dumps the whole research.data as JSON. The Audit/Gatekeeper
// steps store `_raw_papers` (the full ~1500-paper search yield with abstracts),
// which alone is >1M tokens and blows past the model's context limit (the call
// 400s and the UI shows a misleading "could not connect"). This replacer drops
// those heavy raw-paper arrays (and any other array over ~40 items) from the
// serialised data — the final review needs the methodology, not the raw corpus.
function _finalReviewReplacer(key, value) {
  // `preRegistered` is the synthesizer's analysis PRE-SPECIFICATION confirmation
  // ("analysis plan decided before seeing results"), NOT a PROSPERO/protocol
  // registration status — the real registration lives in data.registration.
  // Serialised bare, the reviewer misreads the field name as a registration
  // claim and invents a false "not registered vs preRegistered:true"
  // contradiction, so annotate the value to disambiguate it for the review only.
  if (key === 'preRegistered' && typeof value === 'boolean') {
    return value
      ? 'true — analysis plan pre-specified before results (NOT a PROSPERO/protocol registration; see data.registration for registration status)'
      : 'false — analysis plan not confirmed as pre-specified (NOT a registration status)'
  }
  // `checklistComplete` / `readyToSubmit` live in data.reporting.checks and are
  // the researcher's self-attestations that they reviewed each area and chose to
  // proceed — NOT claims that every reporting-checklist item is ticked. Serialised
  // bare as `true`, the reviewer misreads the field names and invents a false
  // "checklistComplete:true but N items unchecked = internal contradiction"
  // (same misread class as `preRegistered` above). Annotate for the review only;
  // the authoritative per-item coverage is in reporting.authorChecklistFull /
  // reporting.checkedItems, which the reviewer should use for the real count.
  if (key === 'checklistComplete' && typeof value === 'boolean') {
    return value
      ? "true — researcher confirms the checklist accurately REFLECTS the manuscript's coverage (NOT a claim that all items are addressed; unticked items may remain — count them from reporting.authorChecklistFull)"
      : 'false'
  }
  if (key === 'readyToSubmit' && typeof value === 'boolean') {
    return value
      ? 'true — researcher confirmed proceeding to final packaging (NOT a claim that every checklist item is complete; see reporting.authorChecklistFull for the authoritative per-item status)'
      : 'false'
  }
  if (Array.isArray(value) && value.length > 40) {
    return `[${value.length} ${key || 'items'} omitted for length — not needed for the final methodology review]`
  }
  return value
}

export function buildFinalReviewPrompt(research) {
  if (research.researchTypeKey === 'RCT_COMPLETED') {
    return `You are a strict RCT reporting methodology expert following CONSORT 2025 (the reporting standard for COMPLETED randomised trials).
You are conducting a FINAL review of a complete randomised controlled trial report.

Research Title: ${research.title}
Review Type: ${research.researchTypeKey}
Domain: ${research.domainKey}

All step data:
${JSON.stringify(dataForReview(research), _finalReviewReplacer, 2)}

IMPORTANT CONTEXT: This trial HAS been conducted — the report presents ACTUAL
results (participant flow with real numbers, baseline data, outcome results with
effect estimates, and harms). CONSORT 2025 is the correct standard (SPIRIT 2025
governs the protocol stage, not this completed report). Do NOT treat the flow as
"planned"; it must reflect what actually happened. Treat "[not reported]" as a
genuine reporting gap the authors must fill, never as something to invent.

Your task:
1. Check consistency across ALL steps — do they tell a coherent completed-trial story?
2. Check the objectives (Step 1) match the eligibility (Step 3), interventions (Step 4), and the outcomes actually reported (Steps 5, 11).
3. Check prospective trial registration is reported (registry, number, date) and where the protocol/SAP can be accessed (CONSORT 2025 Items 2-3).
4. Check the participant flow (Steps 11/13) is internally consistent — randomised = allocated across arms; numbers analysed ≤ allocated − lost; losses and exclusions after randomisation are reported WITH REASONS — and that the "numbers analysed" match the outcome results.
5. Check EACH primary and secondary outcome is reported per group WITH an effect estimate AND its precision (e.g. 95% CI) — flag any outcome missing an estimate or CI (CONSORT 2025 Item 26).
6. Check the statistical analysis actually performed (Steps 10, 12) matches the pre-specified plan and the analysis population (ITT/per-protocol); distinguish pre-specified from post-hoc analyses.
7. Check harms are reported for each group (CONSORT 2025 Item 27).
8. Check a baseline characteristics table is present (Item 25) and recruitment/follow-up dates are reported (Item 23).
9. Check for any contradictions between steps, and that no claim overstates what the results and their precision support.
10. List any CONSORT 2025 (30-item) checklist items still not addressed.
11. Check all limitations, potential bias, imprecision, and generalisability are disclosed.

End with exactly one of:
VERDICT: READY FOR SUBMISSION
VERDICT: NOT YET READY

If NOT YET READY, list exactly what must be fixed before submission.`
  }

  if (research.researchTypeKey === 'RCT') {
    return `You are a strict RCT reporting methodology expert following SPIRIT 2025 (the protocol reporting standard).
You are conducting a FINAL review of a complete RCT protocol pipeline.

Research Title: ${research.title}
Review Type: ${research.researchTypeKey}
Domain: ${research.domainKey}

All step data:
${JSON.stringify(dataForReview(research), _finalReviewReplacer, 2)}

IMPORTANT CONTEXT: This trial has not been conducted yet — steps 1-10 are
protocol design (PICO, eligibility, interventions, outcomes, sample size,
randomisation, blinding, analysis plan) and steps 11-13 assemble the
SPIRIT-structured protocol reporting artifacts for that protocol. The Step 11 flow
diagram numbers are a PLANNED/TARGET participant flow, not actual trial
results — do not penalise it for being "planned" rather than "actual".

Your task:
1. Check consistency across ALL steps — do they tell a coherent trial protocol?
2. Check the PICO/trial objectives (Step 1) match the eligibility criteria (Step 3), interventions (Step 4), and outcomes (Step 5).
3. Check the sample size calculation (Step 6) is consistent with the planned participant flow diagram (Step 11) — does the target randomised total match?
4. Check the randomisation and allocation concealment (Steps 7-8) are consistent with the blinding plan (Step 9).
5. Check the statistical analysis plan (Step 10) matches the outcomes defined in Step 5.
6. Check for any contradictions between steps.
7. List any SPIRIT 2025 items still not addressed.
8. Check all limitations are properly disclosed.

End with exactly one of:
VERDICT: READY FOR SUBMISSION
VERDICT: NOT YET READY

If NOT YET READY, list exactly what must be fixed before submission.`
  }

  if (research.researchTypeKey === 'META_ANALYSIS') {
    const s = (key) => stepNumberFor('META_ANALYSIS', key)
    return `You are a strict meta-analysis methodology expert following PRISMA 2020 and MOOSE.
You are conducting a FINAL review of a complete meta-analysis pipeline.

Research Title: ${research.title}
Review Type: ${research.researchTypeKey}
Domain: ${research.domainKey}
Framework: ${research.data?.select?.framework_label}

All step data:
${JSON.stringify(dataForReview(research), _finalReviewReplacer, 2)}

Your task:
1. Check consistency across ALL steps — do they tell a coherent research story?
2. Check PICO (Step ${s('research_question')}) matches the search keywords (Step ${s('search_strategy')}) and screening criteria (Steps ${s('screen_title_abstract')}-${s('screen_full_text')}).
3. Check the number of studies extracted (Step ${s('extraction')}) and assessed for risk of bias (Step ${s('risk_of_bias')}) matches the final included count from screening (Step ${s('screen_full_text')}) — flag any discrepancy explicitly, it invalidates the pooled result.
4. Check the statistical pooling method (Step ${s('pooling')}) is appropriate for the effect measure and data type actually extracted (e.g. rate/count data needs a rate-based model, not a continuous-outcome model).
5. Check heterogeneity (Step ${s('heterogeneity')}: I², Cochran's Q, tau²) is actually computed and reported, not merely projected.
6. Check publication bias assessment (Step ${s('publication_bias')}: funnel plot, Egger's test) is only claimed as complete when the included study count supports it (funnel plot/Egger's test require a substantial number of studies, typically ≥10, to be interpretable).
7. Check PRISMA flow diagram counts (Step ${s('flow_diagram')}) are consistent with Steps ${s('screen_title_abstract')}-${s('screen_full_text')}.
8. Check for any contradictions between steps.
9. List any PRISMA 2020 or MOOSE items still not addressed.
10. Check all limitations are properly disclosed, including any gap between studies screened-in and studies actually analysed.

End with exactly one of:
VERDICT: READY FOR SUBMISSION
VERDICT: NOT YET READY

If NOT YET READY, list exactly what must be fixed before submission.`
  }

  if (research.researchTypeKey === 'SCOPING_REVIEW') {
    const s = (key) => stepNumberFor('SCOPING_REVIEW', key)
    return `You are a strict scoping review methodology expert following PRISMA-ScR 2018.
You are conducting a FINAL review of a complete scoping review pipeline.

Research Title: ${research.title}
Review Type: ${research.researchTypeKey}
Domain: ${research.domainKey}
Framework: ${research.data?.select?.framework_label}

All step data:
${JSON.stringify(dataForReview(research), _finalReviewReplacer, 2)}

IMPORTANT CONTEXT: A scoping review maps the breadth of evidence on a topic —
it does NOT include a quality/risk-of-bias assessment step, and this is
correct per PRISMA-ScR methodology, not a missing step. Do not penalise the
absence of risk-of-bias assessment; instead check that its absence is
explicitly justified in the manuscript.

Your task:
1. Check consistency across ALL steps — do they tell a coherent research story?
2. Check the research question (Step ${s('research_question')}, PCC framework) matches the search keywords (Step ${s('search_strategy')}) and screening criteria (Steps ${s('screen_title_abstract')}-${s('screen_full_text')}).
3. Check the search strategy is appropriately broad and exhaustive for a scoping review (wider than a systematic review would use).
4. Check data charting (Step ${s('charting')}) captures key characteristics consistently across all charted sources, and confirm no quality/risk-of-bias appraisal was inappropriately introduced.
5. Check the collation/summary (Step ${s('synthesis')}) maps the evidence (thematic/narrative) rather than attempting quantitative pooling.
6. Check the PRISMA-ScR flow diagram counts (Step ${s('flow_diagram')}) are consistent with Steps ${s('screen_title_abstract')}-${s('screen_full_text')}.
7. Check for any contradictions between steps.
8. List any PRISMA-ScR 2018 (22-item) checklist items still not addressed.
9. Check all limitations are properly disclosed, including the deliberate absence of quality appraisal being explained as a methodological choice, not an oversight.

End with exactly one of:
VERDICT: READY FOR SUBMISSION
VERDICT: NOT YET READY

If NOT YET READY, list exactly what must be fixed before submission.`
  }

  if (research.researchTypeKey === 'UMBRELLA_REVIEW') {
    const s = (key) => stepNumberFor('UMBRELLA_REVIEW', key)
    return `You are a strict umbrella review methodology expert following PRIOR 2022.
You are conducting a FINAL review of a complete umbrella review (review of reviews) pipeline.

Research Title: ${research.title}
Review Type: ${research.researchTypeKey}
Domain: ${research.domainKey}
Framework: ${research.data?.select?.framework_label}

All step data:
${JSON.stringify(dataForReview(research), _finalReviewReplacer, 2)}

IMPORTANT CONTEXT: An umbrella review synthesises existing systematic reviews
and meta-analyses, not primary studies — eligibility, extraction, and quality
assessment all operate at the review level, not the primary-study level.

Your task:
1. Check consistency across ALL steps — do they tell a coherent research story?
2. Check the research question (Step ${s('research_question')}) explicitly targets existing systematic reviews/meta-analyses, and that eligibility criteria (Steps ${s('screen_title_abstract')}-${s('screen_full_text')}) restrict inclusion to review-level evidence.
3. Check quality assessment (Step ${s('quality_amstar')}) uses AMSTAR 2 applied to every included review, with an overall confidence rating per review. AMSTAR-2's 7 CRITICAL domains are items 2, 4, 7, 9, 11, 13 and 15 (every other item, INCLUDING item 12 "impact of risk of bias on the results of the meta-analysis", is non-critical); a review is Critically low only with MORE THAN ONE critical "No", Low with EXACTLY ONE critical "No", and a "Partial Yes" is a weakness, not a flaw. Do not flag a review's overall rating as inconsistent unless it genuinely contradicts this algorithm.
4. Check data extraction (Step ${s('extraction')}) is at the review level (PICO of each included review, number of primary studies, total participants, effect estimates) and consistent with the count of reviews included at screening.
5. Check overlap assessment (Step ${s('overlap')}) reports corrected covered area (CCA) and categorises overlap (slight/moderate/high/very high), with implications for interpretation discussed.
6. Check the synthesis (Step ${s('synthesis')}) applies GRADE to assess certainty of evidence per outcome, and that high primary-study overlap is handled appropriately.
7. Check the PRIOR 2022 flow diagram counts (Step ${s('flow_diagram')}) are consistent with Steps ${s('screen_title_abstract')}-${s('screen_full_text')}.
8. Check for any contradictions between steps.
9. List any PRIOR 2022 checklist items still not addressed.
10. Check all limitations are properly disclosed, including overlap and quality of included reviews.

End with exactly one of:
VERDICT: READY FOR SUBMISSION
VERDICT: NOT YET READY

If NOT YET READY, list exactly what must be fixed before submission.`
  }

  if (research.researchTypeKey === 'COHORT_STUDY') {
    const s = (key) => stepNumberFor('COHORT_STUDY', key)
    return `You are a strict cohort study methodology expert following STROBE 2007.
You are conducting a FINAL review of a complete cohort study protocol pipeline.

Research Title: ${research.title}
Review Type: ${research.researchTypeKey}
Domain: ${research.domainKey}
Framework: ${research.data?.select?.framework_label}

All step data:
${JSON.stringify(dataForReview(research), _finalReviewReplacer, 2)}

IMPORTANT CONTEXT: A cohort study is an observational design — exposure is
observed, not assigned, and there is no randomisation or database search/
screening pipeline (unlike the review-type research). Do not check for
search strategy or screening steps; they do not exist for this design.

Your task:
1. Check consistency across ALL steps — do they tell a coherent research story?
2. Check the research question/objectives (Step ${s('research_question')}) match the study design and setting (Step ${s('study_design')}) — prospective vs retrospective, follow-up period.
3. Check participant eligibility and recruitment (Step ${s('participants')}) is consistent with the exposure definition (Step ${s('exposure')}) and outcome definition (Step ${s('outcomes')}).
4. Check confounders (Step ${s('confounders')}) are identified with a stated control method (multivariable regression, propensity score, stratification), and that residual confounding is acknowledged.
5. Check the statistical methods (Step ${s('statistical_methods')}) are appropriate for cohort data (e.g. Cox regression, logistic regression, Poisson) and include the confounders from Step ${s('confounders')}.
6. Check bias assessment (Step ${s('bias')}) covers selection, information, and confounding bias, with direction/magnitude discussed.
7. Check the STROBE flow diagram and results (Step ${s('results_followup')}) are consistent with the participant counts from Step ${s('participants')}.
8. Check for any contradictions between steps.
9. List any STROBE 2007 (22-item) checklist items still not addressed.
10. Check all limitations are properly disclosed, including selection bias, information bias, and residual confounding.

End with exactly one of:
VERDICT: READY FOR SUBMISSION
VERDICT: NOT YET READY

If NOT YET READY, list exactly what must be fixed before submission.`
  }

  return `You are a strict systematic review methodology expert.
You are conducting a FINAL review of a complete systematic review pipeline.

Research Title: ${research.title}
Review Type: ${research.researchTypeKey}
Domain: ${research.domainKey}
Framework: ${research.data?.select?.framework_label}

All step data:
${JSON.stringify(dataForReview(research), _finalReviewReplacer, 2)}

Your task:
1. Check consistency across ALL steps — do they tell a coherent research story?
2. Check PICO (Step 2) matches the search keywords (Step 4) and screening criteria (Step 6).
3. Check the synthesis method (Step 8) is appropriate for the research question (Step 2).
4. Check PRISMA flow diagram counts (Step 9) are consistent with Steps 5 and 6.
5. Check for any contradictions between steps.
6. List any PRISMA 2020 items still not addressed.
7. Check all limitations are properly disclosed.

End with exactly one of:
VERDICT: READY FOR SUBMISSION
VERDICT: NOT YET READY

If NOT YET READY, list exactly what must be fixed before submission.`
}