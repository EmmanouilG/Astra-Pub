'use client'
import { usePathname, useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import { getResearch } from '../lib/researchStore'

const PHASES = [
  { path: '/chat',        label: 'Dialogue',    phase: 1 },
  { path: '/prospero',   label: 'PROSPERO',    phase: 2 },
  { path: '/audit',      label: 'Audit',       phase: 3 },
  { path: '/select',     label: 'Setup',       phase: 4 },
  { path: '/playbook',   label: 'Playbook',    phase: 5 },
  { path: '/screening',  label: 'Screening',   phase: 6 },
  { path: '/synthesizer',label: 'Synthesizer', phase: 7 },
  { path: '/quality',    label: 'Quality',     phase: 8 },
  { path: '/packager',   label: 'Packager',    phase: 9 },
]

export default function NavHeader() {
  const pathname = usePathname()
  const router   = useRouter()
  const [completedSteps, setCompletedSteps] = useState([])
  const [researchTitle, setResearchTitle]   = useState('')

  // Load active research to know which steps are completed
  useEffect(() => {
    const id = sessionStorage.getItem('active_research_id')
    if (!id) return
    const r = getResearch(id)
    if (!r) return
    setCompletedSteps(r.completedSteps || [])
    setResearchTitle(r.title || '')
  }, [pathname])   // re-check on every page navigation

  // Don't show on home or dashboard
  if (pathname === '/' || pathname === '/dashboard') return null

  const currentIndex = PHASES.findIndex(p => p.path === pathname)

  const handlePhaseClick = (phase, index) => {
    // Can navigate to a phase if:
    // - it is the current phase, OR
    // - its step is completed, OR
    // - it is a previous phase (already visited)
    const stepNumber   = phase.phase
    const isCompleted  = completedSteps.includes(stepNumber)
    const isPast       = index < currentIndex
    const isCurrent    = pathname === phase.path

    if (isCurrent || isCompleted || isPast) {
      router.push(phase.path)
    }
    // Locked phases: do nothing
  }

  return (
    <nav className="bg-gray-900 border-b border-gray-800 px-4 py-3">
      <div className="max-w-5xl mx-auto flex items-center gap-4">

        {/* Logo — always goes to dashboard if research active, else home */}
        <button
          onClick={() => {
            const id = sessionStorage.getItem('active_research_id')
            router.push(id ? '/dashboard' : '/')
          }}
          className="text-white font-bold text-sm shrink-0 hover:text-blue-400 transition"
        >
          Astra-Pub
        </button>

        {/* Research title (truncated) */}
        {researchTitle && (
          <>
            <div className="h-4 w-px bg-gray-700 shrink-0" />
            <span className="text-gray-500 text-xs truncate max-w-32 shrink-0">
              {researchTitle}
            </span>
          </>
        )}

        {/* Divider */}
        <div className="h-4 w-px bg-gray-700 shrink-0" />

        {/* Phase indicators */}
        <div className="flex items-center gap-1 overflow-x-auto scrollbar-hide">
          {PHASES.map((phase, i) => {
            const isCurrent   = pathname === phase.path
            const isCompleted = completedSteps.includes(phase.phase)
            const isPast      = i < currentIndex
            const isClickable = isCurrent || isCompleted || isPast
            const isFuture    = !isCurrent && !isCompleted && !isPast

            return (
              <button
                key={phase.path}
                onClick={() => handlePhaseClick(phase, i)}
                disabled={isFuture}
                title={isFuture ? 'Complete previous steps to unlock' : phase.label}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition shrink-0 ${
                  isCurrent
                    ? 'bg-blue-600 text-white'
                    : isCompleted
                    ? 'text-green-400 hover:bg-gray-800 cursor-pointer'
                    : isPast
                    ? 'text-gray-400 hover:text-white hover:bg-gray-800 cursor-pointer'
                    : 'text-gray-700 cursor-not-allowed'
                }`}
              >
                <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                  isCurrent   ? 'bg-white'      :
                  isCompleted ? 'bg-green-400'  :
                  isPast      ? 'bg-gray-500'   :
                  'bg-gray-700'
                }`} />
                {phase.label}
                {isCompleted && !isCurrent && (
                  <span className="text-green-400 text-xs">✓</span>
                )}
              </button>
            )
          })}
        </div>

      </div>
    </nav>
  )
}
