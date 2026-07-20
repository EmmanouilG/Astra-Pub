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

export default function CohortParticipantsPage() {
  const [data, setData] = useState({ eligibility: '', sourcePopulation: '', recruitment: '', numbers: '' })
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
    if (r.staleSteps?.cohortParticipants) setStaleWarning(r.staleSteps.cohortParticipants)
    if (r.data?.cohortParticipants) {
      const d = r.data.cohortParticipants
      setData({ eligibility: d.eligibility || '', sourcePopulation: d.sourcePopulation || '', recruitment: d.recruitment || '', numbers: d.numbers || '' })
      if (d.complete) setComplete(true)
      if (r.reviews?.[3]) setReview(r.reviews[3])
      return
    }
    draftParticipants(r)
  }, [])

  const draftParticipants = async (r) => {
    setLoading(true)
    setError(null)
    try {
      const summary = sessionStorage.getItem('final_summary')
      const s = summary ? JSON.parse(summary) : {}
      const pico = r?.data?.pico || {}
      const design = r?.data?.cohortDesign || {}
      const prompt = `You are an epidemiologist following STROBE 2007.
Draft participant eligibility and recruitment description for a cohort study based on the following:

Research Title: ${s.title || 'Unknown'}
Population: ${pico.P || 'Unknown'}
Exposure: ${pico.I || 'Unknown'}
Setting: ${design.setting || 'Unknown'}
Design Type: ${design.designType || 'Unknown'}

Generate participant descriptions and respond in this EXACT format:
ELIGIBILITY: [Inclusion and exclusion criteria for both exposed and unexposed groups — list each criterion clearly; criteria must be operationalizable from the available data sources]
SOURCE_POPULATION: [Description of the source population from which participants are drawn — demographic characteristics, size, representativeness]
RECRUITMENT: [How participants are identified and recruited — from registers, clinical lists, referrals, records linkage; describe the process for both exposed and unexposed groups separately if applicable]
NUMBERS: [Expected or actual numbers at each stage — eligible, approached, enrolled for both exposed and unexposed cohorts; if matched cohort, describe matching criteria and ratio]

STROBE Item 9: eligibility criteria and sources of selection must be described for exposed and unexposed groups.`
      const res  = await fetch(`${API_BASE}/review/step`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt }) })
      const json = await res.json()
      parseDraft(json.feedback)
    } catch {
      setError('Could not auto-draft participant description. Please fill in the fields manually.')
    }
    setLoading(false)
  }

  const parseDraft = (text) => {
    if (!text) return
    const r = parseLabeledSections(text, ['ELIGIBILITY', 'SOURCE_POPULATION', 'RECRUITMENT', 'NUMBERS'])
    const parsed = {
      eligibility:      r.ELIGIBILITY,
      sourcePopulation: r.SOURCE_POPULATION,
      recruitment:      r.RECRUITMENT,
      numbers:          r.NUMBERS,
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
    saveStepData(id, 'cohortParticipants', { ...data, ...extra })
    clearStale(id, 'cohortParticipants')
  }

  const dismissStaleWarning = () => {
    const id = sessionStorage.getItem('active_research_id')
    if (id) clearStale(id, 'cohortParticipants')
    setStaleWarning(null)
  }

  const requestReview = async () => {
    setVerifying(true)
    try {
      const summary = sessionStorage.getItem('final_summary')
      const s = summary ? JSON.parse(summary) : {}
      const prompt = `You are a strict epidemiologist following STROBE 2007.
Verify this participant description for a cohort study.

Research Title: ${s.title || 'Unknown'}

ELIGIBILITY CRITERIA:
${data.eligibility}

SOURCE POPULATION:
${data.sourcePopulation}

RECRUITMENT METHOD:
${data.recruitment}

NUMBERS:
${data.numbers}

Verify against STROBE 2007 Item 9 criteria:
1. Are eligibility criteria clearly defined for both exposed and unexposed groups?
2. Is the source population described with enough detail to assess representativeness?
3. Is the recruitment method described separately for exposed and unexposed groups where relevant?
4. Are the numbers at each stage reported (eligible, approached, enrolled)?
5. If matched cohort, are matching criteria and ratio described?

State exactly what needs to be changed and why for any issues found.

End with exactly one of:
VERDICT: APPROVED
VERDICT: NEEDS WORK`
      const res  = await fetch(`${API_BASE}/review/step`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt }) })
      const json = await res.json()
      const result = { stepNumber: 3, stepLabel: 'Participants', verdict: json.verdict, feedback: json.feedback, timestamp: Date.now() }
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

  const hasContent = data.eligibility.trim() && data.sourcePopulation.trim()

  const verdictConfig = {
    APPROVED: {
      border: 'border-green-700', bg: 'bg-green-950/40', badge: 'bg-green-800 text-green-200',
      icon: '✓', title: 'Review Passed',
      message: 'Claude found no issues. Your participant description meets STROBE 2007 standards.',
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
          <p className="text-blue-400 text-xs font-medium uppercase tracking-widest mb-1">Step 3 of {totalSteps}</p>
          <h1 className="text-2xl font-bold mb-1">Participants — Eligibility, Source &amp; Recruitment</h1>
          <p className="text-gray-400 text-sm">
            STROBE 2007 Item 9 requires eligibility criteria and sources of selection
            to be described for both exposed and unexposed groups. Claude has drafted
            a description from your PECO framework and study design.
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
            <button onClick={() => { const id = sessionStorage.getItem('active_research_id'); draftParticipants(getResearch(id)) }}
              className="text-yellow-400 hover:text-white text-xs ml-4 transition">Retry draft</button>
          </div>
        )}

        <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6">
          {loading ? (
            <div className="flex items-center gap-3 py-4">
              <div className="w-5 h-5 border-2 border-blue-400 border-t-transparent rounded-full animate-spin" />
              <p className="text-blue-400 text-sm">Claude is drafting your participant description...</p>
            </div>
          ) : (
            <div className="space-y-4">
              <EditableField label="Eligibility Criteria" value={data.eligibility}
                onChange={v => { setData(p => ({ ...p, eligibility: v })); setReview(null) }}
                hint="Inclusion and exclusion criteria for exposed and unexposed groups. Must be operationalizable from your data sources." rows={5} />
              <EditableField label="Source Population" value={data.sourcePopulation}
                onChange={v => { setData(p => ({ ...p, sourcePopulation: v })); setReview(null) }}
                hint="Who is the source population? Describe demographics, size, and how representative they are of the target population." rows={3} />
              <EditableField label="Recruitment Method" value={data.recruitment}
                onChange={v => { setData(p => ({ ...p, recruitment: v })); setReview(null) }}
                hint="How are exposed and unexposed participants identified? Registers, clinical lists, records linkage, referrals — describe for each group." rows={4} />
              <div className="border-t border-gray-700 pt-4">
                <EditableField label="Numbers at Each Stage" value={data.numbers}
                  onChange={v => { setData(p => ({ ...p, numbers: v })); setReview(null) }}
                  hint="Expected or actual counts: eligible, approached, enrolled for exposed and unexposed cohorts. If matched, state matching ratio." rows={3} />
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
                <p className="text-yellow-400 text-xs">⚠ Fill in at least Eligibility Criteria and Source Population to continue.</p>
              )}

              {complete && (
                <div className="bg-green-950 border border-green-700 rounded-xl px-4 py-3 flex items-center justify-between">
                  <p className="text-green-400 text-sm font-medium">✓ Step 3 Complete — Participants defined</p>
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
