// ============================================================
// Astra-Pub: author details and declarations (all research types)
// ============================================================
// One home for everything journals ask the AUTHORS to declare, stored under
// research.data.declarations. Pure functions only (no storage), so the pages,
// the review prompts and the exports all read the same values.
//
// What is asked follows the ICMJE Recommendations (title page, disclosure of
// relationships, ethics approval, trial data sharing, and disclosure of AI use
// in both the manuscript and the cover letter).
//
// Nothing is ever pre-filled. A declaration is a statement made by the authors,
// so an empty one is exported as a visible "[To be completed ...]" marker.

// Text Astra-Pub used to pre-fill. A project saved with exactly this text may
// never have been read by the researcher, so it does not count as a declaration
// until they confirm it on the Declarations tab.
export const LEGACY_FUNDING  = 'This research received no specific grant from any funding agency.'
export const LEGACY_CONFLICT = 'The authors declare no conflicts of interest.'

const isTrial        = (t) => t === 'RCT' || t === 'RCT_COMPLETED'
const isPrimaryStudy = (t) => isTrial(t) || t === 'COHORT_STUDY'

export function declarationFields(typeKey) {
  const primary = isPrimaryStudy(typeKey)
  return [
    ...(primary ? [
      { key: 'ethics', label: 'Ethics approval', required: true,
        hint: 'Name of the ethics committee, approval number and date; or the exemption, and who granted it.' },
      { key: 'consent', label: 'Informed consent', required: true,
        hint: 'How consent was or will be obtained from participants, or why it was waived and by whom.' },
    ] : [
      { key: 'ethics', label: 'Ethics approval', required: false,
        hint: 'Optional for a review of published studies. Some journals still want one sentence, so check yours.' },
    ]),
    { key: 'funding', label: 'Funding', required: true, legacy: LEGACY_FUNDING,
      hint: 'Name every funder with the grant number, and what the funder did in the study. If there was no funding, say so.' },
    { key: 'conflicts', label: 'Competing interests', required: true, legacy: LEGACY_CONFLICT,
      hint: 'Ask every author. If there are none, say so for all authors.' },
    { key: 'dataAvailability', label: isTrial(typeKey) ? 'Data sharing statement' : 'Data availability', required: true,
      hint: isTrial(typeKey)
        ? 'Will individual participant data be shared? Which data, which other documents (e.g. protocol), from when and for how long, and who can access them and how?'
        : 'Where the data, extraction sheet and code can be found; or why they cannot be shared.' },
    { key: 'authorContributions', label: 'Author contributions', required: true, personal: true,
      hint: 'Who did what, for example: conceptualisation, methodology, analysis, writing, supervision (CRediT roles).' },
    { key: 'aiUse', label: 'Use of AI tools', required: true,
      hint: 'Astra-Pub uses a language model, so this applies to you. Say which tool, what it was used for, and that the authors checked the result. Say it in the cover letter too.' },
    { key: 'acknowledgements', label: 'Acknowledgements', required: false, personal: true,
      hint: 'Optional. People who helped but are not authors, with their permission.' },
  ]
}

export const emptyAuthor = () => ({ name: '', degrees: '', affiliation: '', orcid: '', contact: '', corresponding: false })

// A starting text for the AI-use statement. Only inserted when the researcher
// clicks the button; the brackets force them to finish it.
export const AI_USE_DRAFT = 'During the preparation of this work the authors used Astra-Pub, a research assistant that uses the Claude language model (Anthropic), for [state the tasks, e.g. drafting sections of the manuscript and checking reporting items]. The authors [describe how the output was reviewed and corrected] and take full responsibility for the content.'

const text = (v) => (typeof v === 'string' ? v.trim() : '')

// The declarations of a research, resolved from the current store and, for
// projects saved before it existed, from the two older fields.
export function getDeclarations(research) {
  const d = research?.data?.declarations || {}
  const legacy = (own, old, preFilled) => {
    if (typeof own === 'string') return own
    return text(old) && text(old) !== preFilled ? text(old) : ''
  }
  return {
    ...d,
    manuscriptAuthors: Array.isArray(d.manuscriptAuthors) ? d.manuscriptAuthors : [],
    funding:   legacy(d.funding,   research?.data?.reporting?.fundingStatement,   LEGACY_FUNDING),
    conflicts: legacy(d.conflicts, research?.data?.extraction?.conflictStatement, LEGACY_CONFLICT),
  }
}

const namedAuthors = (decl) => (decl.manuscriptAuthors || []).filter(a => text(a?.name))

// Labels of what journals require that has not been provided yet.
export function missingDeclarations(research) {
  const decl = getDeclarations(research)
  const authors = namedAuthors(decl)
  const missing = declarationFields(research?.researchTypeKey)
    .filter(f => f.required && !text(decl[f.key])).map(f => f.label)
  if (!authors.length) missing.unshift('Author names and affiliations')
  else if (!authors.some(a => a.corresponding && text(a.contact))) missing.unshift('Corresponding author and contact details')
  return missing
}

// Payload for the Word export (packager_export.py renders it).
export function declarationsForExport(research) {
  const decl = getDeclarations(research)
  return {
    authors: namedAuthors(decl),
    statements: declarationFields(research?.researchTypeKey)
      .filter(f => f.required || text(decl[f.key]))
      .map(f => ({ heading: f.label, text: text(decl[f.key]) })),
  }
}

// What the AI reviewer may see: the statements, but never who the authors are
// (names, contact details, initials in contributions, acknowledged people).
export function declarationsForReview(research) {
  const decl = getDeclarations(research)
  const out = { authors: namedAuthors(decl).length ? 'provided (withheld from this review)' : 'NOT PROVIDED YET' }
  for (const f of declarationFields(research?.researchTypeKey)) {
    const value = text(decl[f.key])
    if (!value && !f.required) continue
    out[f.label] = !value ? 'NOT PROVIDED YET' : f.personal ? 'provided (withheld from this review)' : value
  }
  return out
}

export function declarationsReviewText(research) {
  return 'Declarations (exported in their own section of the manuscript):\n' +
    Object.entries(declarationsForReview(research)).map(([k, v]) => `- ${k}: ${v}`).join('\n')
}

// research.data as the final reviewer should see it: personal details removed,
// and old pre-filled statements not passed off as the researcher's own.
export function dataForReview(research) {
  const data = { ...(research?.data || {}) }
  const decl = getDeclarations(research)
  data.declarations = declarationsForReview(research)
  // The Zotero key is a password: it must never reach the language model.
  if (data.zotero) { const { apiKey: _key, ...zotero } = data.zotero; data.zotero = zotero }
  if (data.reporting)  data.reporting  = { ...data.reporting,  fundingStatement:  decl.funding   || 'NOT PROVIDED YET' }
  if (data.extraction) data.extraction = { ...data.extraction, conflictStatement: decl.conflicts || 'NOT PROVIDED YET' }
  return data
}
