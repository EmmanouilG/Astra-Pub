'use client'
import { useState, useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import {
  getResearch,
  saveStepData,
  markStepComplete,
  saveStepReview,
} from '../lib/researchStore'

const SYNTHESIS_METHODS = [
  {
    id:          'narrative',
    label:       'Narrative Synthesis',
    desc:        'Textual summary and thematic grouping of findings',
    recommended: ['SYSTEMATIC_REVIEW', 'SCOPING_REVIEW', 'INTEGRATIVE_REVIEW'],
  },
  {
    id:          'meta-analysis',
    label:       'Meta-Analysis',
    desc:        'Statistical pooling of quantitative data (requires comparable outcomes)',
    recommended: ['META_ANALYSIS', 'SYSTEMATIC_REVIEW'],
  },
  {
    id:          'thematic',
    label:       'Thematic Synthesis',
    desc:        'Identify themes across qualitative studies',
    recommended: ['QUALITATIVE_SYNTHESIS'],
  },
  {
    id:          'framework',
    label:       'Framework Synthesis',
    desc:        'Use a pre-existing framework to organise findings',
    recommended: ['SYSTEMATIC_REVIEW', 'QUALITATIVE_SYNTHESIS'],
  },
  {
    id:          'vote-counting',
    label:       'Vote Counting',
    desc:        'Count studies reporting positive/negative/neutral results',
    recommended: ['SYSTEMATIC_REVIEW'],
  },
  {
    id:          'realist',
    label:       'Realist Synthesis',
    desc:        'Explain how and why interventions work in context',
    recommended: ['SYSTEMATIC_REVIEW'],
  },
]

const DEFAULT_EXTRACTION_FIELDS = [
  'Author(s) and year',
  'Study design',
  'Sample size / participants',
  'Country / setting',
  'Intervention / exposure',
  'Comparison / control',
  'Outcome measures',
  'Key findings',
  'Risk of bias judgement',
]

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
  const [research, setResearch]             = useState(null)
  const [synthesisMethod, setSynthesisMethod] = useState('')
  const [extractionFields, setExtractionFields] = useState(DEFAULT_EXTRACTION_FIELDS)
  const [findings, setFindings]             = useState('')
  const [heterogeneity, setHeterogeneity]   = useState('')
  const [limitations, setLimitations]       = useState([])
  const [conflictStatement, setConflictStatement] = useState('The authors declare no conflicts of interest.')
  const [osfLink, setOsfLink]               = useState('')
  const [notes, setNotes]                   = useState('')

  const [checks, setChecks] = useState({
    methodConfirmed:   false,
    fieldsReviewed:    false,
    findingsWritten:   false,
    limitationsListed: false,
    conflictDeclared:  false,
  })

  const [reviewing, setReviewing]       = useState(false)
  const [reviewResult, setReviewResult] = useState(null)
  const [activeTab, setActiveTab]       = useState('method')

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

    if (r.data?.extraction) {
      const d = r.data.extraction
      setSynthesisMethod(d.synthesisMethod || '')
      setExtractionFields(d.extractionFields || DEFAULT_EXTRACTION_FIELDS)
      setFindings(d.findings || '')
      setHeterogeneity(d.heterogeneity || '')
      setLimitations(d.limitations || [])
      setConflictStatement(d.conflictStatement || 'The authors declare no conflicts of interest.')
      setOsfLink(d.osfLink || '')
      setNotes(d.notes || '')
      if (r.reviews?.[8]) setReviewResult(r.reviews[8])
      return
    }

    // Suggest synthesis method based on review type
    const reviewType = r.researchTypeKey
    if (reviewType === 'META_ANALYSIS')         setSynthesisMethod('meta-analysis')
    else if (reviewType === 'QUALITATIVE_SYNTHESIS') setSynthesisMethod('thematic')
    else if (reviewType === 'SCOPING_REVIEW')   setSynthesisMethod('narrative')
    else                                         setSynthesisMethod('narrative')

    // Pre-populate limitations from previous steps
    const baseLimitations = ['Single-reviewer screening and data extraction (thesis context)']
    const screening = r.data?.screening
    if (screening?.singleReviewer) {
      // already in base
    }
    setLimitations(baseLimitations)
  }, [])

  const selectedMethod = SYNTHESIS_METHODS.find(m => m.id === synthesisMethod)
  const isMetaAnalysis = synthesisMethod === 'meta-analysis'

  const saveData = () => {
    const id = sessionStorage.getItem('active_research_id')
    if (!id) return
    const data = {
      synthesisMethod,
      synthesisMethodLabel: selectedMethod?.label || synthesisMethod,
      extractionFields,
      findings,
      heterogeneity,
      limitations,
      conflictStatement,
      osfLink,
      notes,
    }
    saveStepData(id, 'extraction', data)
    sessionStorage.setItem('extraction', JSON.stringify(data))
  }

  const toggleCheck = (key) => {
    setChecks(prev => ({ ...prev, [key]: !prev[key] }))
    setReviewResult(null)
  }

  const allChecked = Object.values(checks).every(Boolean)
  const hasMinData = synthesisMethod && extractionFields.length > 0 && findings.trim().length > 50
  const canReview  = allChecked && hasMinData

  const requestReview = async () => {
    setReviewing(true)
    saveData()
    const id = sessionStorage.getItem('active_research_id')
    const r  = id ? getResearch(id) : null

    const prompt = `You are a strict systematic review methodology expert following PRISMA 2020.
Reviewing Step 8 (Data Extraction & Synthesis).

Research Title   : ${r?.data?.setup?.title || 'Unknown'}
Review Type      : ${r?.data?.setup?.reviewTypeLabel || 'Unknown'}
Studies included : ${r?.data?.screening?.finalIncluded || 'Unknown'}

Research Question: ${r?.data?.pico?.researchQuestion || 'Unknown'}

Synthesis Method: ${selectedMethod?.label || synthesisMethod}
Appropriate for : ${selectedMethod?.desc || 'Unknown'}

Data Extraction Fields (${extractionFields.length}):
${extractionFields.map((f, i) => `${i + 1}. ${f}`).join('\n')}

Synthesis Findings:
${findings}

${isMetaAnalysis ? `Heterogeneity assessment: ${heterogeneity || 'Not described'}` : ''}

Limitations acknowledged (${limitations.length}):
${limitations.map((l, i) => `${i + 1}. ${l}`).join('\n') || 'None listed'}

Conflict of interest: ${conflictStatement}
OSF link: ${osfLink || 'Not provided'}

Check per PRISMA 2020:
1. Is the synthesis method appropriate for the review type and data available?
2. Are the data extraction fields comprehensive and consistent across studies?
3. Do the findings clearly answer the research question?
4. ${isMetaAnalysis ? 'Is heterogeneity (I²) assessed and reported? Is the pooling method justified?' : 'Is the narrative synthesis structured and transparent?'}
5. Are all key limitations acknowledged, including single-reviewer extraction if applicable?
6. Is the conflict of interest statement present and complete?
7. Are the findings clearly linked back to the PICO and research question?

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
        stepLabel:  'Data Extraction & Synthesis',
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
    router.push('/reporting')
  }

  return (
    <main className="min-h-screen bg-gray-950 text-white px-4 py-10">
      <div className="max-w-2xl mx-auto space-y-6">

        <div>
          <p className="text-blue-400 text-xs font-medium uppercase tracking-widest mb-1">Step 8 of 9</p>
          <h1 className="text-2xl font-bold mb-1">Data Extraction & Synthesis</h1>
          <p className="text-gray-400 text-sm">
            Define your extraction fields, choose your synthesis method, and record
            your findings. This feeds directly into your manuscript.
          </p>
        </div>

        {/* Tabs */}
        <div className="flex gap-2 flex-wrap">
          {['method', 'extraction', 'findings', 'integrity'].map(tab => (
            <button key={tab} onClick={() => setActiveTab(tab)}
              className={`px-4 py-2 rounded-xl text-sm font-medium transition capitalize ${
                activeTab === tab ? 'bg-blue-600 text-white' : 'bg-gray-900 text-gray-400 hover:text-white border border-gray-800'
              }`}>
              {tab}
            </button>
          ))}
        </div>

        {/* ── Method tab ── */}
        {activeTab === 'method' && (
          <div className="space-y-4">
            <div className="bg-gray-800 border border-gray-700 rounded-xl px-4 py-3">
              <p className="text-gray-400 text-xs leading-relaxed">
                The synthesis method must be appropriate for your data type and research question.
                It should have been pre-specified in your protocol registration (Step 3).
              </p>
            </div>

            <div className="space-y-2">
              {SYNTHESIS_METHODS.map(method => {
                const isRecommended = research?.researchTypeKey &&
                  method.recommended.includes(research.researchTypeKey)
                return (
                  <button key={method.id}
                    onClick={() => { setSynthesisMethod(method.id); setReviewResult(null) }}
                    className={`w-full px-5 py-4 rounded-xl border text-left transition ${
                      synthesisMethod === method.id
                        ? 'border-blue-500 bg-blue-950/60'
                        : 'border-gray-700 bg-gray-900 hover:border-gray-500'
                    }`}>
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex-1">
                        <div className="flex items-center gap-2">
                          <p className="text-white font-medium text-sm">{method.label}</p>
                          {isRecommended && (
                            <span className="text-xs bg-blue-900 text-blue-300 px-2 py-0.5 rounded-full">
                              Recommended
                            </span>
                          )}
                        </div>
                        <p className="text-gray-400 text-xs mt-0.5">{method.desc}</p>
                      </div>
                      {synthesisMethod === method.id && (
                        <span className="text-blue-400 shrink-0">✓</span>
                      )}
                    </div>
                  </button>
                )
              })}
            </div>

            {isMetaAnalysis && (
              <div className="bg-blue-950 border border-blue-800 rounded-xl px-4 py-3">
                <p className="text-blue-300 text-xs leading-relaxed">
                  ℹ Meta-analysis requires: comparable outcome measures across studies,
                  sufficient studies (minimum 3-5 recommended), and heterogeneity assessment (I²).
                  If studies are too heterogeneous (I² &gt; 75%), narrative synthesis may be more appropriate.
                </p>
              </div>
            )}
          </div>
        )}

        {/* ── Extraction tab ── */}
        {activeTab === 'extraction' && (
          <div className="space-y-4">
            <div className="bg-blue-950 border border-blue-800 rounded-xl px-4 py-3">
              <p className="text-blue-300 text-xs leading-relaxed">
                ✦ Extraction fields are pre-populated with standard fields. Add or remove
                fields specific to your research question and outcomes.
              </p>
            </div>
            <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6">
              <EditableList
                label="Data Extraction Fields"
                items={extractionFields}
                onSave={v => { setExtractionFields(v); setReviewResult(null) }}
                addLabel="Add extraction field..."
                hint="Each field will be a column in your extraction table. Keep consistent across all studies."
              />
            </div>

            {isMetaAnalysis && (
              <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-3">
                <label className="block text-xs font-medium text-gray-400">
                  Heterogeneity Assessment (I²)
                </label>
                <textarea value={heterogeneity}
                  onChange={e => { setHeterogeneity(e.target.value); setReviewResult(null) }}
                  rows={3}
                  placeholder="Describe the heterogeneity across studies. Report I² statistic if calculated. Explain how heterogeneity was handled (e.g. random-effects model, subgroup analysis)..."
                  className="w-full bg-gray-800 border border-gray-700 rounded-xl px-3 py-2 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-blue-500 resize-none"
                />
              </div>
            )}
          </div>
        )}

        {/* ── Findings tab ── */}
        {activeTab === 'findings' && (
          <div className="space-y-4">
            <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4">
              <div>
                <label className="block text-xs font-medium text-gray-400 mb-1">
                  Synthesis Findings <span className="text-red-400">*</span>
                </label>
                <p className="text-gray-600 text-xs mb-2">
                  Summarise the key findings from your synthesis. This should directly answer your research question.
                </p>
                <textarea value={findings}
                  onChange={e => { setFindings(e.target.value); setReviewResult(null) }}
                  rows={8}
                  placeholder={`Summarise what the evidence shows regarding your research question:
"${research?.data?.pico?.researchQuestion || 'your research question'}"

Include:
- Main patterns or themes across studies
- Strength of evidence
- Key results by outcome
- Any subgroup findings
- Gaps in the evidence`}
                  className="w-full bg-gray-800 border border-gray-700 rounded-xl px-3 py-2 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-blue-500 resize-none"
                />
                <p className={`text-xs mt-1 ${findings.length >= 50 ? 'text-green-400' : 'text-gray-600'}`}>
                  {findings.length} characters {findings.length < 50 ? '(minimum 50 required)' : ''}
                </p>
              </div>

              <div>
                <label className="block text-xs font-medium text-gray-400 mb-1">Notes</label>
                <textarea value={notes} onChange={e => setNotes(e.target.value)} rows={2}
                  placeholder="Any additional notes about the synthesis process..."
                  className="w-full bg-gray-800 border border-gray-700 rounded-xl px-3 py-2 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-blue-500 resize-none"
                />
              </div>
            </div>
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
            </div>
          </div>
        )}

        {/* Checklist */}
        {hasMinData && (
          <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4">
            <div>
              <h2 className="text-sm font-medium text-white mb-1">Step 8 — Researcher Checklist</h2>
              <p className="text-gray-500 text-xs">Confirm each item before requesting Claude's review.</p>
            </div>
            <div className="space-y-3">
              {[
                { key: 'methodConfirmed',   label: `I confirm "${selectedMethod?.label || synthesisMethod}" is the appropriate synthesis method for my data and research question` },
                { key: 'fieldsReviewed',    label: `All ${extractionFields.length} extraction fields were applied consistently across all included studies` },
                { key: 'findingsWritten',   label: 'The synthesis findings directly answer my research question and are supported by the extracted data' },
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
            {!allChecked && (
              <p className="text-gray-600 text-xs">Complete all checklist items to request Claude's review.</p>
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
                  <p className="text-sm font-medium text-white">Claude Review — Step 8</p>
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
                {reviewing ? 'Claude is reviewing...' : '🔍 Request Claude Review →'}
              </button>
            )}

            {reviewResult?.verdict === 'APPROVED' && (
              <button onClick={confirmComplete}
                className="w-full bg-green-600 hover:bg-green-500 text-white font-medium py-3 rounded-xl text-sm transition">
                Confirm & Continue to Reporting →
              </button>
            )}

            {reviewResult?.verdict === 'NEEDS WORK' && (
              <div className="bg-yellow-950 border border-yellow-800 rounded-xl px-4 py-3">
                <p className="text-yellow-300 text-xs leading-relaxed">
                  ⚠ Claude has flagged issues that must be resolved before continuing.
                  Edit the fields above to address the feedback, then request another review.
                </p>
              </div>
            )}
          </div>
        )}

        <button onClick={() => router.push('/quality')}
          className="w-full bg-gray-900 border border-gray-800 hover:border-gray-600 text-gray-400 hover:text-white text-sm font-medium py-3 rounded-2xl transition">
          ← Back to Quality Assessment
        </button>

      </div>
    </main>
  )
}