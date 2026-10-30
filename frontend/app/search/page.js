'use client'
import { useState, useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import {
  getResearch,
  saveStepData,
  markStepComplete,
  saveStepReview,
  markDependentsStale,
  clearStale,
} from '../lib/researchStore'
import { getStepsForType, getTypeMeta } from '../lib/stepRegistry'
import { STEP_LABELS } from '../lib/stepDependencies'
import { API_BASE } from '../lib/apiBase'

const ALL_DATABASES = [
  { id: 'pubmed',          label: 'PubMed',           domain: ['health', 'nursing', 'psychology'] },
  { id: 'scopus',          label: 'Scopus',            domain: ['all'] },
  { id: 'web_of_science',  label: 'Web of Science',   domain: ['all'] },
  { id: 'ieee',            label: 'IEEE Xplore',      domain: ['computer_science', 'engineering'] },
  { id: 'acm',             label: 'ACM Digital Library', domain: ['computer_science'] },
  { id: 'embase',          label: 'Embase',           domain: ['health', 'nursing'] },
  { id: 'epistemonikos',   label: 'Epistemonikos',    domain: ['health', 'nursing'] },
  { id: 'cochrane',        label: 'Cochrane Library', domain: ['health'] },
  { id: 'psycinfo',        label: 'PsycINFO',         domain: ['psychology', 'social_sciences'] },
  { id: 'eric',            label: 'ERIC',             domain: ['education'] },
  { id: 'cinahl',          label: 'CINAHL',           domain: ['nursing', 'health'] },
  { id: 'business_source', label: 'Business Source',  domain: ['business'] },
]

function KeywordChip({ keyword }) {
  return (
    <span className="flex items-center gap-1 bg-blue-900 text-blue-200 text-xs px-2.5 py-1 rounded-lg">
      {keyword}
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

  // SR requires ≥2 databases (PRISMA 2020). Meta-Analysis and Umbrella Review's
  // own step-3 methodology requires ≥3 (comprehensiveness for pooling / for
  // capturing the full review-of-reviews literature) — see stepRegistry.js.
  const minDatabases = ['META_ANALYSIS', 'UMBRELLA_REVIEW'].includes(research?.researchTypeKey) ? 3 : 2

  const [reviewing, setReviewing]       = useState(false)
  const [reviewResult, setReviewResult] = useState(null)
  const [totalSteps, setTotalSteps]     = useState(13)
  const [staleWarning, setStaleWarning] = useState(null)

  const router  = useRouter()
  const hasRun  = useRef(false)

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
    if (r.staleSteps?.search) setStaleWarning(r.staleSteps.search)

    // Restore saved data
    if (r.data?.search) {
      const s = r.data.search
      setKeywords(s.keywords || [])
      setDatabases(s.databases || [])
      setSearchStrings(s.searchStrings || {})
      setFilters(s.filters || { dateRange: '', language: 'English', studyTypes: '' })
      setGenerated(Object.keys(s.searchStrings || {}).length > 0)
      if (s.checks) setChecks(s.checks)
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

    // Pre-select databases relevant to this specific research. Prefer
    // suggested_databases from the Dialogue step — it's computed fresh per
    // research from the actual title/keywords, so it's far more accurate
    // than the domain-based guess below (which never actually fires: no
    // step in the app sets research.domainKey, so that branch always falls
    // through). suggested_databases uses a different, wider database-ID
    // vocabulary than this page's own ALL_DATABASES list (e.g. it can
    // include "europe_pmc" or "semantic_scholar", which have no checkbox
    // here), so it's filtered down to only IDs this page actually knows
    // about before being used — anything else keeps today's exact fallback.
    const dialogueSuggested = r.data?.dialogue?.summary?.suggested_databases || []
    const validSuggested = dialogueSuggested.filter(id => ALL_DATABASES.some(db => db.id === id))

    const domain = r.domainKey?.toLowerCase() || ''
    const domainSuggested = ALL_DATABASES
      .filter(db => db.domain.includes('all') || db.domain.some(d => domain.includes(d)))
      .slice(0, 4)
      .map(db => db.id)

    const suggested = validSuggested.length >= 2 ? validSuggested : domainSuggested
    let finalDbs = suggested.length >= 2 ? suggested : ['scopus', 'web_of_science']
    // Umbrella reviews search FOR existing reviews, so Epistemonikos — the
    // largest database of systematic reviews (MEDLINE + Epistemonikos captures
    // ~99% of reviews in overviews) — belongs in the default set. It is not
    // produced by the domain/dialogue suggestion vocabularies, so add it here.
    if (r.researchTypeKey === 'UMBRELLA_REVIEW' && !finalDbs.includes('epistemonikos')) {
      finalDbs = [...finalDbs, 'epistemonikos']
    }
    setDatabases(finalDbs)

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

  // ── Databases ─────────────────────────────────────────────────
  const toggleDatabase = (id) => {
    setDatabases(prev =>
      prev.includes(id) ? prev.filter(d => d !== id) : [...prev, id]
    )
    setReviewResult(null)
  }

  // ── Generate search strings ───────────────────────────────────
  const generateStrings = async () => {
    if (keywords.length < 2 || databases.length < minDatabases) return
    setGenerating(true)
    const r = research

    try {
      const res = await fetch(`${API_BASE}/search/generate`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({
          pico:        r?.data?.pico || {},
          review_type: getTypeMeta(r?.researchTypeKey)?.label || '',
          domain:      r?.data?.setup?.domainLabel || '',
          keywords,
          databases,
        })
      })
      const data = await res.json()

      // Build search strings for selected databases. The backend now
      // generates a proper, database-specific Boolean string (with correct
      // controlled vocabulary + field tags) for every database in the
      // request, not just PubMed/Scopus/WoS — only fall back to the
      // generic keyword string if the backend genuinely didn't return one
      // (e.g. an unsupported database id, or a parsing miss).
      const strings = {}
      databases.forEach(dbId => {
        if (data[dbId]) {
          strings[dbId] = data[dbId]
        } else {
          // Generic fallback for databases the backend couldn't generate
          strings[dbId] = `(${keywords.slice(0, 3).join(' OR ')}) AND (${keywords.slice(3).join(' OR ') || keywords[0]})`
        }
      })

      const mergedFilters = data.filters ? { ...filters, ...data.filters } : filters
      setSearchStrings(strings)
      if (data.filters) setFilters(mergedFilters)
      setGenerated(true)
      setReviewResult(null)
      persistSearch(strings, mergedFilters)
    } catch {
      // Allow manual entry on error (e.g. /search/generate route not available)
      const strings = {}
      databases.forEach(dbId => {
        strings[dbId] = `(${keywords.slice(0, 3).join(' OR ')}) AND (${keywords.slice(3).join(' OR ') || keywords[0] || ''})`
      })
      setSearchStrings(strings)
      setGenerated(true)
      persistSearch(strings, filters)
    }
    setGenerating(false)
  }

  const updateSearchString = (dbId, value) => {
    const next = { ...searchStrings, [dbId]: value }
    setSearchStrings(next)
    setReviewResult(null)
    persistSearch(next, filters)
  }

  // ── Save ──────────────────────────────────────────────────────
  const saveData = () => {
    const id = sessionStorage.getItem('active_research_id')
    if (!id) return
    const data = { keywords, databases, searchStrings, filters, checks }
    saveStepData(id, 'search', data)
    markDependentsStale(id, 'search')
    sessionStorage.setItem('search', JSON.stringify(data))
  }

  // Persist strings/filters immediately on generation or manual edit, so a
  // completed OR in-progress search step survives navigating away before it is
  // reviewed/completed — the same per-change persistence the database step uses.
  // Save-only (no stale-marking); the full saveData() on completion still marks
  // dependents stale.
  const persistSearch = (nextStrings, nextFilters) => {
    const id = sessionStorage.getItem('active_research_id')
    if (!id) return
    const data = { keywords, databases, searchStrings: nextStrings, filters: nextFilters, checks }
    saveStepData(id, 'search', data)
    sessionStorage.setItem('search', JSON.stringify(data))
  }

  const dismissStaleWarning = () => {
    const id = sessionStorage.getItem('active_research_id')
    if (id) clearStale(id, 'search')
    setStaleWarning(null)
  }

  const toggleCheck = (key) => setChecks(prev => ({ ...prev, [key]: !prev[key] }))
  const allChecked  = Object.values(checks).every(Boolean)

  const hasMinStrings = Object.values(searchStrings).filter(s => s.trim()).length >= minDatabases
  const canReview     = allChecked && keywords.length >= 3 && databases.length >= minDatabases && hasMinStrings

  // ── Claude review ─────────────────────────────────────────────
  const requestReview = async () => {
    setReviewing(true)
    saveData()
    const id = sessionStorage.getItem('active_research_id')
    const r  = id ? getResearch(id) : null

    const dbLabels = databases.map(id => ALL_DATABASES.find(d => d.id === id)?.label || id)
    const checklistLabel = getTypeMeta(r?.researchTypeKey)?.checklist || 'PRISMA 2020'

    // Verify the MeSH headings against NCBI so the reviewer is handed real
    // validity results instead of guessing. The review prompt only challenges a
    // heading when a verified result says it is invalid, so without this a
    // fabricated [MeSH Terms] heading would pass. Fails open: on any error we
    // supply nothing and the reviewer keeps its "treat as valid" default.
    let meshVerificationBlock = ''
    try {
      const vres = await fetch(`${API_BASE}/search/verify_headings`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ strings: searchStrings }),
      })
      if (vres.ok) {
        const vdata = await vres.json()
        const entries = Object.entries(vdata.headings || {}).filter(([, v]) => v === true || v === false)
        if (entries.length) {
          const lines = entries.map(([h, v]) => v
            ? `- "${h}": VALID (confirmed in MeSH).`
            : `- "${h}": INVALID — not a MeSH descriptor or entry term. This is a BLOCKING defect: require it be removed or replaced with free-text ([Title/Abstract]) terms.`)
          meshVerificationBlock = `\n\nVERIFIED MeSH HEADING RESULTS (checked just now against NCBI db=mesh — treat these as authoritative; any heading not listed was not checked, so keep treating it as valid):\n${lines.join('\n')}`
        }
      }
    } catch { /* fail open — supply no verified results, reviewer keeps its default */ }

    const prompt = `You are a strict systematic review methodology expert following ${checklistLabel}.
Reviewing Step 3 (Search Strategy).

Research Title : ${r?.title || 'Unknown'}
Review Type    : ${getTypeMeta(r?.researchTypeKey)?.label || 'Unknown'}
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

SEARCH SENSITIVITY (systematic-review practice) — the search is built for RECALL on the Population and Intervention concepts, plus AT MOST one core Condition block; it is NOT built on Comparator or Outcome terms. Including comparator or outcome terms reduces recall (a PIC search retrieves about 85% of relevant studies versus about 69% for a full PICO search), so eligible studies are screened for their comparator and outcomes LATER, not searched for. Therefore do NOT treat the ABSENCE of comparator terms (e.g. placebo, no treatment, named drugs) or outcome terms from the search strings as a deficiency — their absence is correct and expected. Instead flag the OPPOSITE: a search that forces a separate Outcome or Comparator block (extra AND-blocks beyond Population / Intervention / condition) is an over-restriction that loses sensitivity.

SCOPE — assess the SEARCH STRATEGY DESIGN only: concept coverage, the per-database search strings (controlled vocabulary + free text + Boolean), the database choice, and the researcher's FILTER DECISIONS (date limit / language / study-type). The SEARCH EXECUTION is performed and documented at the NEXT pipeline step (Execute search & deduplicate): do NOT require, and do NOT withhold approval for the absence of — the date each database was actually searched, the number of records retrieved per database, the deduplication method, a record of who ran the search, or a PRESS/peer-review log; note in at most one line that these are recorded at the execution step. Judge whether the strategy is correct, grounded, comprehensive, and reproducible AS A STRATEGY (complete, unambiguous strings another searcher could run), NOT on execution metadata that is not collected yet.

CONTROLLED VOCABULARY (do not hallucinate headings) — you do NOT have access to the MeSH / Emtree / thesaurus browser. Do NOT claim that any subject heading (e.g. a [MeSH Terms] or [mh ...] term) is invalid, non-existent, outdated, or should be removed, and do NOT lower the verdict on that basis, UNLESS a verified validity result is supplied to you in this prompt. The reclassified Lactobacillus genus names (e.g. Lacticaseibacillus, Limosilactobacillus, Lactiplantibacillus) ARE real, current MeSH descriptors. If a heading's validity is uncertain, treat it as valid; you may, as an optional note only, suggest the researcher confirm it in the MeSH browser.${meshVerificationBlock}

Check per ${checklistLabel}:
1. Are at least ${minDatabases} databases covered? (${checklistLabel} minimum for this research type)
2. Do the keywords and search concepts cover the Population and the Intervention (plus the core condition) with adequate controlled vocabulary and free-text synonyms? (Do NOT require comparator or outcome terms — see the sensitivity note above.)
3. Do search strings use controlled vocabulary (MeSH/thesaurus) AND free text synonyms?
4. Do search strings use Boolean operators (AND/OR/NOT) correctly?
5. Are the selected databases appropriate for the review topic? (If the Domain above is "Unknown", infer the topic from the Research Title and Research Question; do NOT treat a missing domain label as a deficiency or lower the verdict because of it.)
6. Are the date, language, and study-type filter DECISIONS stated, with any restriction justified? (These start as suggestions for the researcher to confirm or change — flag if they are still unresolved. Do NOT require the actual per-database search dates here; those are recorded at the execution step.)
7. Are the search STRINGS themselves complete and unambiguous enough that another researcher could re-run them (full strings given, valid syntax)? (Do NOT require execution dates, per-database record counts, deduplication method, platform logs, or peer-review records here — those belong to the execution step.)

VERDICT RULE — a search strategy is a RECALL-oriented design to be refined, not a finished artifact, so judge it on soundness and reproducibility, not on the absence of every possible enhancement. Return APPROVED when the strategy is methodologically sound and reproducible under ${checklistLabel}: at least ${minDatabases} databases with full runnable strings; each core concept (Population / Intervention and the condition) covered with controlled vocabulary AND free-text synonyms; correct, balanced Boolean logic; and filter DECISIONS that are stated (a "no restriction" choice is complete and needs no further justification).
Return NEEDS WORK ONLY for a BLOCKING defect: fewer than ${minDatabases} databases; a core concept missing or materially under-covered; incorrect or broken Boolean / unbalanced parentheses; an APPLIED restriction (date / language / study-type) left unresolved or restricting without a stated rationale; a string that is incomplete or not runnable; or a heading you have been given a verified result showing is invalid.
The following are ADVISORY and must NOT by themselves cause NEEDS WORK — list them under "Optional suggestions" and still return APPROVED: recommending an additional database (e.g. Embase); adding proximity / adjacency phrasings; harmonising individual terms across databases (PRESS leaves cross-database translation to the searcher's discretion); accepted recall-vs-precision trade-offs; and documentation handled at later steps (e.g. stating that the population restriction is applied at screening). If every remaining item is advisory, the verdict is APPROVED.

End with exactly one of:
VERDICT: APPROVED
VERDICT: NEEDS WORK`

    try {
      const res = await fetch(`${API_BASE}/review/step`, {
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
  const checklistLabelDisplay = getTypeMeta(research?.researchTypeKey)?.checklist || 'PRISMA 2020'

  return (
    <main className="min-h-screen bg-gray-950 text-white px-4 py-10">
      <div className="max-w-2xl mx-auto space-y-6">

        <div>
          <p className="text-blue-400 text-xs font-medium uppercase tracking-widest mb-1">Step 3 of {totalSteps}</p>
          <h1 className="text-2xl font-bold mb-1">Search Strategy</h1>
          <p className="text-gray-400 text-sm">
            Define your keywords, select your databases, and generate boolean search strings.
            {checklistLabelDisplay} requires at least {minDatabases} databases with reproducible search strings.
          </p>
        </div>

        {staleWarning && (
          <div className="bg-yellow-950/40 border border-yellow-700 rounded-2xl px-5 py-4 flex items-start justify-between gap-4">
            <p className="text-yellow-300 text-xs leading-relaxed">
              ⚠ {STEP_LABELS[staleWarning.source] || staleWarning.source} was edited after this step was completed — review this step to confirm it's still consistent.
            </p>
            <button onClick={dismissStaleWarning} className="text-yellow-500 hover:text-yellow-300 text-xs font-medium shrink-0">Dismiss</button>
          </div>
        )}

        {/* Keywords */}
        <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4">
          <div>
            <h2 className="text-sm font-medium text-white mb-1">Keywords</h2>
            <p className="text-gray-500 text-xs">Extracted from your dialogue. Keywords are locked at this stage — go back to Dialogue to change them.</p>
          </div>
          <div className="flex flex-wrap gap-2 items-center">
            {keywords.map(kw => (
              <KeywordChip key={kw} keyword={kw} />
            ))}
          </div>
          {keywords.length < 3 && (
            <p className="text-yellow-400 text-xs">⚠ Add at least 3 keywords before proceeding.</p>
          )}
        </div>

        {/* Databases */}
        <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4">
          <div>
            <h2 className="text-sm font-medium text-white mb-1">Databases</h2>
            <p className="text-gray-500 text-xs">Select at least {minDatabases}. Suggestions are based on your domain.</p>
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
          {databases.length < minDatabases && (
            <p className="text-yellow-400 text-xs">⚠ Select at least {minDatabases} databases ({checklistLabelDisplay} requirement).</p>
          )}
        </div>

        {/* Generate button */}
        {keywords.length >= 2 && databases.length >= minDatabases && (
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
                { key: 'keywordsReviewed',  label: `I have reviewed all ${keywords.length} keywords — they are comprehensive and derived from my ${research?.researchTypeKey === 'SCOPING_REVIEW' ? 'PCC framework' : 'PICO'}` },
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
              <p className="text-sm font-medium text-white">Claude Review — Step 3</p>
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
              {reviewing ? 'Reviewing...' : reviewResult ? '↺ Re-run Review' : '🔍 Review'}
            </button>
            <button onClick={confirmComplete}
              className="flex-1 bg-green-600 hover:bg-green-500 text-white text-sm font-medium py-3 rounded-xl transition">
              ✓ Verify &amp; Complete Step
            </button>
          </div>
        )}

        {!canReview && generated && (
          <p className="text-yellow-400 text-xs">
            ⚠ Add ≥3 keywords, ≥{minDatabases} databases with search strings, and confirm the checklist to continue.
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
