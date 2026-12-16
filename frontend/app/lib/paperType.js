// Paper type (study design) for the filter on the database-selector page.
//
// Two sources, in this order:
//   1. paper.pub_types — what the databases themselves say (database_search.py).
//   2. the title — only when it states the design ("...: a systematic review").
// When neither says it, the paper is 'other'. Nothing is guessed. A paper can
// have more than one type (e.g. a systematic review with a meta-analysis).

export const PAPER_TYPES = [
  { id: 'systematic_review', label: 'Systematic review' },
  { id: 'meta_analysis',     label: 'Meta-analysis' },
  { id: 'scoping_review',    label: 'Scoping review' },
  { id: 'umbrella_review',   label: 'Umbrella review' },
  { id: 'rct',               label: 'Randomised trial' },
  { id: 'cohort',            label: 'Cohort study' },
  { id: 'other_review',      label: 'Other review' },
  { id: 'other',             label: 'Other / type not given' },
]

// A protocol, correction or comment names a design without being that study.
const NOT_THE_STUDY = /\b(study|trial|review) protocol\b|\bprotocol (for|of) (a|an|the)\b|[:\-–—] ?(a |the )?protocol\b|^(re|reply|response|comment|commentary|correction|corrigendum|erratum|retraction|retracted)\b/i

const UMBRELLA = /\bumbrella review\b|\b(overview|review) of (systematic |published )?(reviews|meta-?analyses)\b/i
const SCOPING  = /\bscoping (literature )?review\b/i

export function getPaperTypes(paper) {
  const title = paper?.title || ''
  const db    = (paper?.pub_types || []).map(t => String(t).toLowerCase())
  const types = new Set()

  // 1. The databases' own types
  const says = (re) => db.some(t => re.test(t))
  if (says(/systematic.?review/))   types.add('systematic_review')
  if (says(/meta.?analysis/))       types.add('meta_analysis')
  if (says(/scoping.?review/))      types.add('scoping_review')
  if (says(/umbrella.?review/))     types.add('umbrella_review')
  if (says(/^randomi[sz]ed controlled trial/)) types.add('rct')

  // A published Cochrane review (DOI ...CD012345) is a systematic review by
  // definition; its protocols share the journal and DOI pattern, but say so.
  if (/10\.1002\/14651858\.cd/i.test(paper?.doi || '') &&
      !/\bprotocol\b/i.test(`${title} ${paper?.abstract || ''}`)) types.add('systematic_review')

  // 2. The title, when it states the design
  if (!NOT_THE_STUDY.test(title)) {
    const umbrella = UMBRELLA.test(title)
    if (umbrella) types.add('umbrella_review')
    if (SCOPING.test(title)) types.add('scoping_review')
    if (!umbrella && /\bsystematic (literature )?review\b/i.test(title)) types.add('systematic_review')
    if (!umbrella && /\bmeta-? ?analysis\b/i.test(title)) types.add('meta_analysis')
    // Plural "trials" is normally a review OF trials, so only the singular counts.
    if (types.size === 0 && !/\b(non|quasi)[- ]?randomi[sz]ed|secondary analysis|post[- ]?hoc/i.test(title) &&
        /\brandomi[sz]ed\b.{0,60}\b(trial|study)\b/i.test(title)) types.add('rct')
    if (types.size === 0 && /\bcohort (study|analysis)\b|\b(prospective|retrospective|birth|population-based) cohort\b/i.test(title)) types.add('cohort')
    if (types.size === 0 && /\b(narrative|literature|integrative|rapid|critical|mini)[- ]?review\b/i.test(title)) types.add('other_review')
  }

  if (types.size === 0 && says(/review/)) types.add('other_review')
  return types.size ? [...types] : ['other']
}
