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

export default function CohortExposurePage() {
  const [data, setData] = useState({ definition: '', measurement: '', categories: '', misclassification: '' })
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
    if (r.staleSteps?.cohortExposure) setStaleWarning(r.staleSteps.cohortExposure)
    if (r.data?.cohortExposure) {
      const d = r.data.cohortExposure
      setData({ definition: d.definition || '', measurement: d.measurement || '', categories: d.categories || '', misclassification: d.misclassification || '' })
      if (d.complete) setComplete(true)
      if (r.reviews?.[4]) setReview(r.reviews[4])
      return
    }
    draftExposure(r)
  }, [])

  const draftExposure = async (r) => {
    setLoading(true)
    setError(null)
    try {
      const summary = sessionStorage.getItem('final_summary')
      const s = summary ? JSON.parse(summary) : {}
      const pico = r?.data?.pico || {}
      const design = r?.data?.cohortDesign || {}
      const prompt = `You are an epidemiologist following STROBE 2007.
Draft an exposure definition and measurement plan for a cohort study based on the following:

Research Title: ${s.title || 'Unknown'}
Exposure (PECO E): ${pico.I || 'Unknown'}
Population: ${pico.P || 'Unknown'}
Data Sources: ${design.dataSources || 'Unknown'}
Design Type: ${design.designType || 'Unknown'}

Generate an exposure description and respond in this EXACT format:
DEFINITION: [Precise operational definition of the exposure — what exactly constitutes being exposed vs unexposed; how the exposure is defined in terms of the available data sources]
MEASUREMENT: [How the exposure is measured — self-report questionnaire, clinical records, biomarker, prescription database, occupational records; describe the instrument, its validity, and the data collection process]
CATEGORIES: [How the exposure is categorised — binary (exposed/unexposed), ordinal (low/medium/high dose), continuous; define the cut-points and their justification if categorical]
MISCLASSIFICATION: [Assessment of potential exposure misclassification — direction (differential or non-differential), likely magnitude, and how it will be addressed in the analysis or sensitivity analysis]

STROBE Items 7 & 8: clearly define all variables and describe measurement methods for the exposure.`
      const res  = await fetch(`${API_BASE}/review/step`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt }) })
      const json = await res.json()
      parseDraft(json.feedback)
    } catch {
      setError('Could not auto-draft exposure definition. Please fill in the fields manually.')
    }
    setLoading(false)
  }

  const parseDraft = (text) => {
    if (!text) return
    const r = parseLabeledSections(text, ['DEFINITION', 'MEASUREMENT', 'CATEGORIES', 'MISCLASSIFICATION'])
    const parsed = {
      definition:        r.DEFINITION,
      measurement:       r.MEASUREMENT,
      categories:        r.CATEGORIES,
      misclassification: r.MISCLASSIFICATION,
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
    saveStepData(id, 'cohortExposure', { ...data, ...extra })
    markDependentsStale(id, 'cohortExposure')
    clearStale(id, 'cohortExposure')
  }

  const dismissStaleWarning = () => {
    const id = sessionStorage.getItem('active_research_id')
    if (id) clearStale(id, 'cohortExposure')
    setStaleWarning(null)
  }

  const requestReview = async () => {
    setVerifying(true)
    try {
      const summary = sessionStorage.getItem('final_summary')
      const s = summary ? JSON.parse(summary) : {}
      const prompt = `You are a strict epidemiologist following STROBE 2007.
Verify this exposure definition and measurement plan for a cohort study.

Research Title: ${s.title || 'Unknown'}

EXPOSURE DEFINITION:
${data.definition}

MEASUREMENT METHOD:
${data.measurement}

EXPOSURE CATEGORIES:
${data.categories}

MISCLASSIFICATION ASSESSMENT:
${data.misclassification}

Verify against STROBE 2007 Items 7 & 8 criteria:
1. Is the exposure operationally defined with enough precision to apply consistently across all participants?
2. Is the measurement method described with validity and reliability information?
3. Are exposure categories clearly defined with justified cut-points?
4. Is the potential for misclassification assessed — is the direction differential or non-differential?
5. Is there a plan to address misclassification in sensitivity analyses?

State exactly what needs to be changed and why for any issues found.

End with exactly one of:
VERDICT: APPROVED
VERDICT: NEEDS WORK`
      const res  = await fetch(`${API_BASE}/review/step`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt }) })
      const json = await res.json()
      const result = { stepNumber: 4, stepLabel: 'Exposure Definition & Measurement', verdict: json.verdict, feedback: json.feedback, timestamp: Date.now() }
      setReview(result)
      const id = sessionStorage.getItem('active_research_id')
      if (id) { saveStepReview(id, 4, result); persist() }
    } catch {
      setReview({ verdict: 'ERROR', feedback: 'Could not connect to API.', timestamp: Date.now() })
    }
    setVerifying(false)
  }

  const completeStep = () => {
    setComplete(true)
    persist({ complete: true })
    const id = sessionStorage.getItem('active_research_id')
    if (id) markStepComplete(id, 4)
  }

  const hasContent = data.definition.trim() && data.measurement.trim()

  const verdictConfig = {
    APPROVED: {
      border: 'border-green-700', bg: 'bg-green-950/40', badge: 'bg-green-800 text-green-200',
      icon: '✓', title: 'Review Passed',
      message: 'Claude found no issues. Your exposure definition meets STROBE 2007 standards.',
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
          <p className="text-blue-400 text-xs font-medium uppercase tracking-widest mb-1">Step 4 of {totalSteps}</p>
          <h1 className="text-2xl font-bold mb-1">Exposure Definition &amp; Measurement</h1>
          <p className="text-gray-400 text-sm">
            STROBE 2007 Items 7 &amp; 8 require a precise operational definition of the exposure
            and a full description of how it is measured. Claude has drafted a plan from
            your PECO framework and data sources. Edit any field, optionally request review
            and complete when ready.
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
            <button onClick={() => { const id = sessionStorage.getItem('active_research_id'); draftExposure(getResearch(id)) }}
              className="text-yellow-400 hover:text-white text-xs ml-4 transition">Retry draft</button>
          </div>
        )}

        <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6">
          {loading ? (
            <div className="flex items-center gap-3 py-4">
              <div className="w-5 h-5 border-2 border-blue-400 border-t-transparent rounded-full animate-spin" />
              <p className="text-blue-400 text-sm">Claude is drafting your exposure definition...</p>
            </div>
          ) : (
            <div className="space-y-4">
              <EditableField label="Exposure Definition" value={data.definition}
                onChange={v => { setData(p => ({ ...p, definition: v })); setReview(null) }}
                hint="What exactly constitutes being exposed vs unexposed? Define it precisely enough to apply consistently to every participant." rows={4} />
              <EditableField label="Measurement Method" value={data.measurement}
                onChange={v => { setData(p => ({ ...p, measurement: v })); setReview(null) }}
                hint="How is the exposure measured? Self-report, clinical records, biomarker, prescription database. Describe validity, reliability, and data collection process." rows={4} />
              <EditableField label="Exposure Categories" value={data.categories}
                onChange={v => { setData(p => ({ ...p, categories: v })); setReview(null) }}
                hint="Binary (exposed/unexposed), ordinal (low/medium/high), or continuous? Define cut-points and justify them." rows={3} />
              <div className="border-t border-gray-700 pt-4">
                <EditableField label="Misclassification Assessment" value={data.misclassification}
                  onChange={v => { setData(p => ({ ...p, misclassification: v })); setReview(null) }}
                  hint="Is misclassification likely differential or non-differential? What is the expected direction of bias? How will it be addressed in sensitivity analyses?" rows={3} />
              </div>

              {review && (() => {
                const cfg = verdictConfig[review.verdict] || verdictConfig['ERROR']
                return (
                  <div className={`rounded-xl border p-4 space-y-3 ${cfg.border} ${cfg.bg}`}>
                    <div className="flex items-center justify-between">
                      <span className={`text-xs font-bold px-3 py-1 rounded-full ${cfg.badge}`}>{cfg.icon} {cfg.title}</span>
                      <span className="text-xs text-gray-500">Step 4 — Claude Review</span>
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
                <p className="text-yellow-400 text-xs">⚠ Fill in at least Exposure Definition and Measurement Method to continue.</p>
              )}

              {complete && (
                <div className="bg-green-950 border border-green-700 rounded-xl px-4 py-3 flex items-center justify-between">
                  <p className="text-green-400 text-sm font-medium">✓ Step 4 Complete — Exposure defined and measured</p>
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
