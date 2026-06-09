'use client'
import { useState, useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { saveStepData, markStepComplete, saveStepReview, getResearch } from '../lib/researchStore'

function EditableField({ label, value, onSave, hint, mono = false }) {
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
          <textarea ref={ref} value={draft} onChange={e => setDraft(e.target.value)} rows={6}
            className={`w-full bg-gray-800 border border-blue-500 rounded-xl px-3 py-2 text-sm text-white focus:outline-none resize-y ${mono ? 'font-mono text-xs' : ''}`} />
          {hint && <p className="text-gray-600 text-xs">{hint}</p>}
          <div className="flex gap-2">
            <button onClick={save} className="bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium px-4 py-1.5 rounded-lg transition">Save</button>
            <button onClick={() => setEditing(false)} className="text-gray-500 hover:text-white text-xs transition">Cancel</button>
          </div>
        </div>
      ) : (
        <div className={`bg-gray-800 rounded-xl px-3 py-3 ${mono ? 'font-mono text-xs text-green-300 overflow-x-auto' : 'text-sm text-gray-200'} leading-relaxed max-h-64 overflow-y-auto`}>
          <pre className={mono ? 'whitespace-pre' : 'whitespace-pre-wrap font-sans'}>{value || <span className="text-gray-600 italic font-sans">Not defined</span>}</pre>
        </div>
      )}
    </div>
  )
}

function EditableList({ label, items, onSave, addLabel }) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft]     = useState([...items])
  const [newItem, setNewItem] = useState('')
  const addItem = () => { const t = newItem.trim(); if (!t) return; setDraft(p => [...p, t]); setNewItem('') }
  const remove  = (i) => setDraft(p => p.filter((_, idx) => idx !== i))
  const save    = () => { onSave(draft.filter(Boolean)); setEditing(false) }
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <p className="text-xs text-gray-500 font-medium">{label} ({items.length})</p>
        {!editing && <button onClick={() => { setDraft([...items]); setEditing(true) }} className="text-xs text-blue-500 hover:text-blue-300 transition">Edit</button>}
      </div>
      {editing ? (
        <div className="space-y-2 bg-gray-800 rounded-xl p-4">
          {draft.map((item, i) => (
            <div key={i} className="flex gap-2 items-start">
              <p className="flex-1 text-gray-200 text-xs leading-relaxed bg-gray-700 rounded-lg px-3 py-2">{item}</p>
              <button onClick={() => remove(i)} className="text-red-500 hover:text-red-300 text-xs mt-1.5 shrink-0">✕</button>
            </div>
          ))}
          <div className="flex gap-2 mt-2">
            <input value={newItem} onChange={e => setNewItem(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addItem() } }} placeholder={addLabel}
              className="flex-1 bg-gray-700 border border-gray-600 rounded-lg px-3 py-2 text-xs text-white placeholder-gray-500 focus:outline-none focus:border-blue-500" />
            <button onClick={addItem} className="bg-blue-600 hover:bg-blue-500 text-white text-xs px-3 py-2 rounded-lg transition">Add</button>
          </div>
          <div className="flex gap-2 pt-1">
            <button onClick={save} className="bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium px-4 py-1.5 rounded-lg transition">Save</button>
            <button onClick={() => setEditing(false)} className="text-gray-500 hover:text-white text-xs transition">Cancel</button>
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
          {items.length === 0 && <p className="text-gray-600 text-xs italic px-3">None defined</p>}
        </div>
      )}
    </div>
  )
}

export default function Synthesizer() {
  const [synthesizer, setSynthesizer] = useState(null)
  const [loading, setLoading]         = useState(true)
  const [error, setError]             = useState('')
  const [activeTab, setActiveTab]     = useState('plan')
  const [primaryMethod, setPrimaryMethod]         = useState('')
  const [rationale, setRationale]                 = useState('')
  const [keyTests, setKeyTests]                   = useState([])
  const [rCode, setRCode]                         = useState('')
  const [reportingChecklist, setReportingChecklist] = useState([])
  const [userNotes, setUserNotes]                 = useState('')
  const [userEdits, setUserEdits]                 = useState([])
  const [checks, setChecks] = useState({
    methodConfirmed: false,
    testsReviewed:   false,
    codeReviewed:    false,
    matchesProtocol: false,
    preRegistered:   false,
  })
  const [reviewing, setReviewing]       = useState(false)
  const [reviewResult, setReviewResult] = useState(null)
  const router = useRouter()
  const hasRun = useRef(false)

  useEffect(() => {
    if (hasRun.current) return
    hasRun.current = true
    const id = sessionStorage.getItem('active_research_id')
    if (id) {
      const r = getResearch(id)
      if (r?.data?.synthesizer) {
        loadData(r.data.synthesizer)
        if (r.reviews?.[7]) setReviewResult(r.reviews[7])
        setLoading(false)
        return
      }
    }
    const stored = sessionStorage.getItem('final_summary')
    if (!stored) { router.push('/'); return }
    runSynthesizer(JSON.parse(stored))
  }, [])

  const loadData = (data) => {
    setSynthesizer(data)
    const base   = data.base_plan     || {}
    const custom = data.customisation || {}
    setPrimaryMethod(custom.primary_method_confirmed || base.primary_method || '')
    setRationale(base.rationale || '')
    setKeyTests(base.key_tests || [])
    setRCode(data.r_code_template || '')
    setReportingChecklist(data.reporting_checklist || [])
    setUserNotes(data.user_notes || '')
  }

  const runSynthesizer = async (summary) => {
    setLoading(true)
    try {
      const screening     = sessionStorage.getItem('screening')
      const playbook      = sessionStorage.getItem('playbook')
      const screeningData = screening ? JSON.parse(screening) : {}
      const res = await fetch('http://localhost:8000/synthesizer/run', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({
          summary,
          screening:          screeningData,
          playbook:           playbook ? JSON.parse(playbook) : {},
          framework_elements: screeningData.framework_elements || {}
        })
      })
      const data = await res.json()
      loadData(data)
      const id = sessionStorage.getItem('active_research_id')
      if (id) saveStepData(id, 'synthesizer', data)
    } catch {
      setError('Could not run synthesizer. Make sure the API is running.')
    }
    setLoading(false)
  }

  const recordEdit = (field, oldVal, newVal) => setUserEdits(prev => [...prev, {
    field,
    oldValue:  String(oldVal || '').slice(0, 100),
    newValue:  String(newVal || '').slice(0, 100),
    timestamp: new Date().toISOString()
  }])

  const updatePrimaryMethod      = (v) => { recordEdit('primary_method', primaryMethod, v); setPrimaryMethod(v) }
  const updateRationale          = (v) => { recordEdit('rationale', rationale, v); setRationale(v) }
  const updateKeyTests           = (v) => { recordEdit('key_tests', keyTests, v); setKeyTests(v) }
  const updateRCode              = (v) => { recordEdit('r_code', rCode.slice(0,80), v.slice(0,80)); setRCode(v) }
  const updateReportingChecklist = (v) => { recordEdit('reporting_checklist', reportingChecklist, v); setReportingChecklist(v) }
  const updateUserNotes          = (v) => { recordEdit('user_notes', userNotes, v); setUserNotes(v) }

  const buildCurrentData = () => ({
    ...synthesizer,
    base_plan: {
      ...(synthesizer?.base_plan || {}),
      primary_method: primaryMethod,
      rationale,
      key_tests: keyTests,
    },
    customisation: {
      ...(synthesizer?.customisation || {}),
      primary_method_confirmed: primaryMethod,
    },
    r_code_template:     rCode,
    reporting_checklist: reportingChecklist,
    user_notes:          userNotes,
    user_edits:          userEdits,
  })

  const saveEdits   = () => { const id = sessionStorage.getItem('active_research_id'); if (id) saveStepData(id, 'synthesizer', buildCurrentData()) }
  const toggleCheck = (key) => setChecks(prev => ({ ...prev, [key]: !prev[key] }))
  const allChecked  = Object.values(checks).every(Boolean)

  const requestReview = async () => {
    setReviewing(true)
    saveEdits()
    const id = sessionStorage.getItem('active_research_id')
    const r  = id ? getResearch(id) : null
    const prompt = `You are a strict systematic review methodology expert.\nReviewing Step 7 (Statistical Synthesizer).\n\nResearch Title: ${r?.title || 'Unknown'}\nPrimary Analysis Method: ${primaryMethod}\nRationale: ${rationale}\nKey Tests (${keyTests.length}): ${keyTests.join(', ')}\nR Code (first 300 chars): ${rCode.slice(0,300)}\nReporting Checklist (${reportingChecklist.length} items)\nUser Notes: ${userNotes || 'None'}\nUser Edits: ${userEdits.length}\n\nReview: Is the primary method appropriate? If meta-analysis, is heterogeneity (I²) planned? Is R code consistent with method? Is reporting checklist complete? Does method match the protocol?\n\nEnd with exactly one of:\nVERDICT: APPROVED\nVERDICT: NEEDS WORK`
    try {
      const res = await fetch('http://localhost:8000/review/step', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ prompt })
      })
      const data   = await res.json()
      const result = { stepNumber: 7, stepLabel: 'Statistical Synthesizer', verdict: data.verdict, feedback: data.feedback, userEdits: userEdits.length, timestamp: Date.now() }
      setReviewResult(result)
      if (id) saveStepReview(id, 7, result)
    } catch {
      setReviewResult({ verdict: 'ERROR', feedback: 'Could not connect to API.', timestamp: Date.now() })
    }
    setReviewing(false)
  }

  const confirmComplete = () => {
    const finalData = buildCurrentData()
    const id = sessionStorage.getItem('active_research_id')
    if (id) { saveStepData(id, 'synthesizer', finalData); markStepComplete(id, 7) }
    sessionStorage.setItem('synthesizer', JSON.stringify(finalData))
    router.push('/quality')
  }

  if (loading) return (
    <main className="min-h-screen bg-gray-950 text-white flex flex-col items-center justify-center gap-4">
      <div className="w-8 h-8 border-2 border-blue-400 border-t-transparent rounded-full animate-spin" />
      <p className="text-blue-400 text-sm">Building analysis plan...</p>
      <p className="text-gray-500 text-xs">Selecting statistical method and generating R code</p>
    </main>
  )

  if (error) return (
    <main className="min-h-screen bg-gray-950 text-white flex items-center justify-center">
      <p className="text-red-400">{error}</p>
    </main>
  )

  return (
    <main className="min-h-screen bg-gray-950 text-white px-4 py-10">
      <div className="max-w-2xl mx-auto space-y-6">

        <div>
          <p className="text-blue-400 text-xs font-medium uppercase tracking-widest mb-1">Step 7</p>
          <h1 className="text-2xl font-bold mb-1">Statistical Synthesizer</h1>
          <p className="text-gray-400 text-sm">Review and confirm your analysis plan before seeing any results. All edits are recorded.</p>
        </div>

        <div className="bg-blue-950 border border-blue-800 rounded-2xl px-5 py-4">
          <p className="text-blue-300 text-sm font-medium mb-1">⚠ Pre-Registration Principle</p>
          <p className="text-gray-400 text-xs leading-relaxed">Your analysis plan must be decided <span className="text-white font-medium">before</span> screening results are seen. Changing the primary method after seeing results is outcome switching and must be disclosed.</p>
        </div>

        {userEdits.length > 0 && (
          <div className="bg-blue-950 border border-blue-800 rounded-xl px-4 py-3 flex items-center justify-between">
            <p className="text-blue-300 text-xs">✎ {userEdits.length} edit{userEdits.length > 1 ? 's' : ''} recorded</p>
            <button onClick={saveEdits} className="text-blue-400 hover:text-blue-200 text-xs underline transition">Save edits</button>
          </div>
        )}

        <div className="flex gap-2 flex-wrap">
          {['plan', 'r code', 'checklist', 'notes'].map(tab => (
            <button key={tab} onClick={() => setActiveTab(tab)}
              className={`px-4 py-2 rounded-xl text-sm font-medium transition capitalize ${activeTab === tab ? 'bg-blue-600 text-white' : 'bg-gray-900 text-gray-400 hover:text-white border border-gray-800'}`}>
              {tab}
            </button>
          ))}
        </div>

        {activeTab === 'plan' && (
          <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-6">
            <EditableField label="Primary Analysis Method" value={primaryMethod} onSave={updatePrimaryMethod} hint="e.g. Random-effects meta-analysis, Narrative synthesis" />
            <EditableField label="Rationale for Chosen Method" value={rationale} onSave={updateRationale} hint="Why is this method appropriate?" />
            <EditableList label="Key Statistical Tests" items={keyTests} onSave={updateKeyTests} addLabel="Add a statistical test..." />
          </div>
        )}

        {activeTab === 'r code' && (
          <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-3">
            <div className="bg-gray-800 border border-gray-700 rounded-xl px-4 py-3">
              <p className="text-gray-400 text-xs">Edit the R code template to match your data structure. All changes are recorded.</p>
            </div>
            <EditableField label="R Code Template" value={rCode} onSave={updateRCode} hint="Edit to match your data structure." mono={true} />
          </div>
        )}

        {activeTab === 'checklist' && (
          <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4">
            <p className="text-xs text-gray-500">Statistical reporting requirements for your manuscript.</p>
            <EditableList label="Reporting Checklist" items={reportingChecklist} onSave={updateReportingChecklist} addLabel="Add a reporting requirement..." />
          </div>
        )}

        {activeTab === 'notes' && (
          <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-3">
            <p className="text-xs text-gray-500">Add researcher notes, customisations, or decisions about your analysis plan.</p>
            <EditableField label="Researcher Notes & Customisations" value={userNotes} onSave={updateUserNotes} hint="e.g. planned subgroup analyses, sensitivity analyses..." />
          </div>
        )}

        <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4">
          <div>
            <h2 className="text-sm font-medium text-white mb-1">Step 7 — Researcher Checklist</h2>
            <p className="text-gray-500 text-xs">Confirm each item before requesting Claude's review.</p>
          </div>
          <div className="space-y-3">
            {[
              { key: 'methodConfirmed', label: 'I have reviewed the primary analysis method and confirm it is appropriate for my research design' },
              { key: 'testsReviewed',   label: 'I have reviewed the key statistical tests and understand what each one measures' },
              { key: 'codeReviewed',    label: 'I have reviewed the R code template and it reflects my chosen analysis method' },
              { key: 'matchesProtocol', label: 'This analysis plan is consistent with the methodology committed to in my playbook protocol' },
              { key: 'preRegistered',   label: 'I confirm this analysis plan was decided before seeing screening results' },
            ].map(item => (
              <div key={item.key} onClick={() => toggleCheck(item.key)}
                className={`flex items-start gap-3 p-3 rounded-xl border cursor-pointer transition ${checks[item.key] ? 'border-green-700 bg-green-950/40' : 'border-gray-700 bg-gray-800 hover:border-gray-500'}`}>
                <div className={`w-5 h-5 rounded border-2 flex items-center justify-center shrink-0 mt-0.5 transition ${checks[item.key] ? 'border-green-500 bg-green-500' : 'border-gray-500'}`}>
                  {checks[item.key] && <span className="text-white text-xs">✓</span>}
                </div>
                <p className={`text-sm leading-relaxed ${checks[item.key] ? 'text-green-200' : 'text-gray-300'}`}>{item.label}</p>
              </div>
            ))}
          </div>
        </div>

        {allChecked && (
          <div className="space-y-4">
            {reviewResult && (
              <div className={`rounded-2xl border p-5 space-y-3 ${
                reviewResult.verdict === 'APPROVED'   ? 'bg-green-950/40 border-green-700' :
                reviewResult.verdict === 'NEEDS WORK' ? 'bg-yellow-950/40 border-yellow-700' :
                'bg-red-950/40 border-red-800'
              }`}>
                <div className="flex items-center justify-between">
                  <p className="text-sm font-medium text-white">Claude Review — Step 7</p>
                  <span className={`text-xs font-bold px-3 py-1 rounded-full ${
                    reviewResult.verdict === 'APPROVED'   ? 'bg-green-800 text-green-200' :
                    reviewResult.verdict === 'NEEDS WORK' ? 'bg-yellow-800 text-yellow-200' :
                    'bg-red-800 text-red-200'
                  }`}>{reviewResult.verdict}</span>
                </div>
                <div className="bg-gray-900 rounded-xl p-4 max-h-72 overflow-y-auto">
                  <pre className="text-gray-300 text-xs leading-relaxed whitespace-pre-wrap font-sans">{reviewResult.feedback}</pre>
                </div>
                <button onClick={requestReview} disabled={reviewing} className="text-xs text-gray-500 hover:text-white transition">
                  {reviewing ? 'Reviewing...' : '↺ Request another review'}
                </button>
              </div>
            )}

            {!reviewResult && (
              <button onClick={requestReview} disabled={reviewing}
                className="w-full bg-purple-700 hover:bg-purple-600 disabled:opacity-50 text-white font-medium py-3 rounded-xl text-sm transition">
                {reviewing ? 'Claude is reviewing...' : '🔍 Request Claude Review →'}
              </button>
            )}

            {reviewResult && (
              <div className="space-y-3">
                {reviewResult.verdict === 'NEEDS WORK' && (
                  <div className="bg-yellow-950 border border-yellow-800 rounded-xl px-4 py-3">
                    <p className="text-yellow-300 text-xs">⚠ Claude has flagged issues. Edit sections above and request another review — or confirm anyway.</p>
                  </div>
                )}
                <div className="flex gap-3">
                  <button onClick={() => router.push('/screening')}
                    className="flex-1 bg-gray-700 hover:bg-gray-600 text-white text-sm font-medium py-3 rounded-xl transition">
                    ← Back to Screening
                  </button>
                  <button onClick={confirmComplete}
                    className={`flex-1 text-white text-sm font-medium py-3 rounded-xl transition ${
                      reviewResult.verdict === 'APPROVED' ? 'bg-green-600 hover:bg-green-500' : 'bg-yellow-700 hover:bg-yellow-600'
                    }`}>
                    {reviewResult.verdict === 'APPROVED' ? 'Confirm Step Complete ✓' : 'Confirm Anyway →'}
                  </button>
                </div>
                {reviewResult.verdict !== 'APPROVED' && (
                  <p className="text-gray-600 text-xs text-center">Confirming anyway will be recorded in your audit trail.</p>
                )}
              </div>
            )}
          </div>
        )}

      </div>
    </main>
  )
}
