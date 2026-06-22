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

export default function DatabaseSelector() {
  const [summary, setSummary] = useState(null)
  const [keywords, setKeywords] = useState([])
  const [selectedDatabases, setSelectedDatabases] = useState([])
  const [suggestedIds, setSuggestedIds] = useState([])
  const [showMore, setShowMore] = useState(false)
  const router = useRouter()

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

    // Suggest databases based on keywords -> these are shown and pre-selected
    const suggestedDbIds = suggestDatabases(s.keywords || [])
    setSuggestedIds(suggestedDbIds)
    setSelectedDatabases(suggestedDbIds)
  }, [])

  const toggleDatabase = (dbId) => {
    // Never allow selecting an unsupported database
    if (!AVAILABLE_IDS.includes(dbId)) return
    setSelectedDatabases(prev =>
      prev.includes(dbId)
        ? prev.filter(id => id !== dbId)
        : [...prev, dbId]
    )
  }

  const handleConfirm = () => {
    sessionStorage.setItem('selected_databases', JSON.stringify(selectedDatabases))
    router.push('/audit')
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

    return (
      <div
        key={db.id}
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
    )
  }

  return (
    <main className="min-h-screen bg-gray-950 text-white px-4 py-10">
      <div className="max-w-2xl mx-auto space-y-6">

        <div>
          <p className="text-blue-400 text-xs font-medium uppercase tracking-widest mb-1">
            Step 2.5 — Select Databases
          </p>
          <h1 className="text-2xl font-bold mb-1">Choose where to search</h1>
          <p className="text-gray-400 text-sm">
            Based on your keywords, we have pre-selected the most relevant databases.
            You can deselect any, or open “Show more databases” to add others.
          </p>
        </div>

        {/* Green box with research summary */}
        {summary && (
          <div className="bg-green-950 border border-green-800 rounded-2xl p-5">
            <p className="text-green-400 text-sm font-medium mb-2">✓ Research to be searched</p>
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
            Search {selectedDatabases.length} Database(s) →
          </button>
        </div>

      </div>
    </main>
  )
}