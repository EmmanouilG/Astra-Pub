'use client'
import { useState, useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import {
  getResearch,
  saveStepData,
  markStepComplete,
  saveStepReview,
} from '../lib/researchStore'

const PRISMA_CHECKLIST_ITEMS = [
  { section: 'Title',        item: 1,  label: 'Title identifies the report as a systematic review' },
  { section: 'Abstract',     item: 2,  label: 'Abstract provides a structured summary of the review' },
  { section: 'Introduction', item: 3,  label: 'Describes the rationale for the review' },
  { section: 'Introduction', item: 4,  label: 'Provides an explicit statement of the objectives' },
  { section: 'Methods',      item: 5,  label: 'Protocol and registration reported (PROSPERO/OSF number if applicable)' },
  { section: 'Methods',      item: 6,  label: 'Eligibility criteria specified (PICO elements)' },
  { section: 'Methods',      item: 7,  label: 'All information sources described (databases, dates)' },
  { section: 'Methods',      item: 8,  label: 'Full search strategy for at least one database reported' },
  { section: 'Methods',      item: 9,  label: 'Study selection process described' },
  { section: 'Methods',      item: 10, label: 'Data extraction process described' },
  { section: 'Methods',      item: 11, label: 'List of data items extracted from each study' },
  { section: 'Methods',      item: 12, label: 'Methods for assessing risk of bias described' },
  { section: 'Methods',      item: 13, label: 'Methods for synthesising results described' },
  { section: 'Methods',      item: 14, label: 'Methods for assessing certainty of evidence described' },
  { section: 'Results',      item: 15, label: 'Results of search (PRISMA flow diagram included)' },
  { section: 'Results',      item: 16, label: 'Characteristics of included studies presented' },
  { section: 'Results',      item: 17, label: 'Risk of bias assessment results reported for each study' },
  { section: 'Results',      item: 18, label: 'Results of individual studies presented' },
  { section: 'Results',      item: 19, label: 'Results of synthesis reported' },
  { section: 'Results',      item: 20, label: 'Results of investigations of heterogeneity reported' },
  { section: 'Results',      item: 21, label: 'Results of any additional analyses reported' },
  { section: 'Discussion',   item: 22, label: 'Summary of main findings provided' },
  { section: 'Discussion',   item: 23, label: 'Limitations of the review discussed' },
  { section: 'Discussion',   item: 24, label: 'Conclusions presented' },
  { section: 'Other',        item: 25, label: 'Funding sources reported' },
  { section: 'Other',        item: 26, label: 'Competing interests declared' },
  { section: 'Other',        item: 27, label: 'Availability of data, code, and other materials stated' },
]

const MANUSCRIPT_SECTIONS = [
  { key: 'title',         label: 'Title',                    required: true },
  { key: 'abstract',      label: 'Abstract',                 required: true },
  { key: 'introduction',  label: 'Introduction',             required: true },
  { key: 'methods',       label: 'Methods',                  required: true },
  { key: 'results',       label: 'Results',                  required: true },
  { key: 'discussion',    label: 'Discussion',               required: true },
  { key: 'conclusion',    label: 'Conclusion',               required: true },
  { key: 'references',    label: 'References',               required: true },
  { key: 'appendices',    label: 'Appendices / Supplementary', required: false },
]

function FlowNumber({ label, value, onChange, hint, warning }) {
  return (
    <div className="space-y-1">
      <label className="block text-xs font-medium text-gray-400">{label}</label>
      <input type="number" min="0" value={value ?? ''}
        onChange={e => onChange(parseInt(e.target.value) || 0)}
        className="w-full bg-gray-800 border border-gray-700 rounded-xl px-3 py-2.5 text-sm text-white focus:outline-none focus:border-blue-500"
      />
      {hint    && <p className="text-gray-500 text-xs">{hint}</p>}
      {warning && <p className="text-yellow-400 text-xs">⚠ {warning}</p>}
    </div>
  )
}

function ManuscriptSection({ label, value, onChange, required, rows = 5 }) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft]     = useState(value || '')
  const ref = useRef(null)
  useEffect(() => { if (editing) ref.current?.focus() }, [editing])
  const save = () => { onChange(draft.trim()); setEditing(false) }

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <p className="text-xs font-medium text-gray-400">{label}</p>
          {required && <span className="text-red-400 text-xs">*</span>}
          {value && <span className="text-green-400 text-xs">✓</span>}
        </div>
        {!editing && (
          <button onClick={() => { setDraft(value || ''); setEditing(true) }}
            className="text-xs text-blue-500 hover:text-blue-300 transition">
            {value ? 'Edit' : 'Write'}
          </button>
        )}
      </div>
      {editing ? (
        <div className="space-y-2">
          <textarea ref={ref} value={draft} onChange={e => setDraft(e.target.value)} rows={rows}
            className="w-full bg-gray-800 border border-blue-500 rounded-xl px-3 py-2 text-sm text-white focus:outline-none resize-y"
          />
          <div className="flex gap-2">
            <button onClick={save}
              className="bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium px-4 py-1.5 rounded-lg transition">
              Save
            </button>
            <button onClick={() => setEditing(false)}
              className="text-gray-500 hover:text-white text-xs transition">Cancel</button>
          </div>
        </div>
      ) : (
        <div className="bg-gray-800 rounded-xl px-3 py-3 min-h-12 max-h-48 overflow-y-auto">
          {value
            ? <pre className="text-gray-200 text-sm leading-relaxed whitespace-pre-wrap font-sans">{value}</pre>
            : <p className="text-gray-600 text-xs italic">Not written yet — click Write to start</p>
          }
        </div>
      )}
    </div>
  )
}

export default function ReportingPage() {
  const [research, setResearch]   = useState(null)

  // PRISMA flow diagram numbers
  const [flow, setFlow] = useState({
    identified:        0,
    duplicatesRemoved: 0,
    screened:          0,
    excludedAbstract:  0,
    fullTextAssessed:  0,
    excludedFullText:  0,
    included:          0,
  })

  // Manuscript sections
  const [sections, setSections] = useState({})

  // PRISMA checklist
  const [checkedItems, setCheckedItems] = useState({})

  // Other fields
  const [targetJournal, setTargetJournal]   = useState('')
  const [coverLetter, setCoverLetter]       = useState('')
  const [fundingStatement, setFundingStatement] = useState('This research received no specific grant from any funding agency.')

  const [checks, setChecks] = useState({
    flowAccurate:      false,
    manuscriptDone:    false,
    checklistComplete: false,
    coverLetterReady:  false,
    readyToSubmit:     false,
  })

  const [reviewing, setReviewing]       = useState(false)
  const [reviewResult, setReviewResult] = useState(null)
  const [activeTab, setActiveTab]       = useState('flow')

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

    if (r.data?.reporting) {
      const d = r.data.reporting
      setFlow(d.flow || flow)
      setSections(d.sections || {})
      setCheckedItems(d.checkedItems || {})
      setTargetJournal(d.targetJournal || '')
      setCoverLetter(d.coverLetter || '')
      setFundingStatement(d.fundingStatement || 'This research received no specific grant from any funding agency.')
      if (r.reviews?.[9]) setReviewResult(r.reviews[9])
      return
    }

    // Pre-populate flow numbers from previous steps
    const lit       = r.data?.literature
    const screening = r.data?.screening
    if (lit) {
      setFlow(prev => ({
        ...prev,
        identified:        lit.totalIdentified || 0,
        duplicatesRemoved: lit.duplicatesRemoved || 0,
        screened:          lit.afterDedup || 0,
      }))
    }
    if (screening) {
      setFlow(prev => ({
        ...prev,
        excludedAbstract: screening.titleAbstractExcluded || 0,
        fullTextAssessed: screening.fullTextAssessed || 0,
        excludedFullText: screening.fullTextExcluded || 0,
        included:         screening.finalIncluded || 0,
      }))
    }
  }, [])

  // ── Flow consistency ──────────────────────────────────────────
  const afterDedup     = flow.identified - flow.duplicatesRemoved
  const afterAbstract  = flow.screened - flow.excludedAbstract
  const afterFullText  = flow.fullTextAssessed - flow.excludedFullText
  const flowConsistent = afterDedup >= 0 && afterAbstract >= 0 && afterFullText >= 0 &&
    flow.included <= flow.fullTextAssessed

  const updateFlow = (key, value) => {
    setFlow(prev => ({ ...prev, [key]: value }))
    setReviewResult(null)
  }

  const updateSection = (key, value) => {
    setSections(prev => ({ ...prev, [key]: value }))
    setReviewResult(null)
  }

  const togglePrismaItem = (itemNum) => {
    setCheckedItems(prev => ({ ...prev, [itemNum]: !prev[itemNum] }))
    setReviewResult(null)
  }

  // ── Counts ────────────────────────────────────────────────────
  const requiredSections    = MANUSCRIPT_SECTIONS.filter(s => s.required)
  const completedSections   = requiredSections.filter(s => sections[s.key]?.trim())
  const checkedPrismaCount  = Object.values(checkedItems).filter(Boolean).length
  const groupedChecklist    = PRISMA_CHECKLIST_ITEMS.reduce((acc, item) => {
    if (!acc[item.section]) acc[item.section] = []
    acc[item.section].push(item)
    return acc
  }, {})

  // ── Save ──────────────────────────────────────────────────────
  const saveData = () => {
    const id = sessionStorage.getItem('active_research_id')
    if (!id) return
    const data = {
      flow,
      sections,
      checkedItems,
      targetJournal,
      coverLetter,
      fundingStatement,
      prismaFlowComplete:    flowConsistent && flow.included > 0,
      manuscriptSections:    Object.keys(sections).filter(k => sections[k]?.trim()),
      prismaChecklistItems:  Object.keys(checkedItems).filter(k => checkedItems[k]),
    }
    saveStepData(id, 'reporting', data)
    sessionStorage.setItem('reporting', JSON.stringify(data))
  }

  const toggleCheck = (key) => {
    setChecks(prev => ({ ...prev, [key]: !prev[key] }))
    setReviewResult(null)
  }

  const allChecked = Object.values(checks).every(Boolean)
  const hasMinData = flowConsistent && flow.included > 0 &&
    completedSections.length >= 5 &&
    checkedPrismaCount >= 20

  const canReview = allChecked && hasMinData

  // ── Claude review ─────────────────────────────────────────────
  const requestReview = async () => {
    setReviewing(true)
    saveData()
    const id = sessionStorage.getItem('active_research_id')
    const r  = id ? getResearch(id) : null

    const prompt = `You are a strict systematic review methodology expert following PRISMA 2020.
Reviewing Step 9 (Reporting & Publication) — FINAL step.

Research Title  : ${r?.data?.setup?.title || 'Unknown'}
Review Type     : ${r?.data?.setup?.reviewTypeLabel || 'Unknown'}
Target Journal  : ${targetJournal || 'Not specified'}

PRISMA Flow Diagram:
- Records identified: ${flow.identified}
- Duplicates removed: ${flow.duplicatesRemoved}
- Records screened: ${flow.screened}
- Excluded at abstract: ${flow.excludedAbstract}
- Full-text assessed: ${flow.fullTextAssessed}
- Excluded at full-text: ${flow.excludedFullText}
- Studies included: ${flow.included}
- Flow consistent: ${flowConsistent ? 'Yes' : 'NO — NUMBERS INCONSISTENT'}

Manuscript sections completed (${completedSections.length}/${requiredSections.length} required):
${requiredSections.map(s => `  ${sections[s.key] ? '✓' : '✕'} ${s.label}`).join('\n')}

PRISMA 2020 checklist: ${checkedPrismaCount}/27 items checked
Cover letter: ${coverLetter.length > 50 ? 'Written' : 'Missing or too short'}
Funding statement: ${fundingStatement}

Check per PRISMA 2020:
1. Is the PRISMA flow diagram complete and mathematically consistent?
2. Are all required manuscript sections completed?
3. Are at least 25/27 PRISMA 2020 checklist items addressed?
4. Is the cover letter professional and journal-appropriate?
5. Are funding sources and conflicts of interest properly declared?
6. Are all limitations disclosed (including single-reviewer if applicable)?
7. Overall: is this submission package ready for a peer-reviewed journal?

End with exactly one of:
VERDICT: APPROVED
VERDICT: NEEDS WORK`

    try {
      const res = await fetch('http://localhost:8000/review/step', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ prompt })
      })
      const data   = await res.json()
      const result = {
        stepNumber: 9,
        stepLabel:  'Reporting & Publication',
        verdict:    data.verdict,
        feedback:   data.feedback,
        timestamp:  Date.now(),
      }
      setReviewResult(result)
      if (id) saveStepReview(id, 9, result)
    } catch {
      setReviewResult({ verdict: 'ERROR', feedback: 'Could not connect to API.', timestamp: Date.now() })
    }
    setReviewing(false)
  }

  const confirmComplete = () => {
    saveData()
    const id = sessionStorage.getItem('active_research_id')
    if (id) markStepComplete(id, 9)
    router.push('/dashboard')
  }

  return (
    <main className="min-h-screen bg-gray-950 text-white px-4 py-10">
      <div className="max-w-2xl mx-auto space-y-6">

        <div>
          <p className="text-blue-400 text-xs font-medium uppercase tracking-widest mb-1">Step 9 of 9 — Final</p>
          <h1 className="text-2xl font-bold mb-1">Reporting & Publication</h1>
          <p className="text-gray-400 text-sm">
            Complete your PRISMA flow diagram, write your manuscript sections,
            check compliance with PRISMA 2020, and prepare your submission package.
          </p>
        </div>

        {/* Progress summary */}
        <div className="grid grid-cols-3 gap-3">
          {[
            { label: 'Flow diagram',  value: flowConsistent && flow.included > 0 ? '✓' : '–', ok: flowConsistent && flow.included > 0 },
            { label: 'Manuscript',    value: `${completedSections.length}/${requiredSections.length}`, ok: completedSections.length >= requiredSections.length },
            { label: 'PRISMA items',  value: `${checkedPrismaCount}/27`, ok: checkedPrismaCount >= 25 },
          ].map(stat => (
            <div key={stat.label} className={`bg-gray-900 border rounded-xl p-4 text-center ${stat.ok ? 'border-green-800' : 'border-gray-800'}`}>
              <p className={`text-2xl font-bold ${stat.ok ? 'text-green-400' : 'text-white'}`}>{stat.value}</p>
              <p className="text-gray-500 text-xs mt-1">{stat.label}</p>
            </div>
          ))}
        </div>

        {/* Tabs */}
        <div className="flex gap-2 flex-wrap">
          {['flow', 'manuscript', 'checklist', 'submission'].map(tab => (
            <button key={tab} onClick={() => setActiveTab(tab)}
              className={`px-4 py-2 rounded-xl text-sm font-medium transition capitalize ${
                activeTab === tab ? 'bg-blue-600 text-white' : 'bg-gray-900 text-gray-400 hover:text-white border border-gray-800'
              }`}>
              {tab}
            </button>
          ))}
        </div>

        {/* ── Flow tab ── */}
        {activeTab === 'flow' && (
          <div className="space-y-4">
            <div className="bg-blue-950 border border-blue-800 rounded-xl px-4 py-3">
              <p className="text-blue-300 text-xs leading-relaxed">
                ✦ Flow numbers are pre-populated from Steps 5 and 6. Verify they are accurate
                — these appear directly in your PRISMA flow diagram.
              </p>
            </div>

            <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4">
              <p className="text-blue-400 text-xs font-medium uppercase tracking-wide">Identification</p>
              <FlowNumber label="Records identified across all databases" value={flow.identified} onChange={v => updateFlow('identified', v)} />
              <FlowNumber label="Duplicate records removed" value={flow.duplicatesRemoved} onChange={v => updateFlow('duplicatesRemoved', v)} />
            </div>

            <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4">
              <p className="text-blue-400 text-xs font-medium uppercase tracking-wide">Screening</p>
              <FlowNumber
                label="Records screened (title & abstract)"
                value={flow.screened}
                onChange={v => updateFlow('screened', v)}
                hint={`Should equal ${afterDedup} (identified minus duplicates)`}
              />
              <FlowNumber label="Records excluded at title/abstract" value={flow.excludedAbstract} onChange={v => updateFlow('excludedAbstract', v)} />
            </div>

            <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4">
              <p className="text-blue-400 text-xs font-medium uppercase tracking-wide">Eligibility</p>
              <FlowNumber
                label="Full-text articles assessed"
                value={flow.fullTextAssessed}
                onChange={v => updateFlow('fullTextAssessed', v)}
                hint={`Should equal ${afterAbstract}`}
              />
              <FlowNumber label="Full-text articles excluded" value={flow.excludedFullText} onChange={v => updateFlow('excludedFullText', v)} />
            </div>

            <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-3">
              <p className="text-blue-400 text-xs font-medium uppercase tracking-wide">Included</p>
              <FlowNumber
                label="Studies included in review"
                value={flow.included}
                onChange={v => updateFlow('included', v)}
                hint={`Should equal ${afterFullText}`}
              />
            </div>

            <div className={`rounded-xl px-4 py-3 text-xs ${
              flowConsistent && flow.included > 0
                ? 'bg-green-950 border border-green-800 text-green-300'
                : flow.included === 0
                ? 'bg-gray-800 border border-gray-700 text-gray-500'
                : 'bg-red-950 border border-red-800 text-red-300'
            }`}>
              {flow.included === 0
                ? 'Enter your flow diagram numbers above.'
                : flowConsistent
                ? `✓ Flow diagram is consistent — ${flow.included} studies included.`
                : '✕ Numbers are inconsistent — check each stage.'}
            </div>
          </div>
        )}

        {/* ── Manuscript tab ── */}
        {activeTab === 'manuscript' && (
          <div className="space-y-4">
            <div className="bg-gray-800 border border-gray-700 rounded-xl px-4 py-3">
              <p className="text-gray-400 text-xs">
                Write each section of your manuscript. Required sections are marked with *.
                You can draft here and copy into your word processor.
              </p>
            </div>
            <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-6">
              {MANUSCRIPT_SECTIONS.map(s => (
                <ManuscriptSection
                  key={s.key}
                  label={s.label}
                  required={s.required}
                  value={sections[s.key] || ''}
                  onChange={v => updateSection(s.key, v)}
                  rows={s.key === 'methods' || s.key === 'results' ? 8 : 5}
                />
              ))}
            </div>
          </div>
        )}

        {/* ── Checklist tab ── */}
        {activeTab === 'checklist' && (
          <div className="space-y-4">
            <div className="bg-gray-800 border border-gray-700 rounded-xl px-4 py-3 flex items-center justify-between">
              <p className="text-gray-400 text-xs">PRISMA 2020 — 27 item reporting checklist</p>
              <span className={`text-xs font-bold ${checkedPrismaCount >= 25 ? 'text-green-400' : 'text-yellow-400'}`}>
                {checkedPrismaCount}/27
              </span>
            </div>

            {Object.entries(groupedChecklist).map(([section, items]) => (
              <div key={section} className="bg-gray-900 border border-gray-800 rounded-2xl p-5 space-y-3">
                <p className="text-blue-400 text-xs font-medium uppercase tracking-wide">{section}</p>
                {items.map(item => (
                  <div key={item.item}
                    onClick={() => togglePrismaItem(item.item)}
                    className={`flex items-start gap-3 p-2.5 rounded-xl border cursor-pointer transition ${
                      checkedItems[item.item] ? 'border-green-800 bg-green-950/30' : 'border-gray-800 hover:border-gray-600'
                    }`}>
                    <div className={`w-4 h-4 rounded border-2 flex items-center justify-center shrink-0 mt-0.5 transition ${
                      checkedItems[item.item] ? 'border-green-500 bg-green-500' : 'border-gray-600'
                    }`}>
                      {checkedItems[item.item] && <span className="text-white text-xs leading-none">✓</span>}
                    </div>
                    <div className="flex-1 min-w-0">
                      <span className="text-gray-600 text-xs mr-2">#{item.item}</span>
                      <span className={`text-xs leading-relaxed ${checkedItems[item.item] ? 'text-green-200' : 'text-gray-300'}`}>
                        {item.label}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            ))}
          </div>
        )}

        {/* ── Submission tab ── */}
        {activeTab === 'submission' && (
          <div className="space-y-4">
            <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4">
              <div>
                <label className="block text-xs font-medium text-gray-400 mb-1">Target Journal</label>
                <input type="text" value={targetJournal}
                  onChange={e => setTargetJournal(e.target.value)}
                  placeholder="e.g. Systematic Reviews (BioMed Central)"
                  className="w-full bg-gray-800 border border-gray-700 rounded-xl px-3 py-2.5 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-gray-400 mb-1">
                  Cover Letter <span className="text-red-400">*</span>
                </label>
                <textarea value={coverLetter}
                  onChange={e => { setCoverLetter(e.target.value); setReviewResult(null) }}
                  rows={8}
                  placeholder={`Dear Editor,

I am pleased to submit our systematic review titled "${research?.data?.setup?.title || '[title]'}" for consideration in [Journal Name].

This review addresses [brief description of the gap and contribution].

The manuscript follows PRISMA 2020 reporting guidelines. [Add any specific points relevant to the journal.]

We confirm that this work is original, has not been published elsewhere, and is not under consideration by another journal.

Yours sincerely,
[Author name]`}
                  className="w-full bg-gray-800 border border-gray-700 rounded-xl px-3 py-2 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-blue-500 resize-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-gray-400 mb-1">Funding Statement</label>
                <textarea value={fundingStatement}
                  onChange={e => setFundingStatement(e.target.value)}
                  rows={2}
                  className="w-full bg-gray-800 border border-gray-700 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-blue-500 resize-none"
                />
              </div>
            </div>
          </div>
        )}

        {/* Checklist */}
        {hasMinData && (
          <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4">
            <div>
              <h2 className="text-sm font-medium text-white mb-1">Step 9 — Final Researcher Checklist</h2>
              <p className="text-gray-500 text-xs">Confirm each item before requesting Claude's final review.</p>
            </div>
            <div className="space-y-3">
              {[
                { key: 'flowAccurate',      label: `PRISMA flow diagram is accurate — ${flow.included} studies included, numbers consistent` },
                { key: 'manuscriptDone',    label: `All ${completedSections.length} required manuscript sections are complete and accurate` },
                { key: 'checklistComplete', label: `${checkedPrismaCount}/27 PRISMA 2020 checklist items are addressed in the manuscript` },
                { key: 'coverLetterReady',  label: `Cover letter is written and addresses ${targetJournal || 'the target journal'}` },
                { key: 'readyToSubmit',     label: 'I confirm this submission package is complete and ready for peer review' },
              ].map(item => (
                <div key={item.key} onClick={() => toggleCheck(item.key)}
                  className={`flex items-start gap-3 p-3 rounded-xl border cursor-pointer transition ${
                    checks[item.key] ? 'border-green-700 bg-green-950/40' : 'border-gray-700 bg-gray-800 hover:border-gray-500'
                  }`}>
                  <div className={`w-5 h-5 rounded border-2 flex items-center justify-center shrink-0 mt-0.5 transition ${
                    checks[item.key] ? 'border-green-500 bg-green-500' : 'border-gray-500'
                  }`}>
                    {checks[item.key] && <span className="text-white text-xs">✓</span>}
                  </div>
                  <p className={`text-sm leading-relaxed ${checks[item.key] ? 'text-green-200' : 'text-gray-300'}`}>
                    {item.label}
                  </p>
                </div>
              ))}
            </div>
            {!allChecked && (
              <p className="text-gray-600 text-xs">Complete all checklist items to request Claude's final review.</p>
            )}
          </div>
        )}

        {/* Claude review */}
        {canReview && (
          <div className="space-y-4">
            {reviewResult && (
              <div className={`rounded-2xl border p-5 space-y-3 ${
                reviewResult.verdict === 'APPROVED'   ? 'bg-green-950/40 border-green-700' :
                reviewResult.verdict === 'NEEDS WORK' ? 'bg-yellow-950/40 border-yellow-700' :
                'bg-red-950/40 border-red-800'
              }`}>
                <div className="flex items-center justify-between">
                  <p className="text-sm font-medium text-white">Claude Review — Step 9</p>
                  <span className={`text-xs font-bold px-3 py-1 rounded-full ${
                    reviewResult.verdict === 'APPROVED'   ? 'bg-green-800 text-green-200' :
                    reviewResult.verdict === 'NEEDS WORK' ? 'bg-yellow-800 text-yellow-200' :
                    'bg-red-800 text-red-200'
                  }`}>{reviewResult.verdict}</span>
                </div>

                {reviewResult.verdict === 'APPROVED' && (
                  <div className="bg-green-950 border border-green-800 rounded-xl px-4 py-3">
                    <p className="text-green-300 text-xs">
                      ✓ All 9 steps complete. After confirming, the Final Pipeline Review
                      will be available on your dashboard.
                    </p>
                  </div>
                )}

                <div className="bg-gray-900 rounded-xl p-4 max-h-64 overflow-y-auto">
                  <pre className="text-gray-300 text-xs leading-relaxed whitespace-pre-wrap font-sans">
                    {reviewResult.feedback}
                  </pre>
                </div>
                {reviewResult.verdict === 'NEEDS WORK' && (
                  <button onClick={requestReview} disabled={reviewing}
                    className="text-xs text-gray-500 hover:text-white transition">
                    {reviewing ? 'Reviewing...' : '↺ Edit above and request another review'}
                  </button>
                )}
              </div>
            )}

            {!reviewResult && (
              <button onClick={requestReview} disabled={reviewing}
                className="w-full bg-purple-700 hover:bg-purple-600 disabled:opacity-50 text-white font-medium py-3 rounded-xl text-sm transition">
                {reviewing ? 'Claude is reviewing...' : '🔍 Request Claude Final Review →'}
              </button>
            )}

            {reviewResult?.verdict === 'APPROVED' && (
              <button onClick={confirmComplete}
                className="w-full bg-green-600 hover:bg-green-500 text-white font-medium py-3 rounded-xl text-sm transition">
                Complete Research & Go to Dashboard ✓
              </button>
            )}

            {reviewResult?.verdict === 'NEEDS WORK' && (
              <div className="bg-yellow-950 border border-yellow-800 rounded-xl px-4 py-3">
                <p className="text-yellow-300 text-xs leading-relaxed">
                  ⚠ Claude has flagged issues that must be resolved before completing.
                  Edit the fields above to address the feedback, then request another review.
                </p>
              </div>
            )}
          </div>
        )}

        <button onClick={() => router.push('/extraction')}
          className="w-full bg-gray-900 border border-gray-800 hover:border-gray-600 text-gray-400 hover:text-white text-sm font-medium py-3 rounded-2xl transition">
          ← Back to Data Extraction
        </button>

      </div>
    </main>
  )
}