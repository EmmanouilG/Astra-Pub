'use client'
import { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { getResearch } from '../lib/researchStore'
import { getStepsForType, getTypeMeta } from '../lib/stepRegistry'

const DEFAULT_TYPE = 'SYSTEMATIC_REVIEW'

const DB_LABELS = {
  pubmed:           'PubMed',
  semantic_scholar: 'Semantic Scholar',
  scopus:           'Scopus',
  cochrane:         'Cochrane Library',
  openalex:         'OpenAlex',
  europe_pmc:       'Europe PMC',
  arxiv:            'arXiv',
  web_of_science:   'Web of Science',
  ieee:             'IEEE Xplore',
  acm:              'ACM Digital Library',
  embase:           'Embase',
  psycinfo:         'PsycINFO',
  eric:             'ERIC',
  cinahl:           'CINAHL',
  business_source:  'Business Source',
}

export default function Playbook() {
  const [research, setResearch]             = useState(null)
  const [steps, setSteps]                   = useState([])
  const [typeMeta, setTypeMeta]             = useState(null)
  const [completed, setCompleted]           = useState([])
  const [staleCount, setStaleCount]         = useState(0)
  const [activeTab, setActiveTab]           = useState('steps')
  const [playbook, setPlaybook]             = useState(null)
  const [selectedDatabases, setSelectedDatabases] = useState([])
  const [loading, setLoading]               = useState(true)

  const router = useRouter()

  const load = () => {
    const id = sessionStorage.getItem('active_research_id')
    if (!id) { router.push('/'); return }

    const r = getResearch(id)
    if (!r) { router.push('/'); return }
    setResearch(r)
    setCompleted(r.completedSteps || [])
    setStaleCount(Object.keys(r.staleSteps || {}).length)

    const typeKey = r.researchTypeKey || DEFAULT_TYPE
    setSteps(getStepsForType(typeKey))
    setTypeMeta(getTypeMeta(typeKey))

    const stored = sessionStorage.getItem('playbook')
    if (stored) {
      try { setPlaybook(JSON.parse(stored)) } catch { /* ignore */ }
    } else if (r.data?.playbook) {
      setPlaybook(r.data.playbook)
    }

    // The project's own saved choice comes first: sessionStorage is not
    // restored by Continue Research and can still hold another project's
    // choice from earlier in the same tab.
    const savedDbs = r.data?.databases?.selectedDatabases
    if (Array.isArray(savedDbs) && savedDbs.length > 0) {
      setSelectedDatabases(savedDbs)
    } else {
      const dbs = sessionStorage.getItem('selected_databases')
      if (dbs) {
        try { setSelectedDatabases(JSON.parse(dbs)) } catch { /* ignore */ }
      }
    }

    setLoading(false)
  }

  useEffect(() => { load() }, [])

  useEffect(() => {
    const onFocus = () => load()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [])

  const statusFor = (stepNumber) => {
    if (completed.includes(stepNumber)) return 'completed'
    const allPrevDone = steps
      .filter(s => s.number < stepNumber)
      .every(s => completed.includes(s.number))
    return allPrevDone ? 'current' : 'locked'
  }

  const goToStep = (step) => {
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
            Complete each step in order. At each step Claude can review your work against the reporting standard and give honest feedback. You decide whether to continue, or to revise and review again.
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

        {/* Cross-step staleness summary */}
        {staleCount > 0 && (
          <div className="bg-yellow-950/40 border border-yellow-700 rounded-2xl px-5 py-4">
            <p className="text-yellow-300 text-xs leading-relaxed">
              ⚠ {staleCount} step{staleCount > 1 ? 's have' : ' has'} upstream changes and may need review — open {staleCount > 1 ? 'them' : 'it'} to see details.
            </p>
          </div>
        )}

        {/* Databases searched */}
        {selectedDatabases.length > 0 && (
          <div className="bg-gray-900 border border-gray-800 rounded-2xl px-5 py-4">
            <p className="text-xs text-gray-500 mb-2 uppercase tracking-wide font-medium">Databases searched</p>
            <div className="flex flex-wrap gap-2">
              {selectedDatabases.map(db => (
                <span key={db} className="bg-gray-800 border border-gray-700 text-gray-300 text-xs px-3 py-1 rounded-lg">
                  {DB_LABELS[db] || db.replace(/_/g, ' ')}
                </span>
              ))}
            </div>
          </div>
        )}

        {/* SOP + Audit Trail links */}
        <div className="flex gap-3">
          <button onClick={() => router.push('/sop')}
            className="flex-1 bg-gray-900 border border-gray-800 hover:border-purple-600 hover:bg-purple-950/20 text-gray-400 hover:text-purple-300 text-sm font-medium py-3 rounded-2xl transition flex items-center justify-center gap-2">
            🔧 Tool Orchestrator SOP
          </button>
          <button onClick={() => router.push('/audit-trail')}
            className="flex-1 bg-gray-900 border border-gray-800 hover:border-blue-600 hover:bg-blue-950/20 text-gray-400 hover:text-blue-300 text-sm font-medium py-3 rounded-2xl transition flex items-center justify-center gap-2">
            📋 Audit Trail &amp; Ethics
          </button>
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

        {/* Steps tab */}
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

            {/* Final peer review */}
            {(() => {
              const finalReview = research?.reviews?.final
              const verdictStyles = {
                'READY FOR SUBMISSION': { border: 'border-green-700', bg: 'bg-green-950/20', dot: 'bg-green-600 text-white', badge: 'bg-green-800 text-green-200', icon: '✓' },
                'NOT YET READY':        { border: 'border-yellow-700', bg: 'bg-yellow-950/20', dot: 'bg-yellow-600 text-white', badge: 'bg-yellow-800 text-yellow-200', icon: '⚠' },
                'ERROR':                { border: 'border-red-800', bg: 'bg-red-950/20', dot: 'bg-red-700 text-white', badge: 'bg-red-800 text-red-200', icon: '✕' },
              }
              const v = finalReview ? (verdictStyles[finalReview.verdict] || verdictStyles['ERROR']) : null
              const cardClass = finalReview ? `${v.border} ${v.bg}` : allDone ? 'border-purple-700 bg-purple-950/20' : 'border-gray-800 bg-gray-900/50 opacity-50'
              const dotClass  = finalReview ? v.dot : allDone ? 'bg-purple-600 text-white' : 'bg-gray-700 text-gray-500'
              return (
                <div className={`rounded-2xl border p-5 ${cardClass}`}>
                  <div className="flex items-center gap-4">
                    <div className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 text-xs font-bold ${dotClass}`}>
                      {finalReview ? v.icon : '★'}
                    </div>
                    <div className="flex-1">
                      <p className={`text-sm font-medium ${finalReview || allDone ? 'text-white' : 'text-gray-600'}`}>
                        Final Peer Review — full {typeMeta?.label} check
                      </p>
                      <p className="text-xs text-gray-500 mt-0.5">
                        {finalReview
                          ? <span className={`inline-block px-2 py-0.5 rounded-full text-xs font-bold ${v.badge} mr-2`}>{finalReview.verdict}</span>
                          : null}
                        {finalReview
                          ? `Reviewed ${new Date(finalReview.timestamp).toLocaleString()}`
                          : allDone ? 'All steps complete. Run the final review of the whole review.' : 'Unlocks when all steps are complete.'}
                      </p>
                    </div>
                    {finalReview
                      ? <button onClick={() => router.push('/final-review')}
                          className="text-xs bg-gray-800 hover:bg-gray-700 border border-gray-700 text-white font-medium px-3 py-1.5 rounded-lg transition">
                          View Final Review →
                        </button>
                      : allDone
                      ? <button onClick={() => router.push('/final-review')}
                          className="text-xs bg-purple-600 hover:bg-purple-500 text-white font-medium px-3 py-1.5 rounded-lg transition">
                          Run Final Review →
                        </button>
                      : <span className="text-xs text-gray-700">🔒</span>}
                  </div>
                </div>
              )
            })()}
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

      </div>
    </main>
  )
}