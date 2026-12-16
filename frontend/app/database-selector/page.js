'use client'
import { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { getResearch, saveStepData } from '../lib/researchStore'
import { API_BASE } from '../lib/apiBase'
import { PAPER_TYPES, getPaperTypes } from '../lib/paperType'

// List of all databases.
// `available: true`           -> backend can actually search it now (database_search.py)
// `available: false` + reason:
//    'key'    -> adapter exists but needs an API key (set it in .env, then flip to true)
//    'no_api' -> no official API exists; can't be searched programmatically (e.g. Google Scholar)
//    (none)   -> recognised database, but no search code yet
const ALL_DATABASES = [
  { id: 'pubmed',           label: 'PubMed',                description: 'Biomedical and life sciences literature',      available: true  },
  { id: 'semantic_scholar', label: 'Semantic Scholar',      description: 'AI-powered academic search engine',            available: true  },
  { id: 'scopus',           label: 'Scopus',                description: 'Elsevier citation database',                   available: true,  keyGated: true, reason: 'key' },
  { id: 'cochrane',         label: 'Cochrane Library',      description: 'Systematic reviews and clinical trials',       available: true  },
  { id: 'openalex',         label: 'OpenAlex',              description: '250M+ works across all disciplines — open & free', available: true  },
  { id: 'crossref',         label: 'Crossref',              description: '150M+ scholarly works via DOIs — open & free',  available: true  },
  { id: 'europe_pmc',       label: 'Europe PMC',            description: 'Biomedical & life sciences open access',       available: true  },
  { id: 'eric',             label: 'ERIC',                  description: 'Education research (US Dept of Education)',    available: true  },
  { id: 'arxiv',            label: 'arXiv',                 description: 'CS, AI, physics, maths & biology preprints',  available: true  },
  // Key-gated: adapter built, dormant until an API key is set in .env.
  { id: 'lens',             label: 'Lens.org',              description: 'Scholarly works + patents — needs a Lens API token', available: true,  keyGated: true, reason: 'key' },
  { id: 'web_of_science',   label: 'Web of Science',        description: 'Multidisciplinary citation index (Clarivate)',             available: true,  keyGated: true, reason: 'key' },
  // No official API — can only be scraped, which breaks ToS and gets blocked.
  { id: 'google_scholar',   label: 'Google Scholar',        description: 'No public API — scraping violates Google ToS and is blocked. Covered instead by OpenAlex + Crossref + Semantic Scholar.', available: false, reason: 'no_api' },
  { id: 'google_scholar_profile', label: 'Google Scholar Profile', description: 'No public API — author profiles can only be scraped.', available: false, reason: 'no_api' },
  { id: 'harzing',          label: 'Harzing / Publish or Perish', description: 'A desktop tool that scrapes Google Scholar — not a searchable API.', available: false, reason: 'no_api' },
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
  'Crossref': 'crossref',
  'Europe PMC': 'europe_pmc',
  'ERIC': 'eric',
  'arXiv': 'arxiv',
  'Lens.org': 'lens',
  'Web of Science': 'web_of_science',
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

  // Multidisciplinary / general → OpenAlex + Crossref are good free fallbacks
  if (suggested.size <= 1) {
    suggested.add('openalex')
    suggested.add('crossref')
  }

  // Only return databases the backend can actually search
  return [...suggested].filter(id => AVAILABLE_IDS.includes(id))
}

// Unique key for a paper — used to track selection across re-renders.
// Must include the DOI: two records can share source+title (e.g. the Cochrane
// review updates pub2/pub3/pub4/pub5 are all titled "Honey for acute cough in
// children"), and keying on title alone made them toggle as a group — selecting
// or unselecting one flipped them all. The DOI makes each individually
// selectable; title+year is the fallback for records with no DOI.
const paperKey = (p) => {
  const doi = p.doi && p.doi !== 'N/A' ? p.doi : null
  return `${p.source}::${doi || p.title}::${p.year || ''}`
}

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
  // Once methodology work has started, "Back to Chat" is a dead end with no
  // guard against confusing/duplicating the already-progressed research —
  // hide it rather than let the researcher re-enter Dialogue with nothing
  // stopping them from thinking they need to redo it.
  const [hasStarted, setHasStarted]     = useState(false)
  // True when a durable "already chosen" record existed at load — drives a
  // small informational banner, not a gate (this page is always editable).
  const [hadPriorSelection, setHadPriorSelection] = useState(false)
  // Papers are collapsed by default; a database expands on click to show them.
  const [expandedDbs, setExpandedDbs]   = useState({})   // dbId -> expanded?
  const [openOffTopic, setOpenOffTopic] = useState({})   // dbId -> off-topic dropdown open?
  // Display filter only: it never changes which papers are selected or saved.
  const [typeFilter, setTypeFilter] = useState('all')    // 'all' | a PAPER_TYPES id
  // Real per-database availability from the backend (which API keys are set), so
  // a key-gated database shows "needs key" only when its key is genuinely absent.
  // null until fetched; dbAvail() falls back to the static flag meanwhile.
  const [keyAvail, setKeyAvail] = useState(null)   // { dbId: bool } | null

  // Fetch the backend's real database availability once on mount. Read-only;
  // on any failure we keep the static flags, so there is no regression.
  useEffect(() => {
    let cancelled = false
    fetch(`${API_BASE}/databases/status`)
      .then(r => (r.ok ? r.json() : null))
      .then(d => { if (!cancelled && d && d.available) setKeyAvail(d.available) })
      .catch(() => {})
    return () => { cancelled = true }
  }, [])

  // Fetch real papers for a database the first time it gets checked.
  // Results are cached in papersByDb, so unchecking/rechecking is instant.
  // `kw` lets the initial-load effect pass keywords directly, since the
  // `keywords` state var isn't set yet on that first synchronous call.
  const fetchPapersForDb = async (dbId, kw = keywords) => {
    setPapersByDb(prev => ({ ...prev, [dbId]: 'loading' }))
    try {
      const res = await fetch(`${API_BASE}/search/preview`, {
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

  // Loads the live picker for a given summary, optionally pre-populated
  // with a prior save so revisiting this page always shows an editable
  // view of whatever was already chosen.
  const loadLiveFlow = (s, priorSelection) => {
    setSummary(s)
    setKeywords(s.keywords || [])

    // Prefer the LLM's semantic suggestion (based on what the research is
    // actually about) from the dialogue step. Fall back to the local
    // keyword heuristic if it's missing/empty (e.g. older saved research).
    const llmSuggested = (s.suggested_databases || []).filter(id => AVAILABLE_IDS.includes(id))
    const suggestedDbIds = llmSuggested.length > 0 ? llmSuggested : suggestDatabases(s.keywords || [])
    setSuggestedIds(suggestedDbIds)
    if (priorSelection?.selectedPapers?.length) {
      const restored = {}
      // A completed database step must be VIEWABLE on revisit — same rule as
      // the keywords step (done + navigable + displayed), just not editable in
      // spirit. Auto-expand every database that holds a restored selection so
      // the researcher sees exactly which papers they kept/downloaded, instead
      // of landing on all-collapsed rows that look like nothing was chosen.
      const expand = {}
      priorSelection.selectedPapers.forEach(p => {
        restored[paperKey(p)] = p
        const dbId = SOURCE_LABEL_TO_ID[p.source]
        if (dbId) expand[dbId] = true
      })
      setSelectedPapers(restored)
      setExpandedDbs(expand)
    }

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
      // Auto-tick databases that returned at least one Claude-approved
      // (on-topic) paper — the tick tells the researcher "this has papers."
      // Papers with no relevance verdict yet count as approved. A prior
      // saved choice still wins.
      const autoSelected = Object.keys(grouped).filter(
        id => Array.isArray(grouped[id]) && grouped[id].some(p => p.domain_relevant !== false)
      )
      setSelectedDatabases(priorSelection?.selectedDatabases?.length ? priorSelection.selectedDatabases : autoSelected)
    } else {
      // No cached audit results (e.g. an older/legacy path, or a fresh
      // session where sessionStorage.audit no longer exists) — fall back
      // to live-fetching, same as before.
      const targetDbIds = priorSelection?.selectedDatabases?.length ? priorSelection.selectedDatabases : suggestedDbIds
      setSelectedDatabases(targetDbIds)
      targetDbIds.forEach(dbId => fetchPapersForDb(dbId, s.keywords || []))
    }
  }

  useEffect(() => {
    const id = sessionStorage.getItem('active_research_id')
    const r  = id ? getResearch(id) : null
    const started = (r?.completedSteps?.length || 0) > 0
    setHasStarted(started)

    // Unlike Dialogue/Audit (a one-shot AI-driven flow you shouldn't
    // re-trigger), choosing which databases/papers to keep is an ongoing
    // researcher decision — always land in the live, editable picker,
    // pre-populated with whatever was already chosen. Prefer the
    // session-only summary (still mid-flow), falling back to the durable
    // dialogue record so this still works when revisiting after Step 1,
    // in a fresh browser session, with no sessionStorage left.
    const stored = sessionStorage.getItem('summary')
    const s = stored ? JSON.parse(stored) : (r?.data?.dialogue?.summary
      ? { ...r.data.dialogue.summary, keywords: r.data.dialogue.keywords || r.data.dialogue.summary?.keywords || [] }
      : null)
    if (!s) { router.push('/chat'); return }

    const priorSelection = r?.data?.databases
    setHadPriorSelection(!!priorSelection)
    loadLiveFlow(s, priorSelection)
  }, [])

  // Persist the current database/paper choice immediately, so revisiting this
  // page always shows what was already chosen — regardless of how the user
  // leaves it (nav tabs, export, etc.), not only via "Continue to Setup".
  // Small payload (a handful of selected databases + papers), so saving on
  // every toggle is cheap. New values are passed in because setState is async.
  const persistSelection = (papersMap, dbList) => {
    const id = sessionStorage.getItem('active_research_id')
    if (id) saveStepData(id, 'databases', {
      selectedDatabases: dbList,
      selectedPapers:    Object.values(papersMap),
    })
  }

  const toggleDatabase = (dbId) => {
    // Never allow selecting an unsupported database
    if (!AVAILABLE_IDS.includes(dbId)) return
    const alreadySelected = selectedDatabases.includes(dbId)
    const nextDbs = alreadySelected
      ? selectedDatabases.filter(id => id !== dbId)
      : [...selectedDatabases, dbId]
    setSelectedDatabases(nextDbs)
    persistSelection(selectedPapers, nextDbs)
    // Newly checked, and not fetched before -> fetch its real papers now
    if (!alreadySelected && !papersByDb[dbId]) {
      fetchPapersForDb(dbId)
    }
  }

  const togglePaper = (paper) => {
    const key = paperKey(paper)
    const next = { ...selectedPapers }
    if (next[key]) delete next[key]
    else next[key] = paper
    setSelectedPapers(next)
    persistSelection(next, selectedDatabases)
  }

  const selectedList  = Object.values(selectedPapers)
  const selectedCount = selectedList.length

  const runExport = async (format) => {
    setExportError('')
    setExporting(format)
    try {
      const res = await fetch(`${API_BASE}/search/export.${format}`, {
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
    const id = sessionStorage.getItem('active_research_id')
    if (id) saveStepData(id, 'databases', { selectedDatabases, selectedPapers: Object.values(selectedPapers) })
    router.push('/select')
  }

  const handleBack = () => {
    if (hasStarted) return
    router.push('/chat')
  }

  // Primary group = available databases that actually returned papers (or were
  // suggested for the keywords). Everything else — searched-but-empty, key-gated,
  // no-API, unsupported — lives under "Show more databases".
  const dbHasPapers = (db) => Array.isArray(papersByDb[db.id]) && papersByDb[db.id].length > 0
  // Effective availability: for key-gated databases, use the backend's real key
  // status once fetched; otherwise fall back to the static flag.
  const dbAvail = (db) => (db.keyGated && keyAvail) ? !!keyAvail[db.id] : db.available
  const inPrimary = (db) => dbAvail(db) && (dbHasPapers(db) || suggestedIds.includes(db.id))
  const primaryDatabases = ALL_DATABASES.filter(inPrimary)
  const otherDatabases   = ALL_DATABASES.filter(db => !inPrimary(db))
  // Within "other", show available ones first, then unsupported
  const otherSorted = [...otherDatabases].sort((a, b) => (dbAvail(b) ? 1 : 0) - (dbAvail(a) ? 1 : 0))

  // A database's papers, split by Claude's relevance verdict.
  // domain_relevant === false  -> off-topic (tucked into a dropdown)
  // true / undefined           -> approved / not-yet-classified (shown)
  const approvedPapers = (list) => Array.isArray(list) ? list.filter(p => p.domain_relevant !== false) : []
  const offTopicPapers = (list) => Array.isArray(list) ? list.filter(p => p.domain_relevant === false) : []
  const hasAnyPapers   = (dbId) => Array.isArray(papersByDb[dbId]) && papersByDb[dbId].length > 0

  // Paper-type filter: what is displayed, not what is kept.
  const matchesType  = (p) => typeFilter === 'all' || getPaperTypes(p).includes(typeFilter)
  const typeLabel    = PAPER_TYPES.find(t => t.id === typeFilter)?.label
  const typeCounts   = {}
  let totalRelevant  = 0
  ALL_DATABASES.filter(dbAvail).forEach(db => approvedPapers(papersByDb[db.id]).forEach(p => {
    totalRelevant += 1
    getPaperTypes(p).forEach(t => { typeCounts[t] = (typeCounts[t] || 0) + 1 })
  }))
  const hiddenSelected = selectedList.filter(p => !matchesType(p)).length

  // Expanding a database reveals its papers — fetching them first if needed
  // (databases that weren't part of the audit have no cached results).
  const toggleExpand = (dbId) => {
    setExpandedDbs(prev => ({ ...prev, [dbId]: !prev[dbId] }))
    if (!papersByDb[dbId]) fetchPapersForDb(dbId)
  }

  // One paper line (used for both approved and off-topic lists)
  const PaperItem = (paper, i) => {
    const key = paperKey(paper)
    const checked = !!selectedPapers[key]
    const offTopic = paper.domain_relevant === false
    return (
      <div
        key={key + i}
        onClick={(e) => { e.stopPropagation(); togglePaper(paper) }}
        title={offTopic ? `Flagged as likely off-topic: ${paper.relevance_reason || ''}` : undefined}
        className={`flex items-start gap-2 py-1.5 px-2 rounded-lg cursor-pointer transition ${
          checked ? 'bg-blue-950/50' : 'hover:bg-gray-800/60'
        } ${offTopic ? 'opacity-60' : ''}`}
      >
        <div className={`w-4 h-4 rounded border-2 flex items-center justify-center shrink-0 mt-0.5 ${
          checked ? 'border-blue-500 bg-blue-500' : 'border-gray-600'
        }`}>
          {checked && <span className="text-white text-[10px]">✓</span>}
        </div>
        <div className="flex-1 min-w-0">
          <p className={`text-xs leading-snug ${checked ? 'text-blue-200' : 'text-gray-300'}`}>
            {offTopic && <span className="text-yellow-500 mr-1" title="Likely off-topic">⚠</span>}
            {paper.title}
          </p>
          <p className="text-gray-600 text-[11px] mt-0.5">
            {paper.year !== 'N/A' ? paper.year : ''} {paper.journal !== 'N/A' ? `· ${paper.journal}` : ''}
          </p>
        </div>
      </div>
    )
  }

  // Reusable row renderer.
  // Checkbox = include/exclude in the review (auto-ticked when the database
  // has approved papers, still clickable). Clicking the row BODY expands it.
  const DatabaseRow = (db) => {
    const isSelected  = selectedDatabases.includes(db.id)
    const isAvailable = dbAvail(db)
    const isExpanded  = !!expandedDbs[db.id]
    const list        = papersByDb[db.id]
    const loaded      = Array.isArray(list)
    const relevant    = approvedPapers(list)
    const offTopic    = offTopicPapers(list)
    const shown         = relevant.filter(matchesType)
    const shownOffTopic = offTopic.filter(matchesType)

    return (
      <div key={db.id}>
        <div
          onClick={() => isAvailable && toggleExpand(db.id)}
          className={`flex items-center gap-3 p-3 rounded-xl border transition ${
            !isAvailable
              ? 'border-gray-800 bg-gray-900/40 opacity-50 cursor-not-allowed'
              : isSelected
                ? 'border-blue-600 bg-blue-950/40 cursor-pointer'
                : 'border-gray-700 bg-gray-800 hover:border-gray-500 cursor-pointer'
          }`}
        >
          {/* Checkbox toggles include/exclude — independent of expanding */}
          <div
            onClick={(e) => { e.stopPropagation(); if (isAvailable) toggleDatabase(db.id) }}
            className={`w-5 h-5 rounded border-2 flex items-center justify-center shrink-0 ${
              isSelected && isAvailable ? 'border-blue-500 bg-blue-500' : 'border-gray-500'
            }`}
          >
            {isSelected && isAvailable && <span className="text-white text-xs">✓</span>}
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className={`font-medium text-sm ${isAvailable ? 'text-white' : 'text-gray-500'}`}>{db.label}</span>
              {!isAvailable && (
                <span className="text-gray-500 text-xs bg-gray-800 border border-gray-700 px-2 py-0.5 rounded-full">
                  {db.reason === 'key' ? 'Needs API key' : db.reason === 'no_api' ? 'No API available' : 'Not supported yet'}
                </span>
              )}
              {isAvailable && loaded && (
                <span className={`text-xs ${shown.length > 0 ? 'text-green-400' : 'text-gray-500'}`}>
                  {relevant.length > 0
                    ? `${typeFilter === 'all' ? '' : `${shown.length} of `}${relevant.length} paper${relevant.length !== 1 ? 's' : ''}`
                    : (offTopic.length > 0 ? '0 relevant' : '0 papers')}
                </span>
              )}
            </div>
            {!isAvailable && <p className="text-gray-500 text-xs mt-0.5">{db.description}</p>}
          </div>
          {isAvailable && <span className="text-gray-500 text-xs shrink-0">{isExpanded ? '▾' : '▸'}</span>}
        </div>

        {/* Papers — only when the row is expanded */}
        {isAvailable && isExpanded && (
          <div className="ml-4 mt-2 mb-1 pl-3 border-l-2 border-gray-800 space-y-1.5">
            {list === 'loading' && (
              <div className="flex items-center gap-2 py-2">
                <div className="w-3.5 h-3.5 border-2 border-blue-400 border-t-transparent rounded-full animate-spin" />
                <p className="text-gray-500 text-xs">Fetching papers from {db.label}...</p>
              </div>
            )}
            {list === 'error' && (
              <div className="flex items-center justify-between py-1">
                <p className="text-red-400 text-xs">Could not fetch papers from {db.label}.</p>
                <button onClick={(e) => { e.stopPropagation(); fetchPapersForDb(db.id) }} className="text-blue-400 hover:text-blue-300 text-xs transition">Retry</button>
              </div>
            )}
            {loaded && relevant.length === 0 && offTopic.length === 0 && (
              <p className="text-gray-600 text-xs py-1 italic">No papers found in {db.label} for these keywords.</p>
            )}
            {loaded && typeFilter !== 'all' && relevant.length > 0 && shown.length === 0 && (
              <p className="text-gray-600 text-xs py-1 italic">No papers of type “{typeLabel}” in {db.label}.</p>
            )}
            {loaded && shown.map(PaperItem)}

            {/* Off-topic papers — collapsed dropdown at the bottom */}
            {loaded && shownOffTopic.length > 0 && (
              <div className="pt-1">
                <button
                  onClick={(e) => { e.stopPropagation(); setOpenOffTopic(prev => ({ ...prev, [db.id]: !prev[db.id] })) }}
                  className="text-gray-500 hover:text-gray-300 text-xs transition"
                >
                  {openOffTopic[db.id] ? '▾' : '▸'} {shownOffTopic.length} off-topic paper{shownOffTopic.length !== 1 ? 's' : ''} filtered out by Claude
                </button>
                {openOffTopic[db.id] && <div className="mt-1 space-y-1.5">{shownOffTopic.map(PaperItem)}</div>}
              </div>
            )}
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
            Select Database
          </p>
          <h1 className="text-2xl font-bold mb-1">Papers found — choose what to keep</h1>
          <p className="text-gray-400 text-sm">
            {hadPriorSelection
              ? 'Showing your previously chosen databases and papers — check or uncheck to update, then continue to save changes.'
              : 'The Innovation Audit already searched every database for this topic. We’ve pre-selected the most relevant ones below — untick any, or open “Show more databases” to review the rest.'}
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
            {!hasStarted && (
              <button onClick={handleBack} className="text-green-500 hover:text-green-300 text-xs mt-3 transition">
                ← Edit keywords
              </button>
            )}
          </div>
        )}

        {/* Suggested databases (shown + pre-selected) */}
        <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-3">
          <div>
            <p className="text-sm text-gray-300 font-medium mb-0.5">Databases with papers</p>
            <p className="text-gray-500 text-xs">A tick means Claude found on-topic papers there. Click a database to view them. Untick any you want to exclude from the review.</p>
          </div>

          {/* Paper-type filter — display only */}
          <div className="bg-gray-800/60 border border-gray-700 rounded-xl px-4 py-3 space-y-1.5">
            <div className="flex items-center gap-3 flex-wrap">
              <label htmlFor="paper-type-filter" className="text-sm text-gray-300">Paper type</label>
              <select
                id="paper-type-filter"
                value={typeFilter}
                onChange={(e) => setTypeFilter(e.target.value)}
                className="flex-1 min-w-0 bg-gray-900 border border-gray-700 text-white text-sm rounded-lg px-3 py-2"
              >
                <option value="all">All papers ({totalRelevant})</option>
                {PAPER_TYPES.map(t => (
                  <option key={t.id} value={t.id}>{t.label} ({typeCounts[t.id] || 0})</option>
                ))}
              </select>
            </div>
            {typeFilter !== 'all' && (
              <p className="text-gray-500 text-xs">
                The type comes from the database, or from the title when the title states it. Papers where neither does are under “Other / type not given”, so this list may not be complete.
                {hiddenSelected > 0 && ` ${hiddenSelected} paper${hiddenSelected !== 1 ? 's' : ''} you selected ${hiddenSelected !== 1 ? 'are' : 'is'} hidden by this filter but still selected.`}
              </p>
            )}
          </div>

          {primaryDatabases.length > 0 ? (
            primaryDatabases.map(DatabaseRow)
          ) : (
            <p className="text-gray-600 text-xs italic">No papers found yet. Open “Show more databases” to pick one manually.</p>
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
          {!hasStarted && (
            <button
              onClick={handleBack}
              className="flex-1 bg-gray-800 hover:bg-gray-700 text-white text-sm font-medium py-3 rounded-xl transition"
            >
              ← Back to Chat
            </button>
          )}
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