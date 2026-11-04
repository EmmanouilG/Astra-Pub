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

export default function RctRandomisationPage() {
  const [data, setData] = useState({ sequenceGeneration: '', allocationRatio: '', stratification: '', concealment: '' })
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
    if (r.staleSteps?.rctRandomisation) setStaleWarning(r.staleSteps.rctRandomisation)
    if (r.data?.rctRandomisation) {
      const d = r.data.rctRandomisation
      setData({ sequenceGeneration: d.sequenceGeneration || '', allocationRatio: d.allocationRatio || '', stratification: d.stratification || '', concealment: d.concealment || '' })
      if (d.complete) setComplete(true)
      if (r.reviews?.[7]) setReview(r.reviews[7])
      return
    }
    draftRandomisation(r)
  }, [])

  const draftRandomisation = async (r) => {
    setLoading(true)
    setError(null)
    try {
      const summary = sessionStorage.getItem('final_summary')
      const s = summary ? JSON.parse(summary) : {}
      const pico = r?.data?.pico || {}
      const eligibility = r?.data?.rctEligibility || {}
      const rctCompleted = r?.researchTypeKey === 'RCT_COMPLETED'
      const prompt = `You are a clinical trial methodology expert following ${rctCompleted ? 'CONSORT 2025' : 'SPIRIT 2025'}.
Draft a randomisation plan for an RCT based on the following:

Research Title: ${s.title || 'Unknown'}
Intervention: ${pico.I || 'Unknown'}
Comparison: ${pico.C || 'Unknown'}
Population: ${pico.P || 'Unknown'}
Setting: ${eligibility.setting || 'Unknown'}

Generate a randomisation plan and respond in this EXACT format:
SEQUENCE_GENERATION: [Method of random sequence generation — e.g. computer-generated random numbers, random number table; include the specific algorithm or software used]
ALLOCATION_RATIO: [Ratio of participants assigned to each arm — e.g. 1:1, 2:1; and any blocking details such as block size]
STRATIFICATION: [Stratification factors if used — e.g. age, site, disease severity; or state 'No stratification' with justification]
CONCEALMENT: [Allocation concealment mechanism — e.g. central telephone randomisation, IVRS, sequentially numbered opaque sealed envelopes (SNOSE); describe how concealment is maintained until the moment of assignment]

${rctCompleted ? 'CONSORT 2025 Items 17-19' : 'SPIRIT 2025 Items 21 and 22'}: sequence generation (with allocation ratio and any blocking) and the allocation-concealment mechanism must each be described separately and in sufficient detail for replication.${rctCompleted ? '\n\nIMPORTANT: This is a COMPLETED trial reported under CONSORT 2025. Write in the PAST TENSE (what was actually done), not as a future plan. Reference ONLY CONSORT 2025 — never mention SPIRIT or any protocol-reporting standard. Where a detail is not available, write "not reported" rather than describing a plan.' : ''}`
      const res  = await fetch(`${API_BASE}/review/step`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: prompt + buildPriorStepsBlock(r, 'rctRandomisation') }) })
      const json = await res.json()
      parseDraft(json.feedback)
    } catch {
      setError('Could not auto-draft randomisation plan. Please fill in the fields manually.')
    }
    setLoading(false)
  }

  const parseDraft = (text) => {
    if (!text) return
    const r = parseLabeledSections(text, ['SEQUENCE_GENERATION', 'ALLOCATION_RATIO', 'STRATIFICATION', 'CONCEALMENT'])
    const parsed = { sequenceGeneration: r.SEQUENCE_GENERATION, allocationRatio: r.ALLOCATION_RATIO, stratification: r.STRATIFICATION, concealment: r.CONCEALMENT }
    setData(parsed)
    if (!r.SEQUENCE_GENERATION && !r.CONCEALMENT) {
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
    saveStepData(id, 'rctRandomisation', { ...data, ...extra })
    clearStale(id, 'rctRandomisation')
  }

  const dismissStaleWarning = () => {
    const id = sessionStorage.getItem('active_research_id')
    if (id) clearStale(id, 'rctRandomisation')
    setStaleWarning(null)
  }

  const requestReview = async () => {
    setVerifying(true)
    try {
      const summary = sessionStorage.getItem('final_summary')
      const s = summary ? JSON.parse(summary) : {}
      const prompt = `You are a strict clinical trial methodology expert following ${isRctCompleted ? 'CONSORT 2025' : 'SPIRIT 2025'}.
Verify this randomisation plan for ${isRctCompleted ? 'a completed RCT' : 'an RCT'}.

Research Title: ${s.title || 'Unknown'}

SEQUENCE GENERATION:
${data.sequenceGeneration}

ALLOCATION RATIO:
${data.allocationRatio}

STRATIFICATION:
${data.stratification}

ALLOCATION CONCEALMENT:
${data.concealment}

Verify against ${isRctCompleted ? 'CONSORT 2025 Items 17-19' : 'SPIRIT 2025 Items 21 and 22'}:
1. Is the sequence generation method truly random and unpredictable?
2. Is the allocation ratio clearly stated with any blocking details?
3. If stratification is used, are the factors clinically justified and not excessive?
4. Is the concealment mechanism robust — does it prevent foreknowledge of assignment?
5. Are sequence generation and concealment clearly separated (they are distinct processes)?

State exactly what needs to be changed and why for any issues found.

End with exactly one of:
VERDICT: APPROVED
VERDICT: NEEDS WORK`
      const res  = await fetch(`${API_BASE}/review/step`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt }) })
      const json = await res.json()
      const result = { stepNumber: 7, stepLabel: 'Randomisation & Allocation Concealment', verdict: json.verdict, feedback: json.feedback, timestamp: Date.now() }
      setReview(result)
      const id = sessionStorage.getItem('active_research_id')
      if (id) { saveStepReview(id, 7, result); persist() }
    } catch {
      setReview({ verdict: 'ERROR', feedback: 'Could not connect to API.', timestamp: Date.now() })
    }
    setVerifying(false)
  }

  const completeStep = () => {
    setComplete(true)
    persist({ complete: true })
    const id = sessionStorage.getItem('active_research_id')
    if (id) { markStepComplete(id, 7); markStepComplete(id, 8) }
  }

  const hasContent = data.sequenceGeneration.trim() && data.concealment.trim()

  const verdictConfig = {
    APPROVED: {
      border: 'border-green-700', bg: 'bg-green-950/40', badge: 'bg-green-800 text-green-200',
      icon: '✓', title: 'Review Passed',
      message: `Claude found no issues. Your randomisation plan meets ${isRctCompleted ? 'CONSORT 2025' : 'SPIRIT 2025'} standards.`,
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
          <p className="text-blue-400 text-xs font-medium uppercase tracking-widest mb-1">Steps 7 &amp; 8 of {totalSteps}</p>
          <h1 className="text-2xl font-bold mb-1">Randomisation — Sequence Generation &amp; Allocation Concealment</h1>
          <p className="text-gray-400 text-sm">
            {isRctCompleted ? 'CONSORT 2025 Items 17-19' : 'SPIRIT 2025 Items 21 and 22'} cover sequence generation, allocation ratio,
            and concealment as three distinct requirements. Completing this page marks
            both steps 7 and 8. Claude has drafted a plan from your trial details.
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
            <button onClick={() => { const id = sessionStorage.getItem('active_research_id'); draftRandomisation(getResearch(id)) }}
              className="text-yellow-400 hover:text-white text-xs ml-4 transition">Retry draft</button>
          </div>
        )}

        <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6">
          {loading ? (
            <div className="flex items-center gap-3 py-4">
              <div className="w-5 h-5 border-2 border-blue-400 border-t-transparent rounded-full animate-spin" />
              <p className="text-blue-400 text-sm">Claude is drafting your randomisation plan...</p>
            </div>
          ) : (
            <div className="space-y-4">
              <EditableField label="Sequence Generation Method" value={data.sequenceGeneration}
                onChange={v => { setData(p => ({ ...p, sequenceGeneration: v })); setReview(null) }}
                hint="How the random sequence is generated — software name, algorithm, or method. Must be truly unpredictable." rows={3} />
              <EditableField label="Allocation Ratio & Block Size" value={data.allocationRatio}
                onChange={v => { setData(p => ({ ...p, allocationRatio: v })); setReview(null) }}
                hint="e.g. 1:1 allocation with permuted blocks of size 4 and 6. State if block sizes are variable (recommended to prevent guessing)." rows={3} />
              <EditableField label="Stratification Factors" value={data.stratification}
                onChange={v => { setData(p => ({ ...p, stratification: v })); setReview(null) }}
                hint="List stratification factors (e.g. site, age group, disease severity) or state 'No stratification — single-centre trial with homogeneous population'." rows={3} />
              <div className="border-t border-gray-700 pt-4">
                <EditableField label="Allocation Concealment Mechanism" value={data.concealment}
                  onChange={v => { setData(p => ({ ...p, concealment: v })); setReview(null) }}
                  hint="How assignment is hidden until the moment of allocation — central randomisation service, IVRS, SNOSE. Describe who holds the sequence and when it is revealed." rows={4} />
              </div>

              {review && (() => {
                const cfg = verdictConfig[review.verdict] || verdictConfig['ERROR']
                return (
                  <div className={`rounded-xl border p-4 space-y-3 ${cfg.border} ${cfg.bg}`}>
                    <div className="flex items-center justify-between">
                      <span className={`text-xs font-bold px-3 py-1 rounded-full ${cfg.badge}`}>{cfg.icon} {cfg.title}</span>
                      <span className="text-xs text-gray-500">Steps 7 & 8 — Claude Review</span>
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
                    ✓ Verify &amp; Complete Steps 7 &amp; 8
                  </button>
                </div>
              )}

              {!complete && !hasContent && (
                <p className="text-yellow-400 text-xs">⚠ Fill in at least Sequence Generation and Allocation Concealment to continue.</p>
              )}

              {complete && (
                <div className="bg-green-950 border border-green-700 rounded-xl px-4 py-3 flex items-center justify-between">
                  <p className="text-green-400 text-sm font-medium">✓ Steps 7 &amp; 8 Complete — Randomisation plan defined</p>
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