// Cross-step decision propagation (RCT protocol type).
//
// Historically each RCT step drafted from the PICO, and only a few steps also
// read one hand-picked earlier step (e.g. sample size read outcomes). So a
// decision resolved in an earlier step — e.g. the eligibility step's handling
// of benzodiazepine/antipsychotic users — did NOT appear in later drafts and
// could be re-raised as "unresolved". This helper builds a single block from
// EVERY completed earlier step so later drafts stay consistent with what the
// researcher has already settled, and never re-ask it — unless the researcher
// edits that earlier step. (The per-step REVIEW prompts are intentionally not
// changed; they stay scoped to their own SPIRIT item.)

// Steps in order. Keys match the researchStore data keys each step saves.
const RCT_STEP_ORDER = [
  ['pico',             'PICO & trial objectives'],
  ['registration',     'Trial registration'],
  ['rctEligibility',   'Eligibility criteria'],
  ['rctInterventions', 'Interventions (arms, procedures, fidelity)'],
  ['rctOutcomes',      'Outcomes'],
  ['rctSamplesize',    'Sample size & power'],
  ['rctRandomisation', 'Randomisation & allocation concealment'],
  ['rctBlinding',      'Blinding'],
  ['rctAnalysis',      'Statistical analysis plan'],
]

// Bookkeeping fields that are not researcher content — never propagated.
const SKIP_FIELDS = new Set(['complete', 'source', 'provenance'])

function stepLines(data) {
  return Object.entries(data)
    .filter(([k, v]) =>
      !SKIP_FIELDS.has(k) && !k.startsWith('_') &&
      typeof v === 'string' && v.trim())
    .map(([k, v]) => `  - ${k}: ${v.trim()}`)
}

// Returns a prompt block carrying the content of every completed step BEFORE
// `currentKey`, or '' when there is nothing earlier to carry forward.
export function buildPriorStepsBlock(research, currentKey) {
  const idx = RCT_STEP_ORDER.findIndex(([k]) => k === currentKey)
  if (idx <= 0) return ''
  const blocks = []
  for (let i = 0; i < idx; i++) {
    const [key, label] = RCT_STEP_ORDER[i]
    const d = research?.data?.[key]
    if (!d || typeof d !== 'object') continue
    const lines = stepLines(d)
    if (lines.length) blocks.push(`### ${label}\n${lines.join('\n')}`)
  }
  if (!blocks.length) return ''
  return `

DECISIONS ALREADY MADE IN EARLIER STEPS OF THIS PROTOCOL — these are settled by the researcher. Draft this step to be CONSISTENT with them: reuse the specifics already stated (population, intervention and dose, comparator, outcomes, stratification factors, analysis choices) and do NOT re-open, contradict, or re-flag as "unresolved"/"not specified" any decision an earlier step has already settled. Add only genuinely new, step-specific detail.
${blocks.join('\n\n')}`
}
