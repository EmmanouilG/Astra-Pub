'use client'
import { useState, useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { saveStepData, markStepComplete, getResearch } from '../lib/researchStore'

export default function Audit() {
  const [summary, setSummary] = useState(null)
  const [audit, setAudit] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [selectedField, setSelectedField] = useState(null)

  // --- Evidence Gatekeeper (Objective 2) state ---
  const [gatekeeper, setGatekeeper] = useState(null)   // verification result
  const [gkLoading, setGkLoading] = useState(false)     // running CrossRef checks
  const [gkError, setGkError] = useState('')            // gatekeeper-specific error
  const [downloading, setDownloading] = useState(false) // Excel download in flight

  const router = useRouter()
  const hasRun = useRef(false)

  // All databases the backend can actually search — used as the default so
  // the automatic audit search (run right after chat, before any manual
  // database selection exists) covers everything for maximum accuracy.
  const ALL_DB_IDS = [
    'pubmed', 'semantic_scholar', 'scopus', 'cochrane',
    'openalex', 'europe_pmc', 'eric', 'arxiv'
  ]
  const DB_LABELS = {
    pubmed: 'PubMed', semantic_scholar: 'Semantic Scholar', scopus: 'Scopus',
    cochrane: 'Cochrane', openalex: 'OpenAlex', europe_pmc: 'Europe PMC',
    eric: 'ERIC', arxiv: 'arXiv'
  }

  useEffect(() => {
    if (hasRun.current) return
    hasRun.current = true

    const stored = sessionStorage.getItem('summary')
    if (!stored) { router.push('/'); return }
    const s = JSON.parse(stored)
    setSummary(s)

    const id = sessionStorage.getItem('active_research_id')
    if (id) {
      const r = getResearch(id)
      if (r?.data?.audit) {
        setAudit(r.data.audit)
        // Restore a previously-saved gatekeeper result if present
        if (r?.data?.gatekeeper) setGatekeeper(r.data.gatekeeper)
        setLoading(false)
        return
      }
    }

    runAudit(s)
  }, [])

  const runAudit = async (s) => {
    setLoading(true)

    const selectedDatabases = JSON.parse(sessionStorage.getItem('selected_databases') || JSON.stringify(ALL_DB_IDS))

    try {
      const res = await fetch('http://localhost:8000/audit/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          summary: s,
          databases: selectedDatabases
        })
      })
      const data = await res.json()

      const failed = data.error || data.innovation_score === null || data.papers_found === 0

      if (failed) {
        const originalDialogue = sessionStorage.getItem('dialogue')
        const parsedDialogue = originalDialogue ? JSON.parse(originalDialogue) : {}
        const originalKeywords = JSON.parse(sessionStorage.getItem('original_keywords') || '[]')
        sessionStorage.setItem('audit_failure', JSON.stringify({
          summary: s,
          original_keywords: originalKeywords,
          user_keywords: s.keywords,
          papers_found: data.papers_found ?? 0,
          original_dialogue: parsedDialogue?.messages || []
        }))
        router.push('/chat')
        return
      }

      setAudit(data)
      const id = sessionStorage.getItem('active_research_id')
      if (id) saveStepData(id, 'audit', data)

    } catch (err) {
      setError('Could not run audit. Make sure the API is running.')
    }
    setLoading(false)
  }

  // --- Evidence Gatekeeper: run CrossRef verification on the audit papers ---
  const runGatekeeper = async () => {
    if (!audit) return
    setGkLoading(true)
    setGkError('')
    try {
      const res = await fetch('http://localhost:8000/gatekeeper/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ summary, audit })
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = await res.json()
      setGatekeeper(data)

      // Persist into research state (standing rule: each step saves its result)
      const id = sessionStorage.getItem('active_research_id')
      if (id) saveStepData(id, 'gatekeeper', data)

    } catch (err) {
      setGkError('Verification failed. Make sure the API is running and try again.')
    }
    setGkLoading(false)
  }

  // --- Download the verified-citations Excel from the backend route ---
  const downloadCitations = async () => {
    if (!audit) return
    setDownloading(true)
    try {
      const res = await fetch('http://localhost:8000/gatekeeper/citations.xlsx', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ summary, audit: { ...audit, _gatekeeper_result: gatekeeper } })
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const blob = await res.blob()
      const url = window.URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = 'verified_citations.xlsx'
      document.body.appendChild(a)
      a.click()
      a.remove()
      window.URL.revokeObjectURL(url)
    } catch (err) {
      setGkError('Could not download the Excel file. Make sure the API is running.')
    }
    setDownloading(false)
  }

  // Re-search and re-score for a suggested innovation direction, in place —
  // no navigation. Recursive: the user can keep refining, since the result
  // shows new suggestions too.
  const refineDirection = async () => {
    if (!selectedField) return
    setLoading(true)
    setError('')
    try {
      const res = await fetch('http://localhost:8000/dialogue/refine_direction', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ summary, direction: selectedField })
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const refinedSummary = await res.json()

      setSummary(refinedSummary)
      setSelectedField(null)
      sessionStorage.setItem('summary', JSON.stringify(refinedSummary))

      await runAudit(refinedSummary)
    } catch (err) {
      setError('Could not refine this direction. Make sure the API is running.')
      setLoading(false)
    }
  }

  const confirmComplete = () => {
    sessionStorage.setItem('final_summary', JSON.stringify(summary))
    sessionStorage.setItem('audit', JSON.stringify(audit))

    const id = sessionStorage.getItem('active_research_id')
    if (id) {
      saveStepData(id, 'audit', audit)
    }

    router.push('/database-selector')
  }

  const goBackToChat = () => {
    router.push('/chat')
  }

  const auditMessages = [
    { main: 'Searching every database...', sub: 'PubMed, Semantic Scholar, Scopus, Cochrane, OpenAlex, Europe PMC, ERIC, arXiv' },
    { main: 'Retrieving paper metadata...', sub: 'Fetching titles and abstracts' },
    { main: 'Removing duplicates...', sub: 'Deduplicating results across databases' },
    { main: 'Analysing papers with Claude...', sub: 'Evaluating existing research' },
    { main: 'Calculating innovation score...', sub: 'Identifying research gaps' },
  ]
  const [msgIndex, setMsgIndex] = useState(0)

  useEffect(() => {
    if (!loading) return
    const interval = setInterval(() => {
      setMsgIndex(prev => (prev + 1) % auditMessages.length)
    }, 4000)
    return () => clearInterval(interval)
  }, [loading])

  if (loading) return (
    <main className="min-h-screen bg-gray-950 text-white flex flex-col items-center justify-center gap-4">
      <div className="w-8 h-8 border-2 border-blue-400 border-t-transparent rounded-full animate-spin" />
      <div className="text-blue-400 text-sm font-medium">{auditMessages[msgIndex].main}</div>
      <p className="text-gray-500 text-sm">{auditMessages[msgIndex].sub}</p>
      <div className="flex gap-1.5 mt-2">
        {auditMessages.map((_, i) => (
          <div key={i} className={`w-1.5 h-1.5 rounded-full transition-all ${i === msgIndex ? 'bg-blue-400' : 'bg-gray-700'}`} />
        ))}
      </div>
    </main>
  )

  if (error) return (
    <main className="min-h-screen bg-gray-950 text-white flex items-center justify-center">
      <p className="text-red-400">{error}</p>
    </main>
  )

  const scoreColor = audit?.innovation_score >= 70 ? 'text-green-400' :
                     audit?.innovation_score >= 40 ? 'text-yellow-400' : 'text-red-400'

  const barColor = audit?.innovation_score >= 70 ? 'bg-green-500' :
                   audit?.innovation_score >= 40 ? 'bg-yellow-500' : 'bg-red-500'

  const scoreWarning = audit?.innovation_score < 30

  // Gatekeeper verification numbers (safe optional chaining)
  const pv = gatekeeper?.paper_verification
  const gkVerified = pv?.verified ?? 0
  const gkTotal = pv?.total_papers ?? 0
  const gkUnverified = pv?.unverified ?? 0
  const gkRate = pv?.verification_rate ?? '—'

  return (
    <main className="min-h-screen bg-gray-950 text-white px-4 py-10">
      <div className="max-w-2xl mx-auto space-y-6">

        <div>
          <p className="text-blue-400 text-xs font-medium uppercase tracking-widest mb-1">Step 3</p>
          <h1 className="text-2xl font-bold mb-1">Innovation Audit</h1>
          <p className="text-gray-400 text-sm">Assess whether your research adds new value to the existing literature.</p>
          {summary?.title && (
            <p className="text-gray-500 text-xs mt-2 border-l-2 border-gray-700 pl-2">Currently auditing: <span className="text-gray-300">{summary.title}</span></p>
          )}
        </div>

        {audit?.failed_databases?.length > 0 && (
          <div className="bg-yellow-950 border border-yellow-800 rounded-xl px-4 py-3">
            <p className="text-yellow-400 text-xs leading-relaxed">
              ⚠ <span className="font-medium">Could not search: {audit.failed_databases.map(id => DB_LABELS[id] || id).join(', ')}</span> — the request failed (rate limit or network issue), not a genuine zero-result search. The score above doesn't include whatever these might have found. Go back and re-run if that matters for this topic.
            </p>
          </div>
        )}

        {/* Innovation Score */}
        <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6">
          <div className="flex items-center justify-between mb-4">
            <span className="text-sm text-gray-400">Innovation Score</span>
            <span className={`text-3xl font-bold ${scoreColor}`}>{audit?.innovation_score ?? '—'}%</span>
          </div>
          <div className="w-full bg-gray-800 rounded-full h-2">
            <div className={`h-2 rounded-full transition-all ${barColor}`} style={{ width: `${audit?.innovation_score ?? 0}%` }} />
          </div>
          {audit?.assessment && <p className="text-gray-300 text-sm mt-4">{audit.assessment}</p>}
          {scoreWarning && (
            <div className="mt-4 bg-red-950 border border-red-800 rounded-xl px-4 py-3">
              <p className="text-red-400 text-xs leading-relaxed">
                ⚠ <span className="font-medium">Low innovation score.</span> A score below 30% may indicate this systematic review already exists. Consider refining your research direction before proceeding.
              </p>
            </div>
          )}
        </div>

        {/* Existing Research */}
        {audit?.existing_research && (
          <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6">
            <h2 className="text-sm font-medium text-gray-400 mb-2">What already exists</h2>
            <p className="text-gray-300 text-sm leading-relaxed">{audit.existing_research}</p>
            <p className="text-gray-500 text-xs mt-3">{audit?.papers_found} papers found</p>
          </div>
        )}

        {/* Innovation Fields - Click to Select */}
        {audit?.innovation_fields?.length > 0 && (
          <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-3">
            <div className="flex items-center justify-between mb-1">
              <h2 className="text-sm font-medium text-gray-400">Ways to increase innovation</h2>
              {selectedField && <span className="text-xs text-green-400">✓ Selected</span>}
            </div>
            <p className="text-xs text-gray-500">Click on any suggestion below to select it as your new research direction. Or continue with your original idea.</p>
            {audit.innovation_fields.map((field, i) => (
              <div
                key={i}
                onClick={() => setSelectedField(selectedField === field ? null : field)}
                className={`rounded-xl p-4 text-sm leading-relaxed cursor-pointer transition border ${
                  selectedField === field
                    ? 'bg-green-950 border-green-500 text-white'
                    : 'bg-gray-800 border-gray-700 text-gray-300 hover:border-gray-500'
                }`}
              >
                <div className="flex items-start gap-3">
                  <span className={`font-bold shrink-0 mt-0.5 ${selectedField === field ? 'text-green-400' : 'text-gray-500'}`}>{i + 1}.</span>
                  <span className="flex-1">{field}</span>
                  {selectedField === field && <span className="shrink-0 text-green-400 text-lg">✓</span>}
                </div>
              </div>
            ))}
          </div>
        )}

        {/* ============================================================ */}
        {/* Evidence Gatekeeper (Objective 2) — Zero-Hallucination check */}
        {/* ============================================================ */}
        <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4">
          <div>
            <h2 className="text-sm font-medium text-gray-200">Evidence Gatekeeper — Zero-Hallucination Verification</h2>
            <p className="text-xs text-gray-500 mt-1">
              Every citation is cross-checked against CrossRef (DOI, authors, journal) to confirm it is a real, published work.
            </p>
          </div>

          {/* Run button (shown until a result exists; allows re-running too) */}
          <button
            onClick={runGatekeeper}
            disabled={gkLoading || !audit}
            className="w-full bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-medium py-3 rounded-xl text-sm transition flex items-center justify-center gap-2"
          >
            {gkLoading ? (
              <>
                <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                Verifying citations against CrossRef...
              </>
            ) : (
              gatekeeper ? 'Re-run Verification' : 'Verify Citations — Evidence Gatekeeper'
            )}
          </button>

          {gkLoading && (
            <p className="text-xs text-gray-500 text-center">
              This checks each paper individually and may take up to a minute.
            </p>
          )}

          {gkError && (
            <p className="text-red-400 text-xs">{gkError}</p>
          )}

          {/* Verification result panel */}
          {gatekeeper && pv && (
            <div className="space-y-4">
              <div className="bg-gray-950 border border-gray-800 rounded-xl p-5">
                <div className="flex items-center justify-between mb-3">
                  <span className="text-sm text-gray-400">Citations verified</span>
                  <span className="text-2xl font-bold text-green-400">{gkRate}</span>
                </div>
                <div className="grid grid-cols-3 gap-3 text-center">
                  <div className="bg-gray-900 rounded-lg py-3">
                    <div className="text-xl font-bold text-white">{gkTotal}</div>
                    <div className="text-xs text-gray-500 mt-0.5">Total</div>
                  </div>
                  <div className="bg-green-950 rounded-lg py-3">
                    <div className="text-xl font-bold text-green-400">{gkVerified}</div>
                    <div className="text-xs text-gray-500 mt-0.5">Verified</div>
                  </div>
                  <div className="bg-red-950 rounded-lg py-3">
                    <div className="text-xl font-bold text-red-400">{gkUnverified}</div>
                    <div className="text-xs text-gray-500 mt-0.5">Unverified</div>
                  </div>
                </div>
                <p className="text-gray-500 text-xs mt-4 leading-relaxed">
                  Verified papers were confirmed in CrossRef by DOI or title. Unverified papers could not be matched
                  (often preprints, conference abstracts, or very recent records not yet indexed) and are flagged rather
                  than presented as confirmed.
                </p>
              </div>

              {/* Download button */}
              <button
                onClick={downloadCitations}
                disabled={downloading}
                className="w-full bg-green-700 hover:bg-green-600 disabled:opacity-50 text-white font-medium py-3 rounded-xl text-sm transition flex items-center justify-center gap-2"
              >
                {downloading ? (
                  <>
                    <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                    Preparing Excel...
                  </>
                ) : (
                  '⬇ Download Verified Citations (Excel)'
                )}
              </button>
              <p className="text-xs text-gray-600 text-center">
                The Excel lists every citation with DOI, authors, journal, source database, and verification status —
                so each entry can be independently checked.
              </p>
            </div>
          )}
        </div>

        {/* Action Buttons */}
        <div className="flex gap-3">
          <button
            onClick={goBackToChat}
            className="flex-1 bg-gray-800 hover:bg-gray-700 text-white text-sm font-medium py-3 rounded-xl transition"
          >
            ← Back to Chat / Edit Keywords
          </button>
          <button
            onClick={selectedField ? refineDirection : confirmComplete}
            className="flex-1 bg-blue-600 hover:bg-blue-500 text-white font-medium py-3 rounded-xl text-sm transition"
          >
            {selectedField ? 'Search This Direction →' : 'Continue with Original Idea →'}
          </button>
        </div>

        {selectedField && (
          <p className="text-green-500 text-xs text-center">
            ✓ Direction selected — this will re-search and re-score for this new angle.
          </p>
        )}

      </div>
    </main>
  )
}