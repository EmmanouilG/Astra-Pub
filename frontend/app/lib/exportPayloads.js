// Payload builders shared by the pages that export files, so the same project
// always gives the same file wherever it is downloaded from.
import { getTypeMeta } from './stepRegistry'

// vFINAL workbook (screening, access, extraction). `table` is the extraction
// step's { fields, studies }: the page passes its live state, other callers the
// saved step.
export function buildVFinalPayload(research, table) {
  const fields    = table?.fields  || []
  const studies   = table?.studies || []
  const screening = research?.data?.screening || {}
  const meta      = getTypeMeta(research?.researchTypeKey)
  const cite      = (s, i) => s.citation || `Study ${i + 1}`

  // Reports excluded at full text, as listed on the screening step
  // (PRISMA 2020 Item 16b). Title/abstract exclusions are only counted.
  const excluded = (Array.isArray(screening.excludedStudies) ? screening.excludedStudies : [])
    .filter(x => (x?.citation || '').trim())

  // `source` is the bibliographic database. A study's own `source` field is the
  // AI-draft provenance (abstract / full text), so it must not be used here.
  const rows = Array.isArray(screening.records) && screening.records.length > 0
    ? screening.records
    : [
        ...studies.map((s, i) => ({
          id: i + 1, citation: cite(s, i), source: 'N/A',
          ta_decision: 'Include', ft_decision: 'Include', exclusion_reason: '',
        })),
        ...excluded.map((x, i) => ({
          id: studies.length + i + 1, citation: x.citation.trim(), source: 'N/A',
          ta_decision: 'Include', ft_decision: 'Exclude', exclusion_reason: (x.reason || '').trim() || 'Reason not recorded',
        })),
      ]

  return {
    research: {
      title:       research?.title || 'Untitled research',
      review_type: meta?.label || research?.researchTypeKey || 'Systematic Review',
      // Reporting standard for this type (e.g. "PRISMA-ScR 2018"), named on the sheet.
      standard:    meta?.checklist || 'PRISMA 2020',
      // Only literature reviews screen records.
      ...(research?.data?.screening ? {
        screening_counts: {
          excluded_title_abstract: screening.titleAbstractExcluded || 0,
          excluded_full_text:      screening.fullTextExcluded || 0,
          listed_full_text:        excluded.length,
        },
      } : {}),
    },
    screening: rows,
    access: studies.map((s, i) => ({
      id: i + 1, citation: cite(s, i),
      access_status: s.access_status || '', source_url: s.source_url || '', date_obtained: s.date_obtained || '',
    })),
    extraction: {
      fields,
      studies: studies.map((s, i) => ({ id: i + 1, citation: cite(s, i), values: s.values || {} })),
    },
  }
}

// Project details to copy into the OSF web form. Only what the researcher has
// entered; `files` are the other files of the same package.
export function buildOsfPayload(research, files) {
  const d    = research?.data || {}
  const pico = d.pico || {}
  const meta = getTypeMeta(research?.researchTypeKey)
  const reg  = d.registration || {}
  const [p, i, c, o] = research?.researchTypeKey === 'SCOPING_REVIEW'
    ? ['Population', 'Concept', 'Context', 'Outcome']
    : research?.researchTypeKey === 'COHORT_STUDY'
      ? ['Population', 'Exposure', 'Comparison', 'Outcome']
      : ['Population', 'Intervention', 'Comparison', 'Outcome']
  const number = reg.registrationNumber || reg.altRegistrationNumber
  return {
    title:         research?.title || '',
    research_type: meta?.label || '',
    standard:      meta?.checklist || '',
    question:      pico.question || '',
    description:   pico.valueStatement || '',
    framework:     [[p, pico.P || pico.population], [i, pico.I || pico.intervention],
                    [c, pico.C || pico.comparison], [o, pico.O || pico.outcome]]
      .filter(([, v]) => (v || '').trim()).map(([label, value]) => ({ label, value })),
    tags:          (d.search?.keywords || d.dialogue?.keywords || []).slice(0, 10),
    registration:  number
      ? [reg.registryName || (reg.path === 'prospero' ? 'PROSPERO' : ''), number, reg.registrationDate, reg.altRegistrationLink].filter(Boolean).join(', ')
      : '',
    not_registered_reason: number ? '' : (reg.justification || reg.skipReason || ''),
    files:         files || [],
  }
}
