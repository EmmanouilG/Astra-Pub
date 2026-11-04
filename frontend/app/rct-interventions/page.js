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

export default function RctInterventionsPage() {
  const [data, setData] = useState({ experimental: '', control: '', procedures: '', fidelity: '' })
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
    if (r.staleSteps?.rctInterventions) setStaleWarning(r.staleSteps.rctInterventions)
    if (r.data?.rctInterventions) {
      const d = r.data.rctInterventions
      setData({ experimental: d.experimental || '', control: d.control || '', procedures: d.procedures || '', fidelity: d.fidelity || '' })
      if (d.complete) setComplete(true)
      if (r.reviews?.[4]) setReview(r.reviews[4])
      return
    }
    draftInterventions(r)
  }, [])

  const draftInterventions = async (r) => {
    setLoading(true)
    setError(null)
    try {
      const summary = sessionStorage.getItem('final_summary')
      const s = summary ? JSON.parse(summary) : {}
      const pico = r?.data?.pico || {}
      const rctCompleted = r?.researchTypeKey === 'RCT_COMPLETED'
      const prompt = `You are a clinical trial methodology expert following ${rctCompleted ? 'CONSORT 2025' : 'SPIRIT 2025'}.
Draft a detailed intervention description for an RCT based on the following:

Research Title: ${s.title || 'Unknown'}
Intervention (PICO I): ${pico.I || 'Unknown'}
Comparison (PICO C): ${pico.C || 'Unknown'}
Population (PICO P): ${pico.P || 'Unknown'}

Generate intervention descriptions and respond in this EXACT format:
EXPERIMENTAL: [Detailed description of the experimental intervention — dose, frequency, duration, delivery method, who delivers it]
CONTROL: [Detailed description of the control/comparator arm — placebo, usual care, active comparator, sham]
PROCEDURES: [Step-by-step procedures for delivering each arm — timeline, visits, measurements at each timepoint]
FIDELITY: [How intervention fidelity will be monitored and ensured — training, checklists, supervision, recording]

Be specific enough that another researcher could replicate each arm without contacting the authors (${rctCompleted ? 'CONSORT 2025 Item 13' : 'SPIRIT 2025 Item 15'}).${rctCompleted ? '\n\nIMPORTANT: This is a COMPLETED trial reported under CONSORT 2025. Write in the PAST TENSE (what was actually delivered), not as a future plan. Reference ONLY CONSORT 2025 — never mention SPIRIT or any protocol-reporting standard. Where a detail is not available, write "not reported" rather than describing a plan.' : ''}`
      const res  = await fetch(`${API_BASE}/review/step`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: prompt + buildPriorStepsBlock(r, 'rctInterventions') }) })
      const json = await res.json()
      parseDraft(json.feedback)
    } catch {
      setError('Could not auto-draft intervention descriptions. Please fill in the fields manually.')
    }
    setLoading(false)
  }

  const parseDraft = (text) => {
    if (!text) return
    const r = parseLabeledSections(text, ['EXPERIMENTAL', 'CONTROL', 'PROCEDURES', 'FIDELITY'])
    const parsed = { experimental: r.EXPERIMENTAL, control: r.CONTROL, procedures: r.PROCEDURES, fidelity: r.FIDELITY }
    setData(parsed)
    if (!r.EXPERIMENTAL && !r.CONTROL) {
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
    saveStepData(id, 'rctInterventions', { ...data, ...extra })
    markDependentsStale(id, 'rctInterventions')
    clearStale(id, 'rctInterventions')
  }

  const dismissStaleWarning = () => {
    const id = sessionStorage.getItem('active_research_id')
    if (id) clearStale(id, 'rctInterventions')
    setStaleWarning(null)
  }

  const requestReview = async () => {
    setVerifying(true)
    try {
      const summary = sessionStorage.getItem('final_summary')
      const s = summary ? JSON.parse(summary) : {}
      const prompt = `You are a strict clinical trial methodology expert following ${isRctCompleted ? 'CONSORT 2025' : 'SPIRIT 2025'}.
Verify these intervention descriptions for ${isRctCompleted ? 'a completed RCT' : 'an RCT'}.

Research Title: ${s.title || 'Unknown'}

EXPERIMENTAL ARM:
${data.experimental}

CONTROL ARM:
${data.control}

PROCEDURES:
${data.procedures}

FIDELITY MONITORING:
${data.fidelity}

SCOPE — assess the INTERVENTION and its delivery ONLY (${isRctCompleted ? 'CONSORT 2025 Item 13' : 'SPIRIT 2025 Item 15'}: each arm's content, dose/schedule/route, who delivers, and fidelity). The following are each collected in their OWN pipeline step, so do NOT require them here and do NOT withhold approval for their absence (note in at most one line that they are set in their step, if relevant): participant eligibility, cognitive cut-offs, washout and the surgical-population definition (${isRctCompleted ? 'Item 12' : 'Item 10'} — eligibility step); the primary/secondary outcome instruments, assessment schedule and assessor training (${isRctCompleted ? 'Item 14' : 'Item 12'} — outcomes step); sample size, control-arm incidence and effect size (${isRctCompleted ? 'Item 16a' : 'Item 14'} — sample-size step); randomisation sequence generation, allocation ratio and concealment (${isRctCompleted ? 'Items 17-19' : 'Items 16a-16b'} — randomisation step); who is blinded and the blinding mechanism beyond matching the product (${isRctCompleted ? 'Item 20' : 'Item 17'} — blinding step); and the statistical analysis plan, ITT/per-protocol and follow-up handling (${isRctCompleted ? 'Item 21' : 'Item 20'} — analysis step). A detail the description appropriately defers to one of those steps is NOT a deficiency here.

Verify against ${isRctCompleted ? 'CONSORT 2025 Item 13' : 'SPIRIT 2025 Item 15'} (the interventions, at arm level):
1. Is the experimental intervention described with sufficient detail for replication (agent, dose, frequency, duration, route, who delivers)?
2. Is the control arm clearly described — matching placebo/comparator, same schedule, appropriate?
3. Are the INTERVENTION-DELIVERY procedures described (how and when each dose is given, by whom, recorded how)? Do NOT require the screening, outcome-assessment, randomisation or follow-up procedures here — those belong to their own steps.
4. Is the fidelity monitoring plan adequate to ensure the intervention is delivered as intended (training, adherence recording, product accountability, blinding integrity)?
5. Could another researcher replicate EACH ARM'S INTERVENTION AND ITS DELIVERY from this description alone? Judge the intervention, not the whole trial — outcome measurement, eligibility, sample size and analysis are verified in their own steps.

State exactly what needs to be changed and why for any issues found, but only for items within the scope above.

End with exactly one of:
VERDICT: APPROVED
VERDICT: NEEDS WORK`
      const res  = await fetch(`${API_BASE}/review/step`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt }) })
      const json = await res.json()
      const result = { stepNumber: 4, stepLabel: 'Interventions', verdict: json.verdict, feedback: json.feedback, timestamp: Date.now() }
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

  const hasContent = data.experimental.trim() && data.control.trim()

  const verdictConfig = {
    APPROVED: {
      border: 'border-green-700', bg: 'bg-green-950/40', badge: 'bg-green-800 text-green-200',
      icon: '✓', title: 'Review Passed',
      message: `Claude found no issues. Your intervention descriptions meet ${isRctCompleted ? 'CONSORT 2025' : 'SPIRIT 2025'} standards.`,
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
          <h1 className="text-2xl font-bold mb-1">Interventions — Detailed Description of Each Arm</h1>
          <p className="text-gray-400 text-sm">
            {isRctCompleted ? 'CONSORT 2025 Item 13' : 'SPIRIT 2025 Item 15'} requires each intervention to be described with sufficient
            detail for replication. Claude has drafted descriptions from your PICO.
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
            <button onClick={() => { const id = sessionStorage.getItem('active_research_id'); draftInterventions(getResearch(id)) }}
              className="text-yellow-400 hover:text-white text-xs ml-4 transition">Retry draft</button>
          </div>
        )}

        <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6">
          {loading ? (
            <div className="flex items-center gap-3 py-4">
              <div className="w-5 h-5 border-2 border-blue-400 border-t-transparent rounded-full animate-spin" />
              <p className="text-blue-400 text-sm">Claude is drafting your intervention descriptions...</p>
            </div>
          ) : (
            <div className="space-y-4">
              <EditableField label="Experimental Arm" value={data.experimental}
                onChange={v => { setData(p => ({ ...p, experimental: v })); setReview(null) }}
                hint="Describe the intervention in full: what it is, dose, frequency, duration, who delivers it, in what setting." rows={5} />
              <EditableField label="Control / Comparator Arm" value={data.control}
                onChange={v => { setData(p => ({ ...p, control: v })); setReview(null) }}
                hint="Describe the control arm in equal detail — placebo, usual care, active comparator, or sham procedure." rows={5} />
              <EditableField label="Procedures & Timeline" value={data.procedures}
                onChange={v => { setData(p => ({ ...p, procedures: v })); setReview(null) }}
                hint="Step-by-step delivery for each arm: visits, measurements, and what happens at each timepoint." rows={5} />
              <div className="border-t border-gray-700 pt-4">
                <EditableField label="Fidelity Monitoring Plan" value={data.fidelity}
                  onChange={v => { setData(p => ({ ...p, fidelity: v })); setReview(null) }}
                  hint="How will you ensure the intervention is delivered as intended? Training, checklists, supervision, audio/video recording." rows={3} />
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
                <p className="text-yellow-400 text-xs">⚠ Fill in at least Experimental Arm and Control Arm to continue.</p>
              )}

              {complete && (
                <div className="bg-green-950 border border-green-700 rounded-xl px-4 py-3 flex items-center justify-between">
                  <p className="text-green-400 text-sm font-medium">✓ Step 4 Complete — Interventions described</p>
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
