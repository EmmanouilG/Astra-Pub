'use client'
import { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'

// List of all databases.
// `available: true`  -> backend can actually search it (database_search.py)
// `available: false` -> recognised academic database, but no search code yet
const ALL_DATABASES = [
  { id: 'pubmed',           label: 'PubMed',                description: 'Biomedical and life sciences literature',      available: true  },
  { id: 'semantic_scholar', label: 'Semantic Scholar',      description: 'AI-powered academic search engine',            available: true  },
  { id: 'scopus',           label: 'Scopus',                description: 'Elsevier citation database',                   available: true  },
  { id: 'cochrane',         label: 'Cochrane Library',      description: 'Systematic reviews and clinical trials',       available: true  },
  { id: 'openalex',         label: 'OpenAlex',              description: '250M+ works across all disciplines — open & free', available: true  },
  { id: 'europe_pmc',       label: 'Europe PMC',            description: 'Biomedical & life sciences open access',       available: true  },
  { id: 'eric',             label: 'ERIC',                  description: 'Education research (US Dept of Education)',    available: true  },
  { id: 'arxiv',            label: 'arXiv',                 description: 'CS, AI, physics, maths & biology preprints',  available: true  },
  { id: 'web_of_science',   label: 'Web of Science',        description: 'Multidisciplinary citation index',             available: false },
  { id: 'ieee',             label: 'IEEE Xplore',           description: 'Engineering and computer science',             available: false },
  { id: 'acm',              label: 'ACM Digital Library',   description: 'Computing and information technology',         available: false },
  { id: 'embase',           label: 'Embase',                description: 'Biomedical and pharmacological literature',    available: false },
  { id: 'psycinfo',         label: 'PsycINFO',              description: 'Psychology and behavioural sciences',          available: false },
  { id: 'cinahl',           label: 'CINAHL',                description: 'Nursing and allied health',                    available: false },
  { id: 'business_source',  label: 'Business Source',       description: 'Business and management research',             available: false },
]

// IDs the backend can actually search
const AVAILABLE_IDS = ALL_DATABASES.filter(db => db.available).map(db => db.id)

// The Innovation Audit's raw papers use display labels for `source`
// (see database_search.py), not the lowercase dbId used here — map between them
// so audit's already-fetched results can be reused without a second search.
const SOURCE_LABEL_TO_ID = {
  'PubMed': 'pubmed',
  'Semantic Scholar': 'semantic_scholar',
  'Scopus': 'scopus',
  'Cochrane Library': 'cochrane',
  'OpenAlex': 'openalex',
  'Europe PMC': 'europe_pmc',
  'ERIC': 'eric',
  'arXiv': 'arxiv',
}

// Suggest databases based on semantic keyword categories
function suggestDatabases(keywords) {
  const keywordText = keywords.join(' ').toLowerCase()
  const suggested = new Set()

  // Semantic Scholar: always included (broad AI-powered coverage)
  suggested.add('semantic_scholar')

  // Clinical / biomedical / health interventions → PubMed + Cochrane
  const clinicalKw = ['health', 'medical', 'clinical', 'patient', 'disease', 'therapy', 'treatment',
    'cancer', 'diabetes', 'hospital', 'biomedical', 'drug', 'vaccine', 'placebo',
    'intervention', 'efficacy', 'safety', 'randomis', 'randomiz', 'controlled trial',
    'rct', 'trial', 'dose', 'pharmacolog', 'surgery', 'rehabilitation']
  if (clinicalKw.some(kw => keywordText.includes(kw))) {
    suggested.add('pubmed')
    suggested.add('cochrane')
  }

  // Mental health / psychology / behaviour → PubMed + Cochrane
  const mentalHealthKw = ['mental', 'anxiety', 'depression', 'stress', 'wellbeing', 'well-being',
    'mindfulness', 'mbsr', 'cbt', 'psycholog', 'psychiatric', 'behaviour', 'behavior',
    'cognitive', 'emotion', 'mood', 'burnout', 'trauma', 'ptsd', 'schizophrenia',
    'counselling', 'counseling', 'psychotherap', 'gad', 'phobia']
  if (mentalHealthKw.some(kw => keywordText.includes(kw))) {
    suggested.add('pubmed')
    suggested.add('cochrane')
  }

  // Systematic review / meta-analysis → Cochrane always
  const synthesisKw = ['systematic review', 'meta-analysis', 'evidence-based', 'cochrane',
    'prisma', 'scoping review', 'umbrella review', 'literature review']
  if (synthesisKw.some(kw => keywordText.includes(kw))) {
    suggested.add('cochrane')
    suggested.add('pubmed')
  }

  // Computer science / AI / engineering → arXiv + OpenAlex
  const csKw = ['machine learning', 'deep learning', 'neural network', 'artificial intelligence',
    'algorithm', 'computer vision', 'nlp', 'natural language', 'robotics', 'software',
    'data science', 'classification', 'reinforcement learning', 'transformer', 'llm']
  if (csKw.some(kw => keywordText.includes(kw))) {
    suggested.add('arxiv')
    suggested.add('openalex')
  }

  // Education / learning → ERIC + OpenAlex
  const educationKw = ['education', 'learning', 'teaching', 'student', 'curriculum', 'pedagogy',
    'school', 'university', 'academic', 'literacy', 'assessment', 'elearning', 'e-learning']
  if (educationKw.some(kw => keywordText.includes(kw))) {
    suggested.add('eric')
    suggested.add('openalex')
  }

  // Biomedical / health → Europe PMC + OpenAlex
  const biomedKw = ['biomedical', 'genomic', 'proteomics', 'molecular', 'cell', 'gene', 'virus',
    'bacteria', 'infection', 'epidemiol', 'public health', 'nursing', 'pharmacol',
    'mental', 'anxiety', 'depression', 'stress', 'wellbeing', 'psychiatric', 'gad',
    'clinical', 'health', 'medical', 'therapy', 'treatment', 'patient', 'disease']
  if (biomedKw.some(kw => keywordText.includes(kw))) {
    suggested.add('europe_pmc')
    suggested.add('openalex')
  }

  // Multidisciplinary / general → OpenAlex always a good fallback
  if (suggested.size <= 1) {
    suggested.add('openalex')
  }

  // Only return databases the backend can actually search
  return [...suggested].filter(id => AVAILABLE_IDS.includes(id))
}

// Unique key for a paper — used to track selection across re-renders
const paperKey = (p) => `${p.source}::${p.title}`

export default function DatabaseSelector() {
  const [summary, setSummary] = useState(null)
  const [keywords, setKeywords] = useState([])
  const [selectedDatabases, setSelectedDatabases] = useState([])
  const [suggestedIds, setSuggestedIds] = useState([])
  const [showMore, setShowMore] = useState(false)
  const router = useRouter()

  // ── Live per-database paper preview + selection ──────────────
  const [papersByDb, setPapersByDb]     = useState({})   // dbId -> papers[] | 'loading' | 'error'
  const [selectedPapers, setSelectedPapers] = useState({}) // paperKey -> paper object
  const [exporting, setExporting]       = useState(false) // 'xlsx' | 'ris' | false
  const [exportError, setExportError]   = useState('')

  // Fetch real papers for a database the first time it gets checked.
  // Results are cached in papersByDb, so unchecking/rechecking is instant.
  // `kw` lets the initial-load effect pass keywords directly, since the
  // `keywords` state var isn't set yet on that first synchronous call.
  const fetchPapersForDb = async (dbId, kw = keywords) => {
    setPapersByDb(prev => ({ ...prev, [dbId]: 'loading' }))
    try {
      const res = await fetch('http://localhost:8000/search/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ keywords: kw, databases: [dbId] })
      })
      const data = await res.json()
      // The backend distinguishes "searched, found nothing" ([]) from
      // "the request itself failed" (dbId listed in failed_databases) —
      // surface the latter as a retry-able error instead of a silent empty list.
      const requestFailed = (data.failed_databases || []).includes(dbId)
      setPapersByDb(prev => ({ ...prev, [dbId]: requestFailed ? 'error' : (data.papers || []) }))
    } catch {
      setPapersByDb(prev => ({ ...prev, [dbId]: 'error' }))
    }
  }

  useEffect(() => {
    // Get research summary from sessionStorage
    const stored = sessionStorage.getItem('summary')
    if (!stored) {
      router.push('/chat')
      return
    }
    const s = JSON.parse(stored)
    setSummary(s)
    setKeywords(s.keywords || [])

    // Prefer the LLM's semantic suggestion (based on what the research is
    // actually about) from the dialogue step. Fall back to the local
    // keyword heuristic if it's missing/empty (e.g. older saved research).
    const llmSuggested = (s.suggested_databases || []).filter(id => AVAILABLE_IDS.includes(id))
    const suggestedDbIds = llmSuggested.length > 0 ? llmSuggested : suggestDatabases(s.keywords || [])
    setSuggestedIds(suggestedDbIds)
    setSelectedDatabases(suggestedDbIds)

    // The Innovation Audit (Step 3, runs right after chat) already searched
    // every database — reuse those results instead of searching again.
    const storedAudit = sessionStorage.getItem('audit')
    const parsedAudit = storedAudit ? JSON.parse(storedAudit) : null
    const rawPapers   = parsedAudit?._raw_papers || []
    const failedDbs   = parsedAudit?.failed_databases || []

    if (rawPapers.length > 0 || failedDbs.length > 0) {
      const grouped = {}
      for (const paper of rawPapers) {
        const dbId = SOURCE_LABEL_TO_ID[paper.source]
        if (!dbId) continue
        if (!grouped[dbId]) grouped[dbId] = []
        grouped[dbId].push(paper)
      }
      // Seed every available database: zero-result databases get [] (so
      // "Show more databases" reveals cached results instantly, no fetch),
      // databases whose search actually FAILED get 'error' instead, so the
      // researcher sees an honest "search failed — retry" rather than a
      // silent "no papers found" for something that was never really searched.
      AVAILABLE_IDS.forEach(dbId => {
        if (failedDbs.includes(dbId)) grouped[dbId] = 'error'
        else if (!grouped[dbId]) grouped[dbId] = []
      })
      setPapersByDb(grouped)
    } else {
      // No cached audit results (e.g. an older/legacy path) — fall back to
      // live-fetching, same as before.
      suggestedDbIds.forEach(dbId => fetchPapersForDb(dbId, s.keywords || []))
    }
  }, [])

  const toggleDatabase = (dbId) => {
    // Never allow selecting an unsupported database
    if (!AVAILABLE_IDS.includes(dbId)) return
    const alreadySelected = selectedDatabases.includes(dbId)
    setSelectedDatabases(prev =>
      alreadySelected ? prev.filter(id => id !== dbId) : [...prev, dbId]
    )
    // Newly checked, and not fetched before -> fetch its real papers now
    if (!alreadySelected && !papersByDb[dbId]) {
      fetchPapersForDb(dbId)
    }
  }

  const togglePaper = (paper) => {
    const key = paperKey(paper)
    setSelectedPapers(prev => {
      const next = { ...prev }
      if (next[key]) delete next[key]
      else next[key] = paper
      return next
    })
  }

  const selectedList  = Object.values(selectedPapers)
  const selectedCount = selectedList.length

  const runExport = async (format) => {
    setExportError('')
    setExporting(format)
    try {
      const res = await fetch(`http://localhost:8000/search/export.${format}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ papers: selectedList, research_title: summary?.title || '' })
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const blob = await res.blob()
      const url  = window.URL.createObjectURL(blob)
      const a    = document.createElement('a')
      a.href     = url
      // Timestamped filename — a fixed name meant repeated exports silently
      // piled up as "selected_papers (1).ris", "(2).ris" etc. in Downloads,
      // making it easy to accidentally import a stale file into Zotero.
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
      a.download = `selected_papers_${stamp}.${format}`
      document.body.appendChild(a)
      a.click()
      a.remove()
      window.URL.revokeObjectURL(url)
    } catch {
      setExportError('Could not export the selected papers. Make sure the API is running.')
    }
    setExporting(false)
  }

  const handleConfirm = () => {
    sessionStorage.setItem('selected_databases', JSON.stringify(selectedDatabases))
    router.push('/select')
  }

  const handleBack = () => {
    router.push('/chat')
  }

  // Split databases into the two groups
  const suggestedDatabases = ALL_DATABASES.filter(db => suggestedIds.includes(db.id))
  const otherDatabases     = ALL_DATABASES.filter(db => !suggestedIds.includes(db.id))
  // Within "other", show available ones first, then unsupported
  const otherSorted = [...otherDatabases].sort((a, b) => (b.available ? 1 : 0) - (a.available ? 1 : 0))

  // Reusable row renderer
  const DatabaseRow = (db) => {
    const isSelected = selectedDatabases.includes(db.id)
    const isAvailable = db.available
    const dbLabel = db.label

    return (
      <div key={db.id}>
        <div
          onClick={() => isAvailable && toggleDatabase(db.id)}
          className={`flex items-start gap-3 p-3 rounded-xl border transition ${
            !isAvailable
              ? 'border-gray-800 bg-gray-900/40 opacity-50 cursor-not-allowed'
              : isSelected
                ? 'border-blue-600 bg-blue-950/40 cursor-pointer'
                : 'border-gray-700 bg-gray-800 hover:border-gray-500 cursor-pointer'
          }`}
        >
          <div className={`w-5 h-5 rounded border-2 flex items-center justify-center shrink-0 mt-0.5 ${
            isSelected && isAvailable ? 'border-blue-500 bg-blue-500' : 'border-gray-500'
          }`}>
            {isSelected && isAvailable && <span className="text-white text-xs">✓</span>}
          </div>
          <div className="flex-1">
            <div className="flex items-center gap-2">
              <span className={`font-medium text-sm ${isAvailable ? 'text-white' : 'text-gray-500'}`}>{db.label}</span>
              {!isAvailable && (
                <span className="text-gray-500 text-xs bg-gray-800 border border-gray-700 px-2 py-0.5 rounded-full">
                  Not supported yet
                </span>
              )}
            </div>
            <p className="text-gray-500 text-xs mt-0.5">{db.description}</p>
          </div>
        </div>

        {/* Live paper preview — appears once this database is checked */}
        {isSelected && isAvailable && (
          <div className="ml-4 mt-2 mb-1 pl-3 border-l-2 border-gray-800 space-y-1.5">
            {papersByDb[db.id] === 'loading' && (
              <div className="flex items-center gap-2 py-2">
                <div className="w-3.5 h-3.5 border-2 border-blue-400 border-t-transparent rounded-full animate-spin" />
                <p className="text-gray-500 text-xs">Fetching papers from {dbLabel}...</p>
              </div>
            )}
            {papersByDb[db.id] === 'error' && (
              <div className="flex items-center justify-between py-1">
                <p className="text-red-400 text-xs">Could not fetch papers from {dbLabel}.</p>
                <button onClick={() => fetchPapersForDb(db.id)} className="text-blue-400 hover:text-blue-300 text-xs transition">Retry</button>
              </div>
            )}
            {Array.isArray(papersByDb[db.id]) && papersByDb[db.id].length === 0 && (
              <p className="text-gray-600 text-xs py-1 italic">No papers found in {dbLabel} for these keywords.</p>
            )}
            {Array.isArray(papersByDb[db.id]) && papersByDb[db.id].map((paper, i) => {
              const key = paperKey(paper)
              const checked = !!selectedPapers[key]
              return (
                <div
                  key={key + i}
                  onClick={() => togglePaper(paper)}
                  className={`flex items-start gap-2 py-1.5 px-2 rounded-lg cursor-pointer transition ${
                    checked ? 'bg-blue-950/50' : 'hover:bg-gray-800/60'
                  }`}
                >
                  <div className={`w-4 h-4 rounded border-2 flex items-center justify-center shrink-0 mt-0.5 ${
                    checked ? 'border-blue-500 bg-blue-500' : 'border-gray-600'
                  }`}>
                    {checked && <span className="text-white text-[10px]">✓</span>}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className={`text-xs leading-snug ${checked ? 'text-blue-200' : 'text-gray-300'}`}>{paper.title}</p>
                    <p className="text-gray-600 text-[11px] mt-0.5">{paper.year !== 'N/A' ? paper.year : ''} {paper.journal !== 'N/A' ? `· ${paper.journal}` : ''}</p>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    )
  }

  return (
    <main className="min-h-screen bg-gray-950 text-white px-4 py-10">
      <div className="max-w-2xl mx-auto space-y-6">

        <div>
          <p className="text-blue-400 text-xs font-medium uppercase tracking-widest mb-1">
            Step 2.5 — Select Databases
          </p>
          <h1 className="text-2xl font-bold mb-1">Papers found — choose what to keep</h1>
          <p className="text-gray-400 text-sm">
            The Innovation Audit already searched every database for this topic. We've pre-selected
            the most relevant ones below — untick any, or open “Show more databases” to review the rest.
          </p>
        </div>

        {/* Green box with research summary */}
        {summary && (
          <div className="bg-green-950 border border-green-800 rounded-2xl p-5">
            <p className="text-green-400 text-sm font-medium mb-2">✓ Research searched</p>
            <p className="text-white font-medium text-sm">{summary.title}</p>
            <div className="flex flex-wrap gap-1.5 mt-2">
              {keywords.map((kw, i) => (
                <span key={i} className="bg-green-800 text-green-200 text-xs px-2 py-0.5 rounded-lg">
                  {kw}
                </span>
              ))}
            </div>
            <button onClick={handleBack} className="text-green-500 hover:text-green-300 text-xs mt-3 transition">
              ← Edit keywords
            </button>
          </div>
        )}

        {/* Suggested databases (shown + pre-selected) */}
        <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-3">
          <div>
            <p className="text-sm text-gray-300 font-medium mb-0.5">Suggested for your keywords</p>
            <p className="text-gray-500 text-xs">These are selected by default. Untick any you don’t want to search.</p>
          </div>

          {suggestedDatabases.length > 0 ? (
            suggestedDatabases.map(DatabaseRow)
          ) : (
            <p className="text-gray-600 text-xs italic">No databases matched your keywords. Open “Show more databases” to choose manually.</p>
          )}

          {/* Show more toggle */}
          <button
            onClick={() => setShowMore(prev => !prev)}
            className="w-full mt-2 text-blue-400 hover:text-blue-300 text-sm font-medium py-2 transition"
          >
            {showMore ? '▲ Hide other databases' : '▼ Show more databases'}
          </button>

          {/* Other databases (available-but-unsuggested + unsupported) */}
          {showMore && (
            <div className="space-y-3 pt-1 border-t border-gray-800 mt-1">
              <p className="text-gray-500 text-xs pt-2">
                Other databases. Available ones can be added; “Not supported yet” databases cannot be searched by the app.
              </p>
              {otherSorted.map(DatabaseRow)}
            </div>
          )}
        </div>

        {/* Selection summary */}
        <div className="bg-gray-800 rounded-xl px-4 py-3 flex items-center justify-between">
          <span className="text-gray-300 text-sm">
            Selected: <span className="text-white font-medium">{selectedDatabases.length}</span> database(s)
          </span>
        </div>

        {/* Selected papers — download / Zotero export */}
        {selectedCount > 0 && (
          <div className="bg-gray-900 border border-blue-800 rounded-2xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm font-medium text-white">Selected Papers</p>
                <p className="text-gray-500 text-xs mt-0.5">
                  {selectedCount} paper{selectedCount !== 1 ? 's' : ''} picked from the previews above. Nothing is downloaded until you choose below.
                </p>
              </div>
              <span className="text-2xl font-bold text-blue-400">{selectedCount}</span>
            </div>

            {exportError && <p className="text-red-400 text-xs">{exportError}</p>}

            <div className="flex gap-3">
              <button
                onClick={() => runExport('xlsx')}
                disabled={!!exporting}
                className="flex-1 bg-green-700 hover:bg-green-600 disabled:opacity-50 text-white text-sm font-medium py-2.5 rounded-xl transition"
              >
                {exporting === 'xlsx' ? 'Preparing...' : '⬇ Download (Excel)'}
              </button>
              <button
                onClick={() => runExport('ris')}
                disabled={!!exporting}
                className="flex-1 bg-purple-700 hover:bg-purple-600 disabled:opacity-50 text-white text-sm font-medium py-2.5 rounded-xl transition"
              >
                {exporting === 'ris' ? 'Preparing...' : '📚 Export to Zotero (.ris)'}
              </button>
            </div>
            <p className="text-gray-600 text-xs">
              The .ris file can be imported into Zotero directly (File → Import, or drag onto your library).
            </p>
          </div>
        )}

        {/* Buttons */}
        <div className="flex gap-3">
          <button
            onClick={handleBack}
            className="flex-1 bg-gray-800 hover:bg-gray-700 text-white text-sm font-medium py-3 rounded-xl transition"
          >
            ← Back to Chat
          </button>
          <button
            onClick={handleConfirm}
            disabled={selectedDatabases.length === 0}
            className="flex-1 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white font-medium py-3 rounded-xl text-sm transition"
          >
            Continue to Research Setup →
          </button>
        </div>

      </div>
    </main>
  )
}