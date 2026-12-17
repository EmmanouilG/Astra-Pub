'use client'
import { getStepCount, getTypeMeta, getStepsForType } from '../lib/stepRegistry'
import { useState, useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { saveStepData, markStepComplete, saveStepReview, getResearch } from '../lib/researchStore'
import { API_BASE } from '../lib/apiBase'

// Which step numbers this page (/synthesizer) covers, per research type.
// SR & Umbrella Review: 1 step (synthesis). Scoping Review & Cohort Study:
// 1 step (their own single synthesis/stats step). Meta-Analysis: 3 steps
// (statistical pooling, heterogeneity, publication bias) — all handled by
// this one page, so completing it must mark all three, not just one.
function getSynthesizerStepNumbers(researchTypeKey) {
  const steps = getStepsForType(researchTypeKey || 'SYSTEMATIC_REVIEW')
  const nums = steps.filter(s => s.page === '/synthesizer').map(s => s.number)
  return nums.length ? nums : [10]
}

// Types of primary outcome (keys as in statistical_synthesizer.py). The method,
// the effect measure, the tests and the R code follow from this choice.
const OUTCOME_TYPES = [
  { key: 'binary',        label: 'Yes/no',           hint: 'An event happens or not: cured, died, admitted to hospital' },
  { key: 'continuous',    label: 'Measurement',      hint: 'A score or a value: pain score, blood pressure, days' },
  { key: 'time_to_event', label: 'Time to event',    hint: 'How long until it happens: survival, time to relapse' },
  { key: 'rate',          label: 'Events over time', hint: 'How often it happens in a period: falls per year' },
]
// Scoping and umbrella reviews estimate no effect of their own.
const needsOutcomeType = (typeKey) => !['SCOPING_REVIEW', 'UMBRELLA_REVIEW'].includes(typeKey)

function OutcomeTypePicker({ value, outcome, onPick, busy }) {
  return (
    <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4">
      <div>
        <h2 className="text-sm font-medium text-white mb-1">What type is your primary outcome?</h2>
        <p className="text-gray-500 text-xs">The method, the effect measure, the tests and the R code follow from this choice.</p>
      </div>
      {outcome && (
        <div className="bg-gray-800 rounded-xl px-4 py-3">
          <p className="text-gray-500 text-xs mb-1">Your outcome, from the research question step</p>
          <p className="text-gray-200 text-xs leading-relaxed whitespace-pre-wrap">{outcome}</p>
        </div>
      )}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {OUTCOME_TYPES.map(t => (
          <button key={t.key} onClick={() => onPick(t.key)} disabled={busy} aria-pressed={value === t.key}
            className={`text-left p-4 rounded-xl border transition disabled:opacity-50 ${value === t.key ? 'border-blue-500 bg-blue-950' : 'border-gray-700 bg-gray-800 hover:border-gray-500'}`}>
            <p className="text-sm text-white font-medium">{value === t.key ? '✓ ' : ''}{t.label}</p>
            <p className="text-xs text-gray-400 mt-1 leading-relaxed">{t.hint}</p>
          </button>
        ))}
      </div>
    </div>
  )
}

function EditableField({ label, value, onSave, hint, mono = false }) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft]     = useState(value || '')
  const ref = useRef(null)
  useEffect(() => { if (editing) ref.current?.focus() }, [editing])
  const save = () => { onSave(draft.trim()); setEditing(false) }
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between">
        <p className="text-xs text-gray-500 font-medium">{label}</p>
        {!editing && <button onClick={() => { setDraft(value || ''); setEditing(true) }} className="text-xs text-blue-500 hover:text-blue-300 transition">Edit</button>}
      </div>
      {editing ? (
        <div className="space-y-2">
          <textarea ref={ref} value={draft} onChange={e => setDraft(e.target.value)} rows={6}
            className={`w-full bg-gray-800 border border-blue-500 rounded-xl px-3 py-2 text-sm text-white focus:outline-none resize-y ${mono ? 'font-mono text-xs' : ''}`} />
          {hint && <p className="text-gray-600 text-xs">{hint}</p>}
          <div className="flex gap-2">
            <button onClick={save} className="bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium px-4 py-1.5 rounded-lg transition">Save</button>
            <button onClick={() => setEditing(false)} className="text-gray-500 hover:text-white text-xs transition">Cancel</button>
          </div>
        </div>
      ) : (
        <div className={`bg-gray-800 rounded-xl px-3 py-3 ${mono ? 'font-mono text-xs text-green-300 overflow-x-auto' : 'text-sm text-gray-200'} leading-relaxed max-h-64 overflow-y-auto`}>
          <pre className={mono ? 'whitespace-pre' : 'whitespace-pre-wrap font-sans'}>{value || <span className="text-gray-600 italic font-sans">Not defined</span>}</pre>
        </div>
      )}
    </div>
  )
}

const itemText = (item) => typeof item === 'string' ? item : (item?.item ?? String(item))

function EditableList({ label, items, onSave, addLabel }) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft]     = useState([...items])
  const [newItem, setNewItem] = useState('')
  const addItem = () => { const t = newItem.trim(); if (!t) return; setDraft(p => [...p, t]); setNewItem('') }
  const remove  = (i) => setDraft(p => p.filter((_, idx) => idx !== i))
  const updateItem = (i, value) => setDraft(p => p.map((it, idx) => idx === i ? (typeof it === 'string' ? value : { ...it, item: value }) : it))
  const save    = () => { onSave(draft.filter(Boolean)); setEditing(false) }
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <p className="text-xs text-gray-500 font-medium">{label} ({items.length})</p>
        {!editing && <button onClick={() => { setDraft([...items]); setEditing(true) }} className="text-xs text-blue-500 hover:text-blue-300 transition">Edit</button>}
      </div>
      {editing ? (
        <div className="space-y-2 bg-gray-800 rounded-xl p-4">
          {draft.map((item, i) => (
            <div key={i} className="flex gap-2 items-start">
              <textarea value={itemText(item)} onChange={e => updateItem(i, e.target.value)}
                rows={Math.min(6, Math.max(1, Math.ceil((itemText(item).length || 1) / 60)))}
                className="flex-1 bg-gray-700 border border-gray-600 rounded-lg px-3 py-2 text-xs text-gray-200 leading-relaxed focus:outline-none focus:border-blue-500 resize-y" />
              <button onClick={() => remove(i)} className="text-red-500 hover:text-red-300 text-xs mt-1.5 shrink-0">✕</button>
            </div>
          ))}
          <div className="flex gap-2 mt-2">
            <input value={newItem} onChange={e => setNewItem(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addItem() } }} placeholder={addLabel}
              className="flex-1 bg-gray-700 border border-gray-600 rounded-lg px-3 py-2 text-xs text-white placeholder-gray-500 focus:outline-none focus:border-blue-500" />
            <button onClick={addItem} className="bg-blue-600 hover:bg-blue-500 text-white text-xs px-3 py-2 rounded-lg transition">Add</button>
          </div>
          <div className="flex gap-2 pt-1">
            <button onClick={save} className="bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium px-4 py-1.5 rounded-lg transition">Save</button>
            <button onClick={() => setEditing(false)} className="text-gray-500 hover:text-white text-xs transition">Cancel</button>
          </div>
        </div>
      ) : (
        <div className="space-y-1.5">
          {items.map((item, i) => (
            <div key={i} className="flex gap-2 items-start bg-gray-800 rounded-lg px-3 py-2">
              <span className="text-gray-600 text-xs shrink-0 mt-0.5">{i + 1}.</span>
              <p className="text-gray-300 text-xs leading-relaxed">{itemText(item)}</p>
            </div>
          ))}
          {items.length === 0 && <p className="text-gray-600 text-xs italic px-3">None defined</p>}
        </div>
      )}
    </div>
  )
}

export default function Synthesizer() {
  const [synthesizer, setSynthesizer] = useState(null)
  const [loading, setLoading]         = useState(true)
  const [error, setError]             = useState('')
  const [activeTab, setActiveTab]     = useState('plan')
  const [primaryMethod, setPrimaryMethod]         = useState('')
  const [rationale, setRationale]                 = useState('')
  const [keyTests, setKeyTests]                   = useState([])
  const [rCode, setRCode]                         = useState('')
  const [reportingChecklist, setReportingChecklist] = useState([])
  const [userNotes, setUserNotes]                 = useState('')
  const [userEdits, setUserEdits]                 = useState([])
  const [checks, setChecks] = useState({
    methodConfirmed: false,
    testsReviewed:   false,
    codeReviewed:    false,
    matchesProtocol: false,
    preRegistered:   false,
  })
  const [totalSteps, setTotalSteps]     = useState(13)
  const [synthStepNumbers, setSynthStepNumbers] = useState([10])
  const [reviewing, setReviewing]       = useState(false)
  const [reviewResult, setReviewResult] = useState(null)
  const router = useRouter()
  const hasRun = useRef(false)
  const [isCohortView, setIsCohortView] = useState(false)
  const [isRctCompletedView, setIsRctCompletedView] = useState(false)
  const [typeKey, setTypeKey]         = useState('SYSTEMATIC_REVIEW')
  const [outcomeText, setOutcomeText] = useState('')      // the outcome written in the PICO step
  const [planError, setPlanError]     = useState('')

  useEffect(() => {
    if (hasRun.current) return
    hasRun.current = true
    const id = sessionStorage.getItem('active_research_id')
    if (id) {
      const r = getResearch(id)
      if (r) setIsCohortView(r.researchTypeKey === 'COHORT_STUDY')
      if (r) setIsRctCompletedView(r.researchTypeKey === 'RCT_COMPLETED')
      if (r) setTotalSteps(getStepCount(r.researchTypeKey || 'SYSTEMATIC_REVIEW'))
      if (r) setSynthStepNumbers(getSynthesizerStepNumbers(r.researchTypeKey))
      if (r) setTypeKey(r.researchTypeKey || 'SYSTEMATIC_REVIEW')
      if (r) setOutcomeText(r.data?.cohortOutcomes?.definition || r.data?.rctOutcomes?.primary || r.data?.pico?.O || '')
      if (r?.data?.synthesizer) {
        loadData(r.data.synthesizer)
        const synthSteps = getSynthesizerStepNumbers(r.researchTypeKey)
        if (r.reviews?.[synthSteps[0]]) setReviewResult(r.reviews[synthSteps[0]])
        setLoading(false)
        return
      }
    }
    if (!sessionStorage.getItem('final_summary')) { router.push('/'); return }
    // The researcher chooses the outcome type first; the plan follows from it.
    if (needsOutcomeType(id ? getResearch(id)?.researchTypeKey : undefined)) { setLoading(false); return }
    runSynthesizer('')
  }, [])

  const loadData = (data) => {
    setSynthesizer(data)
    const base   = data.base_plan     || {}
    const custom = data.customisation || {}
    setPrimaryMethod(custom.primary_method_confirmed || base.primary_method || '')
    // The synthesizer computes the method rationale into customisation
    // (primary_method_rationale); a researcher edit is later persisted into
    // base_plan.rationale by buildCurrentData. Read the saved edit first, then
    // fall back to the computed rationale — otherwise a fresh run always showed
    // "Not defined" even though a rationale was produced.
    setRationale(base.rationale || custom.primary_method_rationale || '')
    setKeyTests(base.key_tests || [])
    setRCode(data.r_code_template || '')
    setReportingChecklist(data.reporting_checklist || [])
    setUserNotes(data.user_notes || '')
    setUserEdits(data.user_edits || [])
    if (data.checks) setChecks(data.checks)
  }

  // Makes the plan for an outcome type. An existing plan is replaced; notes and
  // the list of edits stay, and the checklist starts again.
  const runSynthesizer = async (outcomeType) => {
    setLoading(true)
    setPlanError('')
    try {
      const id       = sessionStorage.getItem('active_research_id')
      const saved    = (id && getResearch(id)?.data) || {}
      const summary  = JSON.parse(sessionStorage.getItem('final_summary') || 'null') || saved.dialogue?.summary || {}
      const playbook = JSON.parse(sessionStorage.getItem('playbook') || 'null') || saved.playbook || {}
      const pico     = saved.pico || {}
      const res = await fetch(`${API_BASE}/synthesizer/run`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({
          summary,
          playbook,
          framework_elements: { population: pico.P, intervention: pico.I, comparator: pico.C, outcome: outcomeText || pico.O },
          outcome_type: outcomeType,
        })
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = await res.json()
      if (synthesizer) {
        const label = (key) => OUTCOME_TYPES.find(t => t.key === key)?.label || 'not chosen'
        data.user_notes = userNotes
        data.user_edits = [...userEdits, {
          field: 'outcome_type', oldValue: label(synthesizer.customisation?.outcome_type), newValue: label(outcomeType),
          timestamp: new Date().toISOString(),
        }]
        data.checks = Object.fromEntries(Object.keys(checks).map(k => [k, false]))
        setReviewResult(null)
      }
      loadData(data)
      if (id) saveStepData(id, 'synthesizer', data)
    } catch {
      setPlanError('The analysis plan could not be made. Make sure the API is running and choose the outcome type again, or write the plan yourself.')
      // If the backend route is unavailable, allow manual entry rather than blocking.
      if (!synthesizer && !needsOutcomeType(typeKey)) setSynthesizer({})
    }
    setLoading(false)
  }

  const chosenOutcome = OUTCOME_TYPES.some(t => t.key === synthesizer?.customisation?.outcome_type)
    ? synthesizer.customisation.outcome_type : ''
  const pickOutcomeType = (key) => {
    if (key === chosenOutcome) return
    if (synthesizer && !window.confirm('This makes a new analysis plan for this outcome type. Your own changes to the method, the tests and the R code are replaced, and you confirm the checklist again. Continue?')) return
    runSynthesizer(key)
  }

  const recordEdit = (field, oldVal, newVal) => setUserEdits(prev => [...prev, {
    field,
    oldValue:  String(oldVal || '').slice(0, 100),
    newValue:  String(newVal || '').slice(0, 100),
    timestamp: new Date().toISOString()
  }])

  const updatePrimaryMethod      = (v) => { recordEdit('primary_method', primaryMethod, v); setPrimaryMethod(v); setReviewResult(null) }
  const updateRationale          = (v) => { recordEdit('rationale', rationale, v); setRationale(v); setReviewResult(null) }
  const updateKeyTests           = (v) => { recordEdit('key_tests', keyTests, v); setKeyTests(v); setReviewResult(null) }
  const updateRCode              = (v) => { recordEdit('r_code', rCode.slice(0,80), v.slice(0,80)); setRCode(v); setReviewResult(null) }
  const updateReportingChecklist = (v) => { recordEdit('reporting_checklist', reportingChecklist, v); setReportingChecklist(v); setReviewResult(null) }
  const updateUserNotes          = (v) => { recordEdit('user_notes', userNotes, v); setUserNotes(v); setReviewResult(null) }

  const buildCurrentData = () => ({
    ...synthesizer,
    base_plan: {
      ...(synthesizer?.base_plan || {}),
      primary_method: primaryMethod,
      rationale,
      key_tests: keyTests,
    },
    customisation: {
      ...(synthesizer?.customisation || {}),
      primary_method_confirmed: primaryMethod,
    },
    r_code_template:     rCode,
    reporting_checklist: reportingChecklist,
    user_notes:          userNotes,
    user_edits:          userEdits,
    checks,
  })

  const saveEdits   = () => { const id = sessionStorage.getItem('active_research_id'); if (id) saveStepData(id, 'synthesizer', buildCurrentData()) }
  const toggleCheck = (key) => { setChecks(prev => ({ ...prev, [key]: !prev[key] })); setReviewResult(null) }
  const allChecked  = Object.values(checks).every(Boolean)
  const hasMinData  = primaryMethod.trim().length > 0
  const canReview   = allChecked && hasMinData

  const requestReview = async () => {
    setReviewing(true)
    saveEdits()
    const id = sessionStorage.getItem('active_research_id')
    const r  = id ? getResearch(id) : null
    const synthStepNumbers = getSynthesizerStepNumbers(r?.researchTypeKey)
    const synthStepsLabel = synthStepNumbers.length === 1
      ? `Step ${synthStepNumbers[0]}`
      : `Steps ${synthStepNumbers[0]}-${synthStepNumbers[synthStepNumbers.length - 1]}`
    const isCohortS = r?.researchTypeKey === 'COHORT_STUDY'
    const expertFramingS = isCohortS
      ? 'a strict epidemiologist following STROBE 2007'
      : `a strict ${(getTypeMeta(r?.researchTypeKey)?.label || 'systematic review').toLowerCase()} methodology expert`

    // Upstream context so the reviewer does not false-flag registration (Step 2)
    // or risk of bias (Step 9) as "not provided" — same guard as the screening
    // review fix (02a4729). Read-only summaries: nothing here changes any stored
    // data or any other step's output.
    const reg = r?.data?.registration || {}
    const regSummary = reg.registrationNumber
      ? `Registered on ${reg.path === 'prospero' ? 'PROSPERO' : (reg.registryName || 'a registry')} — number ${reg.registrationNumber}${reg.registrationDate ? ', ' + reg.registrationDate : ''}, prospective: ${reg.prospective ? 'yes' : 'no'}`
      : reg.altRegistrationNumber
        ? `Registered on ${reg.registryName || 'a registry'} — number ${reg.altRegistrationNumber}`
        : reg.justification
          ? `Not registered — justification on record: "${reg.justification}". Non-registration is disclosed; a priori timing cannot be independently verified.`
          : reg.skipped
            ? 'Not registered (registration step skipped; no justification recorded).'
            : 'Registration status not recorded in the pipeline.'
    // The risk-of-bias step's REAL number for this type (SR 9, Meta 8, Umbrella
    // 7, ...). A scoping review has no appraisal step at all — PRISMA-ScR makes
    // critical appraisal optional (Items 12 and 16, "if done").
    const qualityStep = (getStepsForType(r?.researchTypeKey || 'SYSTEMATIC_REVIEW').find(s => s.page === '/quality') || {}).number
    const isScopingS = r?.researchTypeKey === 'SCOPING_REVIEW'
    const q = r?.data?.quality || {}
    const robSummary = (q.studies && q.studies.length)
      ? `Assessed with ${q.toolLabel || q.tool || 'a risk-of-bias tool'} — ${q.studies.length} ${q.studies.length === 1 ? 'study' : 'studies'}; overall across the body: ${q.overallJudgement || 'not stated'}. Per study: ${q.studies.map(s => `${s.citation || 'study'}: ${s.overallJudgement || 'not assessed'}`).join('; ')}.`
      : 'Risk of bias not yet recorded in the pipeline.'

    // Cohort studies have no protocol-registration or literature-screening
    // pipeline — the analysis plan is judged against the design (Step 2) and
    // the confounders identified in Step 6, which must enter the multivariable
    // model. Read-only summaries; nothing stored changes.
    const cDesign = r?.data?.cohortDesign || {}
    const cConf   = r?.data?.cohortConfounders || {}
    const cohortDesignSummary = cDesign.designType
      ? String(cDesign.designType).replace(/\s+/g, ' ').trim().slice(0, 400)
      : 'Study design not recorded in the pipeline.'
    const cohortConfSummary = cConf.identified
      ? `Identified: ${String(cConf.identified).replace(/\s+/g, ' ').trim().slice(0, 500)}. Stated control method: ${cConf.controlMethod ? String(cConf.controlMethod).replace(/\s+/g, ' ').trim().slice(0, 200) : 'not stated'}.`
      : 'Confounders not yet recorded in the pipeline.'

    const upstreamContext = isCohortS
      ? `Upstream context — already completed in earlier steps. Do NOT flag these as "not provided" or "missing"; a cohort study has no protocol-registration or literature-screening step, so never ask for those. Use these only to judge whether the analysis plan is consistent:
Study design (Step 2): ${cohortDesignSummary}
Confounders to control for (Step 6): ${cohortConfSummary}`
      : `Upstream context — already completed in earlier steps. Do NOT flag these as "not provided" or "missing"; use them only to judge whether the synthesis plan is consistent with them:
Registration / protocol (Step 2): ${regSummary}
${isScopingS ? 'Critical appraisal: not conducted — no appraisal step in this scoping review (optional under PRISMA-ScR Items 12 and 16, reported only "if done"). Do not ask for one.' : `Risk of bias (Step ${qualityStep || '—'}): ${robSummary}`}`

    const reviewQuestion = isCohortS
      ? `Review as a cohort-study statistical analysis plan (STROBE 2007 Item 12):
1. Is the primary method appropriate for cohort data — e.g. Cox proportional-hazards for time-to-event, Poisson/negative-binomial for rates, or logistic regression for risk — and matched to the outcome and to the prospective/retrospective design above?
2. Does the multivariable model include the confounders identified in Step 6 (above), with a control approach (adjustment / propensity score / stratification) consistent with that step?
3. Are time-to-event assumptions handled where relevant — proportional hazards, person-time, and competing risks?
4. Is the handling of missing data and loss to follow-up stated?
5. Are prespecified sensitivity analyses appropriate — e.g. lag/latency windows, alternative exposure definitions, negative-control outcomes, or E-values for unmeasured confounding?
6. Is the R code consistent with the stated method?
Do NOT ask for meta-analysis, pooling, heterogeneity (I²), funnel plots or publication-bias tests — this is a single primary study, not an evidence synthesis.`
      : `Review: Is the primary method appropriate? If meta-analysis, is heterogeneity (I²) planned? Is R code consistent with method? Is reporting checklist complete? Does the synthesis method match the registration/protocol status above? (For an unregistered review it is correct to note that a priori timing cannot be independently verified — that is an honest limitation, not a missing-data defect.)`

    const prompt = `You are ${expertFramingS}.
Reviewing ${synthStepsLabel} (${isCohortS ? 'Statistical analysis plan' : 'Synthesise Results / Statistical Synthesizer'}).

Research Title: ${r?.title || 'Unknown'}
Primary outcome: ${outcomeText || 'not recorded'}
Type of the primary outcome: ${needsOutcomeType(typeKey) ? (OUTCOME_TYPES.find(t => t.key === chosenOutcome)?.label || 'not chosen') : 'not applicable to this review type'}
Primary Analysis Method: ${primaryMethod}
Rationale: ${rationale}
Key Tests (${keyTests.length}): ${keyTests.join(', ')}
R Code: ${rCode}
Reporting Checklist (${reportingChecklist.length}): ${reportingChecklist.map(itemText).join(', ')}
User Notes: ${userNotes || 'None'}
User Edits: ${userEdits.length}

${upstreamContext}

${reviewQuestion}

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
      const result = { stepNumber: synthStepNumbers[0], stepLabel: 'Synthesise Results', verdict: data.verdict, feedback: data.feedback, userEdits: userEdits.length, timestamp: Date.now() }
      setReviewResult(result)
      if (id) synthStepNumbers.forEach(n => saveStepReview(id, n, result))
    } catch {
      setReviewResult({ verdict: 'ERROR', feedback: 'Could not connect to API.', timestamp: Date.now() })
    }
    setReviewing(false)
  }

  const confirmComplete = () => {
    const finalData = buildCurrentData()
    const id = sessionStorage.getItem('active_research_id')
    const r  = id ? getResearch(id) : null
    if (id) {
      saveStepData(id, 'synthesizer', finalData)
      getSynthesizerStepNumbers(r?.researchTypeKey).forEach(n => markStepComplete(id, n))
    }
    sessionStorage.setItem('synthesizer', JSON.stringify(finalData))
    router.push('/playbook')
  }

  if (loading) return (
    <main className="min-h-screen bg-gray-950 text-white flex flex-col items-center justify-center gap-4">
      <div className="w-8 h-8 border-2 border-blue-400 border-t-transparent rounded-full animate-spin" />
      <p className="text-blue-400 text-sm">Building analysis plan...</p>
      <p className="text-gray-500 text-xs">Selecting statistical method and generating R code</p>
    </main>
  )

  if (error) return (
    <main className="min-h-screen bg-gray-950 text-white flex items-center justify-center">
      <p className="text-red-400">{error}</p>
    </main>
  )

  return (
    <main className="min-h-screen bg-gray-950 text-white px-4 py-10">
      <div className="max-w-2xl mx-auto space-y-6">

        <div>
          <p className="text-blue-400 text-xs font-medium uppercase tracking-widest mb-1">
            {synthStepNumbers.length === 1 ? `Step ${synthStepNumbers[0]}` : `Steps ${synthStepNumbers[0]}-${synthStepNumbers[synthStepNumbers.length - 1]}`} of {totalSteps}
          </p>
          <h1 className="text-2xl font-bold mb-1">{isCohortView ? 'Statistical analysis plan' : 'Synthesise Results'}</h1>
          <p className="text-gray-400 text-sm">Review and confirm your analysis plan before seeing any results. All edits are recorded in your audit trail.</p>
        </div>

        <div className="bg-blue-950 border border-blue-800 rounded-2xl px-5 py-4">
          <p className="text-blue-300 text-sm font-medium mb-1">⚠ Pre-Registration Principle</p>
          <p className="text-gray-400 text-xs leading-relaxed">Your analysis plan must be decided <span className="text-white font-medium">before</span> {(isCohortView || isRctCompletedView) ? 'any results are seen' : 'screening results are seen'}. Changing the primary method after seeing results is outcome switching and must be disclosed.</p>
        </div>

        {planError && (
          <div className="bg-red-950 border border-red-800 rounded-xl px-4 py-3 flex items-center justify-between gap-4">
            <p className="text-red-300 text-xs leading-relaxed">{planError}</p>
            {!synthesizer && (
              <button onClick={() => { setSynthesizer({}); setPlanError('') }} className="text-red-300 hover:text-white text-xs underline shrink-0 transition">Write it myself</button>
            )}
          </div>
        )}

        {needsOutcomeType(typeKey) && (
          <OutcomeTypePicker value={chosenOutcome} outcome={outcomeText} onPick={pickOutcomeType} busy={loading} />
        )}
        {needsOutcomeType(typeKey) && synthesizer && !chosenOutcome && (
          <p className="text-yellow-400 text-xs">⚠ No outcome type is chosen yet, so the plan below is general. Choose one to get the matching method and R code.</p>
        )}

        {synthesizer && <>
        {userEdits.length > 0 && (
          <div className="bg-blue-950 border border-blue-800 rounded-xl px-4 py-3 flex items-center justify-between">
            <p className="text-blue-300 text-xs">✎ {userEdits.length} edit{userEdits.length > 1 ? 's' : ''} recorded</p>
            <button onClick={saveEdits} className="text-blue-400 hover:text-blue-200 text-xs underline transition">Save edits</button>
          </div>
        )}

        <div className="flex gap-2 flex-wrap">
          {['plan', 'r code', 'checklist', 'notes'].map(tab => (
            <button key={tab} onClick={() => setActiveTab(tab)}
              className={`px-4 py-2 rounded-xl text-sm font-medium transition capitalize ${activeTab === tab ? 'bg-blue-600 text-white' : 'bg-gray-900 text-gray-400 hover:text-white border border-gray-800'}`}>
              {tab}
            </button>
          ))}
        </div>

        {activeTab === 'plan' && (
          <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-6">
            <EditableField label="Primary Analysis Method" value={primaryMethod} onSave={updatePrimaryMethod} hint="e.g. Random-effects meta-analysis, Narrative synthesis" />
            <EditableField label="Rationale for Chosen Method" value={rationale} onSave={updateRationale} hint="Why is this method appropriate?" />
            <EditableList label="Key Statistical Tests" items={keyTests} onSave={updateKeyTests} addLabel="Add a statistical test..." />
          </div>
        )}

        {activeTab === 'r code' && (
          <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-3">
            <div className="bg-gray-800 border border-gray-700 rounded-xl px-4 py-3">
              <p className="text-gray-400 text-xs leading-relaxed">A starting point for your own analysis: Astra-Pub does not run R. The comments say which file and which columns the code needs. Your changes are recorded.</p>
            </div>
            <EditableField label="R Code Template" value={rCode} onSave={updateRCode} hint="Edit to match your data structure." mono={true} />
          </div>
        )}

        {activeTab === 'checklist' && (
          <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4">
            <p className="text-xs text-gray-500">Statistical reporting requirements for your manuscript.</p>
            <EditableList label="Reporting Checklist" items={reportingChecklist} onSave={updateReportingChecklist} addLabel="Add a reporting requirement..." />
          </div>
        )}

        {activeTab === 'notes' && (
          <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-3">
            <p className="text-xs text-gray-500">Add researcher notes, customisations, or decisions about your analysis plan.</p>
            <EditableField label="Researcher Notes & Customisations" value={userNotes} onSave={updateUserNotes} hint="e.g. planned subgroup analyses, sensitivity analyses..." />
          </div>
        )}

        <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4">
          <div>
            <h2 className="text-sm font-medium text-white mb-1">{synthStepNumbers.length === 1 ? `Step ${synthStepNumbers[0]}` : `Steps ${synthStepNumbers[0]}-${synthStepNumbers[synthStepNumbers.length - 1]}`} — Researcher Checklist</h2>
            <p className="text-gray-500 text-xs">Confirm each item. You can optionally request review and complete when ready.</p>
          </div>
          <div className="space-y-3">
            {[
              { key: 'methodConfirmed', label: 'I have reviewed the primary analysis method and confirm it is appropriate for my research design' },
              { key: 'testsReviewed',   label: 'I have reviewed the key statistical tests and understand what each one measures' },
              { key: 'codeReviewed',    label: 'I have reviewed the R code template and it reflects my chosen analysis method' },
              { key: 'matchesProtocol', label: 'This analysis plan is consistent with the methodology committed to in my playbook protocol' },
              { key: 'preRegistered',   label: (isCohortView || isRctCompletedView) ? 'I confirm this analysis plan was decided before seeing any results' : 'I confirm this analysis plan was decided before seeing screening results' },
            ].map(item => (
              <div key={item.key} onClick={() => toggleCheck(item.key)}
                className={`flex items-start gap-3 p-3 rounded-xl border cursor-pointer transition ${checks[item.key] ? 'border-green-700 bg-green-950/40' : 'border-gray-700 bg-gray-800 hover:border-gray-500'}`}>
                <div className={`w-5 h-5 rounded border-2 flex items-center justify-center shrink-0 mt-0.5 transition ${checks[item.key] ? 'border-green-500 bg-green-500' : 'border-gray-500'}`}>
                  {checks[item.key] && <span className="text-white text-xs">✓</span>}
                </div>
                <p className={`text-sm leading-relaxed ${checks[item.key] ? 'text-green-200' : 'text-gray-300'}`}>{item.label}</p>
              </div>
            ))}
          </div>
        </div>

        {/* Optional peer review result */}
        {canReview && reviewResult && (
          <div className={`rounded-2xl border p-5 space-y-3 ${
            reviewResult.verdict === 'APPROVED'   ? 'bg-green-950/40 border-green-700' :
            reviewResult.verdict === 'NEEDS WORK' ? 'bg-yellow-950/40 border-yellow-700' :
            'bg-red-950/40 border-red-800'
          }`}>
            <div className="flex items-center justify-between">
              <p className="text-sm font-medium text-white">Claude Review — {synthStepNumbers.length === 1 ? `Step ${synthStepNumbers[0]}` : `Steps ${synthStepNumbers[0]}-${synthStepNumbers[synthStepNumbers.length - 1]}`}</p>
              <span className={`text-xs font-bold px-3 py-1 rounded-full ${
                reviewResult.verdict === 'APPROVED'   ? 'bg-green-800 text-green-200' :
                reviewResult.verdict === 'NEEDS WORK' ? 'bg-yellow-800 text-yellow-200' :
                'bg-red-800 text-red-200'
              }`}>{reviewResult.verdict}</span>
            </div>
            <div className="bg-gray-900 rounded-xl p-4 max-h-72 overflow-y-auto">
              <pre className="text-gray-300 text-xs leading-relaxed whitespace-pre-wrap font-sans">{reviewResult.feedback}</pre>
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

        {!canReview && (
          <p className="text-yellow-400 text-xs">
            ⚠ Confirm a primary analysis method and complete the checklist to continue.
          </p>
        )}
        </>}

        <button onClick={() => router.push('/playbook')}
          className="w-full bg-gray-900 border border-gray-800 hover:border-gray-600 text-gray-400 hover:text-white text-sm font-medium py-3 rounded-2xl transition">
          ← Back to Steps
        </button>

      </div>
    </main>
  )
}