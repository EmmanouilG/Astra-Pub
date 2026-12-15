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

export default function UmbrellaOverlapPage() {
  const [data, setData] = useState({ primaryStudies: '', overlapMatrix: '', ccaScore: '', interpretation: '' })
  const [loading, setLoading]     = useState(false)
  const [error, setError]         = useState(null)
  const [review, setReview]       = useState(null)
  const [verifying, setVerifying] = useState(false)
  const [complete, setComplete]   = useState(false)
  const [totalSteps, setTotalSteps] = useState(13)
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
    if (r.staleSteps?.umbrellaOverlap) setStaleWarning(r.staleSteps.umbrellaOverlap)
    if (r.data?.umbrellaOverlap) {
      const d = r.data.umbrellaOverlap
      setData({ primaryStudies: d.primaryStudies || '', overlapMatrix: d.overlapMatrix || '', ccaScore: d.ccaScore || '', interpretation: d.interpretation || '' })
      if (d.complete) setComplete(true)
      if (r.reviews?.[9]) setReview(r.reviews[9])
      return
    }
    draftOverlap(r)
  }, [])

  const draftOverlap = async (r) => {
    setLoading(true)
    setError(null)
    try {
      const summary = sessionStorage.getItem('final_summary')
      const s = summary ? JSON.parse(summary) : {}
      const pico = r?.data?.pico || {}
      const extraction = r?.data?.extraction || {}
      // Build a per-review summary so the overlap draft sees EVERY included review
      // and its extracted data — the old code sliced the raw JSON to 300 chars,
      // which only covered the first review (CCA then "saw" a single record).
      const extractionSummary = (extraction.studies || [])
        .map((st, i) => {
          const vals = (st.values && typeof st.values === 'object')
            ? Object.entries(st.values)
                .filter(([, v]) => (v ?? '').toString().trim())
                .map(([k, v]) => `${k}: ${v}`).join('; ')
            : ''
          return `Review ${i + 1}: ${st.citation || 'Unknown'}${vals ? ' — ' + vals : ''}`
        })
        .join('\n') || 'Not yet available'
      const prompt = `You are an umbrella review methodologist following PRIOR 2022.
Draft a primary study overlap assessment for an umbrella review based on the following:

Research Title: ${s.title || 'Unknown'}
Research Question: ${pico.question || 'Unknown'}
Intervention/Exposure: ${pico.I || 'Unknown'}
Outcome: ${pico.O || 'Unknown'}
Included reviews and extracted data (${(extraction.studies || []).length} reviews):
${extractionSummary}

Generate an overlap assessment and respond in this EXACT format:
PRIMARY_STUDIES: [Description of the approach to identifying primary studies across included systematic reviews — how you will compile a list of all unique primary studies cited across all included reviews, and the method for tracking which reviews cite which studies]
OVERLAP_MATRIX: [Description of the overlap matrix — rows are included systematic reviews, columns are primary studies; describe how the matrix will be constructed and presented; note this is a description since the actual matrix requires the extracted data]
CCA_SCORE: [Corrected Covered Area calculation method — formula: CCA = (N - r) / (r × c - r) × 100, where N = total study-review inclusions (sum of all 1s in the matrix), r = number of UNIQUE PRIMARY STUDIES, and c = number of included reviews (the correction subtracts r because each unique primary study must appear at least once); describe how you will calculate this and what the expected range might be given your included reviews]
INTERPRETATION: [How the CCA will be interpreted — slight overlap <5%, moderate 5-10%, high 10-15%, very high >15%; describe what high overlap would mean for the validity of your synthesis and how you will address it]

PRIOR 2022 Items 9b and 17: describe the method used to identify, illustrate and/or quantify primary-study overlap (the CCA is a common choice) and report the extent of overlap, interpreted in context.`
      const res  = await fetch(`${API_BASE}/review/step`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt }) })
      const json = await res.json()
      parseDraft(json.feedback)
    } catch {
      setError('Could not auto-draft overlap assessment. Please fill in the fields manually.')
    }
    setLoading(false)
  }

  const parseDraft = (text) => {
    if (!text) return
    const r = parseLabeledSections(text, ['PRIMARY_STUDIES', 'OVERLAP_MATRIX', 'CCA_SCORE', 'INTERPRETATION'])
    const parsed = {
      primaryStudies: r.PRIMARY_STUDIES,
      overlapMatrix:  r.OVERLAP_MATRIX,
      ccaScore:       r.CCA_SCORE,
      interpretation: r.INTERPRETATION,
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
    saveStepData(id, 'umbrellaOverlap', { ...data, ...extra })
    clearStale(id, 'umbrellaOverlap')
  }

  const dismissStaleWarning = () => {
    const id = sessionStorage.getItem('active_research_id')
    if (id) clearStale(id, 'umbrellaOverlap')
    setStaleWarning(null)
  }

  const requestReview = async () => {
    setVerifying(true)
    try {
      const summary = sessionStorage.getItem('final_summary')
      const s = summary ? JSON.parse(summary) : {}
      const prompt = `You are a strict umbrella review methodologist following PRIOR 2022.
Verify this primary study overlap assessment for an umbrella review.

Research Title: ${s.title || 'Unknown'}

PRIMARY STUDY IDENTIFICATION:
${data.primaryStudies}

OVERLAP MATRIX:
${data.overlapMatrix}

CCA CALCULATION:
${data.ccaScore}

INTERPRETATION:
${data.interpretation}

Verify against PRIOR 2022 Items 9b (overlap methods) and 17 (extent of overlap):
1. Is the method for identifying all unique primary studies across included reviews clearly described?
2. Is the citation (overlap) matrix described — one axis the included reviews, the other the unique primary studies (either orientation is acceptable if the CCA terms are defined to match)?
3. Is the CCA formula correctly applied — CCA = (N - r) / (r × c - r) × 100, with r = number of UNIQUE PRIMARY STUDIES and c = number of included reviews (NOT the reverse)? Flag it if r and c are defined the wrong way round.
4. If CCA thresholds are used, are they the Pieper et al. 2014 ones — slight <5%, moderate 5-10%, high 10-15%, very high >15%?
5. Is there a clear plan for how high overlap will affect the synthesis and conclusions?

State exactly what needs to be changed and why for any issues found.

End with exactly one of:
VERDICT: APPROVED
VERDICT: NEEDS WORK`
      const res  = await fetch(`${API_BASE}/review/step`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt }) })
      const json = await res.json()
      const result = { stepNumber: 9, stepLabel: 'Overlap Assessment (CCA)', verdict: json.verdict, feedback: json.feedback, timestamp: Date.now() }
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

  const hasContent = data.primaryStudies.trim() && data.ccaScore.trim()

  const verdictConfig = {
    APPROVED: {
      border: 'border-green-700', bg: 'bg-green-950/40', badge: 'bg-green-800 text-green-200',
      icon: '✓', title: 'Review Passed',
      message: 'Claude found no issues. Your overlap assessment meets PRIOR 2022 standards.',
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
          <h1 className="text-2xl font-bold mb-1">Overlap Assessment (Corrected Covered Area)</h1>
          <p className="text-gray-400 text-sm">
            PRIOR 2022 asks you to describe how primary-study overlap across the included
            reviews was identified and quantified (Item 9b) and to report its extent (Item 17).
            The Corrected Covered Area (CCA) is the common measure. High overlap inflates the
            evidence base and must be addressed in your synthesis.
            Claude has drafted an assessment plan. Edit any field, optionally request
            review and complete when ready.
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
            <button onClick={() => { const id = sessionStorage.getItem('active_research_id'); draftOverlap(getResearch(id)) }}
              className="text-yellow-400 hover:text-white text-xs ml-4 transition">Retry draft</button>
          </div>
        )}

        <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6">
          {loading ? (
            <div className="flex items-center gap-3 py-4">
              <div className="w-5 h-5 border-2 border-blue-400 border-t-transparent rounded-full animate-spin" />
              <p className="text-blue-400 text-sm">Claude is drafting your overlap assessment...</p>
            </div>
          ) : (
            <div className="space-y-4">
              <EditableField label="Primary Study Identification Approach" value={data.primaryStudies}
                onChange={v => { setData(p => ({ ...p, primaryStudies: v })); setReview(null) }}
                hint="How will you compile all unique primary studies cited across all included systematic reviews? Describe the tracking method." rows={4} />
              <EditableField label="Overlap Matrix Description" value={data.overlapMatrix}
                onChange={v => { setData(p => ({ ...p, overlapMatrix: v })); setReview(null) }}
                hint="Rows = included systematic reviews, columns = unique primary studies. Describe how the matrix will be constructed and presented in the manuscript." rows={4} />
              <EditableField label="CCA Calculation" value={data.ccaScore}
                onChange={v => { setData(p => ({ ...p, ccaScore: v })); setReview(null) }}
                hint="Formula: CCA = (N − r) / (r × c − r) × 100. Where N = total study-review inclusions, r = number of unique primary studies, c = number of included reviews. Show your working or expected range." rows={4} />
              <div className="border-t border-gray-700 pt-4">
                <EditableField label="Interpretation & Impact on Synthesis" value={data.interpretation}
                  onChange={v => { setData(p => ({ ...p, interpretation: v })); setReview(null) }}
                  hint="Slight <5%, moderate 5–10%, high 10–15%, very high >15%. What will high overlap mean for your conclusions? How will you address it?" rows={3} />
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
                <p className="text-yellow-400 text-xs">⚠ Fill in at least Primary Study Identification and CCA Calculation to continue.</p>
              )}

              {complete && (
                <div className="bg-green-950 border border-green-700 rounded-xl px-4 py-3 flex items-center justify-between">
                  <p className="text-green-400 text-sm font-medium">✓ Step 9 Complete — Overlap assessed and CCA calculated</p>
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
