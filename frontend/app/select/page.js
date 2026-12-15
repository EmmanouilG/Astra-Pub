'use client'
import { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import {
  saveStepData,
  markStepComplete,
  getResearch,
  requiresProspero,
  updateResearch,
} from '../lib/researchStore'
import { API_BASE } from '../lib/apiBase'

const FRAMEWORKS = [
  { key: '1', id: 'PUBLICATION', label: 'Publication',       desc: 'Independent research for journal submission',    icon: '📄' },
  { key: '2', id: 'BSC',         label: 'BSc Project',       desc: 'Undergraduate thesis or final year project',    icon: '🎓' },
  { key: '3', id: 'MSC',         label: 'MSc Thesis',        desc: "Master's degree thesis or research project",    icon: '🎓' },
  { key: '4', id: 'PHD',         label: 'PhD Dissertation',  desc: 'Doctoral research dissertation',                icon: '🎓' },
  { key: '5', id: 'GRANT',       label: 'Grant Application', desc: 'Horizon Europe, NIH, or other funding',         icon: '💰' },
]

const RESEARCH_TYPES = [
  { key: '1', id: 'SYSTEMATIC_REVIEW', label: 'Systematic Review',  checklist: 'PRISMA 2020',         color: 'blue',   prospero: true  },
  { key: '2', id: 'META_ANALYSIS',     label: 'Meta-Analysis',      checklist: 'PRISMA 2020 + MOOSE', color: 'purple', prospero: true  },
  { key: '3', id: 'SCOPING_REVIEW',    label: 'Scoping Review',     checklist: 'PRISMA-ScR 2018',     color: 'teal',   prospero: false },
  { key: '4', id: 'UMBRELLA_REVIEW',   label: 'Umbrella Review',    checklist: 'PRIOR 2022',          color: 'orange', prospero: true  },
  { key: '5', id: 'RCT',               label: 'RCT Protocol',       checklist: 'SPIRIT 2025',         color: 'green',  prospero: false },
  { key: '6', id: 'COHORT_STUDY',      label: 'Cohort Study',       checklist: 'STROBE 2007',         color: 'red',    prospero: false },
  { key: '7', id: 'RCT_COMPLETED',     label: 'Completed RCT',      checklist: 'CONSORT 2025',        color: 'emerald', prospero: false },
]

const colorMap = {
  blue:   'border-blue-500 bg-blue-950 text-blue-300',
  purple: 'border-purple-500 bg-purple-950 text-purple-300',
  teal:   'border-teal-500 bg-teal-950 text-teal-300',
  orange: 'border-orange-500 bg-orange-950 text-orange-300',
  green:  'border-green-500 bg-green-950 text-green-300',
  red:    'border-red-500 bg-red-950 text-red-300',
  emerald:'border-emerald-500 bg-emerald-950 text-emerald-300',
}

export default function RouterPage() {
  const [framework, setFramework]       = useState(null)
  const [researchType, setResearchType] = useState(null)
  const [confirmed, setConfirmed]       = useState(false)
  const [loading, setLoading]           = useState(false)
  const [prosperoWarning, setProsperoWarning] = useState(false)
  // Locked once methodology work has actually started — the framework/type
  // choice becomes a record to review, not a form to resubmit (resubmitting
  // re-fetches /playbook/load and silently overwrites the active playbook).
  const [hasStarted, setHasStarted]     = useState(false)
  const router = useRouter()

  useEffect(() => {
    const id = sessionStorage.getItem('active_research_id')
    if (!id) return
    const r = getResearch(id)
    setHasStarted((r?.completedSteps?.length || 0) > 0)
    if (!r?.data?.select) return
    const saved = r.data.select
    if (saved.framework_key)     setFramework(saved.framework_key)
    if (saved.research_type_key) setResearchType(saved.research_type_key)
    // data.select is only ever written after handleProceed, which itself
    // requires confirmed === true — so successfully restoring it means it
    // was confirmed when saved.
    setConfirmed(true)
  }, [])

  useEffect(() => {
    if (!researchType) { setProsperoWarning(false); return }
    const rt = RESEARCH_TYPES.find(r => r.key === researchType)
    if (!rt?.prospero) { setProsperoWarning(false); return }
    const id = sessionStorage.getItem('active_research_id')
    if (!id) { setProsperoWarning(true); return }
    const r = getResearch(id)
    const prosperoComplete = r?.completedSteps?.includes(2)
    setProsperoWarning(!prosperoComplete)
  }, [researchType])

  // Reset confirmation only on an actual user click (see onClick handlers
  // below), not via a blanket effect — a reactive effect watching
  // [framework, researchType] can't tell a user's click apart from the
  // restore-on-mount effect above also setting those same two values, and
  // unchecks the box every time an already-confirmed selection is reloaded.

  const selectedFramework    = FRAMEWORKS.find(f => f.key === framework)
  const selectedResearchType = RESEARCH_TYPES.find(r => r.key === researchType)

  const handleProceed = async () => {
    if (!framework || !researchType || !confirmed) return
    setLoading(true)
    try {
      const res = await fetch(`${API_BASE}/playbook/load`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ framework_key: framework, research_type_key: researchType })
      })
      const playbook = await res.json()
      sessionStorage.setItem('playbook', JSON.stringify(playbook))

      const id = sessionStorage.getItem('active_research_id')
      if (id) {
        const selectData = {
          framework_key:       framework,
          research_type_key:   researchType,
          framework_label:     selectedFramework?.label,
          research_type_label: selectedResearchType?.label,
          checklist:           selectedResearchType?.checklist,
        }
        saveStepData(id, 'select', selectData)
        // Persist the playbook blob too — it carries research_id, which the
        // backend synthesizer/reporting/packager routes rely on to pick the
        // correct type-specific logic. Without this, it only ever lives in
        // sessionStorage and is lost on reload or "Continue Research",
        // silently falling back to SYSTEMATIC_REVIEW defaults for every
        // other research type.
        saveStepData(id, 'playbook', playbook)
        updateResearch(id, { researchTypeKey: selectedResearchType?.id })
        // NOTE: selecting framework/type is SETUP, not a methodology step.
        // It must NOT mark a methodology step complete — doing so polluted
        // the navigator's completedSteps and falsely unlocked later steps.
      }
      router.push('/playbook')
    } catch (err) { console.error(err) }
    setLoading(false)
  }

  return (
    <main className="min-h-screen bg-gray-950 text-white px-4 py-10">
      <div className="max-w-3xl mx-auto space-y-8">

        <div>
          <p className="text-blue-400 text-xs font-medium uppercase tracking-widest mb-1">Setup</p>
          <h1 className="text-2xl font-bold mb-1">Research Setup</h1>
          <p className="text-gray-400 text-sm">Select your framework and research type. This determines your methodology, reporting checklist, and all remaining steps.</p>
        </div>

        <div>
          <h2 className="text-sm font-medium text-gray-400 mb-3">What is this research for?</h2>
          <div className="grid grid-cols-1 gap-3">
            {FRAMEWORKS.map(fw => (
              <button key={fw.key} disabled={hasStarted} onClick={() => { setFramework(fw.key); setConfirmed(false) }}
                className={`flex items-center gap-4 px-5 py-4 rounded-xl border text-left transition ${
                  framework === fw.key ? 'border-blue-500 bg-blue-950' : 'border-gray-700 bg-gray-900 hover:border-gray-500'
                } ${hasStarted ? 'opacity-60 cursor-not-allowed hover:border-gray-700' : ''}`}>
                <span className="text-2xl">{fw.icon}</span>
                <div>
                  <p className="font-medium text-white">{fw.label}</p>
                  <p className="text-xs text-gray-400">{fw.desc}</p>
                </div>
                {framework === fw.key && <span className="ml-auto text-blue-400 text-lg">✓</span>}
              </button>
            ))}
          </div>
        </div>

        {framework && (
          <div>
            <h2 className="text-sm font-medium text-gray-400 mb-3">What type of research?</h2>
            <div className="grid grid-cols-2 gap-3">
              {RESEARCH_TYPES.map(rt => (
                <button key={rt.key} disabled={hasStarted} onClick={() => { setResearchType(rt.key); setConfirmed(false) }}
                  className={`px-5 py-4 rounded-xl border text-left transition ${
                    researchType === rt.key ? colorMap[rt.color] : 'border-gray-700 bg-gray-900 hover:border-gray-500'
                  } ${hasStarted ? 'opacity-60 cursor-not-allowed hover:border-gray-700' : ''}`}>
                  <p className="font-medium text-white mb-1">{rt.label}</p>
                  <p className="text-xs text-gray-400">{rt.checklist}</p>
                  {rt.prospero && <p className="text-xs text-blue-400 mt-1">PROSPERO registration recommended</p>}
                  {researchType === rt.key && <p className="text-xs mt-2 font-medium">✓ Selected</p>}
                </button>
              ))}
            </div>
          </div>
        )}

        {framework && researchType && (
          <div className="space-y-4">
            <div className="bg-gray-900 border border-gray-800 rounded-2xl p-5 space-y-3">
              <h2 className="text-sm font-medium text-white flex items-center gap-2">
                Your Selection
                {hasStarted && <span className="text-gray-500 text-xs font-normal">🔒 Locked — methodology work has already started</span>}
              </h2>
              <div className="space-y-2">
                {[
                  { label: 'Framework',          value: selectedFramework?.label },
                  { label: 'Research Type',       value: selectedResearchType?.label },
                  { label: 'Reporting Checklist', value: selectedResearchType?.checklist },
                  { label: 'PROSPERO registration',   value: selectedResearchType?.prospero ? 'Recommended — registration step applies' : 'Not applicable for this type' },
                ].map((row, i) => (
                  <div key={i} className="flex gap-4 py-2 border-b border-gray-800 last:border-0">
                    <span className="text-gray-500 text-xs w-36 shrink-0">{row.label}</span>
                    <span className={`text-sm ${row.label === 'PROSPERO registration' && selectedResearchType?.prospero ? 'text-blue-400' : 'text-gray-200'}`}>{row.value}</span>
                  </div>
                ))}
              </div>
            </div>

            <div onClick={() => { if (!hasStarted) setConfirmed(prev => !prev) }}
              className={`flex items-start gap-3 p-4 rounded-xl border transition ${hasStarted ? 'cursor-default' : 'cursor-pointer'} ${
                confirmed ? 'border-green-700 bg-green-950/40' : 'border-gray-700 bg-gray-900 hover:border-gray-500'
              }`}>
              <div className={`w-5 h-5 rounded border-2 flex items-center justify-center shrink-0 mt-0.5 transition ${
                confirmed ? 'border-green-500 bg-green-500' : 'border-gray-500'
              }`}>
                {confirmed && <span className="text-white text-xs">✓</span>}
              </div>
              <p className={`text-sm leading-relaxed ${confirmed ? 'text-green-200' : 'text-gray-300'}`}>
                I confirm that <span className="font-medium">{selectedResearchType?.label}</span> is the correct research type for my research question, and I understand that my manuscript must follow the <span className="font-medium">{selectedResearchType?.checklist}</span> reporting standard.
              </p>
            </div>

            {hasStarted ? (
              <button onClick={() => router.push('/playbook')}
                className="w-full bg-blue-600 hover:bg-blue-500 text-white font-medium py-4 rounded-xl text-sm transition">
                → Go to Playbook
              </button>
            ) : (
              <>
                <button onClick={handleProceed} disabled={!confirmed || loading}
                  className="w-full bg-blue-600 hover:bg-blue-500 disabled:opacity-50 disabled:cursor-not-allowed text-white font-medium py-4 rounded-xl text-sm transition">
                  {loading ? 'Loading playbook...' : 'Load Research Playbook & Continue →'}
                </button>
                {!confirmed && <p className="text-gray-600 text-xs text-center">Check the confirmation box above to proceed.</p>}
              </>
            )}
          </div>
        )}

      </div>
    </main>
  )
}