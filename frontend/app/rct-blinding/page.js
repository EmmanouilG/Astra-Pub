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

export default function RctBlindingPage() {
  const [data, setData] = useState({ whoIsBlinded: '', method: '', unblindingProcedure: '', biasDiscussion: '' })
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
    if (r.staleSteps?.rctBlinding) setStaleWarning(r.staleSteps.rctBlinding)
    if (r.data?.rctBlinding) {
      const d = r.data.rctBlinding
      setData({ whoIsBlinded: d.whoIsBlinded || '', method: d.method || '', unblindingProcedure: d.unblindingProcedure || '', biasDiscussion: d.biasDiscussion || '' })
      if (d.complete) setComplete(true)
      if (r.reviews?.[9]) setReview(r.reviews[9])
      return
    }
    draftBlinding(r)
  }, [])

  const draftBlinding = async (r) => {
    setLoading(true)
    setError(null)
    try {
      const summary = sessionStorage.getItem('final_summary')
      const s = summary ? JSON.parse(summary) : {}
      const pico = r?.data?.pico || {}
      const interventions = r?.data?.rctInterventions || {}
      // Derive the type from the research object directly: the isRctCompleted
      // STATE is set in the same mount effect that calls draftBlinding(r), so it
      // is still false here on first draft (React batches the setState) — reading
      // it would wrongly draft every completed RCT with the SPIRIT protocol prompt.
      const rctCompleted = r?.researchTypeKey === 'RCT_COMPLETED'
      const prompt = `You are a clinical trial methodology expert following ${rctCompleted ? 'CONSORT 2025' : 'SPIRIT 2025'}.
${rctCompleted ? 'Describe how blinding was carried out in this COMPLETED trial, in the past tense, based on the following:' : 'Draft a blinding plan for this RCT protocol based on the following:'}

Research Title: ${s.title || 'Unknown'}
Intervention: ${pico.I || 'Unknown'}
Comparison: ${pico.C || 'Unknown'}
Experimental Arm: ${interventions.experimental || 'Unknown'}
Control Arm: ${interventions.control || 'Unknown'}

Generate a blinding plan and respond in this EXACT format:
WHO_IS_BLINDED: [State explicitly for each role whether they are blinded: participants, care providers/clinicians, outcome assessors, data analysts, statistician, data safety monitoring board]
METHOD: [How blinding is achieved — identical appearance of active and placebo, dummy procedures, central outcome assessment, third-party adjudication; describe specifically for this intervention]
UNBLINDING_PROCEDURE: [When and how unblinding occurs — emergency unblinding criteria, who holds the code, procedure for breaking the blind]
BIAS_DISCUSSION: [If any role cannot be blinded, state who, why it is not possible for this intervention type, and how the resulting performance/detection bias will be minimised]

${rctCompleted ? 'CONSORT 2025 Item 20' : 'SPIRIT 2025 Item 24'}: if blinding is not possible, this must be explicitly stated with the reason.${rctCompleted ? '\n\nIMPORTANT: This trial is COMPLETE and is reported under CONSORT 2025. Write entirely in the PAST TENSE (what was actually done, e.g. "participants were blinded"), not as a future plan. Reference ONLY CONSORT 2025 — never mention SPIRIT or any protocol-reporting standard. Where a specific detail is not available, write "not reported" rather than describing what should be done.' : ''}`
      const res  = await fetch(`${API_BASE}/review/step`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: prompt + buildPriorStepsBlock(r, 'rctBlinding') }) })
      const json = await res.json()
      parseDraft(json.feedback)
    } catch {
      setError('Could not auto-draft blinding plan. Please fill in the fields manually.')
    }
    setLoading(false)
  }

  const parseDraft = (text) => {
    if (!text) return
    const r = parseLabeledSections(text, ['WHO_IS_BLINDED', 'METHOD', 'UNBLINDING_PROCEDURE', 'BIAS_DISCUSSION'])
    const parsed = { whoIsBlinded: r.WHO_IS_BLINDED, method: r.METHOD, unblindingProcedure: r.UNBLINDING_PROCEDURE, biasDiscussion: r.BIAS_DISCUSSION }
    setData(parsed)
    if (!r.WHO_IS_BLINDED && !r.METHOD) {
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
    saveStepData(id, 'rctBlinding', { ...data, ...extra })
    clearStale(id, 'rctBlinding')
  }

  const dismissStaleWarning = () => {
    const id = sessionStorage.getItem('active_research_id')
    if (id) clearStale(id, 'rctBlinding')
    setStaleWarning(null)
  }

  const requestReview = async () => {
    setVerifying(true)
    try {
      const summary = sessionStorage.getItem('final_summary')
      const s = summary ? JSON.parse(summary) : {}
      const prompt = `You are a strict clinical trial methodology expert following ${isRctCompleted ? 'CONSORT 2025' : 'SPIRIT 2025'}.
Verify this blinding plan for ${isRctCompleted ? 'a completed RCT' : 'an RCT'}.

Research Title: ${s.title || 'Unknown'}

WHO IS BLINDED:
${data.whoIsBlinded}

BLINDING METHOD:
${data.method}

UNBLINDING PROCEDURE:
${data.unblindingProcedure}

BIAS DISCUSSION:
${data.biasDiscussion}

Verify against ${isRctCompleted ? 'CONSORT 2025 Item 20' : 'SPIRIT 2025 Item 24'} criteria:
1. Is it explicitly stated for each role (participants, care providers, outcome assessors, analysts) whether they are blinded?
2. Is the blinding method described specifically enough to assess its adequacy?
3. Is there a clear emergency unblinding procedure with criteria?
4. If any role is unblinded, is the reason clearly stated and is bias mitigation addressed?
5. Is the level of blinding (single/double/triple blind) consistent with what is described?

State exactly what needs to be changed and why for any issues found.

End with exactly one of:
VERDICT: APPROVED
VERDICT: NEEDS WORK`
      const res  = await fetch(`${API_BASE}/review/step`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt }) })
      const json = await res.json()
      const result = { stepNumber: 9, stepLabel: 'Blinding', verdict: json.verdict, feedback: json.feedback, timestamp: Date.now() }
      setReview(result)
      const id = sessionStorage.getItem('active_research_id')
      if (id) { saveStepReview(id, 9, result); persist() }
    } catch {
      setReview({ verdict: 'ERROR', feedback: 'Could not connect to API.', timestamp: Date.now() })
    }
    setVerifying(false)
  }

  const completeStep = () => {
    setComplete(true)
    persist({ complete: true })
    const id = sessionStorage.getItem('active_research_id')
    if (id) markStepComplete(id, 9)
  }

  const hasContent = data.whoIsBlinded.trim() && data.method.trim()

  const verdictConfig = {
    APPROVED: {
      border: 'border-green-700', bg: 'bg-green-950/40', badge: 'bg-green-800 text-green-200',
      icon: '✓', title: 'Review Passed',
      message: `Claude found no issues. Your blinding plan meets ${isRctCompleted ? 'CONSORT 2025' : 'SPIRIT 2025'} standards.`,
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
          <p className="text-blue-400 text-xs font-medium uppercase tracking-widest mb-1">Step 9 of {totalSteps}</p>
          <h1 className="text-2xl font-bold mb-1">Blinding — Who Is Blinded and How</h1>
          <p className="text-gray-400 text-sm">
            {isRctCompleted ? 'CONSORT 2025 Item 20' : 'SPIRIT 2025 Item 24'} requires explicit statement of who is blinded and the
            method used. If blinding is not possible, the reason must be stated and
            bias implications discussed. Claude has drafted a plan from your intervention details.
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
            <button onClick={() => { const id = sessionStorage.getItem('active_research_id'); draftBlinding(getResearch(id)) }}
              className="text-yellow-400 hover:text-white text-xs ml-4 transition">Retry draft</button>
          </div>
        )}

        <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6">
          {loading ? (
            <div className="flex items-center gap-3 py-4">
              <div className="w-5 h-5 border-2 border-blue-400 border-t-transparent rounded-full animate-spin" />
              <p className="text-blue-400 text-sm">Claude is drafting your blinding plan...</p>
            </div>
          ) : (
            <div className="space-y-4">
              <EditableField label="Who Is Blinded" value={data.whoIsBlinded}
                onChange={v => { setData(p => ({ ...p, whoIsBlinded: v })); setReview(null) }}
                hint="State explicitly for each role: participants ✓/✗, care providers ✓/✗, outcome assessors ✓/✗, data analysts ✓/✗." rows={4} />
              <EditableField label="Blinding Method" value={data.method}
                onChange={v => { setData(p => ({ ...p, method: v })); setReview(null) }}
                hint="How is blinding achieved? Identical appearance of active vs placebo, dummy procedures, independent outcome assessors, third-party adjudication." rows={4} />
              <EditableField label="Unblinding Procedure" value={data.unblindingProcedure}
                onChange={v => { setData(p => ({ ...p, unblindingProcedure: v })); setReview(null) }}
                hint="When can the blind be broken? Who holds the allocation code? What is the procedure for emergency unblinding?" rows={3} />
              <div className="border-t border-gray-700 pt-4">
                <EditableField label="Bias Discussion (if any role is unblinded)" value={data.biasDiscussion}
                  onChange={v => { setData(p => ({ ...p, biasDiscussion: v })); setReview(null) }}
                  hint="If blinding is not possible for any role, state why and describe how performance bias or detection bias will be minimised." rows={3} />
              </div>

              {review && (() => {
                const cfg = verdictConfig[review.verdict] || verdictConfig['ERROR']
                return (
                  <div className={`rounded-xl border p-4 space-y-3 ${cfg.border} ${cfg.bg}`}>
                    <div className="flex items-center justify-between">
                      <span className={`text-xs font-bold px-3 py-1 rounded-full ${cfg.badge}`}>{cfg.icon} {cfg.title}</span>
                      <span className="text-xs text-gray-500">Step 9 — Claude Review</span>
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
                <p className="text-yellow-400 text-xs">⚠ Fill in at least Who Is Blinded and Blinding Method to continue.</p>
              )}

              {complete && (
                <div className="bg-green-950 border border-green-700 rounded-xl px-4 py-3 flex items-center justify-between">
                  <p className="text-green-400 text-sm font-medium">✓ Step 9 Complete — Blinding plan defined</p>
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