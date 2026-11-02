// ============================================================
// Astra-Pub: Cross-step data dependencies (all research types)
// ============================================================
// Maps a step's storage key (the key passed to saveStepData) to the OTHER
// steps whose saved data is derived from or pre-populated from it. When a
// step is (re-)saved, every dependent step that already has its own saved
// data gets a "stale" flag — a soft, dismissible warning telling the
// researcher that an upstream input changed and this step may need a
// second look. Nothing is invalidated or locked; it's purely informational
// (see researchStore.js's markDependentsStale / clearStale).
//
// Built from the actual cross-step reads in the code, not guessed — extend
// a type's map if a page starts reading another step's data. See:
//   - search/page.js reads pico; screening/page.js reads pico+literature;
//     extraction/page.js reads pico+screening; reporting/page.js reads
//     literature+screening; packager/page.js reads reporting
//     (SR / Meta-Analysis / Scoping Review share this pipeline)
//   - umbrella-overlap/page.js reads pico+extraction (Umbrella Review only)
//   - cohort-{design,participants,exposure,outcomes}/page.js read pico;
//     cohort-{participants,exposure,outcomes}/page.js read cohortDesign;
//     cohort-confounders/page.js reads cohortExposure+cohortOutcomes
//   - rct-{eligibility,interventions,outcomes,samplesize,randomisation,
//     blinding,analysis}/page.js read pico; rct-samplesize/analysis read
//     rctOutcomes; rct-randomisation reads rctEligibility; rct-blinding
//     reads rctInterventions; rct-analysis reads rctSamplesize

const SHARED_LITERATURE_PIPELINE = {
  pico:       ['search', 'screening', 'extraction'],
  search:     ['literature'],
  literature: ['screening', 'reporting'],
  screening:  ['reporting', 'extraction'],
  reporting:  ['packager'],
}

export const STEP_DEPENDENTS_BY_TYPE = {
  SYSTEMATIC_REVIEW: SHARED_LITERATURE_PIPELINE,
  META_ANALYSIS:      SHARED_LITERATURE_PIPELINE,
  SCOPING_REVIEW:     SHARED_LITERATURE_PIPELINE,
  UMBRELLA_REVIEW: {
    ...SHARED_LITERATURE_PIPELINE,
    pico:       [...SHARED_LITERATURE_PIPELINE.pico, 'umbrellaOverlap'],
    extraction: ['umbrellaOverlap'],
  },
  RCT: {
    pico:             ['rctEligibility', 'rctInterventions', 'rctOutcomes', 'rctSamplesize', 'rctRandomisation', 'rctBlinding', 'rctAnalysis'],
    rctOutcomes:      ['rctSamplesize', 'rctAnalysis'],
    rctEligibility:   ['rctRandomisation'],
    rctInterventions: ['rctBlinding'],
    rctSamplesize:    ['rctAnalysis'],
    reporting:        ['packager'],
  },
  // Completed RCT (CONSORT) reuses the RCT method keys and adds the actual
  // results (rctResults) which feed the analysis (synthesizer) and reporting.
  RCT_COMPLETED: {
    pico:             ['rctEligibility', 'rctInterventions', 'rctOutcomes', 'rctSamplesize', 'rctRandomisation', 'rctBlinding', 'rctAnalysis'],
    rctOutcomes:      ['rctSamplesize', 'rctAnalysis', 'rctResults'],
    rctEligibility:   ['rctRandomisation'],
    rctInterventions: ['rctBlinding'],
    rctSamplesize:    ['rctAnalysis'],
    rctAnalysis:      ['synthesizer'],
    rctResults:       ['synthesizer', 'reporting'],
    synthesizer:      ['reporting'],
    reporting:        ['packager'],
  },
  COHORT_STUDY: {
    pico:           ['cohortDesign', 'cohortParticipants', 'cohortExposure', 'cohortOutcomes', 'cohortConfounders', 'extraction'],
    cohortDesign:   ['cohortParticipants', 'cohortExposure', 'cohortOutcomes'],
    cohortExposure: ['cohortConfounders'],
    cohortOutcomes: ['cohortConfounders'],
    reporting:      ['packager'],
  },
}

export const STEP_LABELS = {
  pico:       'PICO & Research Question',
  registration: 'Protocol Registration',
  search:     'Search Strategy',
  literature: 'Database Search & Deduplication',
  screening:  'Screening & Eligibility',
  extraction: 'Data Extraction',
  quality:    'Risk-of-Bias Assessment',
  synthesizer:'Synthesis',
  reporting:  'Flow Diagram & Manuscript',
  packager:   'Submission Package',
  umbrellaOverlap:  'Overlap Assessment (CCA)',
  cohortDesign:     'Study Design & Setting',
  cohortParticipants: 'Participants',
  cohortExposure:   'Exposure Definition & Measurement',
  cohortOutcomes:   'Outcome Definition & Follow-Up',
  cohortConfounders:'Confounders',
  rctEligibility:   'Participant Eligibility Criteria',
  rctInterventions: 'Interventions',
  rctOutcomes:      'Outcomes',
  rctSamplesize:    'Sample Size & Power Calculation',
  rctRandomisation: 'Randomisation',
  rctBlinding:      'Blinding',
  rctAnalysis:      'Statistical Analysis Plan',
  rctResults:       'Trial Results (Flow, Baseline, Outcomes, Harms)',
}
