'use client'
import { useState, useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { getResearch, saveStepData, saveStepReview, markStepComplete, markDependentsStale, clearStale } from '../lib/researchStore'
import { getStepsForType } from '../lib/stepRegistry'
import { parseLabeledSections } from '../lib/parseLabeledSections'
import { STEP_LABELS } from '../lib/stepDependencies'
import { API_BASE } from '../lib/apiBase'

function EditableField({ label, value, onChange, hint, rows = 3 }) {
  return (
    <div className="space-y-1">
      <p className="text-xs text-gray-500 font-medium">{label}</p>
      <textarea
        value={value || ''}
        onChange={e => onChange(e.target.value)}
        rows={rows}
        className="w-full bg-gray-800 border border-gray-700 rounded-xl px-3 py-2 text-sm text-white placeholder-gray-600 focus:outline-none focus:border-blue-500 resize-none"
      />
      {hint && <p className="text-gray-600 text-xs">{hint}</p>}
    </div>
  )
}

export default function CohortDesignPage() {
  const [data, setData] = useState({ designType: '', setting: '', dataSources: '', studyPeriod: '' })
  const [loading, setLoading]     = useState(false)
  const [error, setError]         = useState(null)
  const [review, setReview]       = useState(null)
  const [verifying, setVerifying] = useState(false)
  const [complete, setComplete]   = useState(false)
  const [totalSteps, setTotalSteps] = useState(12)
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
    const steps = getStepsForType(r.researchTypeKey)
    if (steps.length) setTotalSteps(steps.length)
    if (r.staleSteps?.cohortDesign) setStaleWarning(r.staleSteps.cohortDesign)
    if (r.data?.cohortDesign) {
      const d = r.data.cohortDesign
      setData({ designType: d.designType || '', setting: d.setting || '', dataSources: d.dataSources || '', studyPeriod: d.studyPeriod || '' })
      if (d.complete) setComplete(true)
      if (r.reviews?.[2]) setReview(r.reviews[2])
      return
    }
    draftDesign(r)
  }, [])

  const draftDesign = async (r) => {
    setLoading(true)
    setError(null)
    try {
      const summary = sessionStorage.getItem('final_summary')
      const s = summary ? JSON.parse(summary) : {}
      const pico = r?.data?.pico || {}
      const prompt = `You are an epidemiologist and observational study methodology expert following STROBE 2007.
Draft a study design and setting description for a cohort study based on the following:

Research Title: ${s.title || 'Unknown'}
Research Question: ${pico.question || 'Unknown'}
Population: ${pico.P || 'Unknown'}
Exposure: ${pico.I || 'Unknown'}
Outcome: ${pico.O || 'Unknown'}

Generate a study design description and respond in this EXACT format:
DESIGN_TYPE: [State whether this is a prospective or retrospective cohort study and justify the choice — prospective follows participants forward from exposure; retrospective uses existing records]
SETTING: [Describe the setting in detail — country, healthcare system, type of facility (primary care, hospital, registry), geographic coverage, urban/rural]
DATA_SOURCES: [List all data sources — electronic health records, disease registries, biobanks, administrative databases, prospective data collection forms; describe the reliability of each source]
STUDY_PERIOD: [Dates of data collection or follow-up — recruitment start and end, follow-up duration, total study period; justify why this period is sufficient to observe the outcome]

STROBE Items 4, 5 & 8: study design, setting, dates, and data sources must be clearly described.`
      const res  = await fetch(`${API_BASE}/review/step`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt }) })
      const json = await res.json()
      parseDraft(json.feedback)
    } catch {
      setError('Could not auto-draft study design. Please fill in the fields manually.')
    }
    setLoading(false)
  }

  const parseDraft = (text) => {
    if (!text) return
    const r = parseLabeledSections(text, ['DESIGN_TYPE', 'SETTING', 'DATA_SOURCES', 'STUDY_PERIOD'])
    const parsed = {
      designType:  r.DESIGN_TYPE,
      setting:     r.SETTING,
      dataSources: r.DATA_SOURCES,
      studyPeriod: r.STUDY_PERIOD,
    }
    setData(parsed)
    // Persist the draft immediately — without this, a reload/crash between
    // drafting and clicking Review/Complete silently loses the AI's work,
    // since persist() otherwise only fires from those two actions.
    persist(parsed)
  }

  const persist = (extra = {}) => {
    const id = sessionStorage.getItem('active_research_id')
    if (!id) return
    saveStepData(id, 'cohortDesign', { ...data, ...extra })
    markDependentsStale(id, 'cohortDesign')
    clearStale(id, 'cohortDesign')
  }

  const dismissStaleWarning = () => {
    const id = sessionStorage.getItem('active_research_id')
    if (id) clearStale(id, 'cohortDesign')
    setStaleWarning(null)
  }

  const requestReview = async () => {
    setVerifying(true)
    try {
      const summary = sessionStorage.getItem('final_summary')
      const s = summary ? JSON.parse(summary) : {}
      const prompt = `You are a strict epidemiologist following STROBE 2007.
Verify this study design and setting description for a cohort study.

Research Title: ${s.title || 'Unknown'}

DESIGN TYPE:
${data.designType}

SETTING:
${data.setting}

DATA SOURCES:
${data.dataSources}

STUDY PERIOD:
${data.studyPeriod}

SCOPE — assess the STUDY DESIGN, SETTING, high-level DATA SOURCES and STUDY PERIOD, plus the design-stage selection-bias features inherent to the design choice (STROBE items 4, 5 and 8). The following are each collected and reviewed in their OWN later step, so do NOT require their full specification here and do NOT withhold approval for their absence (note in at most one line that they are set in their step, if relevant): the exposure operational definition, measurement and habitual-use thresholds (exposure step); the outcome definitions, composite specification and ascertainment (outcomes step); the confounder list and over-adjustment check (confounders step); data-source validity/completeness figures and diagnostic code lists (data-sources step); and the statistical analysis plan — missing-data handling, competing-risk method, estimand (intention-to-treat vs per-protocol) and the power/precision calculation (statistical-methods step). DO assess whether the design choice itself is coherent and correctly characterised (for example prospective vs retrospective labelling, prevalent-user vs new-user, the comparator, and time zero) and whether the biases inherent to that choice are correctly identified and matched to an appropriate method. A design description that appropriately defers the detailed specifications above to a later step is NOT a deficiency here.

Verify against STROBE 2007 Items 4, 5 & 8 criteria:
1. Is the cohort design (prospective vs retrospective) clearly stated and justified?
2. Is the setting described in enough detail for replication — country, facility type, population served?
3. Are data sources described with sufficient detail about reliability and completeness?
4. Is the study period long enough to observe the outcome of interest?
5. Are there any design features that would introduce major selection bias at the design stage?

State exactly what needs to be changed and why for any issues found.

End with exactly one of:
VERDICT: APPROVED
VERDICT: NEEDS WORK`
      const res  = await fetch(`${API_BASE}/review/step`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt }) })
      const json = await res.json()
      const result = { stepNumber: 2, stepLabel: 'Study Design & Setting', verdict: json.verdict, feedback: json.feedback, timestamp: Date.now() }
      setReview(result)
      const id = sessionStorage.getItem('active_research_id')
      if (id) { saveStepReview(id, 2, result); persist() }
    } catch {
      setReview({ verdict: 'ERROR', feedback: 'Could not connect to API.', timestamp: Date.now() })
    }
    setVerifying(false)
  }

  const completeStep = () => {
    setComplete(true)
    persist({ complete: true })
    const id = sessionStorage.getItem('active_research_id')
    if (id) markStepComplete(id, 2)
  }

  const hasContent = data.designType.trim() && data.setting.trim()

  const verdictConfig = {
    APPROVED: {
      border: 'border-green-700', bg: 'bg-green-950/40', badge: 'bg-green-800 text-green-200',
      icon: '✓', title: 'Review Passed',
      message: 'Claude found no issues. Your study design meets STROBE 2007 standards.',
    },
    'NEEDS WORK': {
      border: 'border-yellow-700', bg: 'bg-yellow-950/40', badge: 'bg-yellow-800 text-yellow-200',
      icon: '⚠', title: 'Issues Identified — Review Feedback',
      message: 'Claude identified issues to address. Edit the fields and re-run review — or complete the step if you are satisfied.',
    },
    ERROR: {
      border: 'border-red-800', bg: 'bg-red-950/40', badge: 'bg-red-800 text-red-200',
      icon: '✕', title: 'Review Error',
      message: 'Could not connect to the review service. You can still complete the step manually.',
    },
  }

  return (
    <main className="min-h-screen bg-gray-950 text-white px-4 py-10">
      <div className="max-w-2xl mx-auto space-y-6">

        <div>
          <p className="text-blue-400 text-xs font-medium uppercase tracking-widest mb-1">Step 2 of {totalSteps}</p>
          <h1 className="text-2xl font-bold mb-1">Study Design &amp; Setting</h1>
          <p className="text-gray-400 text-sm">
            STROBE 2007 Items 4, 5 &amp; 8 require the study design, setting, dates, and data sources to be
            clearly stated. Claude has drafted a description from your research question.
            Edit any field, optionally request review and complete when ready.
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

        {error && (
          <div className="bg-yellow-950 border border-yellow-700 rounded-xl px-4 py-3 flex items-center justify-between">
            <p className="text-yellow-300 text-xs">{error}</p>
            <button onClick={() => { const id = sessionStorage.getItem('active_research_id'); draftDesign(getResearch(id)) }}
              className="text-yellow-400 hover:text-white text-xs ml-4 transition">Retry draft</button>
          </div>
        )}

        <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6">
          {loading ? (
            <div className="flex items-center gap-3 py-4">
              <div className="w-5 h-5 border-2 border-blue-400 border-t-transparent rounded-full animate-spin" />
              <p className="text-blue-400 text-sm">Claude is drafting your study design...</p>
            </div>
          ) : (
            <div className="space-y-4">
              <EditableField label="Design Type (Prospective or Retrospective)" value={data.designType}
                onChange={v => { setData(p => ({ ...p, designType: v })); setReview(null) }}
                hint="State prospective or retrospective and justify — prospective follows participants forward; retrospective uses existing records." rows={3} />
              <EditableField label="Setting" value={data.setting}
                onChange={v => { setData(p => ({ ...p, setting: v })); setReview(null) }}
                hint="Country, healthcare system, facility type (primary care, hospital, registry), geographic coverage, urban/rural distribution." rows={3} />
              <EditableField label="Data Sources" value={data.dataSources}
                onChange={v => { setData(p => ({ ...p, dataSources: v })); setReview(null) }}
                hint="List all data sources — EHR systems, disease registries, biobanks, administrative databases. Describe the reliability and completeness of each." rows={4} />
              <div className="border-t border-gray-700 pt-4">
                <EditableField label="Study Period" value={data.studyPeriod}
                  onChange={v => { setData(p => ({ ...p, studyPeriod: v })); setReview(null) }}
                  hint="Recruitment dates, follow-up duration, total study period. Justify why this period is sufficient to observe the outcome." rows={3} />
              </div>

              {review && (() => {
                const cfg = verdictConfig[review.verdict] || verdictConfig['ERROR']
                return (
                  <div className={`rounded-xl border p-4 space-y-3 ${cfg.border} ${cfg.bg}`}>
                    <div className="flex items-center justify-between">
                      <span className={`text-xs font-bold px-3 py-1 rounded-full ${cfg.badge}`}>{cfg.icon} {cfg.title}</span>
                      <span className="text-xs text-gray-500">Step 2 — Claude Review</span>
                    </div>
                    <p className={`text-xs leading-relaxed ${
                      review.verdict === 'APPROVED' ? 'text-green-300' :
                      review.verdict === 'NEEDS WORK' ? 'text-yellow-300' : 'text-red-300'
                    }`}>{cfg.message}</p>
                    {review.feedback && (
                      <div className="bg-gray-900 rounded-xl p-4 max-h-64 overflow-y-auto">
                        <pre className="text-gray-300 text-xs leading-relaxed whitespace-pre-wrap font-sans">{review.feedback}</pre>
                      </div>
                    )}
                  </div>
                )
              })()}

              {!complete && hasContent && (
                <div className="flex gap-3 pt-1">
                  <button onClick={requestReview} disabled={verifying}
                    className="flex-1 bg-purple-700 hover:bg-purple-600 disabled:opacity-50 text-white text-sm font-medium py-2.5 rounded-xl transition">
                    {verifying ? 'Reviewing...' : review ? '↺ Re-run Review' : '🔍 Review'}
                  </button>
                  <button onClick={completeStep}
                    className="flex-1 bg-green-600 hover:bg-green-500 text-white text-sm font-medium py-2.5 rounded-xl transition">
                    ✓ Verify &amp; Complete Step
                  </button>
                </div>
              )}

              {!complete && !hasContent && (
                <p className="text-yellow-400 text-xs">⚠ Fill in at least Design Type and Setting to continue.</p>
              )}

              {complete && (
                <div className="bg-green-950 border border-green-700 rounded-xl px-4 py-3 flex items-center justify-between">
                  <p className="text-green-400 text-sm font-medium">✓ Step 2 Complete — Study design defined</p>
                  <button onClick={() => setComplete(false)} className="text-gray-500 hover:text-white text-xs transition">Edit</button>
                </div>
              )}
            </div>
          )}
        </div>

        <button onClick={() => router.push('/playbook')}
          className="w-full bg-gray-900 border border-gray-800 hover:border-gray-600 text-gray-400 hover:text-white text-sm font-medium py-3 rounded-2xl transition">
          ← Back to Steps
        </button>

      </div>
    </main>
  )
}