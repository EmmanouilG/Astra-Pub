'use client'
import { getStepCount } from '../lib/stepRegistry'
import { useState, useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import {
  getResearch,
  saveStepData,
  markStepComplete,
  saveStepReview,
} from '../lib/researchStore'

const DEFAULT_EXTRACTION_FIELDS = [
  'Study design',
  'Sample size / participants',
  'Country / setting',
  'Intervention / exposure',
  'Comparison / control',
  'Outcome measures',
  'Key findings',
  'Risk of bias judgement',
]

const ACCESS_OPTIONS = ['', 'Open access', 'Via library', 'Requested', 'Unavailable']

// ── Editable list (used for extraction field columns + limitations) ──
function EditableList({ label, items, onSave, addLabel, hint }) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft]     = useState([...items])
  const [newItem, setNewItem] = useState('')

  const addItem = () => {
    const t = newItem.trim()
    if (!t) return
    setDraft(p => [...p, t])
    setNewItem('')
  }
  const remove = (i) => setDraft(p => p.filter((_, idx) => idx !== i))
  const save   = () => { onSave(draft.filter(Boolean)); setEditing(false) }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <p className="text-xs font-medium text-gray-400">{label} ({items.length})</p>
        {!editing && (
          <button onClick={() => { setDraft([...items]); setEditing(true) }}
            className="text-xs text-blue-500 hover:text-blue-300 transition">Edit</button>
        )}
      </div>
      {editing ? (
        <div className="space-y-2 bg-gray-800 rounded-xl p-4">
          {hint && <p className="text-gray-500 text-xs mb-2">{hint}</p>}
          {draft.map((item, i) => (
            <div key={i} className="flex gap-2 items-start">
              <p className="flex-1 text-gray-200 text-xs leading-relaxed bg-gray-700 rounded-lg px-3 py-2">{item}</p>
              <button onClick={() => remove(i)}
                className="text-red-500 hover:text-red-300 text-xs mt-1.5 shrink-0">✕</button>
            </div>
          ))}
          <div className="flex gap-2 mt-2">
            <input value={newItem} onChange={e => setNewItem(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addItem() } }}
              placeholder={addLabel}
              className="flex-1 bg-gray-700 border border-gray-600 rounded-lg px-3 py-2 text-xs text-white placeholder-gray-500 focus:outline-none focus:border-blue-500"
            />
            <button onClick={addItem}
              className="bg-blue-600 hover:bg-blue-500 text-white text-xs px-3 py-2 rounded-lg transition">
              Add
            </button>
          </div>
          <div className="flex gap-2 pt-1">
            <button onClick={save}
              className="bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium px-4 py-1.5 rounded-lg transition">
              Save
            </button>
            <button onClick={() => setEditing(false)}
              className="text-gray-500 hover:text-white text-xs transition">Cancel</button>
          </div>
        </div>
      ) : (
        <div className="space-y-1.5">
          {items.map((item, i) => (
            <div key={i} className="flex gap-2 items-start bg-gray-800 rounded-lg px-3 py-2">
              <span className="text-gray-600 text-xs shrink-0 mt-0.5">{i + 1}.</span>
              <p className="text-gray-300 text-xs leading-relaxed">{item}</p>
            </div>
          ))}
          {items.length === 0 && (
            <p className="text-gray-600 text-xs italic px-3">None defined — click Edit to add</p>
          )}
        </div>
      )}
    </div>
  )
}

export default function ExtractionPage() {
  const [research, setResearch]   = useState(null)

  // vFINAL core: the fields (columns) + the studies (rows)
  const [fields, setFields]       = useState(DEFAULT_EXTRACTION_FIELDS)
  const [studies, setStudies]     = useState([])

  // Extraction integrity (belongs to extraction step)
  const [limitations, setLimitations]             = useState([])
  const [conflictStatement, setConflictStatement] = useState('The authors declare no conflicts of interest.')
  const [osfLink, setOsfLink]                     = useState('')
  const [notes, setNotes]                         = useState('')

  const [checks, setChecks] = useState({
    studiesEntered:    false,
    fieldsConsistent:  false,
    accessTracked:     false,
    limitationsListed: false,
    conflictDeclared:  false,
  })

  const [reviewing, setReviewing]       = useState(false)
  const [reviewResult, setReviewResult] = useState(null)
  const [downloading, setDownloading]   = useState(false)
  const [activeTab, setActiveTab]       = useState('table')
const [totalSteps, setTotalSteps]     = useState(13)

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
    setTotalSteps(getStepCount(r.researchTypeKey || 'SYSTEMATIC_REVIEW'))

    if (r.data?.extraction) {
      const d = r.data.extraction
      setFields(d.fields || DEFAULT_EXTRACTION_FIELDS)
      setStudies(d.studies || [])
      setLimitations(d.limitations || [])
      setConflictStatement(d.conflictStatement || 'The authors declare no conflicts of interest.')
      setOsfLink(d.osfLink || '')
      setNotes(d.notes || '')
      if (r.reviews?.[8]) setReviewResult(r.reviews[8])
      return
    }

    // Default single-reviewer limitation in a thesis context
    setLimitations(['Single-reviewer screening and data extraction (thesis context)'])
  }, [])

  // ── Study row operations ──
  const addStudy = () => {
    setStudies(prev => [...prev, { id: Date.now(), citation: '', access_status: '', values: {} }])
    setReviewResult(null)
  }
  const updateStudy = (id, patch) => {
    setStudies(prev => prev.map(s => s.id === id ? { ...s, ...patch } : s))
    setReviewResult(null)
  }
  const updateStudyValue = (id, field, value) => {
    setStudies(prev => prev.map(s =>
      s.id === id ? { ...s, values: { ...(s.values || {}), [field]: value } } : s
    ))
    setReviewResult(null)
  }
  const removeStudy = (id) => {
    setStudies(prev => prev.filter(s => s.id !== id))
    setReviewResult(null)
  }

  // ── Counts ──
  const studyCount   = studies.length
  const accessKnown  = studies.filter(s => (s.access_status || '').trim().length > 0).length
  const obtainedCount = studies.filter(s =>
    ['open access', 'via library'].includes((s.access_status || '').trim().toLowerCase())
  ).length

  // ── Build the payload the backend /extraction/vfinal.xlsx route expects ──
  const buildVFinalPayload = (r) => {
    // Screening rows: reuse any per-record screening data if present, else
    // derive a minimal screening row per extracted study (they passed screening).
    const screeningData = r?.data?.screening || {}
    let screeningRows = []
    if (Array.isArray(screeningData.records) && screeningData.records.length > 0) {
      screeningRows = screeningData.records
    } else {
      // Derive from the included studies — they are, by definition, included.
      screeningRows = studies.map((s, i) => ({
        id: i + 1,
        citation: s.citation || `Study ${i + 1}`,
        source: s.source || 'N/A',
        ta_decision: 'Include',
        ft_decision: 'Include',
        exclusion_reason: '',
      }))
    }

    const accessRows = studies.map((s, i) => ({
      id: i + 1,
      citation: s.citation || `Study ${i + 1}`,
      access_status: s.access_status || '',
      source_url: s.source_url || '',
      date_obtained: s.date_obtained || '',
    }))

    return {
      research: {
        title: r?.data?.setup?.title || r?.title || 'Untitled research',
        review_type: r?.data?.setup?.reviewTypeLabel || r?.researchTypeKey || 'Systematic Review',
      },
      screening: screeningRows,
      access: accessRows,
      extraction: {
        fields,
        studies: studies.map((s, i) => ({
          id: i + 1,
          citation: s.citation || `Study ${i + 1}`,
          values: s.values || {},
        })),
      },
    }
  }

  const saveData = () => {
    const id = sessionStorage.getItem('active_research_id')
    if (!id) return
    const data = {
      fields,
      studies,
      limitations,
      conflictStatement,
      osfLink,
      notes,
      studyCount,
    }
    saveStepData(id, 'extraction', data)
    sessionStorage.setItem('extraction', JSON.stringify(data))
  }

  const downloadVFinal = async () => {
    setDownloading(true)
    saveData()
    const id = sessionStorage.getItem('active_research_id')
    const r  = id ? getResearch(id) : null
    try {
      const res = await fetch('http://localhost:8000/extraction/vfinal.xlsx', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify(buildVFinalPayload(r)),
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const blob = await res.blob()
      const url  = URL.createObjectURL(blob)
      const a    = document.createElement('a')
      a.href = url
      a.download = 'AstraPub_vFINAL.xlsx'
      a.click()
      URL.revokeObjectURL(url)
    } catch {
      alert('Could not generate the vFINAL Excel. Make sure the API is running on localhost:8000.')
    }
    setDownloading(false)
  }

  const toggleCheck = (key) => {
    setChecks(prev => ({ ...prev, [key]: !prev[key] }))
    setReviewResult(null)
  }

  const allChecked = Object.values(checks).every(Boolean)
  const hasMinData = studyCount > 0 && fields.length > 0
  const canReview  = allChecked && hasMinData

  const requestReview = async () => {
    setReviewing(true)
    saveData()
    const id = sessionStorage.getItem('active_research_id')
    const r  = id ? getResearch(id) : null

    const tablePreview = studies.map((s, i) =>
      `  ${i + 1}. ${s.citation || 'Untitled'} | access: ${s.access_status || 'unknown'}`
    ).join('\n')

    const prompt = `You are a strict systematic review methodology expert following PRISMA 2020.
Reviewing Step 8 (Data Extraction — the vFINAL single source of truth).

Research Title   : ${r?.data?.setup?.title || 'Unknown'}
Review Type      : ${r?.data?.setup?.reviewTypeLabel || 'Unknown'}
Research Question: ${r?.data?.pico?.question || r?.data?.pico?.researchQuestion || 'Unknown'}

Extraction fields / columns (${fields.length}):
${fields.map((f, i) => `${i + 1}. ${f}`).join('\n')}

Included studies extracted (${studyCount}):
${tablePreview || '  None entered'}

Access status known for ${accessKnown}/${studyCount} studies; full text obtained for ${obtainedCount}.

Limitations acknowledged (${limitations.length}):
${limitations.map((l, i) => `${i + 1}. ${l}`).join('\n') || 'None listed'}

Conflict of interest: ${conflictStatement}
OSF link: ${osfLink || 'Not provided'}

Check per PRISMA 2020:
1. Are the extraction fields comprehensive and applied consistently across all studies? (Item 10)
2. Do the fields capture enough to answer the research question and assess risk of bias?
3. Is access status tracked for the included studies (the vFINAL access requirement)?
4. Are key limitations acknowledged, including single-reviewer extraction if applicable?
5. Is the conflict of interest statement present and complete?
6. Does this form a usable single source of truth (the vFINAL dataset) for synthesis?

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
        stepNumber: 8,
        stepLabel:  'Data Extraction (vFINAL)',
        verdict:    data.verdict,
        feedback:   data.feedback,
        timestamp:  Date.now(),
      }
      setReviewResult(result)
      if (id) saveStepReview(id, 8, result)
    } catch {
      setReviewResult({ verdict: 'ERROR', feedback: 'Could not connect to API.', timestamp: Date.now() })
    }
    setReviewing(false)
  }

  const confirmComplete = () => {
    saveData()
    const id = sessionStorage.getItem('active_research_id')
    if (id) markStepComplete(id, 8)
    router.push('/playbook')
  }

  return (
    <main className="min-h-screen bg-gray-950 text-white px-4 py-10">
      <div className="max-w-3xl mx-auto space-y-6">

        <div>
          <p className="text-blue-400 text-xs font-medium uppercase tracking-widest mb-1">Step 8 of {totalSteps}</p>
          <h1 className="text-2xl font-bold mb-1">Data Extraction — vFINAL</h1>
          <p className="text-gray-400 text-sm">
            Extract the data from every included study into the vFINAL table — your single source of
            truth for screening, extraction, and access status. Define your columns, add each study,
            and download the vFINAL Excel. The statistical synthesis is the next step.
          </p>
        </div>

        {/* Progress summary */}
        <div className="grid grid-cols-3 gap-3">
          {[
            { label: 'Studies',       value: studyCount, ok: studyCount > 0 },
            { label: 'Fields',        value: fields.length, ok: fields.length > 0 },
            { label: 'Access known',  value: `${accessKnown}/${studyCount || 0}`, ok: studyCount > 0 && accessKnown === studyCount },
          ].map(stat => (
            <div key={stat.label} className={`bg-gray-900 border rounded-xl p-4 text-center ${stat.ok ? 'border-green-800' : 'border-gray-800'}`}>
              <p className={`text-2xl font-bold ${stat.ok ? 'text-green-400' : 'text-white'}`}>{stat.value}</p>
              <p className="text-gray-500 text-xs mt-1">{stat.label}</p>
            </div>
          ))}
        </div>

        {/* Tabs */}
        <div className="flex gap-2 flex-wrap">
          {['table', 'fields', 'integrity'].map(tab => (
            <button key={tab} onClick={() => setActiveTab(tab)}
              className={`px-4 py-2 rounded-xl text-sm font-medium transition capitalize ${
                activeTab === tab ? 'bg-blue-600 text-white' : 'bg-gray-900 text-gray-400 hover:text-white border border-gray-800'
              }`}>
              {tab === 'table' ? 'Extraction Table' : tab}
            </button>
          ))}
        </div>

        {/* ── Extraction Table tab ── */}
        {activeTab === 'table' && (
          <div className="space-y-4">
            <div className="bg-blue-950 border border-blue-800 rounded-xl px-4 py-3">
              <p className="text-blue-300 text-xs leading-relaxed">
                ✦ Add each included study as a row. Fill the extraction fields and record full-text
                access status. This table is exported as the vFINAL Excel (Screening / Access / Extraction sheets).
              </p>
            </div>

            {studies.length === 0 && (
              <div className="bg-gray-900 border border-gray-800 rounded-2xl p-8 text-center">
                <p className="text-gray-500 text-sm mb-3">No studies added yet.</p>
                <button onClick={addStudy}
                  className="bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium px-5 py-2.5 rounded-xl transition">
                  + Add First Study
                </button>
              </div>
            )}

            {studies.map((study, idx) => (
              <div key={study.id} className="bg-gray-900 border border-gray-800 rounded-2xl p-5 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-gray-500 text-xs font-medium shrink-0">Study {idx + 1}</span>
                  <button onClick={() => removeStudy(study.id)}
                    className="text-red-500 hover:text-red-300 text-xs shrink-0">Remove</button>
                </div>

                <div>
                  <label className="block text-xs text-gray-500 mb-1">Citation (Author, Year)</label>
                  <input type="text" value={study.citation || ''}
                    onChange={e => updateStudy(study.id, { citation: e.target.value })}
                    placeholder="e.g. Smith et al., 2022"
                    className="w-full bg-gray-800 border border-gray-700 rounded-lg px-3 py-2 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-blue-500"
                  />
                </div>

                <div>
                  <label className="block text-xs text-gray-500 mb-1">Full-text access status</label>
                  <select value={study.access_status || ''}
                    onChange={e => updateStudy(study.id, { access_status: e.target.value })}
                    className="w-full bg-gray-800 border border-gray-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-blue-500">
                    {ACCESS_OPTIONS.map(o => <option key={o} value={o}>{o || 'Select status'}</option>)}
                  </select>
                </div>

                <div className="border-t border-gray-800 pt-3 space-y-2">
                  <p className="text-xs text-gray-500 font-medium">Extracted data</p>
                  {fields.map(field => (
                    <div key={field}>
                      <label className="block text-xs text-gray-500 mb-1">{field}</label>
                      <textarea
                        value={study.values?.[field] || ''}
                        onChange={e => updateStudyValue(study.id, field, e.target.value)}
                        rows={1}
                        placeholder={`${field}...`}
                        className="w-full bg-gray-800 border border-gray-700 rounded-lg px-3 py-1.5 text-sm text-white placeholder-gray-600 focus:outline-none focus:border-blue-500 resize-y"
                      />
                    </div>
                  ))}
                </div>
              </div>
            ))}

            {studies.length > 0 && (
              <button onClick={addStudy}
                className="w-full bg-gray-900 border border-gray-700 hover:border-blue-500 text-gray-300 hover:text-white text-sm font-medium py-3 rounded-xl transition">
                + Add Study
              </button>
            )}

            {hasMinData && (
              <button onClick={downloadVFinal} disabled={downloading}
                className="w-full bg-emerald-700 hover:bg-emerald-600 disabled:opacity-50 text-white text-sm font-medium py-3 rounded-xl transition">
                {downloading ? 'Generating…' : '⬇ Download vFINAL Excel'}
              </button>
            )}
          </div>
        )}

        {/* ── Fields tab ── */}
        {activeTab === 'fields' && (
          <div className="space-y-4">
            <div className="bg-blue-950 border border-blue-800 rounded-xl px-4 py-3">
              <p className="text-blue-300 text-xs leading-relaxed">
                ✦ These fields are the columns of your extraction table. They are pre-populated with
                standard fields — add or remove to match your research question and outcomes.
              </p>
            </div>
            <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6">
              <EditableList
                label="Extraction Fields (columns)"
                items={fields}
                onSave={v => { setFields(v); setReviewResult(null) }}
                addLabel="Add extraction field..."
                hint="Each field becomes a column applied to every study. Keep consistent across all studies."
              />
            </div>
            {studies.length > 0 && (
              <p className="text-gray-500 text-xs">
                Editing fields updates the columns for all {studyCount} studies in the table.
              </p>
            )}
          </div>
        )}

        {/* ── Integrity tab ── */}
        {activeTab === 'integrity' && (
          <div className="space-y-4">
            <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4">
              <EditableList
                label="Limitations"
                items={limitations}
                onSave={v => { setLimitations(v); setReviewResult(null) }}
                addLabel="Add a limitation..."
                hint="All limitations must be disclosed in your manuscript. Include methodological, search, and context limitations."
              />
            </div>

            <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4">
              <div>
                <label className="block text-xs font-medium text-gray-400 mb-1">
                  Conflict of Interest Statement
                </label>
                <textarea value={conflictStatement}
                  onChange={e => { setConflictStatement(e.target.value); setReviewResult(null) }}
                  rows={2}
                  className="w-full bg-gray-800 border border-gray-700 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-blue-500 resize-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-gray-400 mb-1">
                  OSF Registration Link <span className="text-gray-600">(if applicable)</span>
                </label>
                <input type="url" value={osfLink}
                  onChange={e => setOsfLink(e.target.value)}
                  placeholder="https://osf.io/..."
                  className="w-full bg-gray-800 border border-gray-700 rounded-xl px-3 py-2.5 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-gray-400 mb-1">Notes</label>
                <textarea value={notes} onChange={e => setNotes(e.target.value)} rows={2}
                  placeholder="Any additional notes about the extraction process..."
                  className="w-full bg-gray-800 border border-gray-700 rounded-xl px-3 py-2 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-blue-500 resize-none"
                />
              </div>
            </div>
          </div>
        )}

        {/* Checklist */}
        {hasMinData && (
          <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4">
            <div>
              <h2 className="text-sm font-medium text-white mb-1">Step 8 — Researcher Checklist</h2>
              <p className="text-gray-500 text-xs">Confirm each item. You can optionally request peer review, and complete when ready.</p>
            </div>
            <div className="space-y-3">
              {[
                { key: 'studiesEntered',    label: `All ${studyCount} included studies have been entered into the extraction table` },
                { key: 'fieldsConsistent',  label: `The ${fields.length} extraction fields were applied consistently across every study` },
                { key: 'accessTracked',     label: `Full-text access status is recorded for the included studies (${accessKnown}/${studyCount})` },
                { key: 'limitationsListed', label: `All ${limitations.length} limitations are acknowledged and will be disclosed in my manuscript` },
                { key: 'conflictDeclared',  label: 'The conflict of interest statement is accurate and complete' },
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
          </div>
        )}

        {/* Optional peer review result */}
        {canReview && reviewResult && (
          <div className={`rounded-2xl border p-5 space-y-3 ${
            reviewResult.verdict === 'APPROVED'   ? 'bg-green-950/40 border-green-700' :
            reviewResult.verdict === 'NEEDS WORK' ? 'bg-yellow-950/40 border-yellow-700' :
            'bg-red-950/40 border-red-800'
          }`}>
            <div className="flex items-center justify-between">
              <p className="text-sm font-medium text-white">Claude Peer Review — Step 8</p>
              <span className={`text-xs font-bold px-3 py-1 rounded-full ${
                reviewResult.verdict === 'APPROVED'   ? 'bg-green-800 text-green-200' :
                reviewResult.verdict === 'NEEDS WORK' ? 'bg-yellow-800 text-yellow-200' :
                'bg-red-800 text-red-200'
              }`}>{reviewResult.verdict}</span>
            </div>
            <div className="bg-gray-900 rounded-xl p-4 max-h-64 overflow-y-auto">
              <pre className="text-gray-300 text-xs leading-relaxed whitespace-pre-wrap font-sans">
                {reviewResult.feedback}
              </pre>
            </div>
          </div>
        )}

        {/* Two independent actions (Option C) */}
        {canReview && (
          <div className="flex gap-3">
            <button onClick={requestReview} disabled={reviewing}
              className="flex-1 bg-purple-700 hover:bg-purple-600 disabled:opacity-50 text-white text-sm font-medium py-3 rounded-xl transition">
              {reviewing ? 'Reviewing...' : reviewResult ? '↺ Re-run Peer Review' : '🔍 Request Peer Review'}
            </button>
            <button onClick={confirmComplete}
              className="flex-1 bg-green-600 hover:bg-green-500 text-white text-sm font-medium py-3 rounded-xl transition">
              ✓ Verify &amp; Complete Step
            </button>
          </div>
        )}

        {!hasMinData && (
          <p className="text-yellow-400 text-xs">
            ⚠ Add at least one study and keep at least one extraction field, then confirm the checklist to continue.
          </p>
        )}

        <button onClick={() => router.push('/playbook')}
          className="w-full bg-gray-900 border border-gray-800 hover:border-gray-600 text-gray-400 hover:text-white text-sm font-medium py-3 rounded-2xl transition">
          ← Back to Steps
        </button>

      </div>
    </main>
  )
}