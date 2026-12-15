'use client'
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
import { getTypeMeta, getStepCount, getStepsForType } from '../lib/stepRegistry'
import { STEP_LABELS } from '../lib/stepDependencies'
import { API_BASE } from '../lib/apiBase'

// Which step numbers this page (/screening) actually covers, per research type.
// Systematic Review has 3 (title/abstract, resolve conflicts, full-text);
// Meta-Analysis / Scoping Review / Umbrella Review have only 2 — their
// "step 7" is an unrelated step on a different page (extraction/quality),
// so it must never be auto-completed from here.
function getScreeningStepNumbers(researchTypeKey) {
  const steps = getStepsForType(researchTypeKey || 'SYSTEMATIC_REVIEW')
  const nums = steps.filter(s => s.page === '/screening').map(s => s.number)
  return nums.length ? nums : [5, 6, 7]
}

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
              <button onClick={() => remove(i)} className="text-red-500 hover:text-red-300 text-xs mt-1.5 shrink-0">✕</button>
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
              className="text-gray-500 hover:text-white text-xs transition">
              Cancel
            </button>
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
            <p className="text-gray-600 text-xs italic px-3">None defined yet — click Edit to add</p>
          )}
        </div>
      )}
    </div>
  )
}

// The reports excluded at full text, one by one (PRISMA 2020 Item 16b asks to
// cite them and explain why). Exported in the vFINAL Screening sheet.
function ExcludedStudies({ items, onChange, reasons, total }) {
  const update = (i, patch) => onChange(items.map((x, n) => n === i ? { ...x, ...patch } : x))
  const input = 'bg-gray-800 border border-gray-700 rounded-lg px-3 py-2 text-xs text-white placeholder-gray-500 focus:outline-none focus:border-blue-500'
  const listed = items.filter(x => (x.citation || '').trim()).length
  return (
    <div className="space-y-2">
      <p className="text-xs font-medium text-gray-400">Reports excluded at full text ({listed} of {total} listed)</p>
      <p className="text-gray-500 text-xs">List each one with its reason. They are added to the Screening sheet of your vFINAL file.</p>
      <datalist id="exclusion-reasons">{reasons.map((r, i) => <option key={i} value={r} />)}</datalist>
      {items.map((x, i) => (
        <div key={i} className="flex flex-wrap gap-2 items-center">
          <input value={x.citation || ''} onChange={e => update(i, { citation: e.target.value })}
            placeholder="Citation (author, year, title)" aria-label={`Excluded report ${i + 1}: citation`} className={`${input} flex-1 min-w-[12rem]`} />
          <input value={x.reason || ''} onChange={e => update(i, { reason: e.target.value })} list="exclusion-reasons"
            placeholder="Reason for exclusion" aria-label={`Excluded report ${i + 1}: reason`} className={`${input} flex-1 min-w-[12rem]`} />
          <button onClick={() => onChange(items.filter((_, n) => n !== i))} aria-label={`Remove excluded report ${i + 1}`}
            className="text-red-500 hover:text-red-300 text-xs shrink-0">✕</button>
        </div>
      ))}
      <button onClick={() => onChange([...items, { citation: '', reason: '' }])}
        className="text-xs text-blue-500 hover:text-blue-300 transition">+ Add excluded report</button>
      {listed > total && <p className="text-yellow-400 text-xs">⚠ More reports are listed than the {total} counted as excluded at full text.</p>}
    </div>
  )
}

function CountField({ label, value, onChange, hint, warning }) {
  return (
    <div className="space-y-1">
      <label className="block text-xs font-medium text-gray-400">{label}</label>
      <input type="text" inputMode="numeric" value={value ? String(value) : ''}
        onChange={e => { const d = e.target.value.replace(/[^0-9]/g, ''); onChange(d === '' ? 0 : parseInt(d, 10)) }}
        placeholder="0"
        className="w-full bg-gray-800 border border-gray-700 rounded-xl px-3 py-2.5 text-sm text-white focus:outline-none focus:border-blue-500"
      />
      {hint    && <p className="text-gray-500 text-xs">{hint}</p>}
      {warning && <p className="text-yellow-400 text-xs">⚠ {warning}</p>}
    </div>
  )
}

export default function ScreeningPage() {
  const [research, setResearch]           = useState(null)
  const [totalSteps, setTotalSteps]       = useState(13)
  const [activeStepNumber, setActiveStepNumber] = useState(5)

  // Criteria (pre-populated from PICO if available)
  const [inclusionCriteria, setInclusionCriteria] = useState([])
  const [exclusionCriteria, setExclusionCriteria] = useState([])

  // Screening counts
  const [titleAbstractScreened, setTitleAbstractScreened] = useState(0)
  const [titleAbstractExcluded, setTitleAbstractExcluded] = useState(0)
  const [fullTextAssessed, setFullTextAssessed]           = useState(0)
  const [fullTextExcluded, setFullTextExcluded]           = useState(0)
  const [reportsNotRetrieved, setReportsNotRetrieved]     = useState(0)
  const [finalIncluded, setFinalIncluded]                 = useState(0)

  // Exclusion reasons
  const [exclusionReasons, setExclusionReasons] = useState([])
  const [excludedStudies, setExcludedStudies]   = useState([])

  // Screening tool
  const [screeningTool, setScreeningTool] = useState('')
  const [singleReviewer, setSingleReviewer] = useState(true)
  const [notes, setNotes]                 = useState('')

  const [checks, setChecks] = useState({
    criteriaReviewed:   false,
    titleAbstractDone:  false,
    fullTextDone:       false,
    reasonsRecorded:    false,
    limitationAcknowledged: false,
  })

  const [reviewing, setReviewing]   = useState(false)
  const [reviewResult, setReviewResult] = useState(null)
  const [activeTab, setActiveTab]   = useState('criteria')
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
    setTotalSteps(getStepCount(r.researchTypeKey || 'SYSTEMATIC_REVIEW'))
    const screeningSteps = getScreeningStepNumbers(r.researchTypeKey)
    const clickedStep = parseInt(sessionStorage.getItem('active_step_number'), 10)
    if (screeningSteps.includes(clickedStep)) setActiveStepNumber(clickedStep)
    if (r.staleSteps?.screening) setStaleWarning(r.staleSteps.screening)

    // Restore saved screening data
    if (r.data?.screening) {
      const d = r.data.screening
      setInclusionCriteria(d.inclusionCriteria || [])
      setExclusionCriteria(d.exclusionCriteria || [])
      setTitleAbstractScreened(d.titleAbstractScreened || 0)
      setTitleAbstractExcluded(d.titleAbstractExcluded || 0)
      setFullTextAssessed(d.fullTextAssessed || 0)
      setFullTextExcluded(d.fullTextExcluded || 0)
      setReportsNotRetrieved(d.reportsNotRetrieved || 0)
      setFinalIncluded(d.finalIncluded || 0)
      setExclusionReasons(d.exclusionReasons || [])
      setExcludedStudies(d.excludedStudies || [])
      setScreeningTool(d.screeningTool || '')
      setSingleReviewer(d.singleReviewer ?? true)
      setNotes(d.notes || '')
      if (d.checks) setChecks(d.checks)
      if (r.reviews?.[5]) setReviewResult(r.reviews[5])
      return
    }

    // Pre-populate criteria from PICO
    const pico = r.data?.pico
    if (pico) {
      setInclusionCriteria(generateInclusionFromPico(pico, r.researchTypeKey))
    }

    // Pre-populate counts from literature step
    const lit = r.data?.literature
    if (lit) {
      setTitleAbstractScreened(lit.afterDedup || 0)
    }
  }, [])

  const generateInclusionFromPico = (pico, typeKey) => {
    // PICO may be saved as {P,I,C,O} (new) or {population,...} (legacy). Support both.
    const population   = pico.population   || pico.P
    const intervention = pico.intervention || pico.I
    const outcome      = pico.outcome      || pico.O
    const isUmbrella   = typeKey === 'UMBRELLA_REVIEW'
    const criteria = []
    if (population)   criteria.push(`Studies involving: ${population}`)
    if (intervention) criteria.push(`Studies examining: ${intervention}`)
    if (outcome)      criteria.push(`Studies reporting: ${outcome}`)
    // Publication-type default: an umbrella includes systematic reviews /
    // meta-analyses (incl. Cochrane Library reviews), not primary journal articles.
    criteria.push(isUmbrella
      ? 'Peer-reviewed systematic reviews or meta-analyses, including Cochrane Library reviews'
      : 'Peer-reviewed journal articles')
    // Language default: do NOT impose English-only on an umbrella — its PICO sets
    // the language rule (PRIOR/Cochrane default is no restriction), so a hardcoded
    // "Published in English" here would contradict the eligibility criteria.
    criteria.push(isUmbrella
      ? 'No language restriction (reviews in any language are eligible)'
      : 'Published in English')
    return criteria
  }

  // ── Computed values ───────────────────────────────────────────
  const afterTitleAbstract = titleAbstractScreened - titleAbstractExcluded
  const afterFullText      = fullTextAssessed - fullTextExcluded

  // PRISMA flow conservation (QA Finding, 2026-10-17): the old check used
  // `fullTextAssessed <= titleAbstractScreened` — wrong baseline (should be the
  // records REMAINING after title/abstract, not the total screened) and too
  // loose (<= instead of ==), so a broken flow where records vanish between
  // stages (e.g. 356 remaining, 0 assessed) passed as "consistent". Each stage
  // must now account for the records the previous stage handed it. PRISMA 2020
  // splits retrieval out: of the records REMAINING after title/abstract (reports
  // sought for retrieval), some may be NOT RETRIEVED, and the rest are assessed —
  // so assessed == sought - reportsNotRetrieved. When reportsNotRetrieved is 0
  // (the common case) this reduces to "assessed == remaining" exactly as before.
  const flowConsistent =
    titleAbstractExcluded <= titleAbstractScreened &&
    afterTitleAbstract >= 0 &&
    reportsNotRetrieved >= 0 &&
    reportsNotRetrieved <= afterTitleAbstract &&
    fullTextAssessed === afterTitleAbstract - reportsNotRetrieved &&
    fullTextExcluded <= fullTextAssessed &&
    afterFullText >= 0 &&
    finalIncluded <= afterFullText

  // ── Save ──────────────────────────────────────────────────────
  const saveData = () => {
    const id = sessionStorage.getItem('active_research_id')
    if (!id) return
    const data = {
      inclusionCriteria,
      exclusionCriteria,
      titleAbstractScreened,
      titleAbstractExcluded,
      afterTitleAbstract,
      fullTextAssessed,
      fullTextExcluded,
      reportsNotRetrieved,
      afterFullText,
      finalIncluded,
      exclusionReasons,
      excludedStudies: excludedStudies.filter(x => (x.citation || '').trim() || (x.reason || '').trim()),
      screeningTool,
      singleReviewer,
      notes,
      checks,
    }
    saveStepData(id, 'screening', data)
    markDependentsStale(id, 'screening')
    sessionStorage.setItem('screening', JSON.stringify(data))
  }

  const dismissStaleWarning = () => {
    const id = sessionStorage.getItem('active_research_id')
    if (id) clearStale(id, 'screening')
    setStaleWarning(null)
  }

  const toggleCheck = (key) => {
    setChecks(prev => ({ ...prev, [key]: !prev[key] }))
    setReviewResult(null)
  }

  const allChecked = Object.values(checks).every(Boolean)
  const hasMinData = inclusionCriteria.length > 0 &&
    exclusionCriteria.length > 0 &&
    titleAbstractScreened > 0 &&
    finalIncluded >= 0

  const canReview = allChecked && hasMinData && flowConsistent

  // ── Optional Claude peer review (covers steps 5-7) ────────────
  const requestReview = async () => {
    setReviewing(true)
    saveData()
    const id = sessionStorage.getItem('active_research_id')
    const r  = id ? getResearch(id) : null

    const screeningSteps = getScreeningStepNumbers(r?.researchTypeKey)
    const screeningStepsRangeLabel = screeningSteps.length === 3
      ? `Steps ${screeningSteps[0]}-${screeningSteps[2]}`
      : `Steps ${screeningSteps[0]}-${screeningSteps[1]}`
    const reviewChecklistName = getTypeMeta(r?.researchTypeKey)?.checklist || 'PRISMA 2020'
    // Persona matches the review type so a scoping/umbrella isn't reviewed as a plain SR.
    const reviewPersona =
      r?.researchTypeKey === 'UMBRELLA_REVIEW' ? 'umbrella review (overview of reviews)'
      : r?.researchTypeKey === 'SCOPING_REVIEW' ? 'scoping review'
      : r?.researchTypeKey === 'META_ANALYSIS'  ? 'meta-analysis'
      : 'systematic review'
    const isPrisma2020Family = reviewChecklistName.startsWith('PRISMA 2020')
    const isScoping = r?.researchTypeKey === 'SCOPING_REVIEW'
    const criteriaBasisLabel = isScoping ? 'PCC framework' : 'PICO'
    const exclusionReasonsRequirement = isPrisma2020Family
      ? `${reviewChecklistName} Item 16b`
      : `${reviewChecklistName}'s exclusion-reporting requirement`

    // Thread upstream context so the screening review can SEE the Step-3 filter
    // decisions and the Step-4 identification/deduplication numbers, instead of
    // flagging them as "not provided" (they are recorded and reviewed at those
    // steps, not re-entered here).
    const _search = r?.data?.search
    const _lit    = r?.data?.literature
    const _fil    = _search?.filters || {}
    const _dbLine = _lit?.dbCounts
      ? (Object.entries(_lit.dbCounts).filter(([, n]) => n > 0).map(([k, n]) => `${k}: ${n}`).join(', ') || 'not recorded')
      : 'not recorded'
    const _regLine = _lit?.registerCounts
      ? (Object.entries(_lit.registerCounts).filter(([, n]) => n > 0).map(([k, n]) => `${k}: ${n}`).join(', ') || 'none')
      : 'none'
    const _totalIdentified = _lit
      ? Object.values(_lit.dbCounts || {}).reduce((a, b) => a + (b || 0), 0)
        + Object.values(_lit.registerCounts || {}).reduce((a, b) => a + (b || 0), 0)
      : 0

    const prompt = `You are a strict ${reviewPersona} methodology expert following ${reviewChecklistName}.
Reviewing the Screening cluster (${screeningStepsRangeLabel}: title/abstract screening${screeningSteps.length === 3 ? ', reviewer-conflict handling,' : ' and'} full-text screening).

Research Title : ${r?.title || 'Unknown'}
Review Type    : ${getTypeMeta(r?.researchTypeKey)?.label || 'Unknown'}

Research Question: ${r?.data?.pico?.question || r?.data?.pico?.researchQuestion || 'Unknown'}

Inclusion Criteria (${inclusionCriteria.length}):
${inclusionCriteria.map((c, i) => `${i + 1}. ${c}`).join('\n') || 'None defined'}

Exclusion Criteria (${exclusionCriteria.length}):
${exclusionCriteria.map((c, i) => `${i + 1}. ${c}`).join('\n') || 'None defined'}

Screening Flow:
- Records after deduplication (entered screening): ${titleAbstractScreened}
- Excluded at title/abstract stage: ${titleAbstractExcluded}
- Records to full-text review: ${afterTitleAbstract}
- Full-text articles assessed: ${fullTextAssessed}
- Excluded at full-text stage: ${fullTextExcluded}
- Final studies included: ${finalIncluded}

Exclusion reasons recorded: ${exclusionReasons.length > 0 ? exclusionReasons.join('; ') : 'Not recorded'}
Reports excluded at full text, listed one by one: ${excludedStudies.filter(x => (x.citation || '').trim()).map(x => `${x.citation} (${x.reason || 'no reason given'})`).join('; ') || 'None listed yet'}
Screening tool used: ${screeningTool || 'Not specified'}
Single reviewer: ${singleReviewer ? 'Yes (limitation must be disclosed)' : 'No (dual screening)'}

Notes: ${notes || 'None'}

UPSTREAM CONTEXT — already decided and recorded at earlier steps (and reviewed there); do NOT flag any of these as "not provided", "missing", or "not stated" at this screening step. Use them only to check consistency with the screening flow:
- Eligibility limits set at the Search-strategy step (Step 3): date range = ${_fil.dateRange || 'No limit stated'}; language = ${_fil.language || 'Not stated'}; study-type = ${_fil.studyTypes || 'Not stated'}.
- Identification & deduplication recorded at the Execute-search step (Step 4): records identified (databases + registers) = ${_totalIdentified || 'not recorded'}; per database = ${_dbLine}; registers = ${_regLine}; duplicate records removed = ${_lit?.duplicatesRemoved ?? 'not recorded'}; removed by automation = ${_lit?.automationRemoved ?? 0}; removed for other reasons = ${_lit?.otherRemoved ?? 0}; records after deduplication = ${_lit?.afterDedup ?? titleAbstractScreened}; deduplication method = ${_lit?.dedupMethod || 'not recorded'}; search dates = ${_lit?.searchDates?.from || '?'} to ${_lit?.searchDates?.to || '?'}.
The database/register identification counts, the duplicate removals, and the date/language/study-type filter DECISIONS belong to Steps 3-4 and are assessed there — this screening review assesses ONLY the screening cluster (criteria quality, two-stage screening, reviewer handling, exclusion reasons, and flow conservation from the after-deduplication count onward).

Check per ${reviewChecklistName}:
1. Are inclusion criteria specific, operationalizable, and based on ${criteriaBasisLabel}?
2. Are exclusion criteria justified and non-overlapping with inclusion?
3. Were title/abstract and full-text screening done as two separate stages?
4. Reviewer conflicts: if dual screening, how were conflicts resolved? If single reviewer,
   is the limitation explicitly acknowledged?
5. Are reasons for full-text exclusion recorded? (${exclusionReasonsRequirement})
6. Are the screening flow numbers mathematically consistent?
7. Is the final number of included studies plausible for this review type?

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
        stepNumber: screeningSteps[0],
        stepLabel:  `Screening (${screeningStepsRangeLabel})`,
        verdict:    data.verdict,
        feedback:   data.feedback,
        timestamp:  Date.now(),
      }
      setReviewResult(result)
      // One review covers every screening step this research type has — record under each slot
      if (id) {
        screeningSteps.forEach(n => saveStepReview(id, n, result))
      }
    } catch {
      setReviewResult({ verdict: 'ERROR', feedback: 'Could not connect to API.', timestamp: Date.now() })
    }
    setReviewing(false)
  }

  // ── User's own action: complete the screening cluster for this research's type ──
  const confirmComplete = () => {
    saveData()
    const id = sessionStorage.getItem('active_research_id')
    if (id) {
      getScreeningStepNumbers(research?.researchTypeKey).forEach(n => markStepComplete(id, n))
    }
    router.push('/playbook')
  }

  const screeningStepNumbers = getScreeningStepNumbers(research?.researchTypeKey)
  const screeningStepsLabel = screeningStepNumbers.length === 3
    ? `steps ${screeningStepNumbers[0]}, ${screeningStepNumbers[1]}, and ${screeningStepNumbers[2]}`
    : `steps ${screeningStepNumbers[0]} and ${screeningStepNumbers[1]}`
  const flowDiagramLabel = `${getTypeMeta(research?.researchTypeKey)?.checklist || 'PRISMA 2020'} flow diagram`
  const displayChecklistName = getTypeMeta(research?.researchTypeKey)?.checklist || 'PRISMA 2020'
  const displayExclusionReasonsRequirement = displayChecklistName.startsWith('PRISMA 2020')
    ? `${displayChecklistName} Item 16b`
    : `${displayChecklistName}'s exclusion-reporting requirement`

  return (
    <main className="min-h-screen bg-gray-950 text-white px-4 py-10">
      <div className="max-w-2xl mx-auto space-y-6">

        <div>
          <p className="text-blue-400 text-xs font-medium uppercase tracking-widest mb-1">Step {activeStepNumber} of {totalSteps}</p>
          <h1 className="text-2xl font-bold mb-1">Screening &amp; Eligibility</h1>
          <p className="text-gray-400 text-sm">
            Define your eligibility criteria, apply them in two stages (title/abstract then full-text),
            handle reviewer conflicts (or disclose the single-reviewer limitation), and record the counts
            for your {flowDiagramLabel}. Completing this covers {screeningStepsLabel}.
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

        {/* Tabs */}
        <div className="flex gap-2 flex-wrap">
          {['criteria', 'screening counts', 'exclusion reasons'].map(tab => (
            <button key={tab} onClick={() => setActiveTab(tab)}
              className={`px-4 py-2 rounded-xl text-sm font-medium transition capitalize ${
                activeTab === tab ? 'bg-blue-600 text-white' : 'bg-gray-900 text-gray-400 hover:text-white border border-gray-800'
              }`}>
              {tab}
            </button>
          ))}
        </div>

        {/* ── Criteria tab ── */}
        {activeTab === 'criteria' && (
          <div className="space-y-5">
            <div className="bg-blue-950 border border-blue-800 rounded-xl px-4 py-3">
              <p className="text-blue-300 text-xs leading-relaxed">
                ✦ Criteria are pre-populated from your {research?.researchTypeKey === 'SCOPING_REVIEW' ? 'PCC framework' : 'PICO'} (Step 1). Review and edit them —
                they must be specific enough to apply to any candidate study.
              </p>
            </div>

            <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6">
              <EditableList
                label="Inclusion Criteria"
                items={inclusionCriteria}
                onSave={v => { setInclusionCriteria(v); setReviewResult(null) }}
                addLabel="Add inclusion criterion..."
                hint="Each criterion must be operationalizable — apply it to any paper to decide yes/no."
              />
            </div>

            <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6">
              <EditableList
                label="Exclusion Criteria"
                items={exclusionCriteria}
                onSave={v => { setExclusionCriteria(v); setReviewResult(null) }}
                addLabel="Add exclusion criterion..."
                hint="Must not overlap with inclusion criteria. Each criterion needs a clear justification."
              />
            </div>

            {/* Screening tool */}
            <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4">
              <h2 className="text-sm font-medium text-white">Screening Setup</h2>
              <div>
                <label className="block text-xs text-gray-400 mb-1">Screening tool used</label>
                <input type="text" value={screeningTool}
                  onChange={e => setScreeningTool(e.target.value)}
                  placeholder="e.g. Rayyan, Covidence, Excel, manual"
                  className="w-full bg-gray-800 border border-gray-700 rounded-xl px-3 py-2.5 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-blue-500"
                />
              </div>
              <div>
                <p className="text-xs text-gray-400 mb-2">Number of reviewers</p>
                <div className="flex gap-2">
                  <button onClick={() => setSingleReviewer(true)}
                    className={`flex-1 py-2.5 rounded-xl text-sm font-medium transition border ${
                      singleReviewer ? 'bg-yellow-900 border-yellow-700 text-yellow-200' : 'bg-gray-800 border-gray-700 text-gray-400 hover:text-white'
                    }`}>
                    1 reviewer (thesis)
                  </button>
                  <button onClick={() => setSingleReviewer(false)}
                    className={`flex-1 py-2.5 rounded-xl text-sm font-medium transition border ${
                      !singleReviewer ? 'bg-green-900 border-green-700 text-green-200' : 'bg-gray-800 border-gray-700 text-gray-400 hover:text-white'
                    }`}>
                    2+ reviewers (standard)
                  </button>
                </div>
                {singleReviewer && (
                  <p className="text-yellow-400 text-xs mt-2">
                    ⚠ Single-reviewer screening is a limitation that must be disclosed in your manuscript
                    {screeningStepNumbers.length === 3 ? ' (this is step 6 — resolve reviewer conflicts / disclose the limitation).' : '.'}
                  </p>
                )}
                {!singleReviewer && (
                  <p className="text-green-400 text-xs mt-2">
                    ✓ Dual screening — record how conflicts were resolved and report inter-rater reliability
                    {screeningStepNumbers.length === 3 ? ' (this is step 6 — resolve reviewer conflicts).' : '.'}
                  </p>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ── Screening counts tab ── */}
        {activeTab === 'screening counts' && (
          <div className="space-y-5">
            <div className="bg-gray-800 border border-gray-700 rounded-xl px-4 py-3">
              <p className="text-gray-400 text-xs leading-relaxed">
                These counts feed directly into your {flowDiagramLabel}. They must be
                mathematically consistent across all stages.
              </p>
            </div>

            {/* Stage 1 */}
            <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4">
              <p className="text-blue-400 text-xs font-medium uppercase tracking-wide">
                Stage 1 — Title &amp; Abstract Screening
              </p>
              <CountField
                label="Records screened (title & abstract)"
                value={titleAbstractScreened}
                onChange={v => { setTitleAbstractScreened(v); setReviewResult(null) }}
                hint="Should equal records after deduplication from the previous step"
              />
              <CountField
                label="Records excluded at title/abstract stage"
                value={titleAbstractExcluded}
                onChange={v => { setTitleAbstractExcluded(v); setReviewResult(null) }}
              />
              <div className="bg-gray-800 rounded-xl px-4 py-3 flex items-center justify-between">
                <span className="text-gray-400 text-sm">Remaining for full-text review</span>
                <span className={`font-bold text-lg ${afterTitleAbstract < 0 ? 'text-red-400' : 'text-white'}`}>
                  {afterTitleAbstract}
                </span>
              </div>
            </div>

            {/* Stage 2 */}
            <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4">
              <p className="text-blue-400 text-xs font-medium uppercase tracking-wide">
                Stage 2 — Full-Text Eligibility
              </p>
              <CountField
                label="Reports not retrieved (full text could not be obtained)"
                value={reportsNotRetrieved}
                onChange={v => { setReportsNotRetrieved(v); setReviewResult(null) }}
                hint={`${displayChecklistName}: of the records sought for retrieval, those whose full text could not be obtained (e.g. paywalled, no reply to author contact). Leave 0 if all full texts were retrieved.`}
                warning={reportsNotRetrieved > afterTitleAbstract && afterTitleAbstract > 0 ? 'Cannot exceed records sought for retrieval' : ''}
              />
              <CountField
                label="Full-text articles assessed for eligibility"
                value={fullTextAssessed}
                onChange={v => { setFullTextAssessed(v); setReviewResult(null) }}
                hint={`Should equal ${afterTitleAbstract - reportsNotRetrieved} (records sought minus not retrieved)`}
                warning={fullTextAssessed > (afterTitleAbstract - reportsNotRetrieved) && afterTitleAbstract > 0 ? 'Cannot exceed records sought minus not retrieved' : ''}
              />
              <CountField
                label="Full-text articles excluded"
                value={fullTextExcluded}
                onChange={v => { setFullTextExcluded(v); setReviewResult(null) }}
              />
              <div className="bg-gray-800 rounded-xl px-4 py-3 flex items-center justify-between">
                <span className="text-gray-400 text-sm">Studies included in review</span>
                <span className={`font-bold text-lg ${afterFullText < 0 ? 'text-red-400' : 'text-green-400'}`}>
                  {afterFullText}
                </span>
              </div>
            </div>

            {/* Final count */}
            <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-3">
              <p className="text-blue-400 text-xs font-medium uppercase tracking-wide">
                Final — Included Studies
              </p>
              <CountField
                label="Studies included in the final review"
                value={finalIncluded}
                onChange={v => { setFinalIncluded(v); setReviewResult(null) }}
                hint="This is the number that enters your data extraction and synthesis"
              />
            </div>

            {/* Consistency check */}
            <div className={`rounded-xl px-4 py-3 text-xs ${
              flowConsistent && titleAbstractScreened > 0
                ? 'bg-green-950 border border-green-800 text-green-300'
                : titleAbstractScreened === 0
                ? 'bg-gray-800 border border-gray-700 text-gray-500'
                : 'bg-red-950 border border-red-800 text-red-300'
            }`}>
              {titleAbstractScreened === 0
                ? 'Enter your screening counts above.'
                : flowConsistent
                ? '✓ Screening counts are mathematically consistent.'
                : '✕ Numbers are inconsistent — check each stage.'}
            </div>
          </div>
        )}

        {/* ── Exclusion reasons tab ── */}
        {activeTab === 'exclusion reasons' && (
          <div className="space-y-4">
            <div className="bg-gray-800 border border-gray-700 rounded-xl px-4 py-3">
              <p className="text-gray-400 text-xs leading-relaxed">
                {displayExclusionReasonsRequirement} requires you to report the reasons for excluding
                full-text articles. List each reason used during your full-text review.
              </p>
            </div>
            <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6">
              <EditableList
                label="Full-text exclusion reasons"
                items={exclusionReasons}
                onSave={v => { setExclusionReasons(v); setReviewResult(null) }}
                addLabel="Add exclusion reason..."
                hint="e.g. 'Does not report the outcome of interest', 'Conference abstract only', 'Duplicate publication'"
              />
            </div>
            <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6">
              <ExcludedStudies items={excludedStudies} reasons={exclusionReasons} total={fullTextExcluded}
                onChange={v => { setExcludedStudies(v); setReviewResult(null) }} />
            </div>
            <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6">
              <label className="block text-xs text-gray-400 mb-2">Additional Notes</label>
              <textarea value={notes} onChange={e => setNotes(e.target.value)} rows={3}
                placeholder="Any observations or decisions made during the screening process..."
                className="w-full bg-gray-800 border border-gray-700 rounded-xl px-3 py-2 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-blue-500 resize-none"
              />
            </div>
          </div>
        )}

        {/* Checklist */}
        {hasMinData && (
          <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4">
            <div>
              <h2 className="text-sm font-medium text-white mb-1">Step {activeStepNumber} — Researcher Checklist</h2>
              <p className="text-gray-500 text-xs">Confirm each item. You can optionally request review and complete when ready.</p>
            </div>
            <div className="space-y-3">
              {[
                { key: 'criteriaReviewed',       label: `I have reviewed all ${inclusionCriteria.length} inclusion and ${exclusionCriteria.length} exclusion criteria — they are specific and operationalizable` },
                { key: 'titleAbstractDone',       label: `Title/abstract screening is complete — ${titleAbstractScreened} screened, ${titleAbstractExcluded} excluded, ${afterTitleAbstract} to full-text` },
                { key: 'fullTextDone',            label: `Full-text review is complete — ${fullTextAssessed} assessed, ${fullTextExcluded} excluded, ${finalIncluded} included` },
                { key: 'reasonsRecorded',         label: `Reasons for full-text exclusion are recorded (${exclusionReasons.length} reasons) per ${displayExclusionReasonsRequirement}` },
                { key: 'limitationAcknowledged',  label: singleReviewer
                    ? `I acknowledge the single-reviewer limitation and will disclose it in my manuscript${screeningStepNumbers.length === 3 ? ' (step 6)' : ''}`
                    : `Dual screening was conducted — conflicts resolved and inter-rater reliability will be reported${screeningStepNumbers.length === 3 ? ' (step 6)' : ''}` },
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
              <p className="text-sm font-medium text-white">Claude Review — Step {activeStepNumber}</p>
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

        {/* Two independent actions (Option C): peer review + completion (marks steps 5,6,7) */}
        {canReview && (
          <div className="flex gap-3">
            <button onClick={requestReview} disabled={reviewing}
              className="flex-1 bg-purple-700 hover:bg-purple-600 disabled:opacity-50 text-white text-sm font-medium py-3 rounded-xl transition">
              {reviewing ? 'Reviewing...' : reviewResult ? '↺ Re-run Review' : '🔍 Review'}
            </button>
            <button onClick={confirmComplete}
              className="flex-1 bg-green-600 hover:bg-green-500 text-white text-sm font-medium py-3 rounded-xl transition">
              ✓ Verify &amp; Complete Step {activeStepNumber}
            </button>
          </div>
        )}

        {!canReview && (
          <p className="text-yellow-400 text-xs">
            ⚠ Define inclusion/exclusion criteria, enter consistent screening counts, and confirm the checklist to continue.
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