'use client'
import { getStepCount } from '../lib/stepRegistry'
import { useState, useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { saveStepData, markStepComplete, saveStepReview, getResearch, clearStale } from '../lib/researchStore'
import { STEP_LABELS } from '../lib/stepDependencies'
import { declarationsForExport, declarationsReviewText } from '../lib/declarations'
import { API_BASE } from '../lib/apiBase'

// Map the reporting step's camelCase PRISMA flow onto the packager's flow keys.
// ONE mapping for every place the packager loads the flow — previously three
// hand-copied versions disagreed (two never copied the database/register split,
// so the package recorded identified_databases: 0 next to identified: 355).
// `keepPrev` keeps a non-zero previous value when the reporting value is
// missing (cache-first loads); the API-failure fallback passes false.
// Full-text exclusion reasons are recorded on the SCREENING step — the
// source of truth. A reporting flow saved before reasons were carried over has
// none, so fall back to the screening step's list.
function withScreeningReasons(flow, research) {
  const own = Array.isArray(flow?.exclusionReasons) ? flow.exclusionReasons.filter(x => typeof x === 'string' && x.trim()) : []
  const fromScreening = Array.isArray(research?.data?.screening?.exclusionReasons)
    ? research.data.screening.exclusionReasons.filter(x => typeof x === 'string' && x.trim()) : []
  return { ...flow, exclusionReasons: own.length ? own : fromScreening }
}

function prismaFlowFromReporting(f, prev, keepPrev = true) {
  const pick = (v, old) => (v !== undefined && v !== null && v !== '' ? v : (keepPrev ? old : 0))
  const identified = pick(f.identified, prev.identified) || 0
  const registers  = pick(f.identifiedRegisters, prev.identified_registers) || 0
  return {
    ...prev,
    identified,
    identified_registers:   registers,
    identified_databases:   Math.max(0, identified - registers),
    otherMethodsIdentified: pick(f.otherMethodsIdentified, prev.otherMethodsIdentified) || 0,
    otherMethodsIncluded:   pick(f.otherMethodsIncluded, prev.otherMethodsIncluded) || 0,
    duplicates_removed:     pick(f.duplicatesRemoved, prev.duplicates_removed) || 0,
    removed_automation:     pick(f.removedAutomation, prev.removed_automation) || 0,
    removed_other:          pick(f.removedOther, prev.removed_other) || 0,
    screened:               pick(f.screened, prev.screened) || 0,
    excluded_title:         pick(f.excludedAbstract, prev.excluded_title) || 0,
    reports_not_retrieved:  pick(f.reportsNotRetrieved, prev.reports_not_retrieved) || 0,
    full_text:              pick(f.fullTextAssessed, prev.full_text) || 0,
    excluded_fulltext:      pick(f.excludedFullText, prev.excluded_fulltext) || 0,
    exclusion_reasons:      Array.isArray(f.exclusionReasons) ? f.exclusionReasons : (prev.exclusion_reasons || []),
    included:               pick(f.included, prev.included) || 0,
  }
}

function EditableField({ label, value, onSave, hint, rows = 4, mono = false }) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft]     = useState(value || '')
  const ref = useRef(null)
  useEffect(() => { if (editing) ref.current?.focus() }, [editing])
  const save = () => { onSave(draft.trim()); setEditing(false) }
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between">
        <p className="text-xs text-gray-500 font-medium">{label}</p>
        {!editing && <button onClick={() => { setDraft(value || ''); setEditing(true) }} className="text-xs text-blue-500 hover:text-blue-300 transition">Edit</button>}
      </div>
      {editing ? (
        <div className="space-y-2">
          <textarea ref={ref} value={draft} onChange={e => setDraft(e.target.value)} rows={rows} className={`w-full bg-gray-800 border border-blue-500 rounded-xl px-3 py-2 text-sm text-white focus:outline-none resize-y ${mono ? 'font-mono text-xs' : ''}`} />
          {hint && <p className="text-gray-600 text-xs">{hint}</p>}
          <div className="flex gap-2">
            <button onClick={save} className="bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium px-4 py-1.5 rounded-lg transition">Save</button>
            <button onClick={() => setEditing(false)} className="text-gray-500 hover:text-white text-xs transition">Cancel</button>
          </div>
        </div>
      ) : (
        <div className={`bg-gray-800 rounded-xl px-3 py-3 max-h-64 overflow-y-auto leading-relaxed ${mono ? 'font-mono text-xs text-green-300' : 'text-sm text-gray-200'}`}>
          <pre className="whitespace-pre-wrap font-sans">{value || <span className="text-gray-600 italic font-sans">Not defined</span>}</pre>
        </div>
      )}
    </div>
  )
}

function FlowNumber({ label, value, onChange, hint }) {
  return (
    <div className="space-y-1">
      <p className="text-xs text-gray-500">{label}</p>
      <input type="text" inputMode="numeric" value={value ? String(value) : ''}
        onChange={e => { const d = e.target.value.replace(/[^0-9]/g, ''); onChange(d === '' ? 0 : parseInt(d, 10)) }}
        placeholder="0"
        className="w-full bg-gray-800 border border-gray-700 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-blue-500" />
      {hint && <p className="text-gray-600 text-xs">{hint}</p>}
    </div>
  )
}

export default function Packager() {
  const [packager, setPackager]   = useState(null)
  const [loading, setLoading]     = useState(true)
  const [error, setError]         = useState('')
  const [activeTab, setActiveTab] = useState('manuscript')
  const [sections, setSections]   = useState({})
  const [isRCT, setIsRCT] = useState(false)
  const [researchTypeKey, setResearchTypeKey] = useState('SYSTEMATIC_REVIEW')
  const [flowNumbers, setFlowNumbers] = useState({ identified: 0, identified_databases: 0, identified_registers: 0, otherMethodsIdentified: 0, duplicates_removed: 0, removed_automation: 0, removed_other: 0, exclusion_reasons: [], screened: 0, excluded_title: 0, reports_not_retrieved: 0, full_text: 0, excluded_fulltext: 0, included: 0, otherMethodsIncluded: 0 })
  // RCT — planned/target participant flow, carried over from the reporting step
  const [rctFlowNumbers, setRctFlowNumbers] = useState({
    assessedEligibility: 0, excludedPreRandomisation: 0, randomised: 0,
    allocatedIntervention: 0, allocatedComparator: 0,
    lostFollowUpIntervention: 0, lostFollowUpComparator: 0,
    analysedIntervention: 0, analysedComparator: 0,
  })
  // Cohort Study — STROBE participant flow, carried over from the reporting step
  const [cohortFlowNumbers, setCohortFlowNumbers] = useState({
    assessedEligibility: 0, excludedIneligible: 0,
    enrolledExposed: 0, enrolledUnexposed: 0,
    lostFollowUpExposed: 0, lostFollowUpUnexposed: 0,
    analysedExposed: 0, analysedUnexposed: 0,
  })
  const isUmbrella = researchTypeKey === 'UMBRELLA_REVIEW'
  const isScoping = researchTypeKey === 'SCOPING_REVIEW'
  const isCohort = researchTypeKey === 'COHORT_STUDY'
  const isMeta = researchTypeKey === 'META_ANALYSIS'
  // Completed RCT (CONSORT) shares the participant-flow shape with the RCT
  // protocol (isRctAny) but uses the CONSORT checklist/labels.
  const isRctCompleted = researchTypeKey === 'RCT_COMPLETED'
  const isRctAny = isRCT || isRctCompleted
  const checklistName = isUmbrella ? 'PRIOR 2022' : isScoping ? 'PRISMA-ScR 2018' : isRctCompleted ? 'CONSORT 2025' : isRCT ? 'SPIRIT 2025' : isCohort ? 'STROBE 2007' : isMeta ? 'PRISMA 2020 + MOOSE' : 'PRISMA 2020'
  // Flow diagram stays PRISMA for a Meta-Analysis, so the short label (used for
  // the flow-diagram heading/filename) remains 'PRISMA'; the checklist total
  // below is the combined PRISMA 27 + MOOSE 35 = 62.
  const checklistShortLabel = isUmbrella ? 'PRIOR' : isScoping ? 'PRISMA-ScR' : isRctCompleted ? 'CONSORT' : isRCT ? 'SPIRIT' : isCohort ? 'STROBE' : 'PRISMA'
  const checklistTotal = isRctCompleted ? 30 : isRCT ? 34 : isScoping ? 22 : isCohort ? 22 : isMeta ? 62 : 27
  // Participant-flow labels: the RCT protocol (SPIRIT) reports PLANNED/target
  // numbers; a completed trial (CONSORT) reports the ACTUAL numbers. The non-
  // completed branch is identical to the previous hardcoded labels, so the
  // SPIRIT protocol packager is unchanged; only RCT_COMPLETED reads as "actual".
  const rl = isRctCompleted ? {
    assessed: 'Assessed for eligibility', excluded: 'Excluded before randomisation', randomised: 'Randomised',
    allocI: 'Allocated — intervention arm', allocC: 'Allocated — comparator arm',
    lostI: 'Lost to follow-up — intervention arm', lostC: 'Lost to follow-up — comparator arm',
    analI: 'Analysed — intervention arm', analC: 'Analysed — comparator arm',
  } : {
    assessed: 'Planned to be assessed for eligibility', excluded: 'Planned exclusions before randomisation', randomised: 'Planned to be randomised',
    allocI: 'Planned allocation — intervention arm', allocC: 'Planned allocation — comparator arm',
    lostI: 'Anticipated loss to follow-up — intervention arm', lostC: 'Anticipated loss to follow-up — comparator arm',
    analI: 'Planned to be analysed — intervention arm', analC: 'Planned to be analysed — comparator arm',
  }
  const [coverLetter, setCoverLetter]     = useState('')
  const [targetJournal, setTargetJournal] = useState('')
  const [authorChecklist, setAuthorChecklist] = useState([])
  const [authorChecklistFull, setAuthorChecklistFull] = useState([])
  const [userNotes, setUserNotes]         = useState('')
  const [userEdits, setUserEdits]         = useState([])
  const [checks, setChecks] = useState({ manuscriptReviewed: false, flowAccurate: false, coverLetterReady: false, checklistComplete: false, readyToSubmit: false })
  const [reviewing, setReviewing]       = useState(false)
  const [reviewResult, setReviewResult] = useState(null)
  const [totalSteps, setTotalSteps]     = useState(13)
  const [lastStepNumber, setLastStepNumber] = useState(13)
  const [staleWarning, setStaleWarning] = useState(null)
  const router = useRouter()
  const hasRun = useRef(false)

  useEffect(() => {
    if (hasRun.current) return
    hasRun.current = true
    const id = sessionStorage.getItem('active_research_id')
    if (id) {
      const r = getResearch(id)
      if (r) {
        const rIsRCT = r.researchTypeKey === 'RCT'
        // Completed RCT carries the SAME participant-flow (rctFlow) as the protocol.
        const rIsRctAny = rIsRCT || r.researchTypeKey === 'RCT_COMPLETED'
        setIsRCT(rIsRCT)
        setResearchTypeKey(r.researchTypeKey || 'SYSTEMATIC_REVIEW')
        const total = getStepCount(r.researchTypeKey || 'SYSTEMATIC_REVIEW')
        setTotalSteps(total)
        setLastStepNumber(total)
        if (r.staleSteps?.packager) setStaleWarning(r.staleSteps.packager)
        if (r?.data?.packager) {
          loadData(r.data.packager)
          // Overlay any sections the user wrote in the reporting step
          const rep = r.data.reporting
          if (rep) {
            if (rep.sections && Object.keys(rep.sections).some(k => rep.sections[k]?.trim())) {
              setSections(prev => ({ ...prev, ...rep.sections }))
            }
            if (rep.coverLetter)   setCoverLetter(rep.coverLetter)
            if (rep.targetJournal) setTargetJournal(rep.targetJournal)
            if ((rep.authorChecklistItems || rep.prismaChecklistItems)?.length) setAuthorChecklist((rep.authorChecklistItems || rep.prismaChecklistItems))
            if ((rep.authorChecklistFull || rep.prismaChecklistFull)?.length) setAuthorChecklistFull((rep.authorChecklistFull || rep.prismaChecklistFull))
            if (rIsRctAny) {
              if (rep.rctFlow) setRctFlowNumbers(prev => ({ ...prev, ...rep.rctFlow }))
            } else if (r.researchTypeKey === 'COHORT_STUDY') {
              if (rep.cohortFlow) setCohortFlowNumbers(prev => ({ ...prev, ...rep.cohortFlow }))
            } else if (rep.flow) {
              setFlowNumbers(prev => prismaFlowFromReporting(withScreeningReasons(rep.flow, r), prev, true))
            }
          }
          if (r.reviews?.[total]) setReviewResult(r.reviews[total])
          setLoading(false)
          return
        }
      }
    }
    const stored = sessionStorage.getItem('final_summary')
    if (!stored) { router.push('/'); return }
    const fallbackTypeKey = id ? (getResearch(id)?.researchTypeKey || 'SYSTEMATIC_REVIEW') : 'SYSTEMATIC_REVIEW'
    setResearchTypeKey(fallbackTypeKey)
    runPackager(JSON.parse(stored), fallbackTypeKey === 'RCT', fallbackTypeKey === 'COHORT_STUDY')
  }, [])

  const loadData = (data) => {
    setPackager(data); setSections(data.manuscript_sections || data.sections || {})
    setCoverLetter(data.cover_letter || ''); setTargetJournal(data.target_journal || '')
    setAuthorChecklist(data.author_checklist || data.prisma_checklist || [])
    setAuthorChecklistFull(data.author_checklist_full || [])
    setUserNotes(data.user_notes || '')
    setUserEdits(data.user_edits || [])
    if (data.flow_diagram) setFlowNumbers(prev => ({ ...prev, ...data.flow_diagram }))
    if (data.checks) setChecks(data.checks)
  }

  const runPackager = async (summary, rIsRCT = false, rIsCohort = false) => {
    setLoading(true)
    setIsRCT(rIsRCT)
    // A completed RCT carries the SAME participant-flow as the protocol, but must
    // NOT set isRCT (that would mislabel it SPIRIT); gate flow carry-over on this.
    const _rtk = (() => { const i = sessionStorage.getItem('active_research_id'); return i ? (getResearch(i)?.researchTypeKey) : null })()
    const rIsRctAny = rIsRCT || _rtk === 'RCT_COMPLETED'
    try {
      const screening   = sessionStorage.getItem('screening')
      const synthesizer = sessionStorage.getItem('synthesizer')
      const quality     = sessionStorage.getItem('quality')
      const audit       = sessionStorage.getItem('audit')
      const playbook    = sessionStorage.getItem('playbook')
      const reporting   = sessionStorage.getItem('reporting')

      const res = await fetch(`${API_BASE}/packager/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          summary,
          screening:   screening   ? JSON.parse(screening)   : {},
          synthesizer: synthesizer ? JSON.parse(synthesizer) : {},
          quality:     quality     ? JSON.parse(quality)     : {},
          audit:       audit       ? JSON.parse(audit)       : {},
          playbook:    playbook    ? JSON.parse(playbook)    : {},
        })
      })
      const data = await res.json()
      loadData(data)

      // Merge user-written sections from reporting step on top of AI-generated ones
      const activeId = sessionStorage.getItem('active_research_id')
      const r        = activeId ? getResearch(activeId) : null
      // The saved project is the source of truth; the session copy can be older.
      const rep = r?.data?.reporting || (reporting ? JSON.parse(reporting) : null)
      if (rep) {
        if (rep.sections && Object.keys(rep.sections).some(k => rep.sections[k]?.trim())) {
          setSections(prev => ({ ...prev, ...rep.sections }))
        }
        if (rep.coverLetter)   setCoverLetter(rep.coverLetter)
        if (rep.targetJournal) setTargetJournal(rep.targetJournal)
        // The PRISMA checklist the researcher actually completed in the
        // reporting step is saved under prismaChecklistItems — without this,
        // Step 13 only ever sees the AI draft's (usually empty) checklist,
        // so the real count never carries forward into review/packaging.
        if ((rep.authorChecklistItems || rep.prismaChecklistItems)?.length) setAuthorChecklist((rep.authorChecklistItems || rep.prismaChecklistItems))
        if ((rep.authorChecklistFull || rep.prismaChecklistFull)?.length) setAuthorChecklistFull((rep.authorChecklistFull || rep.prismaChecklistFull))
        if (rIsRctAny) {
          if (rep.rctFlow) setRctFlowNumbers(prev => ({ ...prev, ...rep.rctFlow }))
        } else if (rIsCohort) {
          if (rep.cohortFlow) setCohortFlowNumbers(prev => ({ ...prev, ...rep.cohortFlow }))
        } else if (rep.flow) {
          setFlowNumbers(prev => prismaFlowFromReporting(withScreeningReasons(rep.flow, r), prev, true))
        }
      }

      const id = sessionStorage.getItem('active_research_id')
      if (id) saveStepData(id, 'packager', data)
    } catch {
      // API failed — fall back entirely to reporting step data
      const id  = sessionStorage.getItem('active_research_id')
      const r   = id ? getResearch(id) : null
      const rep = r?.data?.reporting
      if (rep) {
        setSections(rep.sections || {})
        setCoverLetter(rep.coverLetter || '')
        setTargetJournal(rep.targetJournal || '')
        if (rIsRctAny) {
          if (rep.rctFlow) setRctFlowNumbers(prev => ({ ...prev, ...rep.rctFlow }))
        } else if (rIsCohort) {
          if (rep.cohortFlow) setCohortFlowNumbers(prev => ({ ...prev, ...rep.cohortFlow }))
        } else if (rep.flow) {
          setFlowNumbers(prev => prismaFlowFromReporting(withScreeningReasons(rep.flow, r), prev, false))
        }
      }
      setPackager({})
    }
    setLoading(false)
  }

  const recordEdit = (field, oldVal, newVal) => setUserEdits(prev => [...prev, { field, oldValue: String(oldVal || '').slice(0,100), newValue: String(newVal || '').slice(0,100), timestamp: new Date().toISOString() }])
  const updateSection = (key, value) => { recordEdit(`section.${key}`, sections[key]?.slice(0,80), value.slice(0,80)); setSections(prev => ({ ...prev, [key]: value })); syncToReporting({ sections: { ...sections, [key]: value } }) }
  const updateFlowNumber = (key, value) => {
    recordEdit(`flow.${key}`, flowNumbers[key], value)
    setFlowNumbers(prev => {
      const next = { ...prev, [key]: value }
      // keep the database count derived from total − registers, never stale
      next.identified_databases = Math.max(0, (next.identified || 0) - (next.identified_registers || 0))
      return next
    })
  }
  const updateRctFlowNumber = (key, value) => { recordEdit(`rctFlow.${key}`, rctFlowNumbers[key], value); setRctFlowNumbers(prev => ({ ...prev, [key]: value })) }
  const updateCohortFlowNumber = (key, value) => { recordEdit(`cohortFlow.${key}`, cohortFlowNumbers[key], value); setCohortFlowNumbers(prev => ({ ...prev, [key]: value })) }
  // Cover letter & target journal are authored in Step 12 (reporting) and only carried into Step 13 for
  // final packaging. Write edits back to the Step 12 record too, so the two never silently diverge.
  const syncToReporting = (patch) => {
    const id = sessionStorage.getItem('active_research_id')
    if (!id) return
    const r = getResearch(id)
    if (!r) return
    saveStepData(id, 'reporting', { ...r.data?.reporting, ...patch })
  }
  const updateCoverLetter   = (v) => { recordEdit('cover_letter', coverLetter.slice(0,80), v.slice(0,80)); setCoverLetter(v); syncToReporting({ coverLetter: v }) }
  const updateTargetJournal = (v) => { recordEdit('target_journal', targetJournal, v); setTargetJournal(v); syncToReporting({ targetJournal: v }) }
  const updateUserNotes     = (v) => { recordEdit('user_notes', userNotes, v); setUserNotes(v) }

  // Note: flow_diagram here always means the SR/PRISMA shape and
  // rct_flow_diagram always means the RCT participant-flow shape — this object is
  // also what gets cached to localStorage (loadData() restores flow_diagram
  // into flowNumbers unconditionally), so its keys must stay fixed-meaning.
  // The download payload picks the correct one via research_type instead —
  // see downloadFile().
  const buildCurrentData = () => ({ ...packager, research_type: researchTypeKey, manuscript_sections: sections, flow_diagram: flowNumbers, rct_flow_diagram: rctFlowNumbers, cohort_flow_diagram: cohortFlowNumbers, cover_letter: coverLetter, target_journal: targetJournal, author_checklist: authorChecklist, author_checklist_full: authorChecklistFull, user_notes: userNotes, user_edits: userEdits, checks, files: { manuscript: Object.keys(sections).length > 0, flow_diagram: isRctAny ? rctFlowNumbers.randomised > 0 : isCohort ? (cohortFlowNumbers.enrolledExposed + cohortFlowNumbers.enrolledUnexposed) > 0 : flowNumbers.included > 0, cover_letter: coverLetter.length > 0, author_checklist: authorChecklist.length > 0 } })
  const dismissStaleWarning = () => {
    const id = sessionStorage.getItem('active_research_id')
    if (id) clearStale(id, 'packager')
    setStaleWarning(null)
  }
  const saveEdits = () => { const id = sessionStorage.getItem('active_research_id'); if (id) saveStepData(id, 'packager', buildCurrentData()) }
  const toggleCheck = (key) => { setChecks(prev => ({ ...prev, [key]: !prev[key] })); setReviewResult(null) }
  const allChecked  = Object.values(checks).every(Boolean)

  const flowConsistent = () => {
    // Same exact equalities as the reporting step (no ±1 tolerance — a record is
    // either carried forward or excluded, never lost): screened = identified −
    // records removed before screening; assessed = sought − not retrieved;
    // included = assessed − excluded.
    const removedBefore = (flowNumbers.duplicates_removed || 0) + (flowNumbers.removed_automation || 0) + (flowNumbers.removed_other || 0)
    const afterDup = flowNumbers.identified - removedBefore
    const afterScreen = flowNumbers.screened - flowNumbers.excluded_title   // reports sought for retrieval
    const assessable  = afterScreen - (flowNumbers.reports_not_retrieved || 0)  // minus reports not retrieved
    return flowNumbers.screened === afterDup && assessable === flowNumbers.full_text &&
      flowNumbers.full_text - flowNumbers.excluded_fulltext === flowNumbers.included && flowNumbers.included >= 0
  }

  // RCT — planned/target participant-flow consistency (mirrors the reporting step's check)
  const rctFlowConsistent = () => {
    const afterExclusion = rctFlowNumbers.assessedEligibility - rctFlowNumbers.excludedPreRandomisation
    const allocatedTotal  = rctFlowNumbers.allocatedIntervention + rctFlowNumbers.allocatedComparator
    // Same rules as the reporting step: randomised = assessed − excluded
    // (always for a completed trial; for a protocol once a planned number
    // assessed is given), and analysed ≤ allocated − lost − excluded after
    // randomisation (CONSORT 2025 Item 22b).
    const f = rctFlowNumbers
    return afterExclusion >= 0 &&
      (isRctCompleted || f.assessedEligibility > 0 ? f.randomised === afterExclusion : true) &&
      allocatedTotal === f.randomised &&
      f.analysedIntervention <= f.allocatedIntervention - f.lostFollowUpIntervention - (f.excludedPostRandomisationIntervention || 0) &&
      f.analysedComparator   <= f.allocatedComparator   - f.lostFollowUpComparator   - (f.excludedPostRandomisationComparator || 0)
  }

  // Cohort Study — STROBE participant flow consistency (mirrors the reporting step's check)
  const cohortFlowConsistent = () => {
    const afterExclusion = cohortFlowNumbers.assessedEligibility - cohortFlowNumbers.excludedIneligible
    const enrolledTotal  = cohortFlowNumbers.enrolledExposed + cohortFlowNumbers.enrolledUnexposed
    return afterExclusion >= 0 && enrolledTotal === afterExclusion &&
      cohortFlowNumbers.analysedExposed   <= cohortFlowNumbers.enrolledExposed   - cohortFlowNumbers.lostFollowUpExposed &&
      cohortFlowNumbers.analysedUnexposed <= cohortFlowNumbers.enrolledUnexposed - cohortFlowNumbers.lostFollowUpUnexposed
  }

  const downloadFile = async (endpoint, filename) => {
    try {
      // The backend expects flow_diagram in whichever shape research_type
      // says to render (RCT participant-flow for RCT, PRISMA otherwise) — buildCurrentData()
      // keeps flow_diagram/rct_flow_diagram as fixed-meaning cache keys, so
      // override just for this request.
      const activeId = sessionStorage.getItem('active_research_id')
      const payload = { ...buildCurrentData(), declarations: declarationsForExport(activeId ? getResearch(activeId) : null), flow_diagram: isRctAny ? rctFlowNumbers : isCohort ? cohortFlowNumbers : flowNumbers }
      const res = await fetch(`${API_BASE}/packager/${endpoint}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const blob = await res.blob(); const url = URL.createObjectURL(blob)
      const a = document.createElement('a'); a.href = url; a.download = filename; a.click(); URL.revokeObjectURL(url)
    } catch { alert(`Could not download ${filename}. The packager download routes may not be available yet on the backend.`) }
  }

  const requestReview = async () => {
    setReviewing(true); saveEdits()
    const id = sessionStorage.getItem('active_research_id'); const r = id ? getResearch(id) : null
    const sectionKeys = Object.keys(sections)
    const prompt = isRctCompleted ? `You are a strict RCT reporting methodology expert following CONSORT 2025 (the reporting standard for COMPLETED randomised trials).
Reviewing Step ${lastStepNumber} (Publication Packager) — assembling the final submission package for a COMPLETED trial.

Research Title: ${r?.title || 'Unknown'}
Target Journal: ${targetJournal || 'Not specified'}
Manuscript sections (${sectionKeys.length}) — FULL CONTENT so you can verify what is actually written; treat "[PLACEHOLDER]" as addressed-but-pending:${sectionKeys.map(k => `\n----- ${k} -----\n${((sections[k]||'').trim().length > 40000 ? (sections[k]||'').trim().slice(0,40000) + ' …[truncated for review only; the full section is complete in the package]' : (sections[k]||'').trim()) || '(empty)'}`).join('')}

IMPORTANT CONTEXT: This trial HAS been conducted — the numbers below are the ACTUAL
participant flow and the manuscript reports real results. CONSORT 2025 is the correct
standard (not SPIRIT, which is for protocols). Treat "[not reported]" as a real gap.

Actual participant flow:
- Assessed for eligibility: ${rctFlowNumbers.assessedEligibility}
- Excluded before randomisation: ${rctFlowNumbers.excludedPreRandomisation}
- Randomised: ${rctFlowNumbers.randomised}
- Allocated — intervention arm: ${rctFlowNumbers.allocatedIntervention}
- Allocated — comparator arm: ${rctFlowNumbers.allocatedComparator}
- Lost to follow-up — intervention arm: ${rctFlowNumbers.lostFollowUpIntervention}
- Lost to follow-up — comparator arm: ${rctFlowNumbers.lostFollowUpComparator}
- Analysed — intervention arm: ${rctFlowNumbers.analysedIntervention}
- Analysed — comparator arm: ${rctFlowNumbers.analysedComparator}

NOTE: a publication-quality CONSORT participant-flow FIGURE (.png) is generated from these numbers and IS included in the submission package. Assess whether the NUMBERS are complete, arithmetically consistent, and reconcile with the numbers analysed; do NOT report the figure itself as missing.

Cover Letter: ${coverLetter}
${declarationsReviewText(r)}
Author Checklist Items: ${authorChecklist.length} (CONSORT 2025 requires 30)
User Edits: ${userEdits.length}

Review: Are all required manuscript sections present? Is the participant flow arithmetically consistent and reconciling with the numbers analysed? Does every outcome report an effect estimate with its precision (95% CI)? Are harms and a baseline table present? Is the checklist sufficient (CONSORT 2025 — 30 items)? Any issues that would cause desk rejection at a Q1 clinical journal (e.g. BMJ, Lancet, JAMA)?

End with exactly one of:
VERDICT: APPROVED
VERDICT: NEEDS WORK` : isRCT ? `You are a strict RCT reporting methodology expert following SPIRIT 2025 (the protocol reporting standard).
Reviewing Step ${lastStepNumber} (Publication Packager) — assembling the final submission package for an RCT PROTOCOL.

Research Title: ${r?.title || 'Unknown'}
Target Journal: ${targetJournal || 'Not specified'}
Manuscript sections (${sectionKeys.length}) — FULL CONTENT so you can verify what is actually written, not just that a section exists; treat "[PLACEHOLDER]" as addressed-but-pending, not missing:${sectionKeys.map(k => `\n----- ${k} -----\n${((sections[k]||'').trim().length > 40000 ? (sections[k]||'').trim().slice(0,40000) + ' …[truncated for review only; the full section is complete in the package]' : (sections[k]||'').trim()) || '(empty)'}`).join('')}

IMPORTANT CONTEXT: This trial has not been conducted — the flow numbers below are a
PLANNED/TARGET participant flow (a normal artifact for a protocol submission), not
actual results. Do not penalise it for being "planned" rather than "actual".

Planned participant flow:
- Planned to be assessed for eligibility: ${rctFlowNumbers.assessedEligibility}
- Planned exclusions before randomisation: ${rctFlowNumbers.excludedPreRandomisation}
- Planned to be randomised: ${rctFlowNumbers.randomised}
- Planned allocation — intervention arm: ${rctFlowNumbers.allocatedIntervention}
- Planned allocation — comparator arm: ${rctFlowNumbers.allocatedComparator}
- Anticipated loss to follow-up — intervention arm: ${rctFlowNumbers.lostFollowUpIntervention}
- Anticipated loss to follow-up — comparator arm: ${rctFlowNumbers.lostFollowUpComparator}
- Planned to be analysed — intervention arm: ${rctFlowNumbers.analysedIntervention}
- Planned to be analysed — comparator arm: ${rctFlowNumbers.analysedComparator}

NOTE: a publication-quality planned participant-flow FIGURE (.png) is generated from these numbers and IS included in the submission package. Assess whether the NUMBERS above are complete and arithmetically consistent; do NOT report the figure/diagram itself as missing.

Cover Letter: ${coverLetter}
${declarationsReviewText(r)}
Author Checklist Items: ${authorChecklist.length} (SPIRIT 2025 requires 34)
User Edits: ${userEdits.length}

Review: Are all required manuscript sections present? Is the planned participant flow arithmetically consistent? Is the cover letter professional? Is the checklist sufficient (SPIRIT 2025 — 34 items)? Any issues that would cause desk rejection at a Q1 journal (e.g. Trials, BMC)?

End with exactly one of:
VERDICT: APPROVED
VERDICT: NEEDS WORK` : isCohort ? `You are a strict epidemiologist following STROBE 2007.
Reviewing Step ${lastStepNumber} (Publication Packager) — assembling the final submission package for a COHORT STUDY.

Research Title: ${r?.title || 'Unknown'}
Target Journal: ${targetJournal || 'Not specified'}
Manuscript sections (${sectionKeys.length}) — FULL CONTENT so you can verify what is actually written, not just that a section exists; treat "[PLACEHOLDER]" as addressed-but-pending, not missing:${sectionKeys.map(k => `\n----- ${k} -----\n${((sections[k]||'').trim().length > 40000 ? (sections[k]||'').trim().slice(0,40000) + ' …[truncated for review only; the full section is complete in the package]' : (sections[k]||'').trim()) || '(empty)'}`).join('')}

IMPORTANT CONTEXT: This is the researcher's OWN observational cohort study — the flow diagram
tracks participant enrolment into naturally-occurring exposed/unexposed groups, not a literature
search. Do not evaluate this as a systematic review flow diagram.

STROBE Participant Flow:
- Assessed for eligibility: ${cohortFlowNumbers.assessedEligibility}
- Excluded — did not meet eligibility criteria: ${cohortFlowNumbers.excludedIneligible}
- Enrolled — exposed group: ${cohortFlowNumbers.enrolledExposed}
- Enrolled — unexposed group: ${cohortFlowNumbers.enrolledUnexposed}
- Lost to follow-up — exposed group: ${cohortFlowNumbers.lostFollowUpExposed}
- Lost to follow-up — unexposed group: ${cohortFlowNumbers.lostFollowUpUnexposed}
- Analysed — exposed group: ${cohortFlowNumbers.analysedExposed}
- Analysed — unexposed group: ${cohortFlowNumbers.analysedUnexposed}

NOTE: a publication-quality STROBE participant-flow FIGURE (.png) is generated from these numbers and IS included in the submission package. Assess whether the NUMBERS above are complete and arithmetically consistent; do NOT report the figure/diagram itself as missing.

Cover Letter: ${coverLetter}
${declarationsReviewText(r)}
Author Checklist Items: ${authorChecklist.length} (STROBE 2007 requires 22)
User Edits: ${userEdits.length}

Review: Are all required manuscript sections present? Is the participant flow arithmetically consistent? Is the cover letter professional? Is the checklist sufficient (22 items)? Any issues that would cause desk rejection at a Q1 journal?

End with exactly one of:
VERDICT: APPROVED
VERDICT: NEEDS WORK` : `You are a strict ${isUmbrella ? 'umbrella review' : isScoping ? 'scoping review' : 'systematic review'} methodology expert.
Reviewing Step ${lastStepNumber} (Publication Packager) — assembling the final submission package.

Research Title: ${r?.title || 'Unknown'}
Target Journal: ${targetJournal || 'Not specified'}
Manuscript sections (${sectionKeys.length}) — FULL CONTENT so you can verify what is actually written, not just that a section exists; treat "[PLACEHOLDER]" as addressed-but-pending, not missing:${sectionKeys.map(k => `\n----- ${k} -----\n${((sections[k]||'').trim().length > 40000 ? (sections[k]||'').trim().slice(0,40000) + ' …[truncated for review only; the full section is complete in the package]' : (sections[k]||'').trim()) || '(empty)'}`).join('')}

${checklistShortLabel} Flow Diagram numbers:
- Identified (databases/registers): ${flowNumbers.identified}
- Duplicates removed: ${flowNumbers.duplicates_removed}
- Screened: ${flowNumbers.screened}
- Excluded (title/abstract): ${flowNumbers.excluded_title}
- Reports not retrieved: ${flowNumbers.reports_not_retrieved || 0}
- Full-text assessed: ${flowNumbers.full_text}
- Excluded (full-text): ${flowNumbers.excluded_fulltext}${(flowNumbers.otherMethodsIdentified || 0) > 0 ? `
- Identified via other methods: ${flowNumbers.otherMethodsIdentified}
- Included from other methods: ${flowNumbers.otherMethodsIncluded}` : ''}
- Included (databases/registers): ${flowNumbers.included}${(flowNumbers.otherMethodsIncluded || 0) > 0 ? `
- Total included (all sources): ${(flowNumbers.included || 0) + (flowNumbers.otherMethodsIncluded || 0)}` : ''}

NOTE: a publication-quality ${checklistShortLabel} flow-diagram FIGURE (.png) is generated from these numbers and IS included in the submission package. It renders the full flow — identification, duplicates, screening, a "reports not retrieved" box when any were not retrieved, full-text eligibility and exclusions, and a second "other methods" identification arm feeding a combined total when other-methods records exist. Assess whether the NUMBERS above are complete and arithmetically consistent; do NOT report the figure/diagram itself as missing, and do NOT claim the diagram omits a box that these numbers populate (e.g. the other-methods arm or the not-retrieved box).

Cover Letter: ${coverLetter}
${declarationsReviewText(r)}
Author Checklist Items: ${authorChecklist.length} (${checklistName} requires ${checklistTotal})
User Edits: ${userEdits.length}

Review: Are all required manuscript sections present? Are flow diagram numbers consistent? Is the cover letter professional? Is the checklist sufficient (${checklistTotal} items)? Any issues that would cause desk rejection at a Q1 journal?

End with exactly one of:
VERDICT: APPROVED
VERDICT: NEEDS WORK`
    try {
      const res = await fetch(`${API_BASE}/review/step`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt }) })
      const data = await res.json()
      const result = { stepNumber: lastStepNumber, stepLabel: isRctCompleted ? 'Publication Packager (CONSORT 2025)' : isRCT ? 'Publication Packager (SPIRIT 2025)' : isUmbrella ? 'Publication Packager (PRIOR)' : isScoping ? 'Publication Packager (PRISMA-ScR)' : isCohort ? 'Publication Packager (STROBE)' : 'Publication Packager', verdict: data.verdict, feedback: data.feedback, userEdits: userEdits.length, timestamp: Date.now() }
      setReviewResult(result); if (id) saveStepReview(id, lastStepNumber, result)
    } catch { setReviewResult({ verdict: 'ERROR', feedback: 'Could not connect to API.', timestamp: Date.now() }) }
    setReviewing(false)
  }

  const confirmComplete = () => {
    const finalData = buildCurrentData(); const id = sessionStorage.getItem('active_research_id')
    if (id) { saveStepData(id, 'packager', finalData); markStepComplete(id, lastStepNumber) }
    router.push('/playbook')
  }

  const sectionKeys = Object.keys(sections)

  if (loading) return <main className="min-h-screen bg-gray-950 text-white flex flex-col items-center justify-center gap-4"><div className="w-8 h-8 border-2 border-blue-400 border-t-transparent rounded-full animate-spin" /><p className="text-blue-400 text-sm">Generating publication package...</p></main>
  if (error)   return <main className="min-h-screen bg-gray-950 text-white flex items-center justify-center"><p className="text-red-400">{error}</p></main>

  return (
    <main className="min-h-screen bg-gray-950 text-white px-4 py-10">
      <div className="max-w-2xl mx-auto space-y-6">
        <div>
          <p className="text-blue-400 text-xs font-medium uppercase tracking-widest mb-1">Step {lastStepNumber} of {totalSteps} — Final</p>
          <h1 className="text-2xl font-bold mb-1">Assemble Submission Package</h1>
          <p className="text-gray-400 text-sm">Review and finalise your complete submission package. All edits are recorded. Completing this is the last methodology step — the full Final Review then becomes available.</p>
        </div>

        {staleWarning && <div className="bg-yellow-950/40 border border-yellow-700 rounded-2xl px-5 py-4 flex items-start justify-between gap-4"><p className="text-yellow-300 text-xs leading-relaxed">⚠ {STEP_LABELS[staleWarning.source] || staleWarning.source} was edited after this step was completed — review this step to confirm it's still consistent.</p><button onClick={dismissStaleWarning} className="text-yellow-500 hover:text-yellow-300 text-xs font-medium shrink-0">Dismiss</button></div>}
        {userEdits.length > 0 && <div className="bg-blue-950 border border-blue-800 rounded-xl px-4 py-3 flex items-center justify-between"><p className="text-blue-300 text-xs">✎ {userEdits.length} edit{userEdits.length > 1 ? 's' : ''} recorded</p><button onClick={saveEdits} className="text-blue-400 hover:text-blue-200 text-xs underline transition">Save edits</button></div>}
        {isRctAny
          ? rctFlowNumbers.randomised > 0 && !rctFlowConsistent() && <div className="bg-red-950 border border-red-800 rounded-2xl px-5 py-4"><p className="text-red-400 font-medium text-sm mb-1">⚠ Flow Diagram Numbers Inconsistent</p><p className="text-gray-400 text-xs">Check the Flow Diagram tab — numbers must be mathematically consistent.</p></div>
          : isCohort
          ? (cohortFlowNumbers.enrolledExposed + cohortFlowNumbers.enrolledUnexposed) > 0 && !cohortFlowConsistent() && <div className="bg-red-950 border border-red-800 rounded-2xl px-5 py-4"><p className="text-red-400 font-medium text-sm mb-1">⚠ Flow Diagram Numbers Inconsistent</p><p className="text-gray-400 text-xs">Check the Flow Diagram tab — numbers must be mathematically consistent.</p></div>
          : flowNumbers.identified > 0 && !flowConsistent() && <div className="bg-red-950 border border-red-800 rounded-2xl px-5 py-4"><p className="text-red-400 font-medium text-sm mb-1">⚠ Flow Diagram Numbers Inconsistent</p><p className="text-gray-400 text-xs">Check the Flow Diagram tab — numbers must be mathematically consistent.</p></div>}

        <div className="flex gap-2 flex-wrap">
          {['manuscript', 'flow diagram', 'cover letter', 'checklist', 'downloads'].map(tab => (
            <button key={tab} onClick={() => setActiveTab(tab)} className={`px-4 py-2 rounded-xl text-sm font-medium transition capitalize ${activeTab === tab ? 'bg-blue-600 text-white' : 'bg-gray-900 text-gray-400 hover:text-white border border-gray-800'}`}>{tab}</button>
          ))}
        </div>

        {activeTab === 'manuscript' && (
          <div className="space-y-4">
            <div className="bg-gray-800 border border-gray-700 rounded-xl px-4 py-3"><p className="text-gray-400 text-xs">Edit each manuscript section directly. Do not remove mandatory sections.</p></div>
            {sectionKeys.length > 0 ? sectionKeys.map(key => (
              <div key={key} className="bg-gray-900 border border-gray-800 rounded-2xl p-5">
                <EditableField label={key.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase())} value={sections[key]} onSave={v => updateSection(key, v)} hint={`Keep it concise and ${checklistName} compliant.`} rows={6} />
              </div>
            )) : <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 text-center"><p className="text-gray-500 text-sm">No manuscript sections carried over. They are drafted in the previous (reporting) step.</p></div>}
          </div>
        )}

        {activeTab === 'flow diagram' && isRctAny && (
          <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-5">
            <div><h2 className="text-sm font-medium text-white mb-1">{isRctCompleted ? 'CONSORT Participant Flow Diagram' : 'Planned Participant Flow Diagram'}</h2><p className="text-gray-500 text-xs">{isRctCompleted ? 'Actual participant numbers, carried from Step 11. Must be mathematically consistent and reconcile with the numbers analysed.' : 'Planned/target numbers, carried from Step 11 — the trial hasn\'t been conducted yet. Must be mathematically consistent.'}</p></div>
            <div className="space-y-3 border-b border-gray-800 pb-4">
              <p className="text-blue-400 text-xs font-medium uppercase tracking-wide">Enrollment</p>
              <FlowNumber label={rl.assessed} value={rctFlowNumbers.assessedEligibility} onChange={v => updateRctFlowNumber('assessedEligibility', v)} />
              <FlowNumber label={rl.excluded} value={rctFlowNumbers.excludedPreRandomisation} onChange={v => updateRctFlowNumber('excludedPreRandomisation', v)} />
            </div>
            <div className="space-y-3 border-b border-gray-800 pb-4">
              <p className="text-blue-400 text-xs font-medium uppercase tracking-wide">Randomisation</p>
              <FlowNumber label={rl.randomised} value={rctFlowNumbers.randomised} onChange={v => updateRctFlowNumber('randomised', v)} hint={`Should equal ${rctFlowNumbers.assessedEligibility - rctFlowNumbers.excludedPreRandomisation}`} />
            </div>
            <div className="space-y-3 border-b border-gray-800 pb-4">
              <p className="text-blue-400 text-xs font-medium uppercase tracking-wide">Allocation</p>
              <FlowNumber label={rl.allocI} value={rctFlowNumbers.allocatedIntervention} onChange={v => updateRctFlowNumber('allocatedIntervention', v)} />
              <FlowNumber label={rl.allocC} value={rctFlowNumbers.allocatedComparator} onChange={v => updateRctFlowNumber('allocatedComparator', v)} hint={`Both arms should sum to ${rctFlowNumbers.randomised}`} />
            </div>
            <div className="space-y-3 border-b border-gray-800 pb-4">
              <p className="text-blue-400 text-xs font-medium uppercase tracking-wide">Follow-Up</p>
              <FlowNumber label={rl.lostI} value={rctFlowNumbers.lostFollowUpIntervention} onChange={v => updateRctFlowNumber('lostFollowUpIntervention', v)} />
              <FlowNumber label={rl.lostC} value={rctFlowNumbers.lostFollowUpComparator} onChange={v => updateRctFlowNumber('lostFollowUpComparator', v)} />
            </div>
            <div className="space-y-3">
              <p className="text-blue-400 text-xs font-medium uppercase tracking-wide">Analysis</p>
              <FlowNumber label={rl.analI} value={rctFlowNumbers.analysedIntervention} onChange={v => updateRctFlowNumber('analysedIntervention', v)} hint={`Should be ≤ ${rctFlowNumbers.allocatedIntervention - rctFlowNumbers.lostFollowUpIntervention}`} />
              <FlowNumber label={rl.analC} value={rctFlowNumbers.analysedComparator} onChange={v => updateRctFlowNumber('analysedComparator', v)} hint={`Should be ≤ ${rctFlowNumbers.allocatedComparator - rctFlowNumbers.lostFollowUpComparator}`} />
            </div>
            <div className={`rounded-xl px-4 py-3 text-xs ${rctFlowConsistent() && rctFlowNumbers.randomised > 0 ? 'bg-green-950 border border-green-800 text-green-300' : rctFlowNumbers.randomised === 0 ? 'bg-gray-800 border border-gray-700 text-gray-500' : 'bg-red-950 border border-red-800 text-red-300'}`}>
              {rctFlowNumbers.randomised === 0 ? (isRctCompleted ? 'Enter the actual flow diagram numbers above.' : 'Enter your planned flow diagram numbers above.') : rctFlowConsistent() ? (isRctCompleted ? '✓ Participant flow numbers are mathematically consistent.' : '✓ Planned flow diagram numbers are mathematically consistent.') : '✕ Numbers are inconsistent — check each stage.'}
            </div>
          </div>
        )}

        {activeTab === 'flow diagram' && isCohort && (
          <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-5">
            <div><h2 className="text-sm font-medium text-white mb-1">STROBE 2007 Flow Diagram</h2><p className="text-gray-500 text-xs">Participant flow through eligibility, enrolment into exposed/unexposed groups, follow-up, and analysis. Must be mathematically consistent.</p></div>
            <div className="space-y-3 border-b border-gray-800 pb-4">
              <p className="text-blue-400 text-xs font-medium uppercase tracking-wide">Eligibility</p>
              <FlowNumber label="Assessed for eligibility" value={cohortFlowNumbers.assessedEligibility} onChange={v => updateCohortFlowNumber('assessedEligibility', v)} />
              <FlowNumber label="Excluded — did not meet eligibility criteria" value={cohortFlowNumbers.excludedIneligible} onChange={v => updateCohortFlowNumber('excludedIneligible', v)} />
            </div>
            <div className="space-y-3 border-b border-gray-800 pb-4">
              <p className="text-blue-400 text-xs font-medium uppercase tracking-wide">Enrolment</p>
              <FlowNumber label="Enrolled — exposed group" value={cohortFlowNumbers.enrolledExposed} onChange={v => updateCohortFlowNumber('enrolledExposed', v)} hint={`Both groups should sum to ${cohortFlowNumbers.assessedEligibility - cohortFlowNumbers.excludedIneligible}`} />
              <FlowNumber label="Enrolled — unexposed group" value={cohortFlowNumbers.enrolledUnexposed} onChange={v => updateCohortFlowNumber('enrolledUnexposed', v)} />
            </div>
            <div className="space-y-3 border-b border-gray-800 pb-4">
              <p className="text-blue-400 text-xs font-medium uppercase tracking-wide">Follow-Up</p>
              <FlowNumber label="Lost to follow-up — exposed group" value={cohortFlowNumbers.lostFollowUpExposed} onChange={v => updateCohortFlowNumber('lostFollowUpExposed', v)} />
              <FlowNumber label="Lost to follow-up — unexposed group" value={cohortFlowNumbers.lostFollowUpUnexposed} onChange={v => updateCohortFlowNumber('lostFollowUpUnexposed', v)} />
            </div>
            <div className="space-y-3">
              <p className="text-blue-400 text-xs font-medium uppercase tracking-wide">Analysis</p>
              <FlowNumber label="Analysed — exposed group" value={cohortFlowNumbers.analysedExposed} onChange={v => updateCohortFlowNumber('analysedExposed', v)} hint={`Should be ≤ ${cohortFlowNumbers.enrolledExposed - cohortFlowNumbers.lostFollowUpExposed}`} />
              <FlowNumber label="Analysed — unexposed group" value={cohortFlowNumbers.analysedUnexposed} onChange={v => updateCohortFlowNumber('analysedUnexposed', v)} hint={`Should be ≤ ${cohortFlowNumbers.enrolledUnexposed - cohortFlowNumbers.lostFollowUpUnexposed}`} />
            </div>
            <div className={`rounded-xl px-4 py-3 text-xs ${cohortFlowConsistent() && (cohortFlowNumbers.enrolledExposed + cohortFlowNumbers.enrolledUnexposed) > 0 ? 'bg-green-950 border border-green-800 text-green-300' : (cohortFlowNumbers.enrolledExposed + cohortFlowNumbers.enrolledUnexposed) === 0 ? 'bg-gray-800 border border-gray-700 text-gray-500' : 'bg-red-950 border border-red-800 text-red-300'}`}>
              {(cohortFlowNumbers.enrolledExposed + cohortFlowNumbers.enrolledUnexposed) === 0 ? 'Enter your flow diagram numbers above.' : cohortFlowConsistent() ? '✓ Flow diagram numbers are mathematically consistent.' : '✕ Numbers are inconsistent — check each stage.'}
            </div>
          </div>
        )}

        {activeTab === 'flow diagram' && !isRctAny && !isCohort && (
          <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-5">
            <div><h2 className="text-sm font-medium text-white mb-1">{checklistShortLabel} Flow Diagram</h2><p className="text-gray-500 text-xs">Enter actual numbers from your screening process. Must be mathematically consistent.</p></div>
            <div className="space-y-3 border-b border-gray-800 pb-4">
              <p className="text-blue-400 text-xs font-medium uppercase tracking-wide">Identification</p>
              <FlowNumber label="Records identified (databases + registers)" value={flowNumbers.identified} onChange={v => updateFlowNumber('identified', v)} />
              <FlowNumber label="— of which, identified from registers" value={flowNumbers.identified_registers || 0} onChange={v => updateFlowNumber('identified_registers', v)} hint={`Databases: ${Math.max(0, (flowNumbers.identified || 0) - (flowNumbers.identified_registers || 0))}`} />
              <FlowNumber label="Records identified via other methods" value={flowNumbers.otherMethodsIdentified} onChange={v => updateFlowNumber('otherMethodsIdentified', v)} hint="PRISMA 2020/ScR second identification arm (supplementary databases, grey literature, citation searching). Shown as a separate stream in the diagram when > 0." />
              <FlowNumber label="Duplicate records removed" value={flowNumbers.duplicates_removed} onChange={v => updateFlowNumber('duplicates_removed', v)} />
              <FlowNumber label="Records marked as ineligible by automation tools" value={flowNumbers.removed_automation || 0} onChange={v => updateFlowNumber('removed_automation', v)} />
              <FlowNumber label="Records removed for other reasons" value={flowNumbers.removed_other || 0} onChange={v => updateFlowNumber('removed_other', v)} />
            </div>
            <div className="space-y-3 border-b border-gray-800 pb-4">
              <p className="text-blue-400 text-xs font-medium uppercase tracking-wide">Screening</p>
              <FlowNumber label="Records screened (title & abstract)" value={flowNumbers.screened} onChange={v => updateFlowNumber('screened', v)} hint={`Should equal ${flowNumbers.identified - (flowNumbers.duplicates_removed || 0) - (flowNumbers.removed_automation || 0) - (flowNumbers.removed_other || 0)}`} />
              <FlowNumber label="Records excluded (title & abstract)" value={flowNumbers.excluded_title} onChange={v => updateFlowNumber('excluded_title', v)} />
            </div>
            <div className="space-y-3 border-b border-gray-800 pb-4">
              <p className="text-blue-400 text-xs font-medium uppercase tracking-wide">Screening — retrieval &amp; eligibility</p>
              <p className="text-gray-400 text-xs">Reports sought for retrieval: <span className="text-white">{flowNumbers.screened - flowNumbers.excluded_title}</span></p>
              <FlowNumber label="Reports not retrieved (full text not obtained)" value={flowNumbers.reports_not_retrieved} onChange={v => updateFlowNumber('reports_not_retrieved', v)} hint="PRISMA 2020: reports sought for retrieval but full text not obtained. 0 if all were retrieved." />
              <FlowNumber label="Reports assessed for eligibility" value={flowNumbers.full_text} onChange={v => updateFlowNumber('full_text', v)} hint={`Should equal ${flowNumbers.screened - flowNumbers.excluded_title - (flowNumbers.reports_not_retrieved || 0)}`} />
              <FlowNumber label="Reports excluded" value={flowNumbers.excluded_fulltext} onChange={v => updateFlowNumber('excluded_fulltext', v)} />
              <p className="text-gray-400 text-xs">Reasons: {(flowNumbers.exclusion_reasons || []).length > 0 ? flowNumbers.exclusion_reasons.join('; ') : <span className="text-yellow-400">none recorded</span>}</p>
            </div>
            <div className="space-y-3">
              <p className="text-blue-400 text-xs font-medium uppercase tracking-wide">Included</p>
              <FlowNumber label={flowNumbers.otherMethodsIncluded > 0 ? "Studies included (databases/registers arm)" : "Studies included in review"} value={flowNumbers.included} onChange={v => updateFlowNumber('included', v)} hint={`Should equal ${flowNumbers.full_text - flowNumbers.excluded_fulltext}`} />
              <FlowNumber label="Studies included from other methods" value={flowNumbers.otherMethodsIncluded} onChange={v => updateFlowNumber('otherMethodsIncluded', v)} hint="Included via the other-methods arm (merges at inclusion)." />
              {flowNumbers.otherMethodsIncluded > 0 && (
                <p className="text-xs text-gray-400">Total studies included (both arms): <span className="text-blue-300 font-medium">{(flowNumbers.included || 0) + (flowNumbers.otherMethodsIncluded || 0)}</span></p>
              )}
            </div>
            <div className={`rounded-xl px-4 py-3 text-xs ${flowConsistent() && flowNumbers.identified > 0 ? 'bg-green-950 border border-green-800 text-green-300' : flowNumbers.identified === 0 ? 'bg-gray-800 border border-gray-700 text-gray-500' : 'bg-red-950 border border-red-800 text-red-300'}`}>
              {flowNumbers.identified === 0 ? 'Enter your flow diagram numbers above.' : flowConsistent() ? '✓ Flow diagram numbers are mathematically consistent.' : '✕ Numbers are inconsistent — check each stage.'}
            </div>
          </div>
        )}

        {activeTab === 'cover letter' && (
          <div className="space-y-4">
            <div className="bg-gray-900 border border-gray-800 rounded-2xl p-5 space-y-4">
              <EditableField label="Target Journal" value={targetJournal} onSave={updateTargetJournal} rows={1} />
            </div>
            <div className="bg-gray-900 border border-gray-800 rounded-2xl p-5">
              <EditableField label="Cover Letter" value={coverLetter} onSave={updateCoverLetter} hint="Address the editor and explain why your research is suitable." rows={12} />
            </div>
          </div>
        )}

        {activeTab === 'checklist' && (
          <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4">
            <div><h2 className="text-sm font-medium text-white mb-1">{checklistName} Author Checklist</h2><p className="text-gray-500 text-xs">{authorChecklist.length} of {checklistTotal} required items.{authorChecklist.length < checklistTotal ? ` ⚠ ${checklistTotal - authorChecklist.length} items missing.` : ''}</p></div>
            <div className="space-y-2 max-h-96 overflow-y-auto">
              {authorChecklist.map((item, i) => <div key={i} className="flex gap-3 items-start bg-gray-800 rounded-lg px-3 py-2"><span className="text-green-400 text-xs shrink-0 mt-0.5">✓</span><p className="text-gray-300 text-xs leading-relaxed">{item}</p></div>)}
              {authorChecklist.length === 0 && <p className="text-gray-600 text-xs italic px-3">No checklist items generated. The {checklistName} {checklistTotal}-item checklist is completed in the previous (reporting) step.</p>}
            </div>
          </div>
        )}

        {activeTab === 'downloads' && (
          <div className="space-y-3">
            <div className="bg-gray-800 border border-gray-700 rounded-xl px-4 py-3"><p className="text-gray-400 text-xs">Save all edits before downloading. The complete package, with author details and declarations, is on the Final Peer Review page.</p></div>
            {[
              { label: 'Manuscript (.docx)',         endpoint: 'manuscript',   filename: 'Manuscript.docx',         icon: '📄' },
              { label: `${checklistShortLabel} Flow Diagram (.png)`,  endpoint: 'flow_diagram', filename: `${checklistShortLabel}_Flow_Diagram.png`, icon: '📊' },
              { label: 'Cover Letter (.docx)',        endpoint: 'cover_letter', filename: 'Cover_Letter.docx',       icon: '✉️' },
              { label: 'Author Checklist (.pdf)',     endpoint: 'checklist',    filename: `${checklistShortLabel}_Checklist.pdf`,    icon: '✅' },
            ].map(file => (
              <div key={file.endpoint} className="bg-gray-900 border border-gray-800 rounded-2xl px-5 py-4 flex items-center justify-between gap-4">
                <div className="flex items-center gap-3"><span className="text-xl">{file.icon}</span><p className="text-white text-sm font-medium">{file.label}</p></div>
                <button onClick={() => { saveEdits(); downloadFile(file.endpoint, file.filename) }} className="bg-gray-700 hover:bg-gray-600 text-white text-xs font-medium px-4 py-2 rounded-xl transition shrink-0">↓ Download</button>
              </div>
            ))}
            <div className="bg-gray-900 border border-gray-800 rounded-2xl p-5">
              <EditableField label="Submission Notes" value={userNotes} onSave={updateUserNotes} hint="Any notes about the submission." rows={3} />
            </div>
          </div>
        )}

        <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4">
          <div><h2 className="text-sm font-medium text-white mb-1">Step {lastStepNumber} — Final Researcher Checklist</h2><p className="text-gray-500 text-xs">Confirm each item. You can optionally request review and complete when ready.</p></div>
          <div className="space-y-3">
            {[
              { key: 'manuscriptReviewed', label: `I have reviewed all ${sectionKeys.length} manuscript sections and they accurately represent my research` },
              { key: 'flowAccurate',       label: isRctCompleted
                  ? 'The CONSORT participant flow diagram numbers are accurate and reconcile with the numbers randomised, allocated and analysed'
                  : isRCT
                  ? 'The planned participant flow diagram numbers are accurate and consistent with my Step 6 sample size'
                  : isCohort
                  ? 'The STROBE flow diagram numbers are accurate and reflect the actual enrolment and follow-up'
                  : `The ${checklistShortLabel} flow diagram numbers are accurate and reflect the actual screening process` },
              { key: 'coverLetterReady',   label: `The cover letter addresses ${targetJournal || 'the target journal'} and explains the contribution` },
              { key: 'checklistComplete',  label: `The ${checklistName} author checklist reflects my manuscript's actual coverage — ${authorChecklist.length} of ${checklistTotal} items addressed` },
              { key: 'readyToSubmit',      label: 'I confirm this submission package is complete and ready for peer review at a Q1 Scopus-indexed journal' },
            ].map(item => (
              <div key={item.key} onClick={() => toggleCheck(item.key)} className={`flex items-start gap-3 p-3 rounded-xl border cursor-pointer transition ${checks[item.key] ? 'border-green-700 bg-green-950/40' : 'border-gray-700 bg-gray-800 hover:border-gray-500'}`}>
                <div className={`w-5 h-5 rounded border-2 flex items-center justify-center shrink-0 mt-0.5 transition ${checks[item.key] ? 'border-green-500 bg-green-500' : 'border-gray-500'}`}>{checks[item.key] && <span className="text-white text-xs">✓</span>}</div>
                <p className={`text-sm leading-relaxed ${checks[item.key] ? 'text-green-200' : 'text-gray-300'}`}>{item.label}</p>
              </div>
            ))}
          </div>
        </div>

        {allChecked && reviewResult && (
          <div className={`rounded-2xl border p-5 space-y-3 ${reviewResult.verdict === 'APPROVED' ? 'bg-green-950/40 border-green-700' : reviewResult.verdict === 'NEEDS WORK' ? 'bg-yellow-950/40 border-yellow-700' : 'bg-red-950/40 border-red-800'}`}>
            <div className="flex items-center justify-between">
              <p className="text-sm font-medium text-white">Claude Review — Step {lastStepNumber}</p>
              <span className={`text-xs font-bold px-3 py-1 rounded-full ${reviewResult.verdict === 'APPROVED' ? 'bg-green-800 text-green-200' : reviewResult.verdict === 'NEEDS WORK' ? 'bg-yellow-800 text-yellow-200' : 'bg-red-800 text-red-200'}`}>{reviewResult.verdict}</span>
            </div>
            <div className="bg-gray-900 rounded-xl p-4 max-h-72 overflow-y-auto"><pre className="text-gray-300 text-xs leading-relaxed whitespace-pre-wrap font-sans">{reviewResult.feedback}</pre></div>
          </div>
        )}

        {allChecked && (
          <div className="flex gap-3">
            <button onClick={requestReview} disabled={reviewing}
              className="flex-1 bg-purple-700 hover:bg-purple-600 disabled:opacity-50 text-white text-sm font-medium py-3 rounded-xl transition">
              {reviewing ? 'Reviewing...' : reviewResult ? '↺ Re-run Review' : '🔍 Review'}
            </button>
            <button onClick={confirmComplete}
              className="flex-1 bg-green-600 hover:bg-green-500 text-white text-sm font-medium py-3 rounded-xl transition">
              ✓ Verify &amp; Complete Step {lastStepNumber}
            </button>
          </div>
        )}

        {!allChecked && (
          <p className="text-yellow-400 text-xs">⚠ Confirm all checklist items to complete the final step.</p>
        )}

        <button onClick={() => router.push('/playbook')}
          className="w-full bg-gray-900 border border-gray-800 hover:border-gray-600 text-gray-400 hover:text-white text-sm font-medium py-3 rounded-2xl transition">
          ← Back to Steps
        </button>
      </div>
    </main>
  )
}