'use client'
import { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import {
  getResearch,
  getStepsWithStatus,
  markStepComplete,
  invalidateFromStep,
  saveStepReview,
  deleteResearch,
  renameResearch,
  buildReviewPrompt,
  buildFinalReviewPrompt,
  isTitleTaken,
} from '../lib/researchStore'

// ── Helpers ───────────────────────────────────────────────────
const STATUS_STYLES = {
  completed:     'bg-green-500',
  current:       'bg-blue-500 animate-pulse',
  locked:        'bg-gray-700',
  notApplicable: 'bg-gray-600',
}

const STATUS_LABELS = {
  completed:     '✓ Completed',
  current:       '● In Progress',
  locked:        '🔒 Locked',
  notApplicable: '— Not Applicable',
}

const STATUS_CARD = {
  completed:     'border-green-800 bg-green-950/30',
  current:       'border-blue-700 bg-blue-950/20',
  locked:        'border-gray-800 bg-gray-900/50 opacity-60',
  notApplicable: 'border-gray-700 bg-gray-900/30 opacity-50',
}

// ── Review result display ─────────────────────────────────────
function ReviewResult({ review, onClose }) {
  if (!review) return null
  const isApproved = review.verdict === 'APPROVED'

  return (
    <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-50 px-4 py-8 overflow-y-auto">
      <div className="bg-gray-900 border border-gray-700 rounded-2xl p-6 max-w-xl w-full space-y-4 my-auto">
        <div className="flex items-start justify-between">
          <div>
            <p className="text-xs text-gray-500 uppercase tracking-widest mb-1">Claude Review</p>
            <h2 className="text-white font-semibold text-lg">{review.stepLabel}</h2>
          </div>
          <span className={`text-xs font-bold px-3 py-1.5 rounded-full ${
            isApproved ? 'bg-green-900 text-green-300' : 'bg-yellow-900 text-yellow-300'
          }`}>
            {review.verdict}
          </span>
        </div>

        <div className="bg-gray-800 rounded-xl p-4 max-h-80 overflow-y-auto">
          <pre className="text-gray-300 text-xs leading-relaxed whitespace-pre-wrap font-sans">
            {review.feedback}
          </pre>
        </div>

        {review.missing?.length > 0 && (
          <div className="space-y-1">
            <p className="text-red-400 text-xs font-medium">Blocking issues:</p>
            {review.missing.map((m, i) => (
              <div key={i} className="flex gap-2 text-xs text-red-300">
                <span className="shrink-0">✕</span>
                <span>{m}</span>
              </div>
            ))}
          </div>
        )}

        <div className="flex gap-3 pt-2">
          <button
            onClick={() => onClose('edit')}
            className="flex-1 bg-gray-700 hover:bg-gray-600 text-white text-sm font-medium py-2.5 rounded-xl transition"
          >
            Edit Step
          </button>
          <button
            onClick={() => onClose('confirm')}
            className={`flex-1 text-white text-sm font-medium py-2.5 rounded-xl transition ${
              isApproved
                ? 'bg-green-600 hover:bg-green-500'
                : 'bg-yellow-700 hover:bg-yellow-600'
            }`}
          >
            {isApproved ? 'Confirm Complete ✓' : 'Confirm Anyway →'}
          </button>
        </div>

        {!isApproved && (
          <p className="text-gray-600 text-xs text-center">
            You can confirm anyway — you have final say as the researcher.
          </p>
        )}
      </div>
    </div>
  )
}

// ── Delete modal ──────────────────────────────────────────────
function DeleteModal({ title, onConfirm, onCancel }) {
  return (
    <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-50 px-4">
      <div className="bg-gray-900 border border-red-800 rounded-2xl p-6 max-w-sm w-full space-y-4">
        <h2 className="text-white font-semibold">Delete Research?</h2>
        <p className="text-gray-400 text-sm leading-relaxed">
          This will permanently delete <span className="text-white font-medium">"{title}"</span> and all its data. This cannot be undone.
        </p>
        <div className="flex gap-3 pt-2">
          <button onClick={onCancel} className="flex-1 bg-gray-800 hover:bg-gray-700 text-white text-sm font-medium py-2.5 rounded-xl transition">
            Cancel
          </button>
          <button onClick={onConfirm} className="flex-1 bg-red-600 hover:bg-red-500 text-white text-sm font-medium py-2.5 rounded-xl transition">
            Delete
          </button>
        </div>
      </div>
    </div>
  )
}

// ── Main dashboard ────────────────────────────────────────────
export default function Dashboard() {
  const [research, setResearch]         = useState(null)
  const [steps, setSteps]               = useState([])
  const [reviewing, setReviewing]       = useState(null)   // stepNumber being reviewed
  const [reviewResult, setReviewResult] = useState(null)   // { stepNumber, stepLabel, verdict, feedback, missing }
  const [finalReview, setFinalReview]   = useState(null)
  const [doingFinal, setDoingFinal]     = useState(false)
  const [showDelete, setShowDelete]     = useState(false)
  const [editingTitle, setEditingTitle] = useState(false)
  const [newTitle, setNewTitle]         = useState('')
  const [titleError, setTitleError]     = useState('')
  const [invalidateWarning, setInvalidateWarning] = useState(null)
  const router = useRouter()

  // ── Load research ────────────────────────────────────────────
  useEffect(() => {
    const id = sessionStorage.getItem('active_research_id')
    if (!id) { router.push('/'); return }

    const r = getResearch(id)
    if (!r) { router.push('/'); return }

    setResearch(r)
    setSteps(getStepsWithStatus(r))
    setNewTitle(r.title)
  }, [])

  const reload = () => {
    const id = sessionStorage.getItem('active_research_id')
    if (!id) return
    const r = getResearch(id)
    if (!r) return
    setResearch(r)
    setSteps(getStepsWithStatus(r))
  }

  // ── Navigate to a step ───────────────────────────────────────
  const goToStep = (step) => {
    if (!step.isClickable) return

    // If step is completed and user wants to re-edit,
    // warn that subsequent steps may be invalidated
    if (step.status === 'completed') {
      const hasLaterCompleted = research.completedSteps.some(s => s > step.number)
      if (hasLaterCompleted) {
        setInvalidateWarning(step)
        return
      }
    }

    router.push(step.path)
  }

  const confirmInvalidate = () => {
    if (!invalidateWarning) return
    invalidateFromStep(research.id, invalidateWarning.number)
    setInvalidateWarning(null)
    reload()
    router.push(invalidateWarning.path)
  }

  // ── Request Claude review for a step ─────────────────────────
  const requestReview = async (step) => {
    if (reviewing) return
    setReviewing(step.number)

    try {
      const prompt = buildReviewPrompt(research, step.number)

      const res = await fetch('http://localhost:8000/review/step', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ prompt })
      })

      const data    = await res.json()
      const feedback = data.feedback || 'No response received.'

      // Parse verdict from response
      const isApproved = data.verdict === 'APPROVED' ||
                         feedback.toUpperCase().includes('OVERALL: APPROVED')

      // Parse missing items from local verify
      const localVerify = step.verification
      const result = {
        stepNumber: step.number,
        stepLabel:  step.label,
        verdict:    isApproved ? 'APPROVED' : 'NEEDS WORK',
        feedback,
        missing:    localVerify.missing || [],
        timestamp:  Date.now(),
      }

      // Save review to localStorage
      saveStepReview(research.id, step.number, result)
      setReviewResult(result)
      reload()
    } catch (err) {
      setReviewResult({
        stepNumber: step.number,
        stepLabel:  step.label,
        verdict:    'ERROR',
        feedback:   'Could not connect to Claude API. Please check your connection.',
        missing:    [],
        timestamp:  Date.now(),
      })
    }

    setReviewing(null)
  }

  // ── Handle review modal close ─────────────────────────────────
  const handleReviewClose = (action) => {
    if (action === 'confirm' && reviewResult) {
      markStepComplete(research.id, reviewResult.stepNumber)
      reload()
    }
    setReviewResult(null)
  }

  // ── Final pipeline review ─────────────────────────────────────
  const requestFinalReview = async () => {
    setDoingFinal(true)
    try {
      const prompt = buildFinalReviewPrompt(research)

      const res = await fetch('http://localhost:8000/review/step', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ prompt })
      })

      const data     = await res.json()
      const feedback = data.feedback || 'No response received.'
      const isReady  = feedback.toUpperCase().includes('READY FOR SUBMISSION')

      setFinalReview({
        verdict:  isReady ? 'READY FOR SUBMISSION' : 'NOT YET READY',
        feedback,
        timestamp: Date.now(),
      })
    } catch {
      setFinalReview({
        verdict:  'ERROR',
        feedback: 'Could not connect to Claude API.',
        timestamp: Date.now(),
      })
    }
    setDoingFinal(false)
  }

  // ── Rename ────────────────────────────────────────────────────
  const handleRename = () => {
    const t = newTitle.trim()
    if (!t) { setTitleError('Title cannot be empty.'); return }
    const result = renameResearch(research.id, t)
    if (result.error) { setTitleError(result.error); return }
    setEditingTitle(false)
    setTitleError('')
    reload()
  }

  // ── Delete ────────────────────────────────────────────────────
  const handleDelete = () => {
    deleteResearch(research.id)
    sessionStorage.removeItem('active_research_id')
    router.push('/')
  }

  // ── Completed count ───────────────────────────────────────────
  const completedCount = research?.completedSteps.length || 0
  const allDone        = completedCount === 9
  const pct            = Math.round((completedCount / 9) * 100)

  if (!research) return (
    <main className="min-h-screen bg-gray-950 text-white flex items-center justify-center">
      <p className="text-gray-400 text-sm">Loading...</p>
    </main>
  )

  return (
    <main className="min-h-screen bg-gray-950 text-white px-4 py-10">

      {/* ── Modals ── */}
      {reviewResult && (
        <ReviewResult review={reviewResult} onClose={handleReviewClose} />
      )}

      {showDelete && (
        <DeleteModal
          title={research.title}
          onConfirm={handleDelete}
          onCancel={() => setShowDelete(false)}
        />
      )}

      {invalidateWarning && (
        <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-50 px-4">
          <div className="bg-gray-900 border border-yellow-700 rounded-2xl p-6 max-w-sm w-full space-y-4">
            <h2 className="text-white font-semibold">Edit Completed Step?</h2>
            <p className="text-gray-400 text-sm leading-relaxed">
              Editing <span className="text-white font-medium">Step {invalidateWarning.number} — {invalidateWarning.label}</span> will invalidate all steps after it. You will need to re-complete and re-review those steps.
            </p>
            <div className="flex gap-3">
              <button onClick={() => setInvalidateWarning(null)} className="flex-1 bg-gray-800 hover:bg-gray-700 text-white text-sm font-medium py-2.5 rounded-xl transition">
                Cancel
              </button>
              <button onClick={confirmInvalidate} className="flex-1 bg-yellow-600 hover:bg-yellow-500 text-white text-sm font-medium py-2.5 rounded-xl transition">
                Edit Anyway
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="max-w-2xl mx-auto space-y-6">

        {/* ── Research header ── */}
        <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex-1 min-w-0">
              {editingTitle ? (
                <div className="space-y-2">
                  <input
                    value={newTitle}
                    onChange={e => { setNewTitle(e.target.value); setTitleError('') }}
                    className="w-full bg-gray-800 border border-gray-600 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-blue-500"
                  />
                  {titleError && <p className="text-red-400 text-xs">{titleError}</p>}
                  <div className="flex gap-2">
                    <button onClick={handleRename} className="bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium px-4 py-1.5 rounded-lg transition">
                      Save
                    </button>
                    <button onClick={() => { setEditingTitle(false); setNewTitle(research.title); setTitleError('') }} className="text-gray-500 hover:text-white text-xs transition">
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  <h1 className="text-lg font-bold text-white leading-snug truncate">
                    {research.title}
                  </h1>
                  <button
                    onClick={() => setEditingTitle(true)}
                    className="text-gray-600 hover:text-gray-300 text-xs transition shrink-0"
                  >
                    Edit
                  </button>
                </div>
              )}
              <p className="text-gray-500 text-xs mt-1">
                {research.researchTypeKey
                  ? research.researchTypeKey.replace(/_/g, ' ')
                  : 'Research type not selected yet'
                }
              </p>
            </div>
            <button
              onClick={() => setShowDelete(true)}
              className="text-gray-600 hover:text-red-400 text-xs transition shrink-0"
            >
              Delete
            </button>
          </div>

          {/* Progress */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <p className="text-gray-500 text-xs">{completedCount} of 9 steps completed</p>
              <p className="text-blue-400 text-xs font-medium">{pct}%</p>
            </div>
            <div className="w-full bg-gray-800 rounded-full h-1.5">
              <div
                className="bg-blue-500 h-1.5 rounded-full transition-all"
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>
        </div>

        {/* ── Step list ── */}
        <div className="space-y-3">
          <h2 className="text-sm font-medium text-gray-400 px-1">Research Steps — PRISMA 2020</h2>

          {steps.map(step => (
            <div
              key={step.number}
              className={`rounded-2xl border p-5 transition ${STATUS_CARD[step.status]}`}
            >
              <div className="flex items-start gap-4">

                {/* Step number dot */}
                <div className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 text-xs font-bold text-white mt-0.5 ${STATUS_STYLES[step.status]}`}>
                  {step.status === 'completed' ? '✓' : step.number}
                </div>

                <div className="flex-1 min-w-0 space-y-2">

                  {/* Label + status */}
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-white font-medium text-sm">{step.label}</p>
                    <span className={`text-xs shrink-0 ${
                      step.status === 'completed'     ? 'text-green-400' :
                      step.status === 'current'       ? 'text-blue-400'  :
                      step.status === 'notApplicable' ? 'text-gray-500'  :
                      'text-gray-600'
                    }`}>
                      {STATUS_LABELS[step.status]}
                    </span>
                  </div>

                  {/* Description */}
                  <p className="text-gray-500 text-xs leading-relaxed">
                    {step.description}
                  </p>

                  {/* Not applicable explanation */}
                  {step.status === 'notApplicable' && step.verification?.skipReason && (
                    <div className="bg-gray-800 rounded-xl px-3 py-2">
                      <p className="text-gray-400 text-xs leading-relaxed">
                        ℹ️ {step.verification.skipReason}
                      </p>
                    </div>
                  )}

                  {/* Last review summary */}
                  {step.lastReview && (
                    <div className={`rounded-xl px-3 py-2 text-xs ${
                      step.lastReview.verdict === 'APPROVED'
                        ? 'bg-green-950 border border-green-800 text-green-300'
                        : 'bg-yellow-950 border border-yellow-800 text-yellow-300'
                    }`}>
                      Last review: {step.lastReview.verdict} ·{' '}
                      {new Date(step.lastReview.timestamp).toLocaleDateString('en-GB')}
                    </div>
                  )}

                  {/* Missing items (local check) */}
                  {step.status === 'current' && step.verification?.missing?.length > 0 && (
                    <div className="space-y-1 pt-1">
                      <p className="text-red-400 text-xs font-medium">What is still missing:</p>
                      {step.verification.missing.map((m, i) => (
                        <div key={i} className="flex gap-2 text-xs text-red-300">
                          <span className="shrink-0">✕</span>
                          <span>{m}</span>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Action buttons */}
                  {step.isClickable && step.status !== 'notApplicable' && (
                    <div className="flex gap-2 pt-1">
                      <button
                        onClick={() => goToStep(step)}
                        className={`flex-1 text-white text-xs font-medium py-2 rounded-xl transition ${
                          step.status === 'completed'
                            ? 'bg-gray-700 hover:bg-gray-600'
                            : 'bg-blue-600 hover:bg-blue-500'
                        }`}
                      >
                        {step.status === 'completed' ? 'Review / Edit' : 'Open Step →'}
                      </button>

                      {/* Request Claude review — only when step has data */}
                      {(step.status === 'current' || step.status === 'completed') &&
                        research.data[step.key] && (
                        <button
                          onClick={() => requestReview(step)}
                          disabled={reviewing === step.number}
                          className="bg-purple-700 hover:bg-purple-600 disabled:opacity-50 text-white text-xs font-medium px-4 py-2 rounded-xl transition"
                        >
                          {reviewing === step.number ? 'Reviewing...' : '🔍 Request Review'}
                        </button>
                      )}
                    </div>
                  )}

                  {/* Locked message */}
                  {step.status === 'locked' && (
                    <p className="text-gray-600 text-xs">
                      Complete the previous step to unlock this one.
                    </p>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>

        {/* ── Final pipeline review ── */}
        {allDone && (
          <div className="bg-gray-900 border border-purple-800 rounded-2xl p-6 space-y-4">
            <div>
              <p className="text-purple-400 text-xs font-medium uppercase tracking-widest mb-1">
                All Steps Completed
              </p>
              <h2 className="text-white font-semibold text-lg">Final Pipeline Review</h2>
              <p className="text-gray-400 text-sm mt-1">
                Claude will review all 9 steps together for consistency, PRISMA 2020 compliance, and submission readiness.
              </p>
            </div>

            {finalReview ? (
              <div className="space-y-3">
                <div className={`rounded-xl px-4 py-3 text-sm font-medium ${
                  finalReview.verdict === 'READY FOR SUBMISSION'
                    ? 'bg-green-950 border border-green-700 text-green-300'
                    : 'bg-yellow-950 border border-yellow-700 text-yellow-300'
                }`}>
                  {finalReview.verdict}
                </div>
                <div className="bg-gray-800 rounded-xl p-4 max-h-64 overflow-y-auto">
                  <pre className="text-gray-300 text-xs leading-relaxed whitespace-pre-wrap font-sans">
                    {finalReview.feedback}
                  </pre>
                </div>
                <button
                  onClick={requestFinalReview}
                  disabled={doingFinal}
                  className="w-full bg-purple-700 hover:bg-purple-600 disabled:opacity-50 text-white text-sm font-medium py-2.5 rounded-xl transition"
                >
                  {doingFinal ? 'Reviewing...' : 'Re-run Final Review'}
                </button>
              </div>
            ) : (
              <button
                onClick={requestFinalReview}
                disabled={doingFinal}
                className="w-full bg-purple-600 hover:bg-purple-500 disabled:opacity-50 text-white font-medium py-3 rounded-xl text-sm transition"
              >
                {doingFinal ? 'Claude is reviewing all steps...' : '🔍 Run Final Review →'}
              </button>
            )}
          </div>
        )}

        {/* ── Back to home ── */}
        <button
          onClick={() => router.push('/')}
          className="w-full bg-gray-900 border border-gray-800 hover:border-gray-600 text-gray-400 hover:text-white text-sm font-medium py-3 rounded-2xl transition"
        >
          ← Back to My Researches
        </button>

      </div>
    </main>
  )
}


