'use client'
import { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { getResearch } from '../lib/researchStore'
import { getStepsForType, getTypeMeta } from '../lib/stepRegistry'

// Default research type if none is set on the research yet.
const DEFAULT_TYPE = 'SYSTEMATIC_REVIEW'

export default function Playbook() {
  const [research, setResearch]   = useState(null)
  const [steps, setSteps]         = useState([])
  const [typeMeta, setTypeMeta]   = useState(null)
  const [completed, setCompleted] = useState([])
  const [activeTab, setActiveTab] = useState('steps')
  const [playbook, setPlaybook]   = useState(null) // for sections/requirements tabs
  const [loading, setLoading]     = useState(true)

  const router = useRouter()

  const load = () => {
    const id = sessionStorage.getItem('active_research_id')
    if (!id) { router.push('/'); return }

    const r = getResearch(id)
    if (!r) { router.push('/'); return }
    setResearch(r)
    setCompleted(r.completedSteps || [])

    // Determine research type → load its step list from the registry
    const typeKey = r.researchTypeKey || DEFAULT_TYPE
    setSteps(getStepsForType(typeKey))
    setTypeMeta(getTypeMeta(typeKey))

    // Keep the backend-loaded playbook (sections/requirements reference) if present
    const stored = sessionStorage.getItem('playbook')
    if (stored) {
      try { setPlaybook(JSON.parse(stored)) } catch { /* ignore */ }
    } else if (r.data?.playbook) {
      setPlaybook(r.data.playbook)
    }

    setLoading(false)
  }

  useEffect(() => { load() }, [])

  // Recompute status whenever the page regains focus (e.g. returning from a step page)
  useEffect(() => {
    const onFocus = () => load()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [])

  // Status for a given step number, based on completed steps + sequential gating.
  const statusFor = (stepNumber) => {
    if (completed.includes(stepNumber)) return 'completed'
    // current = all previous steps complete
    const allPrevDone = steps
      .filter(s => s.number < stepNumber)
      .every(s => completed.includes(s.number))
    return allPrevDone ? 'current' : 'locked'
  }

  const goToStep = (step) => {
    // Persist which step we're entering so the target page can read context if needed
    sessionStorage.setItem('active_step_number', String(step.number))
    router.push(step.page)
  }

  if (loading) return (
    <main className="min-h-screen bg-gray-950 text-white flex items-center justify-center">
      <p className="text-gray-400">Loading playbook...</p>
    </main>
  )

  const total       = steps.length
  const doneCount   = steps.filter(s => completed.includes(s.number)).length
  const progressPct = total ? Math.round((doneCount / total) * 100) : 0
  const allDone     = total > 0 && doneCount === total

  return (
    <main className="min-h-screen bg-gray-950 text-white px-4 py-10">
      <div className="max-w-3xl mx-auto space-y-6">

        {/* Header */}
        <div>
          <p className="text-blue-400 text-xs font-medium uppercase tracking-widest mb-1">Methodology Protocol</p>
          <h1 className="text-2xl font-bold mb-1">{typeMeta?.label || 'Research'} — Steps</h1>
          <p className="text-gray-400 text-sm">
            Complete each step in order. Each step is verified by Claude (peer review) before the next unlocks.
          </p>
        </div>

        {/* Progress card */}
        <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6">
          <div className="flex items-start justify-between mb-3">
            <div>
              <p className="text-blue-400 text-xs font-medium uppercase tracking-wide mb-1">Active Protocol</p>
              <h2 className="text-xl font-bold">{typeMeta?.label}</h2>
              <p className="text-gray-400 text-sm mt-1">{typeMeta?.checklist}</p>
            </div>
            <div className="text-right">
              <p className="text-2xl font-bold text-blue-400">{progressPct}%</p>
              <p className="text-xs text-gray-500">{doneCount}/{total} steps</p>
            </div>
          </div>
          <div className="w-full bg-gray-800 rounded-full h-1.5 mt-2">
            <div className="bg-blue-500 h-1.5 rounded-full transition-all" style={{ width: `${progressPct}%` }} />
          </div>
        </div>

        {/* Tabs */}
        <div className="flex gap-2">
          {['steps', 'sections', 'requirements'].map(tab => (
            <button key={tab} onClick={() => setActiveTab(tab)}
              className={`px-4 py-2 rounded-xl text-sm font-medium transition capitalize ${
                activeTab === tab ? 'bg-blue-600 text-white' : 'bg-gray-900 text-gray-400 hover:text-white border border-gray-800'
              }`}>
              {tab}
            </button>
          ))}
        </div>

        {/* Steps tab — the navigator */}
        {activeTab === 'steps' && (
          <div className="space-y-3">
            {steps.map(step => {
              const status = statusFor(step.number)
              const styles = {
                completed: 'border-green-700 bg-green-950/20',
                current:   'border-blue-600 bg-blue-950/20',
                locked:    'border-gray-800 bg-gray-900/50 opacity-50',
              }[status]
              const dot = {
                completed: 'bg-green-500 text-white',
                current:   'bg-blue-600 text-white',
                locked:    'bg-gray-700 text-gray-500',
              }[status]

              const clickable = status !== 'locked'

              return (
                <div key={step.number} className={`rounded-2xl border transition ${styles}`}>
                  <div
                    className={`flex items-center gap-4 p-4 ${clickable ? 'cursor-pointer' : ''}`}
                    onClick={clickable ? () => goToStep(step) : undefined}
                  >
                    <div className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 text-xs font-bold ${dot}`}>
                      {status === 'completed' ? '✓' : step.number}
                    </div>
                    <div className="flex-1">
                      <p className={`text-sm font-medium ${status === 'locked' ? 'text-gray-600' : 'text-white'}`}>
                        {step.label}
                      </p>
                    </div>
                    {status === 'completed' && <span className="text-xs text-green-400">✓ Complete — review</span>}
                    {status === 'current'   && <span className="text-xs text-blue-400 font-medium">Continue →</span>}
                    {status === 'locked'    && <span className="text-xs text-gray-700">🔒</span>}
                  </div>
                </div>
              )
            })}

            {/* Final peer review (appears when all steps complete) */}
            <div className={`rounded-2xl border p-5 ${allDone ? 'border-purple-700 bg-purple-950/20' : 'border-gray-800 bg-gray-900/50 opacity-50'}`}>
              <div className="flex items-center gap-4">
                <div className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 text-xs font-bold ${allDone ? 'bg-purple-600 text-white' : 'bg-gray-700 text-gray-500'}`}>
                  ★
                </div>
                <div className="flex-1">
                  <p className={`text-sm font-medium ${allDone ? 'text-white' : 'text-gray-600'}`}>
                    Final Peer Review — full {typeMeta?.label} check
                  </p>
                  <p className="text-xs text-gray-500 mt-0.5">
                    {allDone ? 'All steps complete. Run the final review of the whole review.' : 'Unlocks when all steps are complete.'}
                  </p>
                </div>
                {allDone
                  ? <span className="text-xs text-purple-300 font-medium">Coming soon</span>
                  : <span className="text-xs text-gray-700">🔒</span>}
              </div>
            </div>
          </div>
        )}

        {/* Sections tab */}
        {activeTab === 'sections' && (
          <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6">
            <p className="text-xs text-gray-500 mb-4">Required manuscript sections per {typeMeta?.checklist}.</p>
            {playbook?.sections?.length > 0 ? (
              <div className="space-y-2">
                {playbook.sections.map((section, i) => (
                  <div key={i} className="flex items-center gap-3 py-2 border-b border-gray-800 last:border-0">
                    <span className="text-gray-600 text-xs w-5 shrink-0">{i + 1}</span>
                    <span className="text-gray-200 text-sm">{section}</span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-gray-500 text-sm">Section list will appear once the playbook is loaded.</p>
            )}
          </div>
        )}

        {/* Requirements tab */}
        {activeTab === 'requirements' && (
          <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6">
            <p className="text-xs text-gray-500 mb-4">Framework-specific requirements.</p>
            {playbook?.framework_steps?.length > 0 ? (
              <div className="space-y-3">
                {playbook.framework_steps.map((step, i) => (
                  <div key={i} className="flex gap-3 py-2 border-b border-gray-800 last:border-0">
                    <span className="text-green-400 shrink-0">→</span>
                    <span className="text-gray-300 text-sm leading-relaxed">{step}</span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-gray-500 text-sm">No additional requirements.</p>
            )}
          </div>
        )}

        {/* Back */}
        <button onClick={() => router.push('/select')}
          className="w-full bg-gray-900 border border-gray-800 hover:border-gray-600 text-gray-400 hover:text-white text-sm font-medium py-3 rounded-2xl transition">
          ← Back to Setup
        </button>

      </div>
    </main>
  )
}