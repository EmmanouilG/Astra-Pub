'use client'
import { usePathname, useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import { getResearch } from '../lib/researchStore'

// Systematic Review nav — kept as close to the original as possible so
// existing Systematic Review research is unaffected by the multi-type nav
// below. Registration is hardcoded "PROSPERO" here because Systematic
// Review is the one type where that's always correct (PROSPERO_REQUIRED_TYPES
// in researchStore.js). Phase numbers 1-9 below double as real playbook
// step numbers (markStepComplete() call sites elsewhere use these same
// values, e.g. registration/page.js:95 -> markStepComplete(id, 2)) — do not
// renumber any of them, that would silently break their green-checkmark
// progress tracking for in-progress research.
//
// "Databases" was missing entirely even though SR research does reach
// /database-selector via audit/page.js's flow, same as every other type —
// added here between Audit and Setup to match. Given phase 1-9 (and beyond,
// via the real playbook's own step numbers up to 13) are all already
// spoken for, phase: 100 is a deliberate sentinel that can never coincide
// with a real step number, so this entry never shows a (misleading) green
// checkmark — matching how GENERIC_PHASES' own Databases entry behaves for
// every other research type (isCompleted is disabled there entirely).
const SYSTEMATIC_REVIEW_PHASES = [
  { path: '/chat',              label: 'Dialogue',    phase: 1 },
  { path: '/registration',      label: 'PROSPERO',    phase: 2 },
  { path: '/audit',             label: 'Audit',       phase: 3 },
  { path: '/database-selector', label: 'Databases',   phase: 100 },
  { path: '/select',            label: 'Setup',       phase: 4 },
  { path: '/playbook',          label: 'Playbook',    phase: 5 },
  { path: '/screening',         label: 'Screening',   phase: 6 },
  { path: '/synthesizer',       label: 'Synthesizer', phase: 7 },
  { path: '/quality',           label: 'Quality',     phase: 8 },
  { path: '/packager',          label: 'Packager',    phase: 9 },
]

// Every other research type (RCT, Cohort Study, Meta-Analysis, Scoping
// Review, Umbrella Review): a short, accurate pre-methodology bar that
// mirrors the real page-to-page flow (chat -> audit -> database-selector
// -> select -> playbook). The dynamic, type-specific methodology steps
// (PICO, Registration, and beyond) are reached through Playbook itself,
// which already calls getStepsForType() and renders the right steps for
// whichever research type is active — so they aren't duplicated here.
const GENERIC_PHASES = [
  { path: '/chat',              label: 'Dialogue',   phase: 1 },
  { path: '/audit',             label: 'Audit',      phase: 2 },
  { path: '/database-selector', label: 'Databases',  phase: 3 },
  { path: '/select',            label: 'Setup',      phase: 4 },
  { path: '/playbook',          label: 'Playbook',   phase: 5 },
]

export default function NavHeader() {
  const pathname = usePathname()
  const router   = useRouter()
  const [completedSteps, setCompletedSteps] = useState([])
  const [researchTitle, setResearchTitle]   = useState('')
  const [researchTypeKey, setResearchTypeKey] = useState(null)

  // Load active research to know which steps are completed
  useEffect(() => {
    const id = sessionStorage.getItem('active_research_id')
    if (!id) return
    const r = getResearch(id)
    if (!r) return
    setCompletedSteps(r.completedSteps || [])
    setResearchTitle(r.title || '')
    setResearchTypeKey(r.researchTypeKey || null)
  }, [pathname])   // re-check on every page navigation

  // Don't show on home
  if (pathname === '/') return null

  // Research type isn't known yet (or is unset) -> default to the
  // Systematic Review nav, matching the pre-existing behavior exactly.
  const isSystematicReview = !researchTypeKey || researchTypeKey === 'SYSTEMATIC_REVIEW'
  const PHASES = isSystematicReview ? SYSTEMATIC_REVIEW_PHASES : GENERIC_PHASES

  const matchedIndex = PHASES.findIndex(p => p.path === pathname)
  // Once any methodology step is complete, the pre-Playbook generic phases
  // (Dialogue/Audit/Databases/Setup) become a record to review rather than
  // a live flow to re-run — but they stay navigable in any order. Each page
  // itself is responsible for rendering read-only once hasStarted (see
  // chat/audit/database-selector/select page.js) rather than the nav
  // blocking entry. Systematic Review's nav is untouched — its phase
  // numbers already track real per-step completion via markStepComplete,
  // a finer-grained model.
  const hasStarted = completedSteps.length > 0
  const isViewOnly = (phase) => !isSystematicReview && hasStarted && phase.path !== '/playbook'
  // Generic nav only: treat "not found" (dynamic playbook steps like PICO,
  // Registration, etc. aren't in this fixed 5-item list) OR "already
  // started" as being past every phase — otherwise landing back on, say,
  // Dialogue (index 0) after progress was made would collapse currentIndex
  // to 0 and lock out Audit/Databases/Setup/Playbook, even though the
  // researcher has already been through all of them.
  const currentIndex = (!isSystematicReview && (matchedIndex === -1 || hasStarted)) ? PHASES.length : matchedIndex

  // Whether a nav phase should show the green "done" checkmark. Databases
  // (/database-selector) has no completion number of its own — it never calls
  // markStepComplete, so it used a sentinel phase and always looked undone.
  // Treat it as done once the first methodology step is created: PICO = step 1
  // (pico/page.js marks step 1), i.e. the researcher has moved past database
  // selection into the review. SR nav only; other types keep the plain bar.
  const stepIsCompleted = (phase) => isSystematicReview && (
    phase.path === '/database-selector'
      ? completedSteps.includes(1)
      : completedSteps.includes(phase.phase)
  )

  const handlePhaseClick = (phase, index) => {
    // Can navigate to a phase if:
    // - it is the current phase, OR
    // - its step is completed, OR
    // - it is a previous phase (already visited)
    const isCompleted  = stepIsCompleted(phase)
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

        {/* Logo — always goes Home, where the research list and Delete
            buttons live. Playbook is already its own tab in this nav, so
            nothing is lost — this just restores a way back to Home once a
            research is active. */}
        <button
          onClick={() => router.push('/')}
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
            const isCompleted = stepIsCompleted(phase)
            const isPast      = i < currentIndex
            const isClickable = isCurrent || isCompleted || isPast
            const isFuture    = !isCurrent && !isCompleted && !isPast
            const viewOnly    = isViewOnly(phase)

            return (
              <button
                key={phase.path}
                onClick={() => handlePhaseClick(phase, i)}
                disabled={isFuture}
                title={viewOnly ? 'View only — methodology work has already started' : isFuture ? 'Complete previous steps to unlock' : phase.label}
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
                {viewOnly && !isCurrent && <span className="text-gray-500 text-xs">👁</span>}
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
