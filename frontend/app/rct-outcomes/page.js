'use client'
import { useState, useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { getResearch, saveStepData, saveStepReview, markStepComplete, markDependentsStale, clearStale } from '../lib/researchStore'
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

export default function RctOutcomesPage() {
  const [data, setData] = useState({ primary: '', secondary: '', tools: '', timepoints: '' })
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
    if (r.staleSteps?.rctOutcomes) setStaleWarning(r.staleSteps.rctOutcomes)
    if (r.data?.rctOutcomes) {
      const d = r.data.rctOutcomes
      setData({ primary: d.primary || '', secondary: d.secondary || '', tools: d.tools || '', timepoints: d.timepoints || '' })
      if (d.complete) setComplete(true)
      if (r.reviews?.[5]) setReview(r.reviews[5])
      return
    }
    draftOutcomes(r)
  }, [])

  const draftOutcomes = async (r) => {
    setLoading(true)
    setError(null)
    try {
      const summary = sessionStorage.getItem('final_summary')
      const s = summary ? JSON.parse(summary) : {}
      const pico = r?.data?.pico || {}
      const rctCompleted = r?.researchTypeKey === 'RCT_COMPLETED'
      const prompt = `You are a clinical trial methodology expert following ${rctCompleted ? 'CONSORT 2025' : 'SPIRIT 2025'}.
Draft outcome definitions for an RCT based on the following:

Research Title: ${s.title || 'Unknown'}
Outcome (PICO O): ${pico.O || 'Unknown'}
Intervention (PICO I): ${pico.I || 'Unknown'}
Population (PICO P): ${pico.P || 'Unknown'}

Generate outcome definitions and respond in this EXACT format:
PRIMARY: [One primary outcome — the single most important measure that the trial is powered to detect. Include the specific metric and how it is measured.]
SECONDARY: [List secondary outcomes, one per line starting with a dash — include the metric and measurement method for each]
TOOLS: [Validated measurement instruments for each outcome — name the tool, its validation status, and who administers it]
TIMEPOINTS: [When each outcome is assessed — baseline, during intervention, end of treatment, follow-up. State the exact schedule.]

Be specific. Each outcome must be pre-specified and measurable without ambiguity.${rctCompleted ? '\n\nIMPORTANT: This is a COMPLETED trial reported under CONSORT 2025. Write in the PAST TENSE (what was actually measured), not as a future plan. Reference ONLY CONSORT 2025 — never mention SPIRIT or any protocol-reporting standard. Where a detail is not available, write "not reported" rather than describing a plan.' : ''}`
      const res  = await fetch(`${API_BASE}/review/step`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: prompt + buildPriorStepsBlock(r, 'rctOutcomes') }) })
      const json = await res.json()
      parseDraft(json.feedback)
    } catch {
      setError('Could not auto-draft outcomes. Please fill in the fields manually.')
    }
    setLoading(false)
  }

  const parseDraft = (text) => {
    if (!text) return
    const r = parseLabeledSections(text, ['PRIMARY', 'SECONDARY', 'TOOLS', 'TIMEPOINTS'])
    const parsed = { primary: r.PRIMARY, secondary: r.SECONDARY, tools: r.TOOLS, timepoints: r.TIMEPOINTS }
    setData(parsed)
    if (!r.PRIMARY && !r.SECONDARY) {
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
    saveStepData(id, 'rctOutcomes', { ...data, ...extra })
    markDependentsStale(id, 'rctOutcomes')
    clearStale(id, 'rctOutcomes')
  }

  const dismissStaleWarning = () => {
    const id = sessionStorage.getItem('active_research_id')
    if (id) clearStale(id, 'rctOutcomes')
    setStaleWarning(null)
  }

  const requestReview = async () => {
    setVerifying(true)
    try {
      const summary = sessionStorage.getItem('final_summary')
      const s = summary ? JSON.parse(summary) : {}
      const prompt = `You are a strict clinical trial methodology expert following ${isRctCompleted ? 'CONSORT 2025' : 'SPIRIT 2025'}.
Verify these outcome definitions for ${isRctCompleted ? 'a completed RCT' : 'an RCT'}.

Research Title: ${s.title || 'Unknown'}

PRIMARY OUTCOME:
${data.primary}

SECONDARY OUTCOMES:
${data.secondary}

MEASUREMENT TOOLS:
${data.tools}

ASSESSMENT TIMEPOINTS:
${data.timepoints}

Verify against ${isRctCompleted ? 'CONSORT 2025 Item 14' : 'SPIRIT 2025 Item 16'}:
1. Is there exactly one pre-specified primary outcome? Is it clinically meaningful and measurable?
2. Are secondary outcomes clearly listed and distinct from the primary?
3. Are measurement tools validated and appropriate for the outcomes?
4. Are assessment timepoints clearly defined for each outcome?
5. Is there any risk of outcome switching or selective reporting based on how outcomes are specified?

State exactly what needs to be changed and why for any issues found.

End with exactly one of:
VERDICT: APPROVED
VERDICT: NEEDS WORK`
      const res  = await fetch(`${API_BASE}/review/step`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt }) })
      const json = await res.json()
      const result = { stepNumber: 5, stepLabel: 'Outcomes', verdict: json.verdict, feedback: json.feedback, timestamp: Date.now() }
      setReview(result)
      const id = sessionStorage.getItem('active_research_id')
      if (id) { saveStepReview(id, 5, result); persist() }
    } catch {
      setReview({ verdict: 'ERROR', feedback: 'Could not connect to API.', timestamp: Date.now() })
    }
    setVerifying(false)
  }

  const completeStep = () => {
    setComplete(true)
    persist({ complete: true })
    const id = sessionStorage.getItem('active_research_id')
    if (id) markStepComplete(id, 5)
  }

  const hasContent = data.primary.trim() && data.secondary.trim()

  const verdictConfig = {
    APPROVED: {
      border: 'border-green-700', bg: 'bg-green-950/40', badge: 'bg-green-800 text-green-200',
      icon: '✓', title: 'Review Passed',
      message: `Claude found no issues. Your outcomes meet ${isRctCompleted ? 'CONSORT 2025' : 'SPIRIT 2025'} standards.`,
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
          <p className="text-blue-400 text-xs font-medium uppercase tracking-widest mb-1">Step 5 of {totalSteps}</p>
          <h1 className="text-2xl font-bold mb-1">Outcomes — Primary &amp; Secondary with Measurement Tools</h1>
          <p className="text-gray-400 text-sm">
            {isRctCompleted ? 'CONSORT 2025 Item 14' : 'SPIRIT 2025 Item 16'} requires all outcomes to be pre-specified with validated
            measurement tools and assessment timepoints. Claude has drafted outcomes from your PICO O.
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
            <button onClick={() => { const id = sessionStorage.getItem('active_research_id'); draftOutcomes(getResearch(id)) }}
              className="text-yellow-400 hover:text-white text-xs ml-4 transition">Retry draft</button>
          </div>
        )}

        <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6">
          {loading ? (
            <div className="flex items-center gap-3 py-4">
              <div className="w-5 h-5 border-2 border-blue-400 border-t-transparent rounded-full animate-spin" />
              <p className="text-blue-400 text-sm">Claude is drafting your outcomes...</p>
            </div>
          ) : (
            <div className="space-y-4">
              <EditableField label="Primary Outcome" value={data.primary}
                onChange={v => { setData(p => ({ ...p, primary: v })); setReview(null) }}
                hint="One outcome only. State the specific metric (e.g. mean change in systolic BP at 12 weeks) and how it is measured." rows={3} />
              <EditableField label="Secondary Outcomes" value={data.secondary}
                onChange={v => { setData(p => ({ ...p, secondary: v })); setReview(null) }}
                hint="List each secondary outcome on a new line. Include the metric and measurement method for each." rows={5} />
              <EditableField label="Measurement Tools & Instruments" value={data.tools}
                onChange={v => { setData(p => ({ ...p, tools: v })); setReview(null) }}
                hint="Name each validated instrument used. State its validation status, reliability, and who administers it." rows={4} />
              <div className="border-t border-gray-700 pt-4">
                <EditableField label="Assessment Timepoints" value={data.timepoints}
                  onChange={v => { setData(p => ({ ...p, timepoints: v })); setReview(null) }}
                  hint="When is each outcome assessed? Baseline, week 4, week 8, end of treatment, 6-month follow-up, etc." rows={3} />
              </div>

              {review && (() => {
                const cfg = verdictConfig[review.verdict] || verdictConfig['ERROR']
                return (
                  <div className={`rounded-xl border p-4 space-y-3 ${cfg.border} ${cfg.bg}`}>
                    <div className="flex items-center justify-between">
                      <span className={`text-xs font-bold px-3 py-1 rounded-full ${cfg.badge}`}>{cfg.icon} {cfg.title}</span>
                      <span className="text-xs text-gray-500">Step 5 — Claude Review</span>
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
                <p className="text-yellow-400 text-xs">⚠ Fill in at least Primary Outcome and Secondary Outcomes to continue.</p>
              )}

              {complete && (
                <div className="bg-green-950 border border-green-700 rounded-xl px-4 py-3 flex items-center justify-between">
                  <p className="text-green-400 text-sm font-medium">✓ Step 5 Complete — Outcomes defined and pre-specified</p>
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