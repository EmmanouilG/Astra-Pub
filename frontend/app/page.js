'use client'
import { getStepCount, getStepsForType } from './lib/stepRegistry'
import { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import {
  getAllResearches,
  createResearch,
  deleteResearch,
  isTitleTaken,
} from './lib/researchStore'
import { API_BASE } from './lib/apiBase'
import InstallApp from './components/InstallApp'

// ── Helpers ───────────────────────────────────────────────────
function formatDate(ts) {
  return new Date(ts).toLocaleDateString('en-GB', {
    day: '2-digit', month: 'short', year: 'numeric'
  })
}

// Systematic Review label map — unchanged from the original, kept exactly
// as-is so existing Systematic Review research is unaffected. Every other
// research type reads its real per-type label from stepRegistry.js instead
// (e.g. an RCT's step 2 is "Trial registration...", not "PROSPERO Registration").
function stepLabel(n, researchTypeKey) {
  if (researchTypeKey && researchTypeKey !== 'SYSTEMATIC_REVIEW') {
    const step = getStepsForType(researchTypeKey).find(s => s.number === n)
    if (step) return step.label
  }
  const labels = {
    1: 'Dialogue & Keywords',
    2: 'PROSPERO Registration',
    3: 'Innovation Audit',
    4: 'Research Setup',
    5: 'Playbook',
    6: 'Screening',
    7: 'Synthesizer',
    8: 'Quality Engine',
    9: 'Publication Packager',
  }
  return labels[n] || `Step ${n}`
}

// ── Confirm delete modal ──────────────────────────────────────
function DeleteModal({ title, onConfirm, onCancel }) {
  return (
    <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-50 px-4">
      <div className="bg-gray-900 border border-red-800 rounded-2xl p-6 max-w-sm w-full space-y-4">
        <h2 className="text-white font-semibold text-lg">Delete Research?</h2>
        <p className="text-gray-400 text-sm leading-relaxed">
          This will permanently delete <span className="text-white font-medium">"{title}"</span> and all its saved data. This cannot be undone.
        </p>
        <div className="flex gap-3 pt-2">
          <button
            onClick={onCancel}
            className="flex-1 bg-gray-800 hover:bg-gray-700 text-white text-sm font-medium py-2.5 rounded-xl transition"
          >
            Cancel
          </button>
          <button
            onClick={onConfirm}
            className="flex-1 bg-red-600 hover:bg-red-500 text-white text-sm font-medium py-2.5 rounded-xl transition"
          >
            Delete
          </button>
        </div>
      </div>
    </div>
  )
}

// ── Main page ─────────────────────────────────────────────────
export default function Home() {
  const [researches, setResearches]     = useState([])
  const [showNew, setShowNew]           = useState(false)
  const [newTitle, setNewTitle]         = useState('')
  const [newDesc, setNewDesc]           = useState('')
  const [titleError, setTitleError]     = useState('')
  const [creating, setCreating]         = useState(false)
  const [deleteTarget, setDeleteTarget] = useState(null)
  const router = useRouter()

  // Load saved researches on mount
  useEffect(() => {
    setResearches(getAllResearches())
  }, [])

  // ── Create new research ──────────────────────────────────────
  const handleCreate = async () => {
    const title = newTitle.trim()
    if (!title) { setTitleError('Please enter a title.'); return }
    if (isTitleTaken(title)) {
      setTitleError('A research with this title already exists. Please use a different title.')
      return
    }

    setCreating(true)
    const result = createResearch(title)

    if (result.error) {
      setTitleError(result.error)
      setCreating(false)
      return
    }

    const research = result.research

    // Starting a new research starts clean: wipe any in-progress per-step caches
    // a previous research left in sessionStorage (it isn't namespaced per-research
    // the way localStorage is), so nothing leaks into this one. The old research's
    // permanent record in localStorage is untouched, so it stays on the home list.
    // Mirrors the delete handler, which already clears sessionStorage for the same
    // reason. Clear FIRST, then set this research's fresh keys below.
    sessionStorage.clear()

    // Save initial home form data to sessionStorage for the chat page
    sessionStorage.setItem('active_research_id', research.id)
    sessionStorage.setItem('home_input', JSON.stringify({
      title,
      description: newDesc.trim()
    }))

    // Start the dialogue on the API
    try {
      const res = await fetch(`${API_BASE}/dialogue/start`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({
          user_input: `Title: ${title}\n\nDescription: ${newDesc.trim()}`
        })
      })
      const data = await res.json()

      sessionStorage.setItem('dialogue', JSON.stringify({
        messages:     data.messages,
        summary:      data.summary,
        ready:        data.ready,
        last_message: data.last_message,
        title,
        description:  newDesc.trim()
      }))

      router.push('/chat')
    } catch {
      setTitleError('Could not connect to Astra-Pub API. Make sure it is running on port 8000.')
      setCreating(false)
    }
  }

  // ── Continue existing research ───────────────────────────────
  const handleContinue = (research) => {
    sessionStorage.setItem('active_research_id', research.id)

    // Restore the last known state into sessionStorage
    // so existing pages can still read from it
    if (research.data.dialogue) {
      sessionStorage.setItem('dialogue', JSON.stringify(research.data.dialogue))
      if (research.data.dialogue.summary) {
        sessionStorage.setItem('summary', JSON.stringify(research.data.dialogue.summary))
        sessionStorage.setItem('final_summary', JSON.stringify(research.data.dialogue.summary))
      }
    }
    if (research.data.audit)
      sessionStorage.setItem('audit', JSON.stringify(research.data.audit))
    if (research.data.select)
      sessionStorage.setItem('select', JSON.stringify(research.data.select))
    if (research.data.playbook)
      sessionStorage.setItem('playbook', JSON.stringify(research.data.playbook))
    if (research.data.screening)
      sessionStorage.setItem('screening', JSON.stringify(research.data.screening))
    if (research.data.synthesizer)
      sessionStorage.setItem('synthesizer', JSON.stringify(research.data.synthesizer))
    if (research.data.quality)
      sessionStorage.setItem('quality', JSON.stringify(research.data.quality))
    if (research.data.packager)
      sessionStorage.setItem('packager', JSON.stringify(research.data.packager))

    router.push('/playbook')
  }

  // ── Delete ───────────────────────────────────────────────────
  const handleDelete = () => {
    if (!deleteTarget) return
    deleteResearch(deleteTarget.id)
    // Deleting a research means starting clean — clear all in-progress session
    // state too, not just the permanent record, so nothing leaks into the next
    // research (sessionStorage isn't namespaced per-research like localStorage is).
    sessionStorage.clear()
    setResearches(getAllResearches())
    setDeleteTarget(null)
  }

  // ── Progress bar ─────────────────────────────────────────────
  const progressPercent = (research) => {
  const total     = getStepCount(research.researchTypeKey || 'SYSTEMATIC_REVIEW')
  const completed = Math.min(research.completedSteps.length, total)
  return Math.round((completed / total) * 100)
  }

  const lastCompletedLabel = (research) => {
    if (research.completedSteps.length === 0) return 'Not started'
    const last = Math.max(...research.completedSteps)
    return `Last completed: ${stepLabel(last, research.researchTypeKey)}`
  }

  return (
    <main className="min-h-screen bg-gray-950 text-white px-4 py-10">
      {deleteTarget && (
        <DeleteModal
          title={deleteTarget.title}
          onConfirm={handleDelete}
          onCancel={() => setDeleteTarget(null)}
        />
      )}

      <div className="max-w-2xl mx-auto space-y-8">

        {/* ── Header ── */}
        <div className="text-center space-y-2">
          <h1 className="text-4xl font-bold tracking-tight">Astra-Pub</h1>
          <p className="text-gray-400 text-sm">
            AI-powered research orchestration framework
          </p>
        </div>

        {/* ── Saved researches ── */}
        {researches.length > 0 && (
          <div className="space-y-3">
            <h2 className="text-sm font-medium text-gray-400 px-1">My Researches</h2>
            {researches.map(r => {
              const pct = progressPercent(r)
              return (
                <div
                  key={r.id}
                  className="bg-gray-900 border border-gray-800 rounded-2xl p-5 space-y-3"
                >
                  {/* Title + delete */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex-1 min-w-0">
                      <p className="text-white font-semibold text-sm leading-snug truncate">
                        {r.title}
                      </p>
                      <p className="text-gray-500 text-xs mt-0.5">
                        Created {formatDate(r.createdAt)} · Updated {formatDate(r.lastUpdated)}
                      </p>
                    </div>
                    <button
                      onClick={() => setDeleteTarget(r)}
                      className="text-gray-600 hover:text-red-400 text-xs transition shrink-0 mt-0.5"
                    >
                      Delete
                    </button>
                  </div>

                  {/* Progress bar */}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <p className="text-gray-500 text-xs">{lastCompletedLabel(r)}</p>
                      <p className="text-blue-400 text-xs font-medium">{pct}%</p>
                    </div>
                    <div className="w-full bg-gray-800 rounded-full h-1.5">
                      <div
                        className="bg-blue-500 h-1.5 rounded-full transition-all"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>

                  {/* Step dots */}
                  <div className="flex gap-1.5">
                    {Array.from({ length: getStepCount(r.researchTypeKey || 'SYSTEMATIC_REVIEW') }, (_, i) => {
                      const stepNum   = i + 1
                      const completed = r.completedSteps.includes(stepNum)
                      const current   = r.currentStep === stepNum
                      return (
                        <div
                          key={stepNum}
                          title={stepLabel(stepNum, r.researchTypeKey)}
                          className={`w-2 h-2 rounded-full transition-all ${
                            completed ? 'bg-green-500' :
                            current   ? 'bg-blue-400'  :
                            'bg-gray-700'
                          }`}
                        />
                      )
                    })}
                  </div>

                  {/* Continue button */}
                  <button
                    onClick={() => handleContinue(r)}
                    className="w-full bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium py-2.5 rounded-xl transition"
                  >
                    Continue Research →
                  </button>
                </div>
              )
            })}
          </div>
        )}

        {/* ── New research form ── */}
        {showNew ? (
          <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-5">
            <div className="flex items-center justify-between">
              <h2 className="text-white font-semibold">New Research</h2>
              <button
                onClick={() => { setShowNew(false); setNewTitle(''); setNewDesc(''); setTitleError('') }}
                className="text-gray-500 hover:text-white text-xs transition"
              >
                Cancel
              </button>
            </div>

            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-300 mb-1.5">
                  Research Title <span className="text-red-400">*</span>
                </label>
                <input
                  type="text"
                  value={newTitle}
                  onChange={e => { setNewTitle(e.target.value); setTitleError('') }}
                  placeholder="e.g. Mediterranean diet and cardiovascular risk in adults aged 40–70"
                  className="w-full bg-gray-800 border border-gray-700 rounded-xl px-4 py-3 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-blue-500"
                />
                {titleError && (
                  <p className="text-red-400 text-xs mt-1.5">{titleError}</p>
                )}
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-300 mb-1.5">
                  Description <span className="text-gray-500 font-normal">(optional)</span>
                </label>
                <textarea
                  value={newDesc}
                  onChange={e => setNewDesc(e.target.value)}
                  rows={3}
                  placeholder="Explain your research idea, goal, and what you hope to achieve..."
                  className="w-full bg-gray-800 border border-gray-700 rounded-xl px-4 py-3 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-blue-500 resize-none"
                />
              </div>
            </div>

            <button
              onClick={handleCreate}
              disabled={creating}
              className="w-full bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white font-medium py-3 rounded-xl text-sm transition"
            >
              {creating ? 'Starting Research...' : 'Start Research →'}
            </button>
          </div>
        ) : (
          <button
            onClick={() => setShowNew(true)}
            className="w-full bg-gray-900 border border-gray-700 hover:border-blue-500 text-white font-medium py-4 rounded-2xl text-sm transition"
          >
            + Start New Research
          </button>
        )}

        <InstallApp />

        <p className="text-center text-gray-600 text-xs">
          European University Cyprus · MSc AI · Astra-Pub v2.0
        </p>

      </div>
    </main>
  )
}
