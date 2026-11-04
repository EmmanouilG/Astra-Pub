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

export default function RctEligibilityPage() {
  const [data, setData] = useState({ inclusion: '', exclusion: '', setting: '', justification: '' })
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
    if (r.staleSteps?.rctEligibility) setStaleWarning(r.staleSteps.rctEligibility)
    if (r.data?.rctEligibility) {
      const d = r.data.rctEligibility
      setData({ inclusion: d.inclusion || '', exclusion: d.exclusion || '', setting: d.setting || '', justification: d.justification || '' })
      if (d.complete) setComplete(true)
      if (r.reviews?.[3]) setReview(r.reviews[3])
      return
    }
    draftEligibility(r)
  }, [])

  const draftEligibility = async (r) => {
    setLoading(true)
    setError(null)
    try {
      const summary = sessionStorage.getItem('final_summary')
      const s = summary ? JSON.parse(summary) : {}
      const pico = r?.data?.pico || {}
      const rctCompleted = r?.researchTypeKey === 'RCT_COMPLETED'
      const prompt = `You are a clinical trial methodology expert following ${rctCompleted ? 'CONSORT 2025' : 'SPIRIT 2025'}.
Draft participant eligibility criteria for an RCT based on the following:

Research Title: ${s.title || 'Unknown'}
Population (PICO P): ${pico.P || 'Unknown'}
Intervention (PICO I): ${pico.I || 'Unknown'}
Comparison (PICO C): ${pico.C || 'Unknown'}
Outcome (PICO O): ${pico.O || 'Unknown'}

Generate eligibility criteria and respond in this EXACT format:
INCLUSION: [List each inclusion criterion on a new line, starting with a dash]
EXCLUSION: [List each exclusion criterion on a new line, starting with a dash]
SETTING: [Clinical setting and locations where participants will be recruited]
JUSTIFICATION: [1-2 sentences explaining how the criteria define a homogeneous, clinically relevant population]

Be specific and operationalizable. Each criterion should be clear enough for any clinician to apply without ambiguity.${rctCompleted ? '\n\nIMPORTANT: This is a COMPLETED trial reported under CONSORT 2025. Write in the PAST TENSE (what was actually done), not as a future plan. Reference ONLY CONSORT 2025 — never mention SPIRIT or any protocol-reporting standard. Where a detail is not available, write "not reported" rather than describing a plan.' : ''}`
      const res  = await fetch(`${API_BASE}/review/step`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: prompt + buildPriorStepsBlock(r, 'rctEligibility') }) })
      const json = await res.json()
      parseDraft(json.feedback)
    } catch {
      setError('Could not auto-draft eligibility criteria. Please fill in the fields manually.')
    }
    setLoading(false)
  }

  const parseDraft = (text) => {
    if (!text) return
    const r = parseLabeledSections(text, ['INCLUSION', 'EXCLUSION', 'SETTING', 'JUSTIFICATION'])
    const parsed = { inclusion: r.INCLUSION, exclusion: r.EXCLUSION, setting: r.SETTING, justification: r.JUSTIFICATION }
    setData(parsed)
    if (!r.INCLUSION && !r.EXCLUSION) {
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
    saveStepData(id, 'rctEligibility', { ...data, ...extra })
    markDependentsStale(id, 'rctEligibility')
    clearStale(id, 'rctEligibility')
  }

  const dismissStaleWarning = () => {
    const id = sessionStorage.getItem('active_research_id')
    if (id) clearStale(id, 'rctEligibility')
    setStaleWarning(null)
  }

  const requestReview = async () => {
    setVerifying(true)
    try {
      const summary = sessionStorage.getItem('final_summary')
      const s = summary ? JSON.parse(summary) : {}
      const prompt = `You are a strict clinical trial methodology expert following ${isRctCompleted ? 'CONSORT 2025' : 'SPIRIT 2025'}.
Verify these participant eligibility criteria for ${isRctCompleted ? 'a completed RCT' : 'an RCT'}.

Research Title: ${s.title || 'Unknown'}

INCLUSION CRITERIA:
${data.inclusion}

EXCLUSION CRITERIA:
${data.exclusion}

SETTING:
${data.setting}

JUSTIFICATION:
${data.justification}

Verify against ${isRctCompleted ? 'CONSORT 2025 Item 12' : 'SPIRIT 2025 Item 14'} criteria:
1. Are inclusion criteria specific and operationalizable without ambiguity?
2. Are exclusion criteria clinically justified (not redundant with inclusions)?
3. Is the setting described with enough detail for replication?
4. Do the criteria define a homogeneous, clinically meaningful population?
5. Are there any criteria that would introduce selection bias?

State exactly what needs to be changed and why for any issues found.

End with exactly one of:
VERDICT: APPROVED
VERDICT: NEEDS WORK`
      const res  = await fetch(`${API_BASE}/review/step`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt }) })
      const json = await res.json()
      const result = { stepNumber: 3, stepLabel: 'Participant Eligibility Criteria', verdict: json.verdict, feedback: json.feedback, timestamp: Date.now() }
      setReview(result)
      const id = sessionStorage.getItem('active_research_id')
      if (id) { saveStepReview(id, 3, result); persist() }
    } catch {
      setReview({ verdict: 'ERROR', feedback: 'Could not connect to API.', timestamp: Date.now() })
    }
    setVerifying(false)
  }

  const completeStep = () => {
    setComplete(true)
    persist({ complete: true })
    const id = sessionStorage.getItem('active_research_id')
    if (id) markStepComplete(id, 3)
  }

  const hasContent = data.inclusion.trim() && data.exclusion.trim()

  const verdictConfig = {
    APPROVED: {
      border: 'border-green-700', bg: 'bg-green-950/40', badge: 'bg-green-800 text-green-200',
      icon: '✓', title: 'Review Passed',
      message: `Claude found no issues. Your eligibility criteria meet ${isRctCompleted ? 'CONSORT 2025' : 'SPIRIT 2025'} standards. You may complete the step or continue refining.`,
    },
    'NEEDS WORK': {
      border: 'border-yellow-700', bg: 'bg-yellow-950/40', badge: 'bg-yellow-800 text-yellow-200',
      icon: '⚠', title: 'Issues Identified — Review Feedback',
      message: 'Claude identified issues to address. Edit the fields above and re-run review — or complete the step if you are satisfied.',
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
          <p className="text-blue-400 text-xs font-medium uppercase tracking-widest mb-1">Step 3 of {totalSteps}</p>
          <h1 className="text-2xl font-bold mb-1">Participant Eligibility Criteria</h1>
          <p className="text-gray-400 text-sm">
            {isRctCompleted ? 'CONSORT 2025 Item 12' : 'SPIRIT 2025 Item 14'} requires explicit inclusion and exclusion criteria defining
            who is eligible to participate. Claude has drafted criteria from your PICO.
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
            <button onClick={() => { const id = sessionStorage.getItem('active_research_id'); draftEligibility(getResearch(id)) }}
              className="text-yellow-400 hover:text-white text-xs ml-4 transition">Retry draft</button>
          </div>
        )}

        <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6">
          {loading ? (
            <div className="flex items-center gap-3 py-4">
              <div className="w-5 h-5 border-2 border-blue-400 border-t-transparent rounded-full animate-spin" />
              <p className="text-blue-400 text-sm">Claude is drafting your eligibility criteria...</p>
            </div>
          ) : (
            <div className="space-y-4">
              <EditableField label="Inclusion Criteria" value={data.inclusion}
                onChange={v => { setData(p => ({ ...p, inclusion: v })); setReview(null) }}
                hint="List each criterion on a new line. Be specific: age range, diagnosis, severity, consent capacity." rows={5} />
              <EditableField label="Exclusion Criteria" value={data.exclusion}
                onChange={v => { setData(p => ({ ...p, exclusion: v })); setReview(null) }}
                hint="List each exclusion criterion. Avoid repeating inclusion criteria in negative form — only add what adds clinical value." rows={5} />
              <EditableField label="Setting & Recruitment Locations" value={data.setting}
                onChange={v => { setData(p => ({ ...p, setting: v })); setReview(null) }}
                hint="Where will participants be recruited? Describe clinical setting, geography, and timeframe." rows={3} />
              <div className="border-t border-gray-700 pt-4">
                <EditableField label="Justification (why these criteria define the right population)" value={data.justification}
                  onChange={v => { setData(p => ({ ...p, justification: v })); setReview(null) }}
                  hint="Brief explanation of how the criteria ensure a homogeneous, clinically relevant sample." rows={3} />
              </div>

              {review && (() => {
                const cfg = verdictConfig[review.verdict] || verdictConfig['ERROR']
                return (
                  <div className={`rounded-xl border p-4 space-y-3 ${cfg.border} ${cfg.bg}`}>
                    <div className="flex items-center justify-between">
                      <span className={`text-xs font-bold px-3 py-1 rounded-full ${cfg.badge}`}>{cfg.icon} {cfg.title}</span>
                      <span className="text-xs text-gray-500">Step 3 — Claude Review</span>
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
                <p className="text-yellow-400 text-xs">⚠ Fill in at least Inclusion and Exclusion Criteria to continue.</p>
              )}

              {complete && (
                <div className="bg-green-950 border border-green-700 rounded-xl px-4 py-3 flex items-center justify-between">
                  <p className="text-green-400 text-sm font-medium">✓ Step 3 Complete — Eligibility criteria defined</p>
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