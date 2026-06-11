'use client'
import { getStepCount } from '../lib/stepRegistry'
import { useState, useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { saveStepData, markStepComplete, saveStepReview, getResearch } from '../lib/researchStore'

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
      <input type="number" min="0" value={value || 0} onChange={e => onChange(parseInt(e.target.value) || 0)}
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
  const [flowNumbers, setFlowNumbers] = useState({ identified: 0, duplicates_removed: 0, screened: 0, excluded_title: 0, full_text: 0, excluded_fulltext: 0, included: 0 })
  const [coverLetter, setCoverLetter]     = useState('')
  const [targetJournal, setTargetJournal] = useState('')
  const [authorChecklist, setAuthorChecklist] = useState([])
  const [userNotes, setUserNotes]         = useState('')
  const [userEdits, setUserEdits]         = useState([])
  const [checks, setChecks] = useState({ manuscriptReviewed: false, flowAccurate: false, coverLetterReady: false, checklistComplete: false, readyToSubmit: false })
  const [reviewing, setReviewing]       = useState(false)
  const [reviewResult, setReviewResult] = useState(null)
  const [totalSteps, setTotalSteps]     = useState(13)
  const [lastStepNumber, setLastStepNumber] = useState(13)
  const router = useRouter()
  const hasRun = useRef(false)

  useEffect(() => {
    if (hasRun.current) return
    hasRun.current = true
    const id = sessionStorage.getItem('active_research_id')
    if (id) {
      const r = getResearch(id)
      if (r) {
        const total = getStepCount(r.researchTypeKey || 'SYSTEMATIC_REVIEW')
        setTotalSteps(total)
        setLastStepNumber(total)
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
            if (rep.flow) setFlowNumbers(prev => ({
              ...prev,
              identified:         rep.flow.identified        || prev.identified,
              duplicates_removed: rep.flow.duplicatesRemoved || prev.duplicates_removed,
              screened:           rep.flow.screened          || prev.screened,
              excluded_title:     rep.flow.excludedAbstract  || prev.excluded_title,
              full_text:          rep.flow.fullTextAssessed  || prev.full_text,
              excluded_fulltext:  rep.flow.excludedFullText  || prev.excluded_fulltext,
              included:           rep.flow.included          || prev.included,
            }))
          }
          if (r.reviews?.[total]) setReviewResult(r.reviews[total])
          setLoading(false)
          return
        }
      }
    }
    const stored = sessionStorage.getItem('final_summary')
    if (!stored) { router.push('/'); return }
    runPackager(JSON.parse(stored))
  }, [])

  const loadData = (data) => {
    setPackager(data); setSections(data.manuscript_sections || data.sections || {})
    setCoverLetter(data.cover_letter || ''); setTargetJournal(data.target_journal || '')
    setAuthorChecklist(data.author_checklist || data.prisma_checklist || [])
    setUserNotes(data.user_notes || '')
    if (data.flow_diagram) setFlowNumbers(prev => ({ ...prev, ...data.flow_diagram }))
  }

  const runPackager = async (summary) => {
    setLoading(true)
    try {
      const screening   = sessionStorage.getItem('screening')
      const synthesizer = sessionStorage.getItem('synthesizer')
      const quality     = sessionStorage.getItem('quality')
      const audit       = sessionStorage.getItem('audit')
      const playbook    = sessionStorage.getItem('playbook')
      const reporting   = sessionStorage.getItem('reporting')

      const res = await fetch('http://localhost:8000/packager/run', {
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
      const rep = reporting ? JSON.parse(reporting) : null
      if (rep) {
        if (rep.sections && Object.keys(rep.sections).some(k => rep.sections[k]?.trim())) {
          setSections(prev => ({ ...prev, ...rep.sections }))
        }
        if (rep.coverLetter)   setCoverLetter(rep.coverLetter)
        if (rep.targetJournal) setTargetJournal(rep.targetJournal)
        if (rep.flow) setFlowNumbers(prev => ({
          ...prev,
          identified:         rep.flow.identified        || prev.identified,
          duplicates_removed: rep.flow.duplicatesRemoved || prev.duplicates_removed,
          screened:           rep.flow.screened          || prev.screened,
          excluded_title:     rep.flow.excludedAbstract  || prev.excluded_title,
          full_text:          rep.flow.fullTextAssessed  || prev.full_text,
          excluded_fulltext:  rep.flow.excludedFullText  || prev.excluded_fulltext,
          included:           rep.flow.included          || prev.included,
        }))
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
        if (rep.flow) setFlowNumbers(prev => ({
          ...prev,
          identified:         rep.flow.identified        || 0,
          duplicates_removed: rep.flow.duplicatesRemoved || 0,
          screened:           rep.flow.screened          || 0,
          excluded_title:     rep.flow.excludedAbstract  || 0,
          full_text:          rep.flow.fullTextAssessed  || 0,
          excluded_fulltext:  rep.flow.excludedFullText  || 0,
          included:           rep.flow.included          || 0,
        }))
      }
      setPackager({})
    }
    setLoading(false)
  }

  const recordEdit = (field, oldVal, newVal) => setUserEdits(prev => [...prev, { field, oldValue: String(oldVal || '').slice(0,100), newValue: String(newVal || '').slice(0,100), timestamp: new Date().toISOString() }])
  const updateSection = (key, value) => { recordEdit(`section.${key}`, sections[key]?.slice(0,80), value.slice(0,80)); setSections(prev => ({ ...prev, [key]: value })) }
  const updateFlowNumber = (key, value) => { recordEdit(`flow.${key}`, flowNumbers[key], value); setFlowNumbers(prev => ({ ...prev, [key]: value })) }
  const updateCoverLetter   = (v) => { recordEdit('cover_letter', coverLetter.slice(0,80), v.slice(0,80)); setCoverLetter(v) }
  const updateTargetJournal = (v) => { recordEdit('target_journal', targetJournal, v); setTargetJournal(v) }
  const updateUserNotes     = (v) => { recordEdit('user_notes', userNotes, v); setUserNotes(v) }

  const buildCurrentData = () => ({ ...packager, manuscript_sections: sections, flow_diagram: flowNumbers, cover_letter: coverLetter, target_journal: targetJournal, author_checklist: authorChecklist, user_notes: userNotes, user_edits: userEdits, files: { manuscript: Object.keys(sections).length > 0, flow_diagram: flowNumbers.included > 0, cover_letter: coverLetter.length > 0, author_checklist: authorChecklist.length > 0 } })
  const saveEdits = () => { const id = sessionStorage.getItem('active_research_id'); if (id) saveStepData(id, 'packager', buildCurrentData()) }
  const toggleCheck = (key) => { setChecks(prev => ({ ...prev, [key]: !prev[key] })); setReviewResult(null) }
  const allChecked  = Object.values(checks).every(Boolean)

  const flowConsistent = () => {
    const afterDup = flowNumbers.identified - flowNumbers.duplicates_removed
    const afterScreen = afterDup - flowNumbers.excluded_title
    return Math.abs(afterScreen - flowNumbers.full_text) <= 1 && Math.abs(flowNumbers.full_text - flowNumbers.excluded_fulltext - flowNumbers.included) <= 1
  }

  const downloadFile = async (endpoint, filename) => {
    try {
      const res = await fetch(`http://localhost:8000/packager/${endpoint}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(buildCurrentData()) })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const blob = await res.blob(); const url = URL.createObjectURL(blob)
      const a = document.createElement('a'); a.href = url; a.download = filename; a.click(); URL.revokeObjectURL(url)
    } catch { alert(`Could not download ${filename}. The packager download routes may not be available yet on the backend.`) }
  }

  const requestReview = async () => {
    setReviewing(true); saveEdits()
    const id = sessionStorage.getItem('active_research_id'); const r = id ? getResearch(id) : null
    const sectionKeys = Object.keys(sections)
    const prompt = `You are a strict systematic review methodology expert.
Reviewing Step ${lastStepNumber} (Publication Packager) — assembling the final submission package.

Research Title: ${r?.data?.setup?.title || r?.title || 'Unknown'}
Target Journal: ${targetJournal || 'Not specified'}
Manuscript Sections (${sectionKeys.length}): ${sectionKeys.join(', ')}

PRISMA Flow Diagram:
- Identified: ${flowNumbers.identified}
- Duplicates removed: ${flowNumbers.duplicates_removed}
- Screened: ${flowNumbers.screened}
- Excluded (title/abstract): ${flowNumbers.excluded_title}
- Full-text assessed: ${flowNumbers.full_text}
- Excluded (full-text): ${flowNumbers.excluded_fulltext}
- Included: ${flowNumbers.included}

Cover Letter (first 200 chars): ${coverLetter.slice(0,200)}
Author Checklist Items: ${authorChecklist.length} (PRISMA 2020 requires 27)
User Edits: ${userEdits.length}

Review: Are all required manuscript sections present? Are flow diagram numbers consistent? Is the cover letter professional? Is the checklist sufficient (27 items)? Any issues that would cause desk rejection at a Q1 journal?

End with exactly one of:
VERDICT: APPROVED
VERDICT: NEEDS WORK`
    try {
      const res = await fetch('http://localhost:8000/review/step', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt }) })
      const data = await res.json()
      const result = { stepNumber: lastStepNumber, stepLabel: 'Publication Packager', verdict: data.verdict, feedback: data.feedback, userEdits: userEdits.length, timestamp: Date.now() }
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
          <p className="text-gray-400 text-sm">Review and finalise your complete submission package. All edits are recorded. Completing this is the last methodology step — the full Final Peer Review then becomes available.</p>
        </div>

        {userEdits.length > 0 && <div className="bg-blue-950 border border-blue-800 rounded-xl px-4 py-3 flex items-center justify-between"><p className="text-blue-300 text-xs">✎ {userEdits.length} edit{userEdits.length > 1 ? 's' : ''} recorded</p><button onClick={saveEdits} className="text-blue-400 hover:text-blue-200 text-xs underline transition">Save edits</button></div>}
        {flowNumbers.identified > 0 && !flowConsistent() && <div className="bg-red-950 border border-red-800 rounded-2xl px-5 py-4"><p className="text-red-400 font-medium text-sm mb-1">⚠ Flow Diagram Numbers Inconsistent</p><p className="text-gray-400 text-xs">Check the Flow Diagram tab — numbers must be mathematically consistent.</p></div>}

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
                <EditableField label={key.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase())} value={sections[key]} onSave={v => updateSection(key, v)} hint="Keep it concise and PRISMA 2020 compliant." rows={6} />
              </div>
            )) : <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 text-center"><p className="text-gray-500 text-sm">No manuscript sections carried over. They are drafted in the previous (reporting) step.</p></div>}
          </div>
        )}

        {activeTab === 'flow diagram' && (
          <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-5">
            <div><h2 className="text-sm font-medium text-white mb-1">PRISMA 2020 Flow Diagram</h2><p className="text-gray-500 text-xs">Enter actual numbers from your screening process. Must be mathematically consistent.</p></div>
            <div className="space-y-3 border-b border-gray-800 pb-4">
              <p className="text-blue-400 text-xs font-medium uppercase tracking-wide">Stage 1 — Identification</p>
              <FlowNumber label="Records identified across databases" value={flowNumbers.identified} onChange={v => updateFlowNumber('identified', v)} />
              <FlowNumber label="Duplicate records removed" value={flowNumbers.duplicates_removed} onChange={v => updateFlowNumber('duplicates_removed', v)} />
            </div>
            <div className="space-y-3 border-b border-gray-800 pb-4">
              <p className="text-blue-400 text-xs font-medium uppercase tracking-wide">Stage 2 — Screening</p>
              <FlowNumber label="Records screened (title & abstract)" value={flowNumbers.screened} onChange={v => updateFlowNumber('screened', v)} hint={`Should equal ${flowNumbers.identified - flowNumbers.duplicates_removed}`} />
              <FlowNumber label="Records excluded (title & abstract)" value={flowNumbers.excluded_title} onChange={v => updateFlowNumber('excluded_title', v)} />
            </div>
            <div className="space-y-3 border-b border-gray-800 pb-4">
              <p className="text-blue-400 text-xs font-medium uppercase tracking-wide">Stage 3 — Eligibility</p>
              <FlowNumber label="Full-text articles assessed" value={flowNumbers.full_text} onChange={v => updateFlowNumber('full_text', v)} hint={`Should equal ${flowNumbers.screened - flowNumbers.excluded_title}`} />
              <FlowNumber label="Full-text articles excluded" value={flowNumbers.excluded_fulltext} onChange={v => updateFlowNumber('excluded_fulltext', v)} />
            </div>
            <div className="space-y-3">
              <p className="text-blue-400 text-xs font-medium uppercase tracking-wide">Stage 4 — Included</p>
              <FlowNumber label="Studies included in review" value={flowNumbers.included} onChange={v => updateFlowNumber('included', v)} hint={`Should equal ${flowNumbers.full_text - flowNumbers.excluded_fulltext}`} />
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
            <div><h2 className="text-sm font-medium text-white mb-1">PRISMA 2020 Author Checklist</h2><p className="text-gray-500 text-xs">{authorChecklist.length} of 27 required items.{authorChecklist.length < 27 ? ` ⚠ ${27 - authorChecklist.length} items missing.` : ''}</p></div>
            <div className="space-y-2 max-h-96 overflow-y-auto">
              {authorChecklist.map((item, i) => <div key={i} className="flex gap-3 items-start bg-gray-800 rounded-lg px-3 py-2"><span className="text-green-400 text-xs shrink-0 mt-0.5">✓</span><p className="text-gray-300 text-xs leading-relaxed">{item}</p></div>)}
              {authorChecklist.length === 0 && <p className="text-gray-600 text-xs italic px-3">No checklist items generated. The PRISMA 27-item checklist is completed in the previous (reporting) step.</p>}
            </div>
          </div>
        )}

        {activeTab === 'downloads' && (
          <div className="space-y-3">
            <div className="bg-gray-800 border border-gray-700 rounded-xl px-4 py-3"><p className="text-gray-400 text-xs">Save all edits before downloading. Note: the packager download routes are a backend feature still being built — if a download fails, that route is not yet available.</p></div>
            {[
              { label: 'Manuscript (.docx)',         endpoint: 'manuscript',   filename: 'Manuscript.docx',         icon: '📄' },
              { label: 'PRISMA Flow Diagram (.png)',  endpoint: 'flow_diagram', filename: 'PRISMA_Flow_Diagram.png', icon: '📊' },
              { label: 'Cover Letter (.docx)',        endpoint: 'cover_letter', filename: 'Cover_Letter.docx',       icon: '✉️' },
              { label: 'Author Checklist (.pdf)',     endpoint: 'checklist',    filename: 'PRISMA_Checklist.pdf',    icon: '✅' },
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
          <div><h2 className="text-sm font-medium text-white mb-1">Step {lastStepNumber} — Final Researcher Checklist</h2><p className="text-gray-500 text-xs">Confirm each item. You can optionally request peer review, and complete when ready.</p></div>
          <div className="space-y-3">
            {[
              { key: 'manuscriptReviewed', label: `I have reviewed all ${sectionKeys.length} manuscript sections and they accurately represent my research` },
              { key: 'flowAccurate',       label: 'The PRISMA flow diagram numbers are accurate and reflect the actual screening process' },
              { key: 'coverLetterReady',   label: `The cover letter addresses ${targetJournal || 'the target journal'} and explains the contribution` },
              { key: 'checklistComplete',  label: 'The PRISMA 2020 author checklist is complete and all items are addressed in the manuscript' },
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
              <p className="text-sm font-medium text-white">Claude Peer Review — Step {lastStepNumber}</p>
              <span className={`text-xs font-bold px-3 py-1 rounded-full ${reviewResult.verdict === 'APPROVED' ? 'bg-green-800 text-green-200' : reviewResult.verdict === 'NEEDS WORK' ? 'bg-yellow-800 text-yellow-200' : 'bg-red-800 text-red-200'}`}>{reviewResult.verdict}</span>
            </div>
            <div className="bg-gray-900 rounded-xl p-4 max-h-72 overflow-y-auto"><pre className="text-gray-300 text-xs leading-relaxed whitespace-pre-wrap font-sans">{reviewResult.feedback}</pre></div>
          </div>
        )}

        {allChecked && (
          <div className="flex gap-3">
            <button onClick={requestReview} disabled={reviewing}
              className="flex-1 bg-purple-700 hover:bg-purple-600 disabled:opacity-50 text-white text-sm font-medium py-3 rounded-xl transition">
              {reviewing ? 'Reviewing...' : reviewResult ? '↺ Re-run Peer Review' : '🔍 Request Peer Review'}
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