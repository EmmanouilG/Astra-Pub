'use client'
import { useState, useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { getResearch, saveStepData, saveStepReview, markStepComplete, clearStale } from '../lib/researchStore'
import { getStepsForType } from '../lib/stepRegistry'
import { buildPriorStepsBlock } from '../lib/priorSteps'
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

export default function RctAnalysisPage() {
  const [data, setData] = useState({ primaryMethod: '', itt: '', perProtocol: '', missingData: '', subgroups: '' })
  const [loading, setLoading]     = useState(false)
  const [error, setError]         = useState(null)
  const [review, setReview]       = useState(null)
  const [verifying, setVerifying] = useState(false)
  const [complete, setComplete]   = useState(false)
  const [totalSteps, setTotalSteps] = useState(13)
  const [staleWarning, setStaleWarning] = useState(null)
  const [isRctCompleted, setIsRctCompleted] = useState(false)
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
    setIsRctCompleted(r.researchTypeKey === 'RCT_COMPLETED')
    if (r.staleSteps?.rctAnalysis) setStaleWarning(r.staleSteps.rctAnalysis)
    if (r.data?.rctAnalysis) {
      const d = r.data.rctAnalysis
      setData({ primaryMethod: d.primaryMethod || '', itt: d.itt || '', perProtocol: d.perProtocol || '', missingData: d.missingData || '', subgroups: d.subgroups || '' })
      if (d.complete) setComplete(true)
      if (r.reviews?.[10]) setReview(r.reviews[10])
      return
    }
    draftAnalysis(r)
  }, [])

  const draftAnalysis = async (r) => {
    setLoading(true)
    setError(null)
    try {
      const summary = sessionStorage.getItem('final_summary')
      const s = summary ? JSON.parse(summary) : {}
      const pico = r?.data?.pico || {}
      const outcomes = r?.data?.rctOutcomes || {}
      const samplesize = r?.data?.rctSamplesize || {}
      const rctCompleted = r?.researchTypeKey === 'RCT_COMPLETED'
      const prompt = `You are a clinical trial statistician following ${rctCompleted ? 'CONSORT 2025' : 'SPIRIT 2025'}.
Draft a statistical analysis plan for an RCT based on the following:

Research Title: ${s.title || 'Unknown'}
Primary Outcome: ${outcomes.primary || pico.O || 'Unknown'}
Secondary Outcomes: ${outcomes.secondary || 'Unknown'}
Assessment Timepoints: ${outcomes.timepoints || 'Unknown'}
Sample Size: ${samplesize.sampleSize || 'Unknown'}
Intervention: ${pico.I || 'Unknown'}
Comparison: ${pico.C || 'Unknown'}

Generate a statistical analysis plan and respond in this EXACT format:
PRIMARY_METHOD: [Primary statistical method for the primary outcome — e.g. two-sample t-test, mixed-effects model for repeated measures (MMRM), logistic regression; state the test, the outcome metric, and the comparison being made]
ITT: [Intention-to-treat analysis description — who is included, how randomised participants who drop out are handled, whether modified ITT is used and why]
PER_PROTOCOL: [Per-protocol analysis description — definition of protocol adherence, who is excluded and why, role as sensitivity analysis]
MISSING_DATA: [Missing data handling strategy — assumed mechanism (MCAR/MAR/MNAR), method used (multiple imputation, MMRM, last observation carried forward — LOCF discouraged), sensitivity analysis for missing data assumptions]
SUBGROUPS: [Pre-specified subgroup analyses — list each subgroup with the interaction test planned; or state 'No subgroup analyses pre-specified' if none]

All analyses must be pre-specified. Post-hoc analyses must be clearly labelled as exploratory.${rctCompleted ? '\n\nIMPORTANT: This is a COMPLETED trial reported under CONSORT 2025. Write in the PAST TENSE (the analyses that were actually pre-specified and performed), not as a future plan. Reference ONLY CONSORT 2025 — never mention SPIRIT or any protocol-reporting standard. Where a detail is not available, write "not reported" rather than describing a plan.' : ''}`
      const res  = await fetch(`${API_BASE}/review/step`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: prompt + buildPriorStepsBlock(r, 'rctAnalysis') }) })
      const json = await res.json()
      parseDraft(json.feedback)
    } catch {
      setError('Could not auto-draft analysis plan. Please fill in the fields manually.')
    }
    setLoading(false)
  }

  const parseDraft = (text) => {
    if (!text) return
    const r = parseLabeledSections(text, ['PRIMARY_METHOD', 'ITT', 'PER_PROTOCOL', 'MISSING_DATA', 'SUBGROUPS'])
    const parsed = { primaryMethod: r.PRIMARY_METHOD, itt: r.ITT, perProtocol: r.PER_PROTOCOL, missingData: r.MISSING_DATA, subgroups: r.SUBGROUPS }
    setData(parsed)
    if (!r.PRIMARY_METHOD && !r.ITT) {
      setError('Claude drafted a response but it could not be parsed into fields. Please fill in the fields manually, or retry.')
    } else {
      // Persist the draft immediately — without this, a reload/crash between
      // drafting and clicking Review/Complete silently loses the AI's work,
      // since persist() otherwise only fires from those two actions.
      persist(parsed)
    }
  }

  const persist = (extra = {}) => {
    const id = sessionStorage.getItem('active_research_id')
    if (!id) return
    saveStepData(id, 'rctAnalysis', { ...data, ...extra })
    clearStale(id, 'rctAnalysis')
  }

  const dismissStaleWarning = () => {
    const id = sessionStorage.getItem('active_research_id')
    if (id) clearStale(id, 'rctAnalysis')
    setStaleWarning(null)
  }

  const requestReview = async () => {
    setVerifying(true)
    try {
      const summary = sessionStorage.getItem('final_summary')
      const s = summary ? JSON.parse(summary) : {}
      const prompt = `You are a strict clinical trial statistician following ${isRctCompleted ? 'CONSORT 2025' : 'SPIRIT 2025'}.
Verify this statistical analysis plan for ${isRctCompleted ? 'a completed RCT' : 'an RCT'}.

Research Title: ${s.title || 'Unknown'}

PRIMARY STATISTICAL METHOD:
${data.primaryMethod}

INTENTION-TO-TREAT ANALYSIS:
${data.itt}

PER-PROTOCOL ANALYSIS:
${data.perProtocol}

MISSING DATA HANDLING:
${data.missingData}

SUBGROUP ANALYSES:
${data.subgroups}

Verify against ${isRctCompleted ? 'CONSORT 2025 Item 21' : 'SPIRIT 2025 Item 27'} criteria:
1. Is the primary statistical method appropriate for the outcome type and study design?
2. Is ITT clearly defined — are all randomised participants included in the primary analysis?
3. Is the per-protocol analysis described as a sensitivity analysis (not the primary analysis)?
4. Is the missing data strategy appropriate — is LOCF used (discouraged) and if so is it justified?
5. Are subgroup analyses genuinely pre-specified with interaction tests planned (not just comparisons within subgroups)?

State exactly what needs to be changed and why for any issues found.

End with exactly one of:
VERDICT: APPROVED
VERDICT: NEEDS WORK`
      const res  = await fetch(`${API_BASE}/review/step`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt }) })
      const json = await res.json()
      const result = { stepNumber: 10, stepLabel: 'Statistical Analysis Plan', verdict: json.verdict, feedback: json.feedback, timestamp: Date.now() }
      setReview(result)
      const id = sessionStorage.getItem('active_research_id')
      if (id) { saveStepReview(id, 10, result); persist() }
    } catch {
      setReview({ verdict: 'ERROR', feedback: 'Could not connect to API.', timestamp: Date.now() })
    }
    setVerifying(false)
  }

  const completeStep = () => {
    setComplete(true)
    persist({ complete: true })
    const id = sessionStorage.getItem('active_research_id')
    if (id) markStepComplete(id, 10)
  }

  const hasContent = data.primaryMethod.trim() && data.itt.trim()

  const verdictConfig = {
    APPROVED: {
      border: 'border-green-700', bg: 'bg-green-950/40', badge: 'bg-green-800 text-green-200',
      icon: '✓', title: 'Review Passed',
      message: `Claude found no issues. Your analysis plan meets ${isRctCompleted ? 'CONSORT 2025' : 'SPIRIT 2025'} standards.`,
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
          <p className="text-blue-400 text-xs font-medium uppercase tracking-widest mb-1">Step 10 of {totalSteps}</p>
          <h1 className="text-2xl font-bold mb-1">Statistical Analysis Plan (ITT &amp; Per-Protocol)</h1>
          <p className="text-gray-400 text-sm">
            {isRctCompleted ? 'CONSORT 2025 Item 21' : 'SPIRIT 2025 Item 27'} requires all statistical methods to be pre-specified,
            including the primary analysis, ITT and per-protocol populations, missing
            data handling, and any subgroup analyses. Claude has drafted a plan from
            your outcomes and sample size. Edit any field, optionally request review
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
            <button onClick={() => { const id = sessionStorage.getItem('active_research_id'); draftAnalysis(getResearch(id)) }}
              className="text-yellow-400 hover:text-white text-xs ml-4 transition">Retry draft</button>
          </div>
        )}

        <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6">
          {loading ? (
            <div className="flex items-center gap-3 py-4">
              <div className="w-5 h-5 border-2 border-blue-400 border-t-transparent rounded-full animate-spin" />
              <p className="text-blue-400 text-sm">Claude is drafting your analysis plan...</p>
            </div>
          ) : (
            <div className="space-y-4">
              <EditableField label="Primary Statistical Method" value={data.primaryMethod}
                onChange={v => { setData(p => ({ ...p, primaryMethod: v })); setReview(null) }}
                hint="State the test or model, the outcome metric, and the comparison. e.g. MMRM with baseline as covariate, comparing change from baseline at 12 weeks between arms." rows={3} />
              <EditableField label="Intention-to-Treat (ITT) Analysis" value={data.itt}
                onChange={v => { setData(p => ({ ...p, itt: v })); setReview(null) }}
                hint="Who is in the ITT population? How are dropouts handled? Is a modified ITT used — if so, define the exclusion criteria precisely." rows={4} />
              <EditableField label="Per-Protocol Analysis" value={data.perProtocol}
                onChange={v => { setData(p => ({ ...p, perProtocol: v })); setReview(null) }}
                hint="Define protocol adherence. Who is excluded from the per-protocol set and why. Confirm this is a sensitivity analysis, not the primary analysis." rows={3} />
              <EditableField label="Missing Data Handling" value={data.missingData}
                onChange={v => { setData(p => ({ ...p, missingData: v })); setReview(null) }}
                hint="Assumed missing data mechanism (MCAR/MAR/MNAR). Method: multiple imputation, MMRM. Sensitivity analysis for missing data assumptions." rows={3} />
              <div className="border-t border-gray-700 pt-4">
                <EditableField label="Pre-specified Subgroup Analyses" value={data.subgroups}
                  onChange={v => { setData(p => ({ ...p, subgroups: v })); setReview(null) }}
                  hint="List each pre-specified subgroup with the interaction test planned. If none, state: 'No subgroup analyses pre-specified — any subgroup analyses will be labelled exploratory'." rows={3} />
              </div>

              {review && (() => {
                const cfg = verdictConfig[review.verdict] || verdictConfig['ERROR']
                return (
                  <div className={`rounded-xl border p-4 space-y-3 ${cfg.border} ${cfg.bg}`}>
                    <div className="flex items-center justify-between">
                      <span className={`text-xs font-bold px-3 py-1 rounded-full ${cfg.badge}`}>{cfg.icon} {cfg.title}</span>
                      <span className="text-xs text-gray-500">Step 10 — Claude Review</span>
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
                <p className="text-yellow-400 text-xs">⚠ Fill in at least Primary Method and ITT Analysis to continue.</p>
              )}

              {complete && (
                <div className="bg-green-950 border border-green-700 rounded-xl px-4 py-3 flex items-center justify-between">
                  <p className="text-green-400 text-sm font-medium">✓ Step 10 Complete — Analysis plan pre-specified</p>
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