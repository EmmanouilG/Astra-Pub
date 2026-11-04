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

export default function RctSamplesizePage() {
  const [data, setData] = useState({ effectSize: '', alpha: '', power: '', sampleSize: '', attrition: '', software: '' })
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
    if (r.staleSteps?.rctSamplesize) setStaleWarning(r.staleSteps.rctSamplesize)
    if (r.data?.rctSamplesize) {
      const d = r.data.rctSamplesize
      setData({ effectSize: d.effectSize || '', alpha: d.alpha || '', power: d.power || '', sampleSize: d.sampleSize || '', attrition: d.attrition || '', software: d.software || '' })
      if (d.complete) setComplete(true)
      if (r.reviews?.[6]) setReview(r.reviews[6])
      return
    }
    draftSampleSize(r)
  }, [])

  const draftSampleSize = async (r) => {
    setLoading(true)
    setError(null)
    try {
      const summary = sessionStorage.getItem('final_summary')
      const s = summary ? JSON.parse(summary) : {}
      const pico = r?.data?.pico || {}
      const outcomes = r?.data?.rctOutcomes || {}
      const rctCompleted = r?.researchTypeKey === 'RCT_COMPLETED'
      const prompt = `You are a clinical trial statistician and methodology expert following ${rctCompleted ? 'CONSORT 2025' : 'SPIRIT 2025'}.
Draft a sample size and power calculation for an RCT based on the following:

Research Title: ${s.title || 'Unknown'}
Primary Outcome: ${outcomes.primary || pico.O || 'Unknown'}
Intervention: ${pico.I || 'Unknown'}
Population: ${pico.P || 'Unknown'}

Generate a power calculation and respond in this EXACT format:
EFFECT_SIZE: [The minimum clinically important difference (MCID) being powered to detect — state the assumed effect size with justification from the literature]
ALPHA: [Significance level — typically 0.05 for two-tailed; state if one-tailed and justify]
POWER: [Statistical power — typically 80% or 90%; state the chosen value and justify]
SAMPLE_SIZE: [Calculated sample size per group and total — show the calculation logic]
ATTRITION: [Expected dropout rate and adjusted total sample size after inflation for attrition]
SOFTWARE: [Statistical software or formula used for the calculation — e.g. G*Power 3.1, R pwr package, PASS]

Be specific. The effect size must be clinically justified, not just statistically convenient.${rctCompleted ? '\n\nIMPORTANT: This is a COMPLETED trial reported under CONSORT 2025. Report in the PAST TENSE how the sample size was originally determined (the a priori assumptions, power and alpha) and reconcile with the achieved numbers; do not write a future plan. Reference ONLY CONSORT 2025 — never mention SPIRIT or any protocol-reporting standard. Where a detail is not available, write "not reported" rather than inventing one.' : ''}`
      const res  = await fetch(`${API_BASE}/review/step`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: prompt + buildPriorStepsBlock(r, 'rctSamplesize') }) })
      const json = await res.json()
      parseDraft(json.feedback)
    } catch {
      setError('Could not auto-draft sample size calculation. Please fill in the fields manually.')
    }
    setLoading(false)
  }

  const parseDraft = (text) => {
    if (!text) return
    const r = parseLabeledSections(text, ['EFFECT_SIZE', 'ALPHA', 'POWER', 'SAMPLE_SIZE', 'ATTRITION', 'SOFTWARE'])
    const parsed = { effectSize: r.EFFECT_SIZE, alpha: r.ALPHA, power: r.POWER, sampleSize: r.SAMPLE_SIZE, attrition: r.ATTRITION, software: r.SOFTWARE }
    setData(parsed)
    if (!r.EFFECT_SIZE && !r.SAMPLE_SIZE) {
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
    saveStepData(id, 'rctSamplesize', { ...data, ...extra })
    markDependentsStale(id, 'rctSamplesize')
    clearStale(id, 'rctSamplesize')
  }

  const dismissStaleWarning = () => {
    const id = sessionStorage.getItem('active_research_id')
    if (id) clearStale(id, 'rctSamplesize')
    setStaleWarning(null)
  }

  const requestReview = async () => {
    setVerifying(true)
    try {
      const summary = sessionStorage.getItem('final_summary')
      const s = summary ? JSON.parse(summary) : {}
      const prompt = `You are a strict clinical trial statistician following ${isRctCompleted ? 'CONSORT 2025' : 'SPIRIT 2025'}.
Verify this sample size and power calculation for ${isRctCompleted ? 'a completed RCT' : 'an RCT'}.

Research Title: ${s.title || 'Unknown'}

EFFECT SIZE:
${data.effectSize}

ALPHA LEVEL:
${data.alpha}

STATISTICAL POWER:
${data.power}

SAMPLE SIZE:
${data.sampleSize}

ATTRITION ADJUSTMENT:
${data.attrition}

SOFTWARE / FORMULA:
${data.software}

Verify against ${isRctCompleted ? 'CONSORT 2025 Item 16' : 'SPIRIT 2025 Item 19'} criteria:
1. Is the assumed effect size clinically justified (not just statistically convenient)?
2. Are the alpha level and power standard and appropriate (alpha ≤ 0.05, power ≥ 80%)?
3. Is the sample size calculation shown clearly with all inputs?
4. Is the attrition rate reasonable for this population and intervention?
5. Is the software or formula cited and reproducible?

State exactly what needs to be changed and why for any issues found.

End with exactly one of:
VERDICT: APPROVED
VERDICT: NEEDS WORK`
      const res  = await fetch(`${API_BASE}/review/step`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt }) })
      const json = await res.json()
      const result = { stepNumber: 6, stepLabel: 'Sample Size & Power Calculation', verdict: json.verdict, feedback: json.feedback, timestamp: Date.now() }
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

  const hasContent = data.effectSize.trim() && data.sampleSize.trim()

  const verdictConfig = {
    APPROVED: {
      border: 'border-green-700', bg: 'bg-green-950/40', badge: 'bg-green-800 text-green-200',
      icon: '✓', title: 'Review Passed',
      message: `Claude found no issues. Your power calculation meets ${isRctCompleted ? 'CONSORT 2025' : 'SPIRIT 2025'} standards.`,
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
          <h1 className="text-2xl font-bold mb-1">Sample Size &amp; Power Calculation</h1>
          <p className="text-gray-400 text-sm">
            {isRctCompleted ? 'CONSORT 2025 Item 16' : 'SPIRIT 2025 Item 19'} requires a pre-specified power calculation with a clinically
            justified effect size. Claude has drafted a calculation from your primary outcome.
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
            <button onClick={() => { const id = sessionStorage.getItem('active_research_id'); draftSampleSize(getResearch(id)) }}
              className="text-yellow-400 hover:text-white text-xs ml-4 transition">Retry draft</button>
          </div>
        )}

        <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6">
          {loading ? (
            <div className="flex items-center gap-3 py-4">
              <div className="w-5 h-5 border-2 border-blue-400 border-t-transparent rounded-full animate-spin" />
              <p className="text-blue-400 text-sm">Claude is drafting your power calculation...</p>
            </div>
          ) : (
            <div className="space-y-4">
              <EditableField label="Effect Size (Minimum Clinically Important Difference)" value={data.effectSize}
                onChange={v => { setData(p => ({ ...p, effectSize: v })); setReview(null) }}
                hint="State the MCID being powered to detect and cite the literature or pilot data that justifies it." rows={3} />
              <div className="grid grid-cols-2 gap-3">
                <EditableField label="Alpha Level (significance)" value={data.alpha}
                  onChange={v => { setData(p => ({ ...p, alpha: v })); setReview(null) }}
                  hint="Typically 0.05 two-tailed." rows={2} />
                <EditableField label="Statistical Power" value={data.power}
                  onChange={v => { setData(p => ({ ...p, power: v })); setReview(null) }}
                  hint="Typically 80% or 90%." rows={2} />
              </div>
              <EditableField label="Sample Size Calculation" value={data.sampleSize}
                onChange={v => { setData(p => ({ ...p, sampleSize: v })); setReview(null) }}
                hint="Show the result: N per group and total N. Briefly show the calculation logic." rows={3} />
              <EditableField label="Attrition Adjustment" value={data.attrition}
                onChange={v => { setData(p => ({ ...p, attrition: v })); setReview(null) }}
                hint="Expected dropout %. State the inflated total sample size after accounting for attrition." rows={2} />
              <div className="border-t border-gray-700 pt-4">
                <EditableField label="Software / Formula Used" value={data.software}
                  onChange={v => { setData(p => ({ ...p, software: v })); setReview(null) }}
                  hint="e.g. G*Power 3.1, R pwr package, PASS 2023 — must be reproducible." rows={2} />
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
                <p className="text-yellow-400 text-xs">⚠ Fill in at least Effect Size and Sample Size Calculation to continue.</p>
              )}

              {complete && (
                <div className="bg-green-950 border border-green-700 rounded-xl px-4 py-3 flex items-center justify-between">
                  <p className="text-green-400 text-sm font-medium">✓ Step 6 Complete — Power calculation defined</p>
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