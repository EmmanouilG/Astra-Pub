import { getStepsForType } from './stepRegistry'

// The saved project in the form the Quality Engine reads (quality_engine.py).
// Paper lists and long results stay in the browser: only their counts are sent.

// '/rct-samplesize' -> 'rctSamplesize': the key under which a page saves its data.
const dataKeyOf = (page) => String(page || '').replace(/^\//, '').replace(/-([a-z])/g, (_, c) => c.toUpperCase())

const omit = (obj, keys) => Object.fromEntries(Object.entries(obj || {}).filter(([k]) => !keys.includes(k)))

export function buildAuditProject(research) {
  const data = omit(research.data, ['auditTrail', 'zotero', 'dialogue', 'audit', 'gatekeeper', 'databases', 'extraction', 'packager', 'reporting'])
  const d = research.data || {}

  if (d.dialogue)   data.dialogue   = { summary: d.dialogue.summary }
  if (d.audit)      data.audit      = omit(d.audit, ['_raw_papers', 'other_domain_papers', 'referenced_papers', 'existing_reviews'])
  if (d.gatekeeper) data.gatekeeper = {
    generated_at: d.gatekeeper.generated_at,
    _failed: d.gatekeeper._failed,
    paper_verification: d.gatekeeper.paper_verification && omit(d.gatekeeper.paper_verification, ['papers']),
  }
  if (d.databases)  data.databases  = {
    selectedDatabases: d.databases.selectedDatabases,
    selectedPapersCount: (d.databases.selectedPapers || []).length,
  }
  if (d.extraction) data.extraction = { ...omit(d.extraction, ['studies']), studyCount: d.extraction.studyCount || (d.extraction.studies || []).length }
  if (d.packager)   data.packager   = { generated_at: d.packager.generated_at, user_edits: d.packager.user_edits }
  if (d.reporting)  data.reporting  = {
    ...omit(d.reporting, ['coverLetter']),
    referenceCheck: d.reporting.referenceCheck && omit(d.reporting.referenceCheck, ['results']),
  }

  return {
    id: research.id,
    title: research.title,
    createdAt: research.createdAt,
    researchTypeKey: research.researchTypeKey,
    completedSteps: research.completedSteps || [],
    completedAt: research.completedAt || {},
    stepLog: research.stepLog || {},
    reviews: Object.fromEntries(Object.entries(research.reviews || {}).map(([n, r]) => [n, { verdict: r?.verdict, timestamp: r?.timestamp }])),
    steps: getStepsForType(research.researchTypeKey).map(s => ({
      number: s.number, label: s.label, key: s.key, page: s.page, dataKey: dataKeyOf(s.page),
    })),
    data,
  }
}
