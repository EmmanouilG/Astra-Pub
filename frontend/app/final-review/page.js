'use client'
import { useState, useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { getResearch, saveStepReview, buildFinalReviewPrompt } from '../lib/researchStore'
import { getTypeMeta } from '../lib/stepRegistry'

export default function FinalReviewPage() {
  const [research, setResearch]     = useState(null)
  const [typeMeta, setTypeMeta]     = useState(null)
  const [reviewing, setReviewing]   = useState(false)
  const [reviewResult, setReviewResult] = useState(null)
  const [loading, setLoading]       = useState(true)

  const router = useRouter()
  const hasRun = useRef(false)

  useEffect(() => {
    if (hasRun.current) return
    hasRun.current = true

    const id = sessionStorage.getItem('active_research_id')
    if (!id) { router.push('/'); return }

    const r = getResearch(id)
    if (!r) { router.push('/'); return }
    setResearch(r)
    setTypeMeta(getTypeMeta(r.researchTypeKey || 'SYSTEMATIC_REVIEW'))

    // Restore previous final review if exists
    if (r.reviews?.final) setReviewResult(r.reviews.final)

    setLoading(false)
  }, [])

  const runFinalReview = async () => {
    setReviewing(true)
    const id = sessionStorage.getItem('active_research_id')
    const r  = id ? getResearch(id) : null
    if (!r) { setReviewing(false); return }

    const prompt = buildFinalReviewPrompt(r)

    try {
      const res = await fetch('http://localhost:8000/review/step', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ prompt })
      })
      const data = await res.json()
      const feedback = data.feedback || ''
      const isReady = feedback.includes('READY FOR SUBMISSION') && !feedback.includes('NOT YET READY')
      const verdict = isReady ? 'READY FOR SUBMISSION' : 'NOT YET READY'
      const result = {
  verdict,
  feedback,
  timestamp: Date.now(),
}
      setReviewResult(result)
      if (id) saveStepReview(id, 'final', result)
    } catch {
      setReviewResult({
        verdict:  'ERROR',
        feedback: 'Could not connect to API. Make sure the backend is running on localhost:8000.',
        timestamp: Date.now(),
      })
    }
    setReviewing(false)
  }

  if (loading) return (
    <main className="min-h-screen bg-gray-950 text-white flex items-center justify-center">
      <p className="text-gray-400">Loading...</p>
    </main>
  )

  const verdictConfig = {
    'READY FOR SUBMISSION': {
      border:  'border-green-700',
      bg:      'bg-green-950/40',
      badge:   'bg-green-800 text-green-200',
      icon:    '✓',
      title:   'Ready for Submission',
      message: 'Claude has reviewed all steps holistically and found your research meets the required standards. You may proceed to assemble your final submission package.',
    },
    'NOT YET READY': {
      border:  'border-yellow-700',
      bg:      'bg-yellow-950/40',
      badge:   'bg-yellow-800 text-yellow-200',
      icon:    '⚠',
      title:   'Not Yet Ready',
      message: 'Claude identified issues that should be addressed before submission. Review the feedback below, go back to the relevant steps to make corrections, then re-run this review.',
    },
    'ERROR': {
      border:  'border-red-800',
      bg:      'bg-red-950/40',
      badge:   'bg-red-800 text-red-200',
      icon:    '✕',
      title:   'Review Error',
      message: 'Could not connect to the review service.',
    },
  }

  return (
    <main className="min-h-screen bg-gray-950 text-white px-4 py-10">
      <div className="max-w-2xl mx-auto space-y-6">

        {/* Header */}
        <div>
          <p className="text-purple-400 text-xs font-medium uppercase tracking-widest mb-1">
            Final Peer Review
          </p>
          <h1 className="text-2xl font-bold mb-1">
            Full {typeMeta?.label} Check
          </h1>
          <p className="text-gray-400 text-sm">
            Claude will now review your entire research holistically — checking consistency
            across all steps, PRISMA compliance, and whether the work is ready for submission.
            This is not a summary of individual steps; it is an honest academic verdict on
            the complete research.
          </p>
        </div>

        {/* What this review checks */}
        <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-3">
          <h2 className="text-sm font-medium text-white">What Claude checks in this review</h2>
          <div className="space-y-2">
            {[
              'Consistency across all steps — does the research tell a coherent story?',
              'PICO matches the search keywords and screening criteria',
              'Synthesis method is appropriate for the research question',
              'PRISMA flow diagram counts are consistent with screening steps',
              'No contradictions between steps',
              `All ${typeMeta?.checklist} reporting items addressed`,
              'All limitations properly disclosed',
              'Research is ready for submission to a Q1 journal',
            ].map((item, i) => (
              <div key={i} className="flex gap-2 items-start">
                <span className="text-purple-400 text-xs shrink-0 mt-0.5">→</span>
                <p className="text-gray-300 text-xs leading-relaxed">{item}</p>
              </div>
            ))}
          </div>
        </div>

        {/* Research summary */}
        <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-3">
          <h2 className="text-sm font-medium text-white">Research being reviewed</h2>
          <div className="space-y-2">
            <div className="flex gap-3">
              <span className="text-gray-500 text-xs w-24 shrink-0">Title</span>
              <span className="text-gray-200 text-xs leading-relaxed">{research?.title || 'Unknown'}</span>
            </div>
            <div className="flex gap-3">
              <span className="text-gray-500 text-xs w-24 shrink-0">Type</span>
              <span className="text-gray-200 text-xs">{typeMeta?.label}</span>
            </div>
            <div className="flex gap-3">
              <span className="text-gray-500 text-xs w-24 shrink-0">Checklist</span>
              <span className="text-gray-200 text-xs">{typeMeta?.checklist}</span>
            </div>
            <div className="flex gap-3">
              <span className="text-gray-500 text-xs w-24 shrink-0">Steps done</span>
              <span className="text-gray-200 text-xs">{research?.completedSteps?.length || 0} completed</span>
            </div>
          </div>
        </div>

        {/* Review result */}
        {reviewResult && (() => {
          const cfg = verdictConfig[reviewResult.verdict] || verdictConfig['ERROR']
          return (
            <div className={`rounded-2xl border p-5 space-y-4 ${cfg.border} ${cfg.bg}`}>
              <div className="flex items-center justify-between">
                <span className={`text-xs font-bold px-3 py-1.5 rounded-full ${cfg.badge}`}>
                  {cfg.icon} {cfg.title}
                </span>
                <span className="text-xs text-gray-500">
                  {new Date(reviewResult.timestamp).toLocaleString()}
                </span>
              </div>
              <p className={`text-xs leading-relaxed ${
                reviewResult.verdict === 'READY FOR SUBMISSION' ? 'text-green-300' :
                reviewResult.verdict === 'NOT YET READY' ? 'text-yellow-300' :
                'text-red-300'
              }`}>
                {cfg.message}
              </p>
              {reviewResult.feedback && (
                <div className="bg-gray-900 rounded-xl p-4 max-h-96 overflow-y-auto">
                  <pre className="text-gray-300 text-xs leading-relaxed whitespace-pre-wrap font-sans">
                    {reviewResult.feedback}
                  </pre>
                </div>
              )}
            </div>
          )
        })()}

        {/* Run / re-run button */}
        <button
          onClick={runFinalReview}
          disabled={reviewing}
          className="w-full bg-purple-700 hover:bg-purple-600 disabled:opacity-50 text-white font-medium py-4 rounded-2xl text-sm transition">
          {reviewing
            ? 'Claude is reviewing your research...'
            : reviewResult
            ? '↺ Re-run Final Peer Review'
            : '★ Run Final Peer Review'}
        </button>

        {reviewing && (
          <div className="flex items-center gap-3 justify-center">
            <div className="w-4 h-4 border-2 border-purple-400 border-t-transparent rounded-full animate-spin" />
            <p className="text-purple-400 text-xs">
              Reviewing all {research?.completedSteps?.length} steps holistically...
            </p>
          </div>
        )}

        <button
          onClick={() => router.push('/playbook')}
          className="w-full bg-gray-900 border border-gray-800 hover:border-gray-600 text-gray-400 hover:text-white text-sm font-medium py-3 rounded-2xl transition">
          ← Back to Steps
        </button>

      </div>
    </main>
  )
}