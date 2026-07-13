// ============================================================
// Astra-Pub: Research Store v3
// 9-step systematic review pipeline — PRISMA 2020 compliant
// ============================================================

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
  localStorage.setItem(INDEX_KEY, JSON.stringify(index))
}

function researchKey(id) {
  return `astrapub_research_${id}`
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

  localStorage.setItem(researchKey(id), JSON.stringify(research))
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
  localStorage.setItem(researchKey(id), JSON.stringify(updated))
  return updated
}

export function saveStepData(id, stepKey, data) {
  const research = getResearch(id)
  if (!research) return null
  const updated = {
    ...research,
    lastUpdated: Date.now(),
    data: { ...research.data, [stepKey]: data }
  }
  localStorage.setItem(researchKey(id), JSON.stringify(updated))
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
  localStorage.setItem(researchKey(id), JSON.stringify(updated))
  return updated
}

export function markStepComplete(id, stepNumber) {
  const research = getResearch(id)
  if (!research) return null

  const completedSteps = research.completedSteps.includes(stepNumber)
    ? research.completedSteps
    : [...research.completedSteps, stepNumber].sort((a, b) => a - b)

  const nextStep = Math.max(research.currentStep, stepNumber + 1)
  return updateResearch(id, { completedSteps, currentStep: nextStep })
}

export function invalidateFromStep(id, stepNumber) {
  const research = getResearch(id)
  if (!research) return null
  const completedSteps = research.completedSteps.filter(s => s < stepNumber)
  const reviews = Object.fromEntries(
    Object.entries(research.reviews).filter(([k]) => Number(k) < stepNumber)
  )
  return updateResearch(id, { completedSteps, currentStep: stepNumber, reviews })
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

// ============================================================
// STEP DEFINITIONS — 9 steps, PRISMA 2020 order
// ============================================================

export const STEPS = [
  {
    number:      1,
    key:         'setup',
    label:       'Research Setup',
    path:        '/setup',
    description: 'Define your research title, type, domain, and framework',
    verify: (data) => {
      const d = data.setup
      if (!d) return { complete: false, missing: ['Research setup not completed'] }
      const missing = []
      if (!d.title)           missing.push('Research title is required')
      if (!d.researchType)    missing.push('Review type not selected (e.g. Systematic Review)')
      if (!d.domain)          missing.push('Research domain not selected (e.g. Computer Science)')
      if (!d.framework)       missing.push('Framework not selected (e.g. MSc Thesis, Publication)')
      return { complete: missing.length === 0, missing }
    }
  },
  {
    number:      2,
    key:         'pico',
    label:       'Research Question & PICO',
    path:        '/pico',
    description: 'Define Population, Intervention, Comparison, Outcome and your research question',
    verify: (data) => {
      const d = data.pico
      if (!d) return { complete: false, missing: ['PICO not defined'] }
      const missing = []
      if (!d.population)        missing.push('P — Population not defined')
      if (!d.intervention)      missing.push('I — Intervention/Exposure not defined')
      if (!d.outcome)           missing.push('O — Outcome not defined')
      if (!d.researchQuestion)  missing.push('Research question not generated')
      return { complete: missing.length === 0, missing }
    }
  },
  {
    number:      3,
    key:         'registration',
    label:       'Protocol Registration',
    path:        '/registration',
    description: 'Register your protocol on PROSPERO, OSF, or INPLASY before searching',
    verify: (data, researchTypeKey, domainKey) => {
      const path = getRegistrationPath(researchTypeKey, domainKey)

      // Auto-pass if registration not applicable
      if (path === 'none') {
        return {
          complete:      true,
          notApplicable: true,
          skipReason:    getRegistrationSkipReason(researchTypeKey, domainKey),
          missing:       []
        }
      }

      const d = data.registration
      if (!d) return { complete: false, missing: ['Protocol registration not completed'] }

      // Skipped with justification is acceptable
      if (d.skipped && d.justification?.length >= 50) return { complete: true, missing: [] }

      const missing = []
      if (path === 'prospero') {
        if (!d.registrationNumber && !d.justification)
          missing.push('Provide PROSPERO registration number (CRD...) or a written justification')
      } else if (path === 'alternative') {
        if (!d.registryName && !d.registrationNumber && !d.justification)
          missing.push('Provide OSF/INPLASY registration details or a written justification')
      }

      return { complete: missing.length === 0, missing }
    }
  },
  {
    number:      4,
    key:         'search',
    label:       'Search Strategy',
    path:        '/search',
    description: 'Define keywords, databases, and boolean search strings',
    verify: (data) => {
      const d = data.search
      if (!d) return { complete: false, missing: ['Search strategy not defined'] }
      const missing = []
      if (!d.keywords?.length)     missing.push('At least 3 keywords required')
      if (!d.databases?.length)    missing.push('At least 2 databases required (PRISMA 2020)')
      if (!d.searchStrings || Object.keys(d.searchStrings).length < 2)
        missing.push('Boolean search strings required for at least 2 databases')
      return { complete: missing.length === 0, missing }
    }
  },
  {
    number:      5,
    key:         'literature',
    label:       'Literature Search & Deduplication',
    path:        '/literature',
    description: 'Run searches, import results, and remove duplicate records',
    verify: (data) => {
      const d = data.literature
      if (!d) return { complete: false, missing: ['Literature search not recorded'] }
      const missing = []
      if (!d.totalIdentified || d.totalIdentified === 0)
        missing.push('Total records identified must be recorded')
      if (d.duplicatesRemoved === undefined || d.duplicatesRemoved === null)
        missing.push('Duplicates removed count must be recorded')
      return { complete: missing.length === 0, missing }
    }
  },
  {
    number:      6,
    key:         'screening',
    label:       'Screening & Eligibility',
    path:        '/screening',
    description: 'Title/abstract screening, full-text review, inclusion/exclusion criteria',
    verify: (data) => {
      const d = data.screening
      if (!d) return { complete: false, missing: ['Screening not completed'] }
      const missing = []
      if (!d.inclusionCriteria?.length)  missing.push('Inclusion criteria not defined')
      if (!d.exclusionCriteria?.length)  missing.push('Exclusion criteria not defined')
      if (d.titleAbstractScreened === undefined)
        missing.push('Title/abstract screening count not recorded')
      if (d.fullTextAssessed === undefined)
        missing.push('Full-text assessed count not recorded')
      if (d.finalIncluded === undefined || d.finalIncluded === null)
        missing.push('Final included studies count not recorded')
      return { complete: missing.length === 0, missing }
    }
  },
  {
    number:      7,
    key:         'quality',
    label:       'Quality Assessment',
    path:        '/quality',
    description: 'Assess risk of bias and quality of included studies',
    verify: (data) => {
      const d = data.quality
      if (!d) return { complete: false, missing: ['Quality assessment not completed'] }
      const missing = []
      if (!d.tool)              missing.push('Quality assessment tool not selected (e.g. ROB-2, CASP)')
      if (!d.summary)           missing.push('Quality assessment summary not provided')
      if (!d.overallJudgement)  missing.push('Overall quality judgement not recorded')
      return { complete: missing.length === 0, missing }
    }
  },
  {
    number:      8,
    key:         'extraction',
    label:       'Data Extraction & Synthesis',
    path:        '/extraction',
    description: 'Extract data from included studies and synthesise findings',
    verify: (data) => {
      const d = data.extraction
      if (!d) return { complete: false, missing: ['Data extraction not completed'] }
      const missing = []
      if (!d.synthesisMethod)   missing.push('Synthesis method not selected (e.g. narrative, meta-analysis)')
      if (!d.extractionFields?.length)
        missing.push('Data extraction fields not defined')
      if (!d.findings)          missing.push('Synthesis findings not recorded')
      return { complete: missing.length === 0, missing }
    }
  },
  {
    number:      9,
    key:         'reporting',
    label:       'Reporting & Publication',
    path:        '/reporting',
    description: 'PRISMA flow diagram, manuscript, cover letter, and submission package',
    verify: (data) => {
      const d = data.reporting
      if (!d) return { complete: false, missing: ['Reporting not completed'] }
      const missing = []
      if (!d.prismaFlowComplete)    missing.push('PRISMA flow diagram not completed')
      if (!d.manuscriptSections?.length)
        missing.push('Manuscript sections not generated')
      if (!d.coverLetter)           missing.push('Cover letter not written')
      if (!d.prismaChecklistItems?.length)
        missing.push('PRISMA 2020 checklist not completed')
      return { complete: missing.length === 0, missing }
    }
  },
]

// ============================================================
// HELPERS
// ============================================================

export function getStep(stepNumber) {
  return STEPS.find(s => s.number === stepNumber) || null
}

export function verifyStep(research, stepNumber) {
  const step = getStep(stepNumber)
  if (!step) return { complete: false, missing: ['Unknown step'] }
  return step.verify(research.data, research.researchTypeKey, research.domainKey)
}

export function getStepsWithStatus(research) {
  return STEPS.map(step => {
    const verification = verifyStep(research, step.number)
    const isCompleted  = research.completedSteps.includes(step.number)
    const isNA         = verification.notApplicable === true

    const previousSteps   = STEPS.filter(s => s.number < step.number)
    const allPreviousDone = previousSteps.every(s => {
      const prev = verifyStep(research, s.number)
      return research.completedSteps.includes(s.number) || prev.notApplicable
    })

    let status = 'locked'
    if (isNA)             status = 'notApplicable'
    else if (isCompleted) status = 'completed'
    else if (allPreviousDone) status = 'current'

    return {
      ...step,
      status,
      verification,
      isClickable: isCompleted || isNA || allPreviousDone,
      lastReview:  research.reviews?.[step.number] || null,
    }
  })
}

// ============================================================
// CLAUDE REVIEW PROMPTS
// ============================================================

export function buildReviewPrompt(research, stepNumber) {
  const step = getStep(stepNumber)
  if (!step) return null

  const stepData = research.data[step.key]
  const regPath  = getRegistrationPath(research.researchTypeKey, research.domainKey)

  const base = `You are a strict systematic review methodology expert following PRISMA 2020.
You are reviewing Step ${stepNumber} (${step.label}) of a systematic review.

Research Title: ${research.title}
Review Type: ${research.researchTypeKey || 'Not selected'}
Domain: ${research.domainKey || 'Not selected'}
Framework: ${research.data?.select?.framework_label || 'Not selected'}

Rules:
- Be honest and precise. Flag anything that violates PRISMA 2020.
- Clearly state what is STRONG, what NEEDS IMPROVEMENT, and what is MISSING.
- Mark mandatory PRISMA 2020 items as BLOCKING if missing.
- The researcher has final say but must address BLOCKING items.
- End with exactly one of: VERDICT: APPROVED or VERDICT: NEEDS WORK`

  const prompts = {
    setup: `${base}

STEP 1 — RESEARCH SETUP
Data: ${JSON.stringify(stepData, null, 2)}

Check:
1. Is the review type appropriate and clearly defined?
2. Is the domain correctly identified?
3. Is the framework appropriate for this context?
4. Is the title specific enough for a systematic review?`,

    pico: `${base}

STEP 2 — RESEARCH QUESTION & PICO
Data: ${JSON.stringify(stepData, null, 2)}

Check per PRISMA 2020:
1. P — Is the population specific and operationalizable?
2. I — Is the intervention/exposure clearly defined?
3. C — Is the comparison defined (or is absence justified)?
4. O — Are primary and secondary outcomes specific and measurable?
5. Is the research question clearly derived from PICO and answerable by a systematic review?`,

    registration: `${base}

STEP 3 — PROTOCOL REGISTRATION
Registration path for this review: ${regPath}
Data: ${JSON.stringify(stepData, null, 2)}

Check:
1. If PROSPERO: does the registration number follow CRD format? Was it registered BEFORE the search?
2. If alternative registry (OSF/INPLASY): is the registration valid and linked?
3. If skipped: is the written justification academically acceptable?
4. PRISMA 2020 Item 2 requires prospective registration — flag retrospective registration.`,

    search: `${base}

STEP 4 — SEARCH STRATEGY
Data: ${JSON.stringify(stepData, null, 2)}

Check per PRISMA 2020:
1. Are at least 2 databases covered?
2. Do search strings use MeSH/controlled vocabulary + free text + Boolean operators?
3. Are the keywords comprehensive and derived from the PICO?
4. Are date ranges, language filters, and other limits documented?`,

    literature: `${base}

STEP 5 — LITERATURE SEARCH & DEDUPLICATION
Data: ${JSON.stringify(stepData, null, 2)}

Check per PRISMA 2020:
1. Are the total records identified across all databases recorded?
2. Is the deduplication method described?
3. Are the counts mathematically consistent?
4. Were automation tools used? If so, are they documented?`,

    screening: `${base}

STEP 6 — SCREENING & ELIGIBILITY
Data: ${JSON.stringify(stepData, null, 2)}

Check per PRISMA 2020:
1. Are inclusion criteria specific and based on PICO?
2. Are exclusion criteria justified and non-overlapping with inclusion?
3. Were title/abstract and full-text screening done in two separate stages?
4. Is the number of excluded studies recorded with reasons?
5. Single reviewer limitation: is it acknowledged and justified (thesis context)?`,

    quality: `${base}

STEP 7 — QUALITY ASSESSMENT
Data: ${JSON.stringify(stepData, null, 2)}

Check per PRISMA 2020:
1. Is the quality assessment tool appropriate for the included study designs?
   (RCTs → ROB-2, observational → ROBINS-I, qualitative → CASP)
2. Is risk of bias assessed at the study level and outcome level?
3. Is the overall quality judgement documented?
4. Are high-risk studies handled appropriately in the synthesis?`,

    extraction: `${base}

STEP 8 — DATA EXTRACTION & SYNTHESIS
Data: ${JSON.stringify(stepData, null, 2)}

Check per PRISMA 2020:
1. Are data extraction fields defined and consistent across studies?
2. Is the synthesis method appropriate for the data type and research question?
3. If meta-analysis: is heterogeneity (I²) assessed and reported?
4. If narrative synthesis: is the structure systematic and transparent?
5. Are the findings clearly linked to the research question?`,

    reporting: `${base}

STEP 9 — REPORTING & PUBLICATION
Data: ${JSON.stringify(stepData, null, 2)}

Check per PRISMA 2020:
1. Is the PRISMA flow diagram complete with all four stages and correct counts?
2. Does the manuscript include all 27 PRISMA 2020 checklist items?
3. Is the cover letter professional and journal-appropriate?
4. Are all limitations (including single reviewer) disclosed?
5. Overall: is this package ready for submission to a peer-reviewed journal?`,
  }

  return prompts[step.key] || `${base}\n\nStep data:\n${JSON.stringify(stepData, null, 2)}`
}

export function buildFinalReviewPrompt(research) {
  return `You are a strict systematic review methodology expert.
You are conducting a FINAL review of a complete systematic review pipeline.

Research Title: ${research.title}
Review Type: ${research.researchTypeKey}
Domain: ${research.domainKey}
Framework: ${research.data?.select?.framework_label}

All step data:
${JSON.stringify(research.data, null, 2)}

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