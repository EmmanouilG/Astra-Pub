// ============================================================
// Astra-Pub: Reporting-checklist AUTO-DETECT
// ------------------------------------------------------------
// The reporting-checklist tab (reporting/page.js) is shared by every
// research type. Each item is a REPORTING-checklist line the researcher
// confirms is addressed in the manuscript. Many of those items correspond
// to pipeline work the researcher has ALREADY done and recorded in earlier
// steps — and which Astra's manuscript generator writes into the Methods
// from that recorded data. For those items we can safely PRE-CHECK the box
// (the researcher still confirms/overrides every one).
//
// HONESTY RULE (the whole point — never overstate):
//   Auto-check an item ONLY when a RECORDED, COMPLETED upstream step backs
//   it — i.e. METHODS/PROCESS, OBJECTIVES, and REGISTRATION items, the ones
//   Astra's generator reports in the Methods from recorded data. We do NOT
//   auto-check:
//     - Title / Abstract (the researcher's own wording),
//     - Results / Discussion items (depend on the manuscript text + actual
//       findings the researcher writes at THIS step, not on recorded data),
//     - funding / competing-interests / data-availability (entered at the
//       reporting step itself, often still empty on first arrival),
//     - optional / conditional items (e.g. PRISMA-ScR critical-appraisal
//       items 12 & 16, which a scoping review does not perform).
//   When a type/item mapping is uncertain, it is LEFT OUT → the box stays
//   manual. A box is pre-checked only if it is genuinely, verifiably backed.
//
// The signal is `research.completedSteps` (step NUMBERS the researcher has
// explicitly completed) resolved to step KEYS via the type's step registry.
// A completed step means that work was done, recorded, and (optionally)
// peer-reviewed, then confirmed — exactly "data Astra already has".
// ============================================================

import { getStepsForType } from './stepRegistry'

// Per research type: checklist ITEM NUMBER -> the upstream step KEY (or list
// of keys, ALL required) whose completion records the work that item reports.
// Keys must match stepRegistry.js exactly. Only Methods/process + objectives
// + registration items appear here, by design (see HONESTY RULE above).
const AUTODETECT_RULES = {
  // PRISMA-ScR 2018 (22 items; 12 & 16 are optional critical-appraisal — never here)
  SCOPING_REVIEW: {
    4:  'research_question',      // objectives with PCC
    5:  'registration',           // protocol / registration
    6:  'screen_title_abstract',  // eligibility criteria
    7:  'search_execute',         // information sources (databases, dates)
    8:  'search_strategy',        // full reproducible search strategy
    9:  'screen_full_text',       // selection process
    10: 'charting',               // data charting process
    11: 'charting',               // variables / data items charted
    13: 'synthesis',              // methods of summarising charted data
  },
  // PRISMA 2020 (27 items, OFFICIAL numbering — Page et al., BMJ 2021, Table 1).
  // Left manual on purpose: 12 effect measures (a narrative SR may have none),
  // 14 reporting-bias methods and 15 certainty methods (no pipeline step records
  // them for an SR), and all Results / Discussion items.
  SYSTEMATIC_REVIEW: {
    4:  'pico',                   // objectives
    5:  'screen_title_abstract',  // eligibility criteria
    6:  'search_execute',         // information sources (+ dates searched)
    7:  'search_strategy',        // full search strategies
    8:  'screen_full_text',       // selection process
    9:  'extraction',             // data collection process
    10: 'extraction',             // data items
    11: 'risk_of_bias',           // study risk-of-bias assessment methods
    13: 'synthesis',              // synthesis methods
    24: 'registration',           // registration and protocol
  },
  // PRISMA 2020 (official numbering) + MOOSE (items 28-62). PRISMA process
  // items + the unambiguous MOOSE process items only; MOOSE content/appraisal
  // items stay manual.
  META_ANALYSIS: {
    4:  'research_question',
    5:  'screen_title_abstract',
    6:  'search_execute',
    7:  'search_strategy',
    8:  'screen_full_text',
    9:  'extraction',
    10: 'extraction',
    11: 'risk_of_bias',
    13: 'pooling',                // synthesis methods (pooling)
    14: 'publication_bias',       // reporting-bias (publication bias) methods
    24: 'registration',
    35: 'search_strategy',        // MOOSE: search strategy incl. keywords
    37: 'search_execute',         // MOOSE: databases and registries searched
    50: 'pooling',                // MOOSE: description of statistical methods
  },
  // PRIOR 2022 (27 items)
  UMBRELLA_REVIEW: {
    4:  'research_question',      // objectives
    5:  'screen_title_abstract',  // eligibility criteria (definition of SR used)
    6:  'search_execute',         // information sources & search dates
    7:  'search_strategy',        // full reproducible search strategies
    8:  'screen_full_text',       // study selection process
    9:  'extraction',             // data collection process
    10: 'extraction',            // variables / outcomes sought
    11: 'quality_amstar',         // methods for assessing quality (AMSTAR 2)
    12: 'synthesis',              // methods for synthesising results
    23: 'registration',           // registration & protocol
  },
  // SPIRIT 2025 (34 items) — trial PROTOCOL design steps
  RCT: {
    4:  'registration',           // trial registration
    10: 'pico_objectives',        // specific objectives
    13: 'eligibility',            // trial setting
    14: 'eligibility',            // eligibility criteria
    15: 'interventions',          // intervention & comparator
    16: 'outcomes',               // primary & secondary outcomes
    19: 'sample_size',            // sample size
    21: 'randomisation',          // randomisation (sequence generation)
    22: 'allocation_concealment', // allocation concealment mechanism
    24: 'blinding',               // blinding
    27: 'statistical_methods',    // statistical methods
  },
  // CONSORT 2025 (30 items) — COMPLETED randomised trial. Methods/registration
  // items are backed by the design steps; the Results items (22-27) are backed
  // by the dedicated results-entry step, where the researcher enters the actual
  // flow/baseline/outcome/harms data (not invented). Title/abstract, funding,
  // PPI, design, harms-definition, ancillary analyses, and Discussion stay manual.
  RCT_COMPLETED: {
    2:  'registration',            // trial registration
    // 3 (where the protocol and SAP can be accessed) is NOT auto-ticked: the
    // registration step records the registry and number, not a protocol/SAP
    // location, so nothing in the pipeline backs it.
    7:  'pico_objectives',         // objectives
    11: 'eligibility',             // settings & locations
    12: 'eligibility',             // eligibility criteria
    13: 'interventions',           // interventions (as delivered)
    14: 'outcomes',                // pre-specified outcomes
    16: 'sample_size',             // sample size
    17: 'randomisation',           // sequence generation / type
    18: 'allocation_concealment',  // allocation concealment mechanism
    19: 'allocation_concealment',  // who generated / enrolled / assigned
    20: 'blinding',                // blinding
    21: 'statistical_methods',     // statistical methods
    // 24 (intervention as ACTUALLY administered + concomitant care, CONSORT
    // 2025 24a/24b) is NOT auto-ticked: the interventions step records the
    // arms and the fidelity-monitoring plan, not adherence or concomitant care.
    22: 'results',                 // participant flow (actual)
    23: 'results',                 // recruitment dates
    25: 'results',                 // baseline data table
    26: 'results',                 // outcomes & estimation
    27: 'results',                 // harms
  },
  // STROBE 2007 (22 items) — observational cohort
  COHORT_STUDY: {
    3:  'research_question',      // objectives / hypotheses
    4:  'study_design',           // key design elements
    5:  'study_design',           // setting, locations, dates
    6:  'participants',           // eligibility & selection of exposed/unexposed
    7:  ['exposure', 'outcomes', 'confounders'], // variables clearly defined
    8:  'data_sources',           // data sources & measurement
    9:  'bias',                   // efforts to address bias
    11: 'statistical_methods',    // handling of quantitative variables
    12: 'statistical_methods',    // statistical methods
  },
}

// ------------------------------------------------------------
// CONTENT GATES. Some checklist items are backed by a step that can be marked
// COMPLETE while the SPECIFIC field the item reports is still empty or holds
// the honest "not reported" marker. For those items, step completion alone is
// NOT enough to pre-check the box — the recorded data must actually confirm the
// item. This is applied ON TOP of the step-completion rule above.
//
// The main case is the CONSORT 2025 completed-RCT RESULTS items: a researcher
// can finish the results step (step 11) having entered "not reported" for, say,
// the baseline-by-arm table or harms. Pre-checking those as "Astra-detected"
// would overstate compliance (and a peer review rightly flags it). So each is
// gated on its actual field in research.data.rctResults.
// ------------------------------------------------------------

// True only when a field holds real, confirming content — not empty, not the
// "not reported" honesty marker, not a bare placeholder.
function hasContent(v) {
  if (typeof v !== 'string') return false
  const s = v.trim()
  if (!s) return false
  if (/not reported/i.test(s)) return false     // the app's explicit "we don't have this" marker
  if (/^\[[^\]]*\]$/.test(s)) return false       // a bare [bracketed placeholder]
  if (/^(n\/?a|tbd|unknown|-|–|—)$/i.test(s)) return false
  return true
}

const CONTENT_GATES = {
  RCT_COMPLETED: {
    22: r => { const d = r?.data?.rctResults || {}; return hasContent(d.lossReasonsIntervention) || hasContent(d.lossReasonsComparator) }, // flow losses/exclusions WITH REASONS
    23: r => hasContent(r?.data?.rctResults?.recruitmentDates),                                                                            // recruitment & follow-up dates
    25: r => hasContent(r?.data?.rctResults?.baseline),                                                                                    // baseline table by group
    26: r => { const o = r?.data?.rctResults?.outcomes; return Array.isArray(o) && o.some(x => hasContent(x?.intervention) && hasContent(x?.comparator) && hasContent(x?.effect)) }, // an outcome reported per group with an effect estimate
    27: r => hasContent(r?.data?.rctResults?.harms),                                                                                       // harms by group
  },
}

// Return { itemNumber: true } for every checklist item that a COMPLETED
// upstream step backs for this research. Pure, deterministic, side-effect free.
// Empty object when the type is unknown, has no rules, or no backing step is
// complete yet — so it never pre-checks anything it cannot justify.
export function autoDetectChecklistItems(researchTypeKey, research) {
  const rules = AUTODETECT_RULES[researchTypeKey]
  if (!rules || !research) return {}

  const steps = getStepsForType(researchTypeKey)
  const completedNumbers = new Set(research.completedSteps || [])
  const doneKeys = new Set(
    steps.filter(s => completedNumbers.has(s.number)).map(s => s.key)
  )

  const gates = CONTENT_GATES[researchTypeKey] || {}
  const detected = {}
  for (const [itemNum, need] of Object.entries(rules)) {
    const needs = Array.isArray(need) ? need : [need]
    // ALL required steps must be completed for the item to count as backed.
    if (!(needs.length > 0 && needs.every(k => doneKeys.has(k)))) continue
    // Content-dependent items also need the recorded data to CONFIRM them — a
    // completed step whose field is empty or "not reported" must not pre-check.
    const gate = gates[Number(itemNum)]
    if (gate && !gate(research)) continue
    detected[Number(itemNum)] = true
  }
  return detected
}

// Count helper for the UI banner.
export function autoDetectedCount(researchTypeKey, research) {
  return Object.keys(autoDetectChecklistItems(researchTypeKey, research)).length
}
