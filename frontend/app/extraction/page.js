'use client'
import { getStepCount, getTypeMeta, getStepsForType } from '../lib/stepRegistry'
import { useState, useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import {
  getResearch,
  saveStepData,
  markStepComplete,
  saveStepReview,
  markDependentsStale,
  clearStale,
} from '../lib/researchStore'
import { STEP_LABELS } from '../lib/stepDependencies'
import { API_BASE } from '../lib/apiBase'

// Which step number this page (/extraction) is, per research type.
// Systematic Review & Umbrella Review: step 8. Meta-Analysis, Scoping
// Review, and Cohort Study: step 7 (different page structure/step count).
function getExtractionStepNumber(researchTypeKey) {
  const steps = getStepsForType(researchTypeKey || 'SYSTEMATIC_REVIEW')
  const step = steps.find(s => s.page === '/extraction')
  return step ? step.number : 8
}

const DEFAULT_EXTRACTION_FIELDS = [
  'Study design',
  'Sample size / participants',
  'Country / setting',
  'Intervention / exposure',
  'Comparison / control',
  'Outcome measures',
  'Key findings',
  'Risk of bias judgement',
]

// PRISMA-ScR / JBI charting fields — no risk-of-bias/quality field, since
// scoping reviews do not conduct quality appraisal (unlike systematic reviews).
const DEFAULT_CHARTING_FIELDS = [
  'Study design',
  'Population',
  'Concept (intervention/phenomenon/issue)',
  'Context (setting, location, circumstance)',
  'Country / setting',
  'Sample size / participants',
  'Key findings',
]

// STROBE Item 8 — a cohort study is the researcher's own primary study, so
// this step lists the researcher's OWN data sources/measurement instruments
// (EHR, registry, questionnaire), not published studies found via a search.
const DEFAULT_DATA_SOURCES_FIELDS = [
  'Data source / instrument name',
  'Variable(s) captured',
  'Measurement method',
  'Validity / reliability evidence',
  'Coverage period',
  'Linkage method (if applicable)',
]

// Umbrella review / overview-of-reviews extraction is REVIEW-LEVEL (JBI Umbrella
// Reviews chapter + PRIOR 2022): each cell describes an included systematic
// review/meta-analysis, not a primary study. Primary-study data stays out
// (except where an outcome rests on a single study). The "Primary studies
// included" field captures the lists the overlap/CCA step (PRIOR item 17) needs.
const DEFAULT_UMBRELLA_FIELDS = [
  'Review type / design (SR, meta-analysis)',
  'Population & PICO of the review',
  'Intervention & comparator',
  'Number of included primary studies',
  'Total participants (across primary studies)',
  'Primary studies included (citations/IDs — for overlap/CCA)',
  'Overall effect estimate(s) with 95% CI',
  'Heterogeneity (I²)',
  'Methodological quality (AMSTAR-2 rating, as assessed)',
  'Certainty of evidence (GRADE, as reported)',
  "Authors' key conclusions",
]

const ACCESS_OPTIONS = ['', 'Open access', 'Via library', 'Requested', 'Unavailable']

// ── Editable list (used for extraction field columns + limitations) ──
function EditableList({ label, items, onSave, addLabel, hint }) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft]     = useState([...items])
  const [newItem, setNewItem] = useState('')

  const addItem = () => {
    const t = newItem.trim()
    if (!t) return
    setDraft(p => [...p, t])
    setNewItem('')
  }
  const remove = (i) => setDraft(p => p.filter((_, idx) => idx !== i))
  const updateItem = (i, value) => setDraft(p => p.map((it, idx) => idx === i ? value : it))
  const save   = () => { onSave(draft.filter(Boolean)); setEditing(false) }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <p className="text-xs font-medium text-gray-400">{label} ({items.length})</p>
        {!editing && (
          <button onClick={() => { setDraft([...items]); setEditing(true) }}
            className="text-xs text-blue-500 hover:text-blue-300 transition">Edit</button>
        )}
      </div>
      {editing ? (
        <div className="space-y-2 bg-gray-800 rounded-xl p-4">
          {hint && <p className="text-gray-500 text-xs mb-2">{hint}</p>}
          {draft.map((item, i) => (
            <div key={i} className="flex gap-2 items-start">
              <textarea value={item} onChange={e => updateItem(i, e.target.value)}
                rows={Math.min(6, Math.max(1, Math.ceil((item.length || 1) / 60)))}
                className="flex-1 bg-gray-700 border border-gray-600 rounded-lg px-3 py-2 text-xs text-gray-200 leading-relaxed focus:outline-none focus:border-blue-500 resize-y" />
              <button onClick={() => remove(i)}
                className="text-red-500 hover:text-red-300 text-xs mt-1.5 shrink-0">✕</button>
            </div>
          ))}
          <div className="flex gap-2 mt-2">
            <input value={newItem} onChange={e => setNewItem(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addItem() } }}
              placeholder={addLabel}
              className="flex-1 bg-gray-700 border border-gray-600 rounded-lg px-3 py-2 text-xs text-white placeholder-gray-500 focus:outline-none focus:border-blue-500"
            />
            <button onClick={addItem}
              className="bg-blue-600 hover:bg-blue-500 text-white text-xs px-3 py-2 rounded-lg transition">
              Add
            </button>
          </div>
          <div className="flex gap-2 pt-1">
            <button onClick={save}
              className="bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium px-4 py-1.5 rounded-lg transition">
              Save
            </button>
            <button onClick={() => setEditing(false)}
              className="text-gray-500 hover:text-white text-xs transition">Cancel</button>
          </div>
        </div>
      ) : (
        <div className="space-y-1.5">
          {items.map((item, i) => (
            <div key={i} className="flex gap-2 items-start bg-gray-800 rounded-lg px-3 py-2">
              <span className="text-gray-600 text-xs shrink-0 mt-0.5">{i + 1}.</span>
              <p className="text-gray-300 text-xs leading-relaxed">{item}</p>
            </div>
          ))}
          {items.length === 0 && (
            <p className="text-gray-600 text-xs italic px-3">None defined — click Edit to add</p>
          )}
        </div>
      )}
    </div>
  )
}

export default function ExtractionPage() {
  const [research, setResearch]   = useState(null)

  // vFINAL core: the fields (columns) + the studies (rows)
  const [fields, setFields]       = useState(DEFAULT_EXTRACTION_FIELDS)
  const [studies, setStudies]     = useState([])

  // AI draft-and-verify: draft each cell from the paper's own text (grounded),
  // the researcher then edits/approves. Needs the Zotero source PICO connected.
  const [drafting, setDrafting]   = useState(false)
  const [draftErr, setDraftErr]   = useState('')
  // Extraction is where the full-text RAG win is real, so before drafting we wait
  // (bounded) for the library index to finish — with a timeout fallback so it can
  // never hang: on timeout/unreachable we draft from abstracts anyway.
  const [indexWait, setIndexWait] = useState(false)

  // Extraction integrity (belongs to extraction step)
  const [limitations, setLimitations]             = useState([])
  const [conflictStatement, setConflictStatement] = useState('The authors declare no conflicts of interest.')
  const [osfLink, setOsfLink]                     = useState('')
  const [notes, setNotes]                         = useState('')

  const [checks, setChecks] = useState({
    studiesEntered:    false,
    fieldsConsistent:  false,
    accessTracked:     false,
    limitationsListed: false,
    conflictDeclared:  false,
  })

  const [reviewing, setReviewing]       = useState(false)
  const [reviewResult, setReviewResult] = useState(null)
  const [downloading, setDownloading]   = useState(false)
  const [activeTab, setActiveTab]       = useState('table')
const [totalSteps, setTotalSteps]     = useState(13)
  const [staleWarning, setStaleWarning] = useState(null)

  const router = useRouter()
  const hasRun = useRef(false)

  useEffect(() => {
    if (hasRun.current) return
    hasRun.current = true

    const id = sessionStorage.getItem('active_research_id')
    if (!id) { router.push('/'); return }

    const r = getResearch(id)
    if (!r) { router.push('/'); return }
    setResearch(r)
    if (r.staleSteps?.extraction) setStaleWarning(r.staleSteps.extraction)
    setTotalSteps(getStepCount(r.researchTypeKey || 'SYSTEMATIC_REVIEW'))
    const defaultFields = r.researchTypeKey === 'SCOPING_REVIEW' ? DEFAULT_CHARTING_FIELDS
      : r.researchTypeKey === 'COHORT_STUDY' ? DEFAULT_DATA_SOURCES_FIELDS
      : r.researchTypeKey === 'UMBRELLA_REVIEW' ? DEFAULT_UMBRELLA_FIELDS
      : DEFAULT_EXTRACTION_FIELDS

    if (r.data?.extraction) {
      const d = r.data.extraction
      setFields(d.fields || defaultFields)
      setStudies(d.studies || [])
      setLimitations(d.limitations || [])
      setConflictStatement(d.conflictStatement || 'The authors declare no conflicts of interest.')
      setOsfLink(d.osfLink || '')
      setNotes(d.notes || '')
      if (d.checks) setChecks(d.checks)
      const extractionStepNumber = getExtractionStepNumber(r.researchTypeKey)
      if (r.reviews?.[extractionStepNumber]) setReviewResult(r.reviews[extractionStepNumber])
      return
    }

    setFields(defaultFields)
    // Default limitation (thesis context). Review types (SR/meta/scoping/
    // umbrella) screen and extract from included studies, so the single-
    // reviewer caveat concerns screening/extraction. Primary-study types
    // (cohort, RCT) have no literature screening, so use a study-conduct
    // caveat instead of the review-style "single-reviewer screening".
    const isPrimaryStudy = r.researchTypeKey === 'COHORT_STUDY' || r.researchTypeKey === 'RCT'
    setLimitations([
      isPrimaryStudy
        ? 'Single-investigator study conducted as an MSc thesis (protocol design and analysis by one researcher); no external data-monitoring committee'
        : 'Single-reviewer screening and data extraction (thesis context)'
    ])
  }, [])

  // ── Study row operations ──
  const addStudy = () => {
    // Date.now() alone can collide when rows are added within the same
    // millisecond (e.g. rapid clicks), causing two rows to share an id —
    // since updateStudy/removeStudy match by id, that silently merges
    // edits/removals across every row sharing it. crypto.randomUUID() (or
    // the Math.random fallback) guarantees each row gets a distinct id.
    const id = typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`
    setStudies(prev => [...prev, { id, citation: '', access_status: '', values: {} }])
    setReviewResult(null)
  }
  const updateStudy = (id, patch) => {
    setStudies(prev => prev.map(s => s.id === id ? { ...s, ...patch } : s))
    setReviewResult(null)
  }
  const updateStudyValue = (id, field, value) => {
    setStudies(prev => prev.map(s =>
      s.id === id ? { ...s, values: { ...(s.values || {}), [field]: value } } : s
    ))
    setReviewResult(null)
  }
  const removeStudy = (id) => {
    setStudies(prev => prev.filter(s => s.id !== id))
    setReviewResult(null)
  }

  // Draft every row from the included papers' own text (abstract/full text).
  // Grounded: each cell is what the source states, or "Not reported… requires
  // full text" — never invented. The researcher edits/approves afterwards.
  const newId = () => (typeof crypto !== 'undefined' && crypto.randomUUID)
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`

  // Wait (bounded) for the full-library RAG index so extraction reads full text,
  // not just abstracts. Polls /rag/status up to ~60s; returns early once ready.
  // On timeout, bad key, or an unreachable API it just returns — draftWithAI then
  // proceeds and the backend falls back to the abstract/prefix, so it never hangs.
  const waitForIndex = async (z) => {
    if (z.source !== 'web' || !z.apiKey || !z.collectionId) return
    const pid = z.ragIndex?.project_id || ''
    setIndexWait(true)
    try {
      for (let i = 0; i < 20; i++) {
        try {
          const r = await fetch(`${API_BASE}/rag/status`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(pid ? { project_id: pid }
                                     : { api_key: z.apiKey, collection_key: z.collectionId }),
          })
          if (r.ok) { if ((await r.json()).ready) return }
          else if (r.status === 401) return   // bad key — let autofill surface it
        } catch { return }                     // API unreachable — proceed to fallback
        await new Promise(res => setTimeout(res, 3000))
      }
    } finally {
      setIndexWait(false)
    }
  }

  const draftWithAI = async () => {
    setDraftErr('')
    const z = research?.data?.zotero
    if (!z?.source || z.collectionId == null || z.collectionId === '') {
      setDraftErr('No Zotero collection connected. Connect one in the PICO step first — the AI drafts each row from those papers.')
      return
    }
    if (studies.some(s => (s.citation || '').trim() || Object.values(s.values || {}).some(v => (v || '').trim()))) {
      if (!window.confirm('Replace the current rows with AI-drafted rows from your Zotero collection? Your entries will be overwritten.')) return
    }
    setDrafting(true)
    await waitForIndex(z)   // let full-text indexing finish (bounded) before drafting
    try {
      const body = z.source === 'web'
        ? { source: 'web', api_key: z.apiKey, collection_key: z.collectionId, fields, research_type: research?.researchTypeKey || '' }
        : { source: 'local', collection_id: z.collectionId, fields, research_type: research?.researchTypeKey || '' }
      const res = await fetch(`${API_BASE}/extraction/autofill`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      })
      if (!res.ok) {
        const d = await res.text()
        setDraftErr(`Could not draft: ${d || res.status}`)
        return
      }
      const data = await res.json()
      const drafted = (data.studies || []).map(s => ({
        id: newId(),
        citation: s.citation || '',
        // Default the access status from the draft source so the Step-8 review
        // isn't guaranteed to flag "access not tracked": a paper whose full text
        // was available is marked "Open access", otherwise "Requested" (never
        // "Obtained" — a false claim). It's a draft; the researcher can correct
        // it to "Via library" etc.
        access_status: (s.source || '').startsWith('full text') ? 'Open access' : 'Requested',
        values: s.values || {},
        doi: s.doi || '',
        source: s.source || '',   // "full text" | "abstract" | "title only"
      }))
      if (drafted.length === 0) {
        setDraftErr('No papers found in that collection to draft from.')
        return
      }
      setStudies(drafted)
      setReviewResult(null)
    } catch (e) {
      setDraftErr(`Could not reach the drafting service: ${e.message}`)
    } finally {
      setDrafting(false)
    }
  }

  // ── Counts ──
  const studyCount   = studies.length
  const accessKnown  = studies.filter(s => (s.access_status || '').trim().length > 0).length
  const obtainedCount = studies.filter(s =>
    ['open access', 'via library'].includes((s.access_status || '').trim().toLowerCase())
  ).length

  // ── Build the payload the backend /extraction/vfinal.xlsx route expects ──
  const buildVFinalPayload = (r) => {
    // Screening rows: reuse any per-record screening data if present, else
    // derive a minimal screening row per extracted study (they passed screening).
    const screeningData = r?.data?.screening || {}
    let screeningRows = []
    if (Array.isArray(screeningData.records) && screeningData.records.length > 0) {
      screeningRows = screeningData.records
    } else {
      // Derive from the included studies — they are, by definition, included.
      // NOTE: do NOT use s.source here — that is the AI-draft provenance
      // ("full text" | "abstract" | "title only"), not the bibliographic
      // Source Database (PubMed/Scopus/…). Without a per-record screening log
      // the source database is not tracked at this level, so record 'N/A'
      // rather than mislabelling the draft provenance as the database.
      screeningRows = studies.map((s, i) => ({
        id: i + 1,
        citation: s.citation || `Study ${i + 1}`,
        source: 'N/A',
        ta_decision: 'Include',
        ft_decision: 'Include',
        exclusion_reason: '',
      }))
    }

    const accessRows = studies.map((s, i) => ({
      id: i + 1,
      citation: s.citation || `Study ${i + 1}`,
      access_status: s.access_status || '',
      source_url: s.source_url || '',
      date_obtained: s.date_obtained || '',
    }))

    return {
      research: {
        title: r?.title || 'Untitled research',
        review_type: getTypeMeta(r?.researchTypeKey)?.label || r?.researchTypeKey || 'Systematic Review',
        // Reporting standard for this type (e.g. "PRISMA-ScR 2018") so the vFINAL
        // Screening sheet names the correct standard instead of a hardcoded one.
        standard: getTypeMeta(r?.researchTypeKey)?.checklist || 'PRISMA 2020',
      },
      screening: screeningRows,
      access: accessRows,
      extraction: {
        fields,
        studies: studies.map((s, i) => ({
          id: i + 1,
          citation: s.citation || `Study ${i + 1}`,
          values: s.values || {},
        })),
      },
    }
  }

  const saveData = () => {
    const id = sessionStorage.getItem('active_research_id')
    if (!id) return
    const data = {
      fields,
      studies,
      limitations,
      conflictStatement,
      osfLink,
      notes,
      studyCount,
      checks,
    }
    saveStepData(id, 'extraction', data)
    markDependentsStale(id, 'extraction')
    sessionStorage.setItem('extraction', JSON.stringify(data))
  }

  const dismissStaleWarning = () => {
    const id = sessionStorage.getItem('active_research_id')
    if (id) clearStale(id, 'extraction')
    setStaleWarning(null)
  }

  const downloadVFinal = async () => {
    setDownloading(true)
    saveData()
    const id = sessionStorage.getItem('active_research_id')
    const r  = id ? getResearch(id) : null
    try {
      const res = await fetch(`${API_BASE}/extraction/vfinal.xlsx`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify(buildVFinalPayload(r)),
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const blob = await res.blob()
      const url  = URL.createObjectURL(blob)
      const a    = document.createElement('a')
      a.href = url
      a.download = 'AstraPub_vFINAL.xlsx'
      a.click()
      URL.revokeObjectURL(url)
    } catch {
      alert('Could not generate the vFINAL Excel. Make sure the API server is reachable.')
    }
    setDownloading(false)
  }

  const toggleCheck = (key) => {
    setChecks(prev => ({ ...prev, [key]: !prev[key] }))
    setReviewResult(null)
  }

  const allChecked = Object.values(checks).every(Boolean)
  const hasMinData = studyCount > 0 && fields.length > 0
  const canReview  = allChecked && hasMinData

  const requestReview = async () => {
    setReviewing(true)
    saveData()
    const id = sessionStorage.getItem('active_research_id')
    const r  = id ? getResearch(id) : null

    // Include each study's EXTRACTED VALUES, not just the citation — otherwise the
    // reviewer sees only field names + study names and (correctly) reports "every
    // cell is empty", making it blind to the extraction content it is meant to
    // verify. s.values is keyed by field name (see saveData / vFINAL export).
    const tablePreview = studies.map((s, i) => {
      const header = `  ${i + 1}. ${s.citation || 'Untitled'} | access: ${s.access_status || 'unknown'}`
      const vals = fields.map(f => {
        const v = (s.values?.[f] ?? '').toString().trim()
        if (!v) return null
        // Cap only very long cells for prompt size, and when we do, say so
        // explicitly — otherwise the reviewer mistakes a review-display cap for
        // cut-off text in the exported vFINAL (a false "truncated data" flag).
        const shown = v.length > 1500
          ? `${v.slice(0, 1500)} …[truncated here for review only; the exported vFINAL cell is complete]`
          : v
        return `       - ${f}: ${shown}`
      }).filter(Boolean)
      return vals.length
        ? `${header}\n${vals.join('\n')}`
        : `${header}\n       (no field values entered for this study)`
    }).join('\n\n')

    const extractionStepNumber = getExtractionStepNumber(r?.researchTypeKey)
    const checklistName = getTypeMeta(r?.researchTypeKey)?.checklist || 'PRISMA 2020'
    const isPrisma2020Family = checklistName === 'PRISMA 2020' || checklistName === 'PRISMA 2020 + MOOSE'
    const isScopingReview = r?.researchTypeKey === 'SCOPING_REVIEW'
    const isCohortReview  = r?.researchTypeKey === 'COHORT_STUDY'
    // Persona matches the review type so an umbrella/meta isn't reviewed as a plain SR.
    const reviewPersona =
      r?.researchTypeKey === 'UMBRELLA_REVIEW' ? 'umbrella review (overview of reviews)'
      : isScopingReview ? 'scoping review'
      : r?.researchTypeKey === 'META_ANALYSIS' ? 'meta-analysis'
      : 'systematic review'
    const prompt = isCohortReview ? `You are a strict epidemiologist following STROBE 2007.
Reviewing Step ${extractionStepNumber} (Data Sources & Measurement Instruments).

Research Title   : ${r?.title || 'Unknown'}
Review Type      : Cohort Study
Research Question: ${r?.data?.pico?.question || 'Unknown'}

IMPORTANT CONTEXT: This is the researcher's OWN cohort study — this step lists the data
sources and measurement instruments used to collect exposure, outcome, and confounder data
(EHR systems, registries, questionnaires, biomarker assays), NOT a table of published studies
found via literature search. Do not evaluate this as a systematic review extraction table.

Data source fields / columns (${fields.length}):
${fields.map((f, i) => `${i + 1}. ${f}`).join('\n')}

Data sources / instruments listed (${studyCount}):
${tablePreview || '  None entered'}

Limitations acknowledged (${limitations.length}):
${limitations.map((l, i) => `${i + 1}. ${l}`).join('\n') || 'None listed'}

Conflict of interest: ${conflictStatement}

Check per STROBE 2007 Item 8:
1. Are all data sources and measurement instruments used in the study listed?
2. Is each source's reliability/validity evidence described?
3. Do the sources collectively cover exposure, outcome, and confounder data as defined in earlier steps?
4. Are key limitations acknowledged (e.g. measurement error, missing linkage)?
5. Is the conflict of interest statement present and complete?

End with exactly one of:
VERDICT: APPROVED
VERDICT: NEEDS WORK` : `You are a strict ${reviewPersona} methodology expert following ${checklistName}.
Reviewing Step ${extractionStepNumber} (${isScopingReview ? 'Data Charting' : 'Data Extraction'} — the vFINAL single source of truth).

Research Title   : ${r?.title || 'Unknown'}
Review Type      : ${getTypeMeta(r?.researchTypeKey)?.label || 'Unknown'}
Research Question: ${r?.data?.pico?.question || r?.data?.pico?.researchQuestion || 'Unknown'}

${isScopingReview ? 'Charting' : 'Extraction'} fields / columns (${fields.length}):
${fields.map((f, i) => `${i + 1}. ${f}`).join('\n')}

Included ${isScopingReview ? 'sources charted' : 'studies extracted'} (${studyCount}):
${tablePreview || '  None entered'}

Access status known for ${accessKnown}/${studyCount} ${isScopingReview ? 'sources' : 'studies'}; full text obtained for ${obtainedCount}.

Limitations acknowledged (${limitations.length}):
${limitations.map((l, i) => `${i + 1}. ${l}`).join('\n') || 'None listed'}

Conflict of interest: ${conflictStatement}
OSF link: ${osfLink || 'Not provided'}

Check per ${checklistName}:
1. Are the ${isScopingReview ? 'charting' : 'extraction'} fields comprehensive and applied consistently across all ${isScopingReview ? 'sources' : 'studies'}?${isPrisma2020Family ? ' (Item 10)' : ''}
2. ${isScopingReview
    ? 'Do the fields capture the key characteristics needed to map the evidence (study design, population, concept, context)? Confirm NO risk-of-bias/quality appraisal field is present or required — this is correct per PRISMA-ScR.'
    : 'Do the fields capture enough to answer the research question and assess risk of bias?'}
3. Is access status tracked for the included ${isScopingReview ? 'sources' : 'studies'} (the vFINAL access requirement)?
4. Are key limitations acknowledged, including single-reviewer ${isScopingReview ? 'charting' : 'extraction'} if applicable?
5. Is the conflict of interest statement present and complete?
6. Does this form a usable single source of truth (the vFINAL dataset) for ${isScopingReview ? 'narrative synthesis' : 'synthesis'}?

End with exactly one of:
VERDICT: APPROVED
VERDICT: NEEDS WORK`

    try {
      const res = await fetch(`${API_BASE}/review/step`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ prompt })
      })
      const data   = await res.json()
      const result = {
        stepNumber: extractionStepNumber,
        stepLabel:  isCohortReview ? 'Data Sources & Measurement Instruments' : isScopingReview ? 'Data Charting (vFINAL)' : 'Data Extraction (vFINAL)',
        verdict:    data.verdict,
        feedback:   data.feedback,
        timestamp:  Date.now(),
      }
      setReviewResult(result)
      if (id) saveStepReview(id, extractionStepNumber, result)
    } catch {
      setReviewResult({ verdict: 'ERROR', feedback: 'Could not connect to API.', timestamp: Date.now() })
    }
    setReviewing(false)
  }

  const confirmComplete = () => {
    saveData()
    const id = sessionStorage.getItem('active_research_id')
    if (id) markStepComplete(id, getExtractionStepNumber(research?.researchTypeKey))
    router.push('/playbook')
  }

  const extractionStepNumber = getExtractionStepNumber(research?.researchTypeKey)
  const isScoping = research?.researchTypeKey === 'SCOPING_REVIEW'
  const isCohort = research?.researchTypeKey === 'COHORT_STUDY'

  return (
    <main className="min-h-screen bg-gray-950 text-white px-4 py-10">
      <div className="max-w-3xl mx-auto space-y-6">

        <div>
          <p className="text-blue-400 text-xs font-medium uppercase tracking-widest mb-1">Step {extractionStepNumber} of {totalSteps}</p>
          <h1 className="text-2xl font-bold mb-1">{isScoping ? 'Data Charting — vFINAL' : isCohort ? 'Data Sources & Measurement Instruments' : 'Data Extraction — vFINAL'}</h1>
          <p className="text-gray-400 text-sm">
            {isScoping
              ? `Chart the key characteristics of every included source into the vFINAL table — your single source of truth for screening, charting, and access status. Define your columns, add each source, and download the vFINAL Excel. Per PRISMA-ScR, no quality/risk-of-bias appraisal is conducted at this step. The narrative synthesis is next.`
              : isCohort
              ? `STROBE 2007 Item 8 requires all data sources and measurement instruments to be listed with reliability information. List each data source or instrument used to collect your exposure, outcome, and confounder data as a row — EHR system, questionnaire, registry, biomarker assay — and describe what it captures and how validated it is. This is your OWN study's data collection infrastructure, not a table of published studies.`
              : `Extract the data from every included study into the vFINAL table — your single source of truth for screening, extraction, and access status. Define your columns, add each study, and download the vFINAL Excel. The statistical synthesis is the next step.`}
          </p>
        </div>

        {staleWarning && (
          <div className="bg-yellow-950/40 border border-yellow-700 rounded-2xl px-5 py-4 flex items-start justify-between gap-4">
            <p className="text-yellow-300 text-xs leading-relaxed">
              ⚠ {STEP_LABELS[staleWarning.source] || staleWarning.source} was edited after this step was completed — review this step to confirm it's still consistent.
            </p>
            <button onClick={dismissStaleWarning} className="text-yellow-500 hover:text-yellow-300 text-xs font-medium shrink-0">Dismiss</button>
          </div>
        )}

        {/* Progress summary */}
        <div className="grid grid-cols-3 gap-3">
          {[
            { label: isScoping ? 'Sources' : isCohort ? 'Data Sources' : 'Studies',       value: studyCount, ok: studyCount > 0 },
            { label: 'Fields',        value: fields.length, ok: fields.length > 0 },
            { label: 'Access known',  value: `${accessKnown}/${studyCount || 0}`, ok: studyCount > 0 && accessKnown === studyCount },
          ].map(stat => (
            <div key={stat.label} className={`bg-gray-900 border rounded-xl p-4 text-center ${stat.ok ? 'border-green-800' : 'border-gray-800'}`}>
              <p className={`text-2xl font-bold ${stat.ok ? 'text-green-400' : 'text-white'}`}>{stat.value}</p>
              <p className="text-gray-500 text-xs mt-1">{stat.label}</p>
            </div>
          ))}
        </div>

        {/* Tabs */}
        <div className="flex gap-2 flex-wrap">
          {['table', 'fields', 'integrity'].map(tab => (
            <button key={tab} onClick={() => setActiveTab(tab)}
              className={`px-4 py-2 rounded-xl text-sm font-medium transition capitalize ${
                activeTab === tab ? 'bg-blue-600 text-white' : 'bg-gray-900 text-gray-400 hover:text-white border border-gray-800'
              }`}>
              {tab === 'table' ? (isScoping ? 'Charting Table' : isCohort ? 'Data Sources Table' : 'Extraction Table') : tab}
            </button>
          ))}
        </div>

        {/* ── Extraction/Charting Table tab ── */}
        {activeTab === 'table' && (
          <div className="space-y-4">
            <div className="bg-blue-950 border border-blue-800 rounded-xl px-4 py-3">
              <p className="text-blue-300 text-xs leading-relaxed">
                {isScoping
                  ? '✦ Add each included source as a row. Fill the charting fields and record full-text access status. This table is exported as the vFINAL Excel (Screening / Access / Charting sheets).'
                  : isCohort
                  ? '✦ Add each data source or measurement instrument used in your cohort as a row (EHR, registry, questionnaire, biomarker assay). Fill in what it captures and how validated it is.'
                  : '✦ Add each included study as a row. Fill the extraction fields and record full-text access status. This table is exported as the vFINAL Excel (Screening / Access / Extraction sheets).'}
              </p>
            </div>

            {!isCohort && (
              <div className="bg-indigo-950/60 border border-indigo-800 rounded-xl px-4 py-3 flex items-center justify-between gap-4 flex-wrap">
                <p className="text-indigo-200 text-xs leading-relaxed max-w-xl">
                  ✦ <span className="font-medium">Draft with AI</span> — Astra-Pub reads each included paper from your Zotero
                  collection and drafts every cell <span className="font-medium">from that paper's own text</span>. Anything the
                  source doesn't state is marked <span className="italic">"Not reported — requires full text"</span>, never invented.
                  You then edit and approve each row.
                </p>
                <button onClick={draftWithAI} disabled={drafting || indexWait}
                  className="bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-sm font-medium px-5 py-2.5 rounded-xl transition shrink-0">
                  {indexWait ? 'Finishing full-text indexing…' : drafting ? 'Drafting…' : studies.length === 0 ? '✦ Draft with AI' : '✦ Re-draft with AI'}
                </button>
              </div>
            )}
            {draftErr && (
              <div className="bg-red-950 border border-red-800 rounded-xl px-4 py-3">
                <p className="text-red-300 text-xs leading-relaxed">{draftErr}</p>
              </div>
            )}

            {studies.length === 0 && (
              <div className="bg-gray-900 border border-gray-800 rounded-2xl p-8 text-center">
                <p className="text-gray-500 text-sm mb-3">{isScoping ? 'No sources added yet.' : isCohort ? 'No data sources added yet.' : 'No studies added yet.'}</p>
                <button onClick={addStudy}
                  className="bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium px-5 py-2.5 rounded-xl transition">
                  {isScoping ? '+ Add First Source' : isCohort ? '+ Add First Data Source' : '+ Add First Study'}
                </button>
              </div>
            )}

            {studies.map((study, idx) => (
              <div key={study.id} className="bg-gray-900 border border-gray-800 rounded-2xl p-5 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-gray-500 text-xs font-medium shrink-0 flex items-center gap-2">
                    {isCohort ? `Data Source ${idx + 1}` : `Study ${idx + 1}`}
                    {study.source && (
                      <span className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${
                        (study.source || '').startsWith('full text') ? 'bg-emerald-900 text-emerald-300'
                        : (study.source || '').startsWith('abstract') ? 'bg-amber-900 text-amber-300'
                        : 'bg-red-900 text-red-300'}`}
                        title="What the AI draft was based on. '(RAG)' means retrieved across the paper's full text. Abstract-only and title-only rows must be confirmed against the full text.">
                        AI draft · {study.source}
                      </span>
                    )}
                  </span>
                  <button onClick={() => removeStudy(study.id)}
                    className="text-red-500 hover:text-red-300 text-xs shrink-0">Remove</button>
                </div>

                <div>
                  <label className="block text-xs text-gray-500 mb-1">{isCohort ? 'Data Source / Instrument Name' : 'Citation (Author, Year)'}</label>
                  <input type="text" value={study.citation || ''}
                    onChange={e => updateStudy(study.id, { citation: e.target.value })}
                    placeholder={isCohort ? 'e.g. Hospital EHR system (Epic)' : 'e.g. Smith et al., 2022'}
                    className="w-full bg-gray-800 border border-gray-700 rounded-lg px-3 py-2 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-blue-500"
                  />
                </div>

                <div>
                  <label className="block text-xs text-gray-500 mb-1">Full-text access status</label>
                  <select value={study.access_status || ''}
                    onChange={e => updateStudy(study.id, { access_status: e.target.value })}
                    className="w-full bg-gray-800 border border-gray-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-blue-500">
                    {ACCESS_OPTIONS.map(o => <option key={o} value={o}>{o || 'Select status'}</option>)}
                  </select>
                </div>

                <div className="border-t border-gray-800 pt-3 space-y-2">
                  <p className="text-xs text-gray-500 font-medium">{isCohort ? 'Source details' : 'Extracted data'}</p>
                  {fields.map(field => (
                    <div key={field}>
                      <label className="block text-xs text-gray-500 mb-1">{field}</label>
                      <textarea
                        value={study.values?.[field] || ''}
                        onChange={e => updateStudyValue(study.id, field, e.target.value)}
                        rows={1}
                        placeholder={`${field}...`}
                        className="w-full bg-gray-800 border border-gray-700 rounded-lg px-3 py-1.5 text-sm text-white placeholder-gray-600 focus:outline-none focus:border-blue-500 resize-y"
                      />
                    </div>
                  ))}
                </div>
              </div>
            ))}

            {studies.length > 0 && (
              <button onClick={addStudy}
                className="w-full bg-gray-900 border border-gray-700 hover:border-blue-500 text-gray-300 hover:text-white text-sm font-medium py-3 rounded-xl transition">
                {isCohort ? '+ Add Data Source' : '+ Add Study'}
              </button>
            )}

            {hasMinData && (
              <button onClick={downloadVFinal} disabled={downloading}
                className="w-full bg-emerald-700 hover:bg-emerald-600 disabled:opacity-50 text-white text-sm font-medium py-3 rounded-xl transition">
                {downloading ? 'Generating…' : (isCohort ? '⬇ Download Data Sources (Excel)' : '⬇ Download vFINAL Excel')}
              </button>
            )}
          </div>
        )}

        {/* ── Fields tab ── */}
        {activeTab === 'fields' && (
          <div className="space-y-4">
            <div className="bg-blue-950 border border-blue-800 rounded-xl px-4 py-3">
              <p className="text-blue-300 text-xs leading-relaxed">
                ✦ These fields are the columns of your {isCohort ? 'data sources table' : 'extraction table'}. They are pre-populated with
                standard fields — add or remove to match your research question and outcomes.
              </p>
            </div>
            <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6">
              <EditableList
                label={isCohort ? 'Data Source Fields (columns)' : 'Extraction Fields (columns)'}
                items={fields}
                onSave={v => { setFields(v); setReviewResult(null) }}
                addLabel={isCohort ? 'Add data source field...' : 'Add extraction field...'}
                hint={isCohort ? 'Each field becomes a column applied to every data source. Keep consistent across all sources.' : 'Each field becomes a column applied to every study. Keep consistent across all studies.'}
              />
            </div>
            {studies.length > 0 && (
              <p className="text-gray-500 text-xs">
                Editing fields updates the columns for all {studyCount} {isCohort ? 'data sources' : 'studies'} in the table.
              </p>
            )}
          </div>
        )}

        {/* ── Integrity tab ── */}
        {activeTab === 'integrity' && (
          <div className="space-y-4">
            <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4">
              <EditableList
                label="Limitations"
                items={limitations}
                onSave={v => { setLimitations(v); setReviewResult(null) }}
                addLabel="Add a limitation..."
                hint={isCohort ? 'All limitations must be disclosed in your manuscript. Include methodological, measurement, and design limitations.' : 'All limitations must be disclosed in your manuscript. Include methodological, search, and context limitations.'}
              />
            </div>

            <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4">
              <div>
                <label className="block text-xs font-medium text-gray-400 mb-1">
                  Conflict of Interest Statement
                </label>
                <textarea value={conflictStatement}
                  onChange={e => { setConflictStatement(e.target.value); setReviewResult(null) }}
                  rows={2}
                  className="w-full bg-gray-800 border border-gray-700 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-blue-500 resize-none"
                />
              </div>

              {research?.researchTypeKey !== 'COHORT_STUDY' && research?.researchTypeKey !== 'RCT' && (
              <div>
                <label className="block text-xs font-medium text-gray-400 mb-1">
                  OSF Registration Link <span className="text-gray-600">(if applicable)</span>
                </label>
                <input type="url" value={osfLink}
                  onChange={e => setOsfLink(e.target.value)}
                  placeholder="https://osf.io/..."
                  className="w-full bg-gray-800 border border-gray-700 rounded-xl px-3 py-2.5 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-blue-500"
                />
              </div>
              )}

              <div>
                <label className="block text-xs font-medium text-gray-400 mb-1">Notes</label>
                <textarea value={notes} onChange={e => setNotes(e.target.value)} rows={2}
                  placeholder={isCohort ? 'Any additional notes about your data sources...' : 'Any additional notes about the extraction process...'}
                  className="w-full bg-gray-800 border border-gray-700 rounded-xl px-3 py-2 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-blue-500 resize-none"
                />
              </div>
            </div>
          </div>
        )}

        {/* Checklist */}
        {hasMinData && (
          <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4">
            <div>
              <h2 className="text-sm font-medium text-white mb-1">Step {extractionStepNumber} — Researcher Checklist</h2>
              <p className="text-gray-500 text-xs">Confirm each item. You can optionally request review and complete when ready.</p>
            </div>
            <div className="space-y-3">
              {[
                { key: 'studiesEntered',    label: isCohort ? `All ${studyCount} data sources/instruments have been entered into the data sources table` : `All ${studyCount} included ${isScoping ? 'sources' : 'studies'} have been entered into the ${isScoping ? 'charting' : 'extraction'} table` },
                { key: 'fieldsConsistent',  label: isCohort ? `The ${fields.length} data source fields were applied consistently across every source` : `The ${fields.length} ${isScoping ? 'charting' : 'extraction'} fields were applied consistently across every ${isScoping ? 'source' : 'study'}` },
                { key: 'accessTracked',     label: isCohort ? `Reliability/validity evidence is recorded for the data sources (${accessKnown}/${studyCount})` : `Full-text access status is recorded for the included ${isScoping ? 'sources' : 'studies'} (${accessKnown}/${studyCount})` },
                { key: 'limitationsListed', label: `All ${limitations.length} limitation${limitations.length === 1 ? '' : 's'} ${limitations.length === 1 ? 'is' : 'are'} acknowledged and will be disclosed in my manuscript` },
                { key: 'conflictDeclared',  label: 'The conflict of interest statement is accurate and complete' },
              ].map(item => (
                <div key={item.key} onClick={() => toggleCheck(item.key)}
                  className={`flex items-start gap-3 p-3 rounded-xl border cursor-pointer transition ${
                    checks[item.key] ? 'border-green-700 bg-green-950/40' : 'border-gray-700 bg-gray-800 hover:border-gray-500'
                  }`}>
                  <div className={`w-5 h-5 rounded border-2 flex items-center justify-center shrink-0 mt-0.5 transition ${
                    checks[item.key] ? 'border-green-500 bg-green-500' : 'border-gray-500'
                  }`}>
                    {checks[item.key] && <span className="text-white text-xs">✓</span>}
                  </div>
                  <p className={`text-sm leading-relaxed ${checks[item.key] ? 'text-green-200' : 'text-gray-300'}`}>
                    {item.label}
                  </p>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Optional peer review result */}
        {canReview && reviewResult && (
          <div className={`rounded-2xl border p-5 space-y-3 ${
            reviewResult.verdict === 'APPROVED'   ? 'bg-green-950/40 border-green-700' :
            reviewResult.verdict === 'NEEDS WORK' ? 'bg-yellow-950/40 border-yellow-700' :
            'bg-red-950/40 border-red-800'
          }`}>
            <div className="flex items-center justify-between">
              <p className="text-sm font-medium text-white">Claude Review — Step {extractionStepNumber}</p>
              <span className={`text-xs font-bold px-3 py-1 rounded-full ${
                reviewResult.verdict === 'APPROVED'   ? 'bg-green-800 text-green-200' :
                reviewResult.verdict === 'NEEDS WORK' ? 'bg-yellow-800 text-yellow-200' :
                'bg-red-800 text-red-200'
              }`}>{reviewResult.verdict}</span>
            </div>
            <div className="bg-gray-900 rounded-xl p-4 max-h-64 overflow-y-auto">
              <pre className="text-gray-300 text-xs leading-relaxed whitespace-pre-wrap font-sans">
                {reviewResult.feedback}
              </pre>
            </div>
          </div>
        )}

        {/* Two independent actions (Option C) */}
        {canReview && (
          <div className="flex gap-3">
            <button onClick={requestReview} disabled={reviewing}
              className="flex-1 bg-purple-700 hover:bg-purple-600 disabled:opacity-50 text-white text-sm font-medium py-3 rounded-xl transition">
              {reviewing ? 'Reviewing...' : reviewResult ? '↺ Re-run Review' : '🔍 Review'}
            </button>
            <button onClick={confirmComplete}
              className="flex-1 bg-green-600 hover:bg-green-500 text-white text-sm font-medium py-3 rounded-xl transition">
              ✓ Verify &amp; Complete Step
            </button>
          </div>
        )}

        {!hasMinData && (
          <p className="text-yellow-400 text-xs">
            ⚠ Add at least one {isScoping ? 'source' : isCohort ? 'data source' : 'study'} and keep at least one {isScoping ? 'charting' : isCohort ? 'data source' : 'extraction'} field, then confirm the checklist to continue.
          </p>
        )}

        <button onClick={() => router.push('/playbook')}
          className="w-full bg-gray-900 border border-gray-800 hover:border-gray-600 text-gray-400 hover:text-white text-sm font-medium py-3 rounded-2xl transition">
          ← Back to Steps
        </button>

      </div>
    </main>
  )
}