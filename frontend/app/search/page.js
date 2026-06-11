'use client'
import { useState, useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import {
  getResearch,
  saveStepData,
  markStepComplete,
  saveStepReview,
} from '../lib/researchStore'
import { getStepsForType } from '../lib/stepRegistry'

const ALL_DATABASES = [
  { id: 'pubmed',          label: 'PubMed',           domain: ['health', 'nursing', 'psychology'] },
  { id: 'scopus',          label: 'Scopus',            domain: ['all'] },
  { id: 'web_of_science',  label: 'Web of Science',   domain: ['all'] },
  { id: 'ieee',            label: 'IEEE Xplore',      domain: ['computer_science', 'engineering'] },
  { id: 'acm',             label: 'ACM Digital Library', domain: ['computer_science'] },
  { id: 'embase',          label: 'Embase',           domain: ['health', 'nursing'] },
  { id: 'cochrane',        label: 'Cochrane Library', domain: ['health'] },
  { id: 'psycinfo',        label: 'PsycINFO',         domain: ['psychology', 'social_sciences'] },
  { id: 'eric',            label: 'ERIC',             domain: ['education'] },
  { id: 'cinahl',          label: 'CINAHL',           domain: ['nursing', 'health'] },
  { id: 'business_source', label: 'Business Source',  domain: ['business'] },
]

function KeywordChip({ keyword, onRemove }) {
  return (
    <span className="flex items-center gap-1 bg-blue-900 text-blue-200 text-xs px-2.5 py-1 rounded-lg">
      {keyword}
      <button onClick={() => onRemove(keyword)}
        className="text-blue-400 hover:text-red-400 transition ml-0.5 leading-none text-sm">
        ×
      </button>
    </span>
  )
}

function SearchStringField({ label, value, onChange }) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft]     = useState(value || '')
  const ref = useRef(null)

  useEffect(() => { if (editing) ref.current?.focus() }, [editing])

  const save = () => { onChange(draft.trim()); setEditing(false) }

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between">
        <p className="text-xs font-medium text-gray-400">{label}</p>
        {!editing && (
          <button onClick={() => { setDraft(value || ''); setEditing(true) }}
            className="text-xs text-blue-500 hover:text-blue-300 transition">
            Edit
          </button>
        )}
      </div>
      {editing ? (
        <div className="space-y-2">
          <textarea ref={ref} value={draft} onChange={e => setDraft(e.target.value)}
            rows={5}
            className="w-full bg-gray-800 border border-blue-500 rounded-xl px-3 py-2 text-xs text-green-300 font-mono focus:outline-none resize-y"
          />
          <div className="flex gap-2">
            <button onClick={save}
              className="bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium px-4 py-1.5 rounded-lg transition">
              Save
            </button>
            <button onClick={() => setEditing(false)}
              className="text-gray-500 hover:text-white text-xs transition">
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <div className="bg-gray-800 rounded-xl px-3 py-3 max-h-40 overflow-y-auto">
          {value
            ? <pre className="text-xs text-green-300 font-mono whitespace-pre-wrap">{value}</pre>
            : <p className="text-gray-600 text-xs italic">Not generated yet</p>
          }
        </div>
      )}
    </div>
  )
}

export default function SearchPage() {
  const [research, setResearch]         = useState(null)
  const [keywords, setKeywords]         = useState([])
  const [newKeyword, setNewKeyword]     = useState('')
  const [showKwInput, setShowKwInput]   = useState(false)
  const [databases, setDatabases]       = useState([])
  const [searchStrings, setSearchStrings] = useState({})
  const [filters, setFilters]           = useState({ dateRange: '', language: 'English', studyTypes: '' })
  const [generating, setGenerating]     = useState(false)
  const [generated, setGenerated]       = useState(false)

  const [checks, setChecks] = useState({
    keywordsReviewed:  false,
    databasesSelected: false,
    stringsReviewed:   false,
    filtersDocumented: false,
  })

  const [reviewing, setReviewing]       = useState(false)
  const [reviewResult, setReviewResult] = useState(null)
  const [totalSteps, setTotalSteps]     = useState(13)

  const router  = useRouter()
  const hasRun  = useRef(false)
  const kwRef   = useRef(null)

  useEffect(() => {
    if (hasRun.current) return
    hasRun.current = true

    const id = sessionStorage.getItem('active_research_id')
    if (!id) { router.push('/'); return }

    const r = getResearch(id)
    if (!r) { router.push('/'); return }
    setResearch(r)
    const steps = getStepsForType(r.researchTypeKey)
    if (steps.length) setTotalSteps(steps.length)

    // Restore saved data
    if (r.data?.search) {
      const s = r.data.search
      setKeywords(s.keywords || [])
      setDatabases(s.databases || [])
      setSearchStrings(s.searchStrings || {})
      setFilters(s.filters || { dateRange: '', language: 'English', studyTypes: '' })
      setGenerated(Object.keys(s.searchStrings || {}).length > 0)
      if (r.reviews?.[3]) setReviewResult(r.reviews[3])
      return
    }

    // Pre-populate keywords from final_summary (correct source)
const summary = sessionStorage.getItem('final_summary')
if (summary) {
  try {
    const s = JSON.parse(summary)
    if (s.keywords?.length) {
      setKeywords(s.keywords)
    }
  } catch {}
}
// Fallback to PICO if no summary keywords
if (!sessionStorage.getItem('final_summary')) {
  const pico = r.data?.pico
  if (pico) {
    const picoKeywords = extractKeywordsFromPico(pico)
    setKeywords(picoKeywords)
  }
}

    // Pre-select suggested databases based on domain
    const domain = r.domainKey?.toLowerCase() || ''
    const suggested = ALL_DATABASES
      .filter(db => db.domain.includes('all') || db.domain.some(d => domain.includes(d)))
      .slice(0, 4)
      .map(db => db.id)
    setDatabases(suggested.length >= 2 ? suggested : ['scopus', 'web_of_science'])

  }, [])

  const extractKeywordsFromPico = (pico) => {
    // PICO may be saved with either {P,I,C,O} (new /pico page) or
    // {population,intervention,outcome} (legacy). Support both.
    const text = [
      pico.population || pico.P,
      pico.intervention || pico.I,
      pico.outcome || pico.O,
    ].filter(Boolean).join(' ')
    const words = text.split(/\s+/)
      .filter(w => w.length > 4)
      .map(w => w.replace(/[^a-zA-Z0-9-]/g, ''))
      .filter(Boolean)
    return [...new Set(words)].slice(0, 8)
  }

  // ── Keywords ──────────────────────────────────────────────────
  const addKeyword = () => {
    const trimmed = newKeyword.trim()
    if (!trimmed || keywords.includes(trimmed)) { setShowKwInput(false); setNewKeyword(''); return }
    setKeywords(prev => [...prev, trimmed])
    setNewKeyword('')
    setShowKwInput(false)
    setReviewResult(null)
  }

  const removeKeyword = (kw) => {
    setKeywords(prev => prev.filter(k => k !== kw))
    setReviewResult(null)
  }

  // ── Databases ─────────────────────────────────────────────────
  const toggleDatabase = (id) => {
    setDatabases(prev =>
      prev.includes(id) ? prev.filter(d => d !== id) : [...prev, id]
    )
    setReviewResult(null)
  }

  // ── Generate search strings ───────────────────────────────────
  const generateStrings = async () => {
    if (keywords.length < 2 || databases.length < 2) return
    setGenerating(true)
    const r = research

    try {
      const res = await fetch('http://localhost:8000/search/generate', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({
          pico:        r?.data?.pico || {},
          review_type: r?.data?.setup?.reviewTypeLabel || '',
          domain:      r?.data?.setup?.domainLabel || '',
          keywords,
        })
      })
      const data = await res.json()

      // Build search strings only for selected databases
      const strings = {}
      databases.forEach(dbId => {
        if (dbId === 'pubmed' && data.pubmed)               strings.pubmed          = data.pubmed
        if (dbId === 'scopus' && data.scopus)               strings.scopus          = data.scopus
        if (dbId === 'web_of_science' && data.web_of_science) strings.web_of_science = data.web_of_science
        if (!strings[dbId]) {
          // Generic fallback for other databases
          strings[dbId] = `(${keywords.slice(0, 3).join(' OR ')}) AND (${keywords.slice(3).join(' OR ') || keywords[0]})`
        }
      })

      setSearchStrings(strings)
      if (data.filters) setFilters(prev => ({ ...prev, ...data.filters }))
      setGenerated(true)
      setReviewResult(null)
    } catch {
      // Allow manual entry on error (e.g. /search/generate route not available)
      const strings = {}
      databases.forEach(dbId => {
        strings[dbId] = `(${keywords.slice(0, 3).join(' OR ')}) AND (${keywords.slice(3).join(' OR ') || keywords[0] || ''})`
      })
      setSearchStrings(strings)
      setGenerated(true)
    }
    setGenerating(false)
  }

  const updateSearchString = (dbId, value) => {
    setSearchStrings(prev => ({ ...prev, [dbId]: value }))
    setReviewResult(null)
  }

  // ── Save ──────────────────────────────────────────────────────
  const saveData = () => {
    const id = sessionStorage.getItem('active_research_id')
    if (!id) return
    const data = { keywords, databases, searchStrings, filters }
    saveStepData(id, 'search', data)
    sessionStorage.setItem('search', JSON.stringify(data))
  }

  const toggleCheck = (key) => setChecks(prev => ({ ...prev, [key]: !prev[key] }))
  const allChecked  = Object.values(checks).every(Boolean)

  const hasMinStrings = Object.values(searchStrings).filter(s => s.trim()).length >= 2
  const canReview     = allChecked && keywords.length >= 3 && databases.length >= 2 && hasMinStrings

  // ── Claude review ─────────────────────────────────────────────
  const requestReview = async () => {
    setReviewing(true)
    saveData()
    const id = sessionStorage.getItem('active_research_id')
    const r  = id ? getResearch(id) : null

    const dbLabels = databases.map(id => ALL_DATABASES.find(d => d.id === id)?.label || id)

    const prompt = `You are a strict systematic review methodology expert following PRISMA 2020.
Reviewing Step 3 (Search Strategy).

Research Title : ${r?.data?.setup?.title || 'Unknown'}
Review Type    : ${r?.data?.setup?.reviewTypeLabel || 'Unknown'}
Domain         : ${r?.data?.setup?.domainLabel || 'Unknown'}

Research Question: ${r?.data?.pico?.researchQuestion || r?.data?.pico?.question || 'Unknown'}

Keywords (${keywords.length}): ${keywords.join(', ')}

Selected Databases (${databases.length}): ${dbLabels.join(', ')}

Search Strings:
${Object.entries(searchStrings).map(([db, str]) => `${db}:\n${str}`).join('\n\n')}

Filters:
- Date range: ${filters.dateRange || 'Not specified'}
- Language: ${filters.language || 'Not specified'}
- Study types: ${filters.studyTypes || 'Not specified'}

Check per PRISMA 2020:
1. Are at least 2 databases covered? (PRISMA 2020 minimum)
2. Are keywords comprehensive and aligned with the PICO?
3. Do search strings use controlled vocabulary (MeSH/thesaurus) AND free text synonyms?
4. Do search strings use Boolean operators (AND/OR/NOT) correctly?
5. Are the selected databases appropriate for the domain (${r?.data?.setup?.domainLabel})?
6. Are date ranges and other filters documented and justified?
7. Are the search strings reproducible by another researcher?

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
        stepNumber: 3,
        stepLabel:  'Search Strategy',
        verdict:    data.verdict,
        feedback:   data.feedback,
        timestamp:  Date.now(),
      }
      setReviewResult(result)
      if (id) saveStepReview(id, 3, result)
    } catch {
      setReviewResult({ verdict: 'ERROR', feedback: 'Could not connect to API.', timestamp: Date.now() })
    }
    setReviewing(false)
  }

  const confirmComplete = () => {
    saveData()
    const id = sessionStorage.getItem('active_research_id')
    if (id) markStepComplete(id, 3)
    router.push('/playbook')
  }

  const dbLabel = (id) => ALL_DATABASES.find(d => d.id === id)?.label || id

  return (
    <main className="min-h-screen bg-gray-950 text-white px-4 py-10">
      <div className="max-w-2xl mx-auto space-y-6">

        <div>
          <p className="text-blue-400 text-xs font-medium uppercase tracking-widest mb-1">Step 3 of {totalSteps}</p>
          <h1 className="text-2xl font-bold mb-1">Search Strategy</h1>
          <p className="text-gray-400 text-sm">
            Define your keywords, select your databases, and generate boolean search strings.
            PRISMA 2020 requires at least 2 databases with reproducible search strings.
          </p>
        </div>

        {/* Keywords */}
        <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4">
          <div>
            <h2 className="text-sm font-medium text-white mb-1">Keywords</h2>
            <p className="text-gray-500 text-xs">Pre-populated from your PICO. Add synonyms and related terms for better coverage.</p>
          </div>
          <div className="flex flex-wrap gap-2 items-center">
            {keywords.map(kw => (
              <KeywordChip key={kw} keyword={kw} onRemove={removeKeyword} />
            ))}
            {showKwInput ? (
              <span className="flex items-center gap-1">
                <input ref={kwRef} value={newKeyword}
                  onChange={e => setNewKeyword(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addKeyword() } if (e.key === 'Escape') { setShowKwInput(false); setNewKeyword('') } }}
                  placeholder="add keyword"
                  className="bg-blue-950 border border-blue-600 text-blue-200 text-xs px-2 py-1 rounded-lg w-32 focus:outline-none focus:border-blue-400"
                />
                <button onMouseDown={e => e.preventDefault()} onClick={addKeyword}
                  className="text-blue-400 hover:text-white text-xs transition">✓</button>
                <button onMouseDown={e => e.preventDefault()}
                  onClick={() => { setShowKwInput(false); setNewKeyword('') }}
                  className="text-gray-600 hover:text-red-400 text-xs transition">✕</button>
              </span>
            ) : (
              <button onClick={() => { setShowKwInput(true); setTimeout(() => kwRef.current?.focus(), 50) }}
                className="flex items-center justify-center w-6 h-6 rounded-full border border-blue-700 text-blue-500 hover:border-blue-400 hover:text-blue-300 text-sm transition">
                +
              </button>
            )}
          </div>
          {keywords.length < 3 && (
            <p className="text-yellow-400 text-xs">⚠ Add at least 3 keywords before proceeding.</p>
          )}
        </div>

        {/* Databases */}
        <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4">
          <div>
            <h2 className="text-sm font-medium text-white mb-1">Databases</h2>
            <p className="text-gray-500 text-xs">Select at least 2. Suggestions are based on your domain.</p>
          </div>
          <div className="grid grid-cols-2 gap-2">
            {ALL_DATABASES.map(db => (
              <button key={db.id} onClick={() => toggleDatabase(db.id)}
                className={`px-3 py-2.5 rounded-xl border text-left text-sm transition ${
                  databases.includes(db.id)
                    ? 'border-blue-500 bg-blue-950/60 text-white'
                    : 'border-gray-700 bg-gray-800 text-gray-400 hover:border-gray-500 hover:text-white'
                }`}>
                <span className={databases.includes(db.id) ? 'text-blue-300' : ''}>{databases.includes(db.id) ? '✓ ' : ''}</span>
                {db.label}
              </button>
            ))}
          </div>
          {databases.length < 2 && (
            <p className="text-yellow-400 text-xs">⚠ Select at least 2 databases (PRISMA 2020 requirement).</p>
          )}
        </div>

        {/* Generate button */}
        {keywords.length >= 2 && databases.length >= 2 && (
          <button onClick={generateStrings} disabled={generating}
            className="w-full bg-blue-700 hover:bg-blue-600 disabled:opacity-50 text-white font-medium py-3 rounded-xl text-sm transition">
            {generating ? 'Generating search strings...' : generated ? '↺ Re-generate Search Strings' : '⚡ Generate Boolean Search Strings →'}
          </button>
        )}

        {/* Search strings */}
        {generated && Object.keys(searchStrings).length > 0 && (
          <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-5">
            <div>
              <h2 className="text-sm font-medium text-white mb-1">Search Strings</h2>
              <p className="text-gray-500 text-xs">Review and edit each string. Must use MeSH terms + free text + Boolean operators.</p>
            </div>
            {databases.map(dbId => (
              <SearchStringField
                key={dbId}
                label={dbLabel(dbId)}
                value={searchStrings[dbId] || ''}
                onChange={v => updateSearchString(dbId, v)}
              />
            ))}
          </div>
        )}

        {/* Filters */}
        {generated && (
          <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4">
            <h2 className="text-sm font-medium text-white mb-1">Search Filters</h2>
            <div className="space-y-3">
              <div>
                <label className="block text-xs text-gray-400 mb-1">Date Range</label>
                <input type="text" value={filters.dateRange}
                  onChange={e => setFilters(prev => ({ ...prev, dateRange: e.target.value }))}
                  placeholder="e.g. 2014–2024 (last 10 years)"
                  className="w-full bg-gray-800 border border-gray-700 rounded-xl px-3 py-2 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-blue-500"
                />
              </div>
              <div>
                <label className="block text-xs text-gray-400 mb-1">Language</label>
                <input type="text" value={filters.language}
                  onChange={e => setFilters(prev => ({ ...prev, language: e.target.value }))}
                  placeholder="e.g. English"
                  className="w-full bg-gray-800 border border-gray-700 rounded-xl px-3 py-2 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-blue-500"
                />
              </div>
              <div>
                <label className="block text-xs text-gray-400 mb-1">Study Types / Publication Types</label>
                <input type="text" value={filters.studyTypes}
                  onChange={e => setFilters(prev => ({ ...prev, studyTypes: e.target.value }))}
                  placeholder="e.g. Peer-reviewed journal articles"
                  className="w-full bg-gray-800 border border-gray-700 rounded-xl px-3 py-2 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-blue-500"
                />
              </div>
            </div>
          </div>
        )}

        {/* Checklist */}
        {generated && hasMinStrings && (
          <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4">
            <div>
              <h2 className="text-sm font-medium text-white mb-1">Step 3 — Researcher Checklist</h2>
              <p className="text-gray-500 text-xs">Confirm each item before requesting Claude's review.</p>
            </div>
            <div className="space-y-3">
              {[
                { key: 'keywordsReviewed',  label: `I have reviewed all ${keywords.length} keywords — they are comprehensive and derived from my PICO` },
                { key: 'databasesSelected', label: `I have selected ${databases.length} databases appropriate for my domain and review type` },
                { key: 'stringsReviewed',   label: 'I have reviewed all search strings — they use controlled vocabulary, synonyms, and Boolean operators' },
                { key: 'filtersDocumented', label: 'Date range, language, and study type filters are documented and justified' },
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
              <p className="text-sm font-medium text-white">Claude Peer Review — Step 3</p>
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

        {/* Two independent actions (Option C): optional peer review + user's own completion */}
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

        {!canReview && generated && (
          <p className="text-yellow-400 text-xs">
            ⚠ Add ≥3 keywords, ≥2 databases with search strings, and confirm the checklist to continue.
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
