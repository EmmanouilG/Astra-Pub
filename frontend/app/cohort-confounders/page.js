'use client'
import { useState, useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { getResearch, saveStepData, saveStepReview, markStepComplete, clearStale } from '../lib/researchStore'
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

export default function CohortConfoundersPage() {
  const [data, setData] = useState({ identified: '', measurement: '', controlMethod: '', residual: '' })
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
    if (r.staleSteps?.cohortConfounders) setStaleWarning(r.staleSteps.cohortConfounders)
    if (r.data?.cohortConfounders) {
      const d = r.data.cohortConfounders
      setData({ identified: d.identified || '', measurement: d.measurement || '', controlMethod: d.controlMethod || '', residual: d.residual || '' })
      if (d.complete) setComplete(true)
      if (r.reviews?.[6]) setReview(r.reviews[6])
      return
    }
    draftConfounders(r)
  }, [])

  const draftConfounders = async (r) => {
    setLoading(true)
    setError(null)
    try {
      const summary = sessionStorage.getItem('final_summary')
      const s = summary ? JSON.parse(summary) : {}
      const pico = r?.data?.pico || {}
      const exposure = r?.data?.cohortExposure || {}
      const outcomes = r?.data?.cohortOutcomes || {}
      const prompt = `You are an epidemiologist and biostatistician following STROBE 2007.
Draft a confounder identification and control plan for a cohort study based on the following:

Research Title: ${s.title || 'Unknown'}
Exposure: ${pico.I || 'Unknown'}
Outcome: ${pico.O || 'Unknown'}
Population: ${pico.P || 'Unknown'}
Exposure Definition: ${exposure.definition || 'Unknown'}
Outcome Definition: ${outcomes.definition || 'Unknown'}

Generate a confounding plan and respond in this EXACT format:
IDENTIFIED: [List all major confounders with justification for each — a confounder must be associated with both the exposure AND the outcome and not be on the causal pathway; for each state: name, how it relates to exposure, how it relates to outcome]
MEASUREMENT: [How each confounder is measured — data source, instrument, timing of measurement; note any confounders that cannot be measured and will remain as residual confounding]
CONTROL_METHOD: [Statistical method used to control for confounders — multivariable regression (specify model type), propensity score matching/weighting, stratification, restriction; justify the chosen method for this study]
RESIDUAL: [Acknowledgement of residual confounding — which confounders cannot be controlled, likely direction of residual confounding bias, and how this will be discussed as a limitation]

STROBE Item 12: describe all statistical methods including those used to control for confounding.`
      const res  = await fetch(`${API_BASE}/review/step`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt }) })
      const json = await res.json()
      parseDraft(json.feedback)
    } catch {
      setError('Could not auto-draft confounding plan. Please fill in the fields manually.')
    }
    setLoading(false)
  }

  const parseDraft = (text) => {
    if (!text) return
    const r = parseLabeledSections(text, ['IDENTIFIED', 'MEASUREMENT', 'CONTROL_METHOD', 'RESIDUAL'])
    const parsed = {
      identified:    r.IDENTIFIED,
      measurement:   r.MEASUREMENT,
      controlMethod: r.CONTROL_METHOD,
      residual:      r.RESIDUAL,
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
    saveStepData(id, 'cohortConfounders', { ...data, ...extra })
    clearStale(id, 'cohortConfounders')
  }

  const dismissStaleWarning = () => {
    const id = sessionStorage.getItem('active_research_id')
    if (id) clearStale(id, 'cohortConfounders')
    setStaleWarning(null)
  }

  const requestReview = async () => {
    setVerifying(true)
    try {
      const summary = sessionStorage.getItem('final_summary')
      const s = summary ? JSON.parse(summary) : {}
      const prompt = `You are a strict epidemiologist following STROBE 2007.
Verify this confounder identification and control plan for a cohort study.

Research Title: ${s.title || 'Unknown'}

IDENTIFIED CONFOUNDERS:
${data.identified}

CONFOUNDER MEASUREMENT:
${data.measurement}

STATISTICAL CONTROL METHOD:
${data.controlMethod}

RESIDUAL CONFOUNDING:
${data.residual}

Verify against STROBE 2007 Items 12 and 19 criteria:
1. Are identified confounders genuinely confounders — associated with both exposure AND outcome and not on the causal pathway?
2. Are any mediators incorrectly included as confounders (over-adjustment)?
3. Is the measurement of each confounder adequate — are important confounders unmeasured?
4. Is the statistical control method appropriate for the number of confounders and sample size?
5. Is residual confounding acknowledged with a discussion of likely direction of bias?

State exactly what needs to be changed and why for any issues found.

End with exactly one of:
VERDICT: APPROVED
VERDICT: NEEDS WORK`
      const res  = await fetch(`${API_BASE}/review/step`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt }) })
      const json = await res.json()
      const result = { stepNumber: 6, stepLabel: 'Confounders', verdict: json.verdict, feedback: json.feedback, timestamp: Date.now() }
      setReview(result)
      const id = sessionStorage.getItem('active_research_id')
      if (id) { saveStepReview(id, 6, result); persist() }
    } catch {
      setReview({ verdict: 'ERROR', feedback: 'Could not connect to API.', timestamp: Date.now() })
    }
    setVerifying(false)
  }

  const completeStep = () => {
    setComplete(true)
    persist({ complete: true })
    const id = sessionStorage.getItem('active_research_id')
    if (id) markStepComplete(id, 6)
  }

  const hasContent = data.identified.trim() && data.controlMethod.trim()

  const verdictConfig = {
    APPROVED: {
      border: 'border-green-700', bg: 'bg-green-950/40', badge: 'bg-green-800 text-green-200',
      icon: '✓', title: 'Review Passed',
      message: 'Claude found no issues. Your confounding plan meets STROBE 2007 standards.',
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
          <p className="text-blue-400 text-xs font-medium uppercase tracking-widest mb-1">Step 6 of {totalSteps}</p>
          <h1 className="text-2xl font-bold mb-1">Confounders — Identification &amp; Control Methods</h1>
          <p className="text-gray-400 text-sm">
            STROBE 2007 Items 12 and 19 require all confounders to be identified with
            justification, measured adequately, and controlled statistically. Residual
            confounding must be acknowledged. Claude has drafted a plan from your
            exposure and outcome definitions. Edit any field, optionally request review and complete when ready.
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
            <button onClick={() => { const id = sessionStorage.getItem('active_research_id'); draftConfounders(getResearch(id)) }}
              className="text-yellow-400 hover:text-white text-xs ml-4 transition">Retry draft</button>
          </div>
        )}

        <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6">
          {loading ? (
            <div className="flex items-center gap-3 py-4">
              <div className="w-5 h-5 border-2 border-blue-400 border-t-transparent rounded-full animate-spin" />
              <p className="text-blue-400 text-sm">Claude is drafting your confounding plan...</p>
            </div>
          ) : (
            <div className="space-y-4">
              <EditableField label="Identified Confounders" value={data.identified}
                onChange={v => { setData(p => ({ ...p, identified: v })); setReview(null) }}
                hint="List each confounder. For each: name it, state how it relates to the exposure, and how it relates to the outcome. Exclude mediators (variables on the causal pathway)." rows={6} />
              <EditableField label="Confounder Measurement" value={data.measurement}
                onChange={v => { setData(p => ({ ...p, measurement: v })); setReview(null) }}
                hint="How is each confounder measured? Data source, instrument, timing. Flag any important confounders that are unmeasured." rows={4} />
              <EditableField label="Statistical Control Method" value={data.controlMethod}
                onChange={v => { setData(p => ({ ...p, controlMethod: v })); setReview(null) }}
                hint="Multivariable regression (state model type — Cox, logistic, Poisson), propensity score matching/weighting, stratification, or restriction. Justify the choice." rows={4} />
              <div className="border-t border-gray-700 pt-4">
                <EditableField label="Residual Confounding" value={data.residual}
                  onChange={v => { setData(p => ({ ...p, residual: v })); setReview(null) }}
                  hint="Which confounders cannot be controlled? What is the likely direction of residual bias? How will this be acknowledged in the limitations section?" rows={3} />
              </div>

              {review && (() => {
                const cfg = verdictConfig[review.verdict] || verdictConfig['ERROR']
                return (
                  <div className={`rounded-xl border p-4 space-y-3 ${cfg.border} ${cfg.bg}`}>
                    <div className="flex items-center justify-between">
                      <span className={`text-xs font-bold px-3 py-1 rounded-full ${cfg.badge}`}>{cfg.icon} {cfg.title}</span>
                      <span className="text-xs text-gray-500">Step 6 — Claude Review</span>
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
                <p className="text-yellow-400 text-xs">⚠ Fill in at least Identified Confounders and Control Method to continue.</p>
              )}

              {complete && (
                <div className="bg-green-950 border border-green-700 rounded-xl px-4 py-3 flex items-center justify-between">
                  <p className="text-green-400 text-sm font-medium">✓ Step 6 Complete — Confounders identified and controlled</p>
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
