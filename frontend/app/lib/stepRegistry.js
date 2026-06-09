// ============================================================
// Astra-Pub: RESEARCH TYPE STEP REGISTRY
// ------------------------------------------------------------
// Single source of truth for "which steps does each research
// type have". The app reads this to:
//   - render the step map / navigator (playbook page)
//   - decide which workspace page each step opens
//   - drive locking/unlocking (gating)
//   - build the per-step Claude peer-review focus
//
// PRINCIPLE (from the thesis):
//   - Every step is REAL researcher work, recorded + auditable.
//     No "acknowledge only" steps.
//   - Each step is peer-reviewed individually before the next
//     unlocks; a FINAL review checks all steps together.
//   - The app OWNS the data (vFINAL = single source of truth).
//     External tools (Zotero, Rayyan, scite) are OPTIONAL
//     orchestrated assists, never mandatory detours.
//
// This file defines DATA ONLY. It changes no page behaviour by
// itself. Pages will read from it in later steps.
// ============================================================

// Status legend for the `pageStatus` field (build tracking only):
//   'exists'   -> a working page already implements this step
//   'partial'  -> a page exists but needs work to match the spec
//   'tobuild'  -> no page yet; must be created
//   'shared'   -> handled within another step's page (sub-section)

export const SYSTEMATIC_REVIEW_STEPS = [
  {
    number: 1,
    key: 'pico',
    label: 'Define PICO & research question',
    page: '/pico',
    pageStatus: 'exists', // working: drafts from research, editable, peer-reviewed, gated
    reviewFocus:
      'Each PICO element specific and operationalizable; primary vs secondary outcomes distinguished; research question derives clearly from PICO and is answerable by a systematic review.',
  },
  {
    number: 2,
    key: 'registration',
    label: 'Register protocol (PROSPERO / OSF / INPLASY)',
    page: '/registration',
    pageStatus: 'exists', // chosen over duplicate /prospero (retire /prospero later)
    reviewFocus:
      'Prospective registration (PRISMA Item 2); valid registry number or an academically acceptable justification.',
  },
  {
    number: 3,
    key: 'search_strategy',
    label: 'Build search strategy (MeSH terms + Boolean operators)',
    page: '/search',
    pageStatus: 'partial', // exists but calls a missing /search/generate route; needs reconciliation
    reviewFocus:
      'Controlled vocabulary + free text + Boolean; derived from PICO; date/language limits documented.',
  },
  {
    number: 4,
    key: 'search_execute',
    label: 'Search databases (PubMed, Scopus, Cochrane, …)',
    page: '/search',
    pageStatus: 'shared', // executed via the working /audit + database_search backend
    reviewFocus:
      'At least 2 databases (PRISMA); search reproducible and fully documented per database.',
  },
  {
    number: 5,
    key: 'dedup',
    label: 'Deduplicate results (app-owned; optional Zotero import)',
    page: '/literature',
    pageStatus: 'partial',
    reviewFocus:
      'Records-identified and records-after-deduplication recorded and mathematically consistent; dedup method stated.',
  },
  {
    number: 6,
    key: 'screen_title_abstract',
    label: 'Title/abstract screening (criteria + counts)',
    page: '/screening',
    pageStatus: 'exists',
    reviewFocus:
      'Inclusion/exclusion criteria based on PICO; title/abstract counts consistent; screening tool noted.',
  },
  {
    number: 7,
    key: 'resolve_conflicts',
    label: 'Resolve reviewer conflicts (or disclose single-reviewer limitation)',
    page: '/screening',
    pageStatus: 'shared',
    reviewFocus:
      'Two-reviewer conflicts resolved, OR single-reviewer limitation explicitly acknowledged for disclosure.',
  },
  {
    number: 8,
    key: 'screen_full_text',
    label: 'Full-text screening (counts + exclusion reasons)',
    page: '/screening',
    pageStatus: 'shared',
    reviewFocus:
      'Full-text assessed/excluded counts consistent; PRISMA Item 17 exclusion reasons recorded.',
  },
  {
    number: 9,
    key: 'extraction',
    label: 'Data extraction into vFINAL Excel (standardised form)',
    page: '/extraction',
    pageStatus: 'exists',
    reviewFocus:
      'Extraction fields consistent and complete across studies; vFINAL is the single source of truth.',
  },
  {
    number: 10,
    key: 'risk_of_bias',
    label: 'Risk-of-bias assessment (e.g. Cochrane RoB 2)',
    page: '/quality',
    pageStatus: 'exists',
    reviewFocus:
      'Tool matches included study designs; bias assessed at study/outcome level; overall judgement recorded.',
  },
  {
    number: 11,
    key: 'synthesis',
    label: 'Synthesise results (narrative or meta-analysis)',
    page: '/synthesizer',
    pageStatus: 'exists', // chosen over /extraction overlap for synthesis
    reviewFocus:
      'Synthesis method fits data/question; heterogeneity (I²) if meta-analysis; findings tied to the research question.',
  },
  {
    number: 12,
    key: 'flow_diagram',
    label: 'Generate PRISMA 2020 flow diagram',
    page: '/reporting',
    pageStatus: 'partial',
    reviewFocus:
      'Four phases present; counts match the screening steps; diagram mathematically consistent.',
  },
  {
    number: 13,
    key: 'manuscript',
    label: 'Write manuscript (PRISMA 2020 27-item checklist)',
    page: '/reporting',
    pageStatus: 'shared',
    reviewFocus:
      'All 27 PRISMA items addressed; limitations (incl. single reviewer) disclosed.',
  },
  {
    number: 14,
    key: 'submit',
    label: 'Assemble submission package',
    page: '/packager',
    pageStatus: 'partial', // packager exists but download routes missing
    reviewFocus:
      'Package complete: manuscript, flow diagram, cover letter, vFINAL, verified citations — submission-ready.',
  },
]

// ============================================================
// REGISTRY: research type -> its ordered steps + metadata
// (Only SYSTEMATIC_REVIEW is filled now. Others are placeholders
//  to be filled in later phases — CONSORT for RCT, STROBE for
//  cohort, etc. The MECHANISM is type-agnostic.)
// ============================================================

export const RESEARCH_TYPE_REGISTRY = {
  SYSTEMATIC_REVIEW: {
    label: 'Systematic Review',
    checklist: 'PRISMA 2020',
    steps: SYSTEMATIC_REVIEW_STEPS,
    hasFinalReview: true,
  },

  // Placeholders — mechanism supports them; content added later, one type at a time.
  META_ANALYSIS:  { label: 'Meta-Analysis',  checklist: 'PRISMA 2020 + MOOSE', steps: null, hasFinalReview: true },
  SCOPING_REVIEW: { label: 'Scoping Review', checklist: 'PRISMA-ScR 2018',     steps: null, hasFinalReview: true },
  UMBRELLA_REVIEW:{ label: 'Umbrella Review',checklist: 'PRIOR 2022',          steps: null, hasFinalReview: true },
  RCT:            { label: 'RCT Protocol',   checklist: 'CONSORT 2010',        steps: null, hasFinalReview: true },
  COHORT_STUDY:   { label: 'Cohort Study',   checklist: 'STROBE 2007',         steps: null, hasFinalReview: true },
}

// ============================================================
// HELPERS
// ============================================================

// Return the ordered steps for a research type key, or [] if not yet defined.
export function getStepsForType(researchTypeKey) {
  const entry = RESEARCH_TYPE_REGISTRY[researchTypeKey]
  if (!entry || !entry.steps) return []
  return entry.steps
}

// Return metadata (label, checklist, hasFinalReview) for a type.
export function getTypeMeta(researchTypeKey) {
  const entry = RESEARCH_TYPE_REGISTRY[researchTypeKey]
  if (!entry) return null
  return { label: entry.label, checklist: entry.checklist, hasFinalReview: entry.hasFinalReview }
}

// Is this research type fully defined (has its step list) yet?
export function isTypeImplemented(researchTypeKey) {
  return !!RESEARCH_TYPE_REGISTRY[researchTypeKey]?.steps
}

// Total step count for a type (0 if undefined).
export function getStepCount(researchTypeKey) {
  return getStepsForType(researchTypeKey).length
}