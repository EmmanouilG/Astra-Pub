'use client'
import { useState, useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { saveStepData, markStepComplete, getResearch } from '../lib/researchStore'
import { API_BASE } from '../lib/apiBase'

const DB_LABELS_VIEW = {
  pubmed: 'PubMed', semantic_scholar: 'Semantic Scholar', scopus: 'Scopus',
  cochrane: 'Cochrane', openalex: 'OpenAlex', europe_pmc: 'Europe PMC',
  crossref: 'Crossref', lens: 'Lens.org', web_of_science: 'Web of Science',
  eric: 'ERIC', arxiv: 'arXiv'
}

// Link for a paper's DOI field: bare "10.x" DOIs go through doi.org, full
// URLs are used as-is, anything else (e.g. "N/A") gets no link.
function doiHref(doi) {
  if (!doi || doi === 'N/A') return null
  const d = String(doi).trim()
  if (/^https?:\/\//i.test(d)) return d
  if (/^10\./.test(d)) return `https://doi.org/${d}`
  return null
}

// QA fix (G1, 2026-10-15): the analysis text cites papers as "Paper #N",
// numbered in the sample the AI was given. audit.referenced_papers resolves
// each cited number to the real paper (title, year, source, DOI) so the
// researcher can open and check the evidence. Older saved audits don't have
// this field, so nothing is rendered for them.
function ReferencedPapers({ papers, raw }) {
  if (!papers?.length) return null
  // Result of the Evidence Gatekeeper for the same paper, once it has run
  const checked = new Map((raw || []).filter(p => typeof p.verified === 'boolean').map(p => [p.title, p.verified]))
  return (
    <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-2">
      <h2 className="text-sm font-medium text-gray-400">Papers referenced above</h2>
      <p className="text-xs text-gray-500">&ldquo;Paper #N&rdquo; in the text refers to these papers from the analysed sample.</p>
      {papers.map(p => {
        const href = doiHref(p.doi)
        return (
          <div key={p.n} className="text-xs text-gray-300 leading-relaxed">
            <span className="text-gray-500 font-medium">#{p.n}</span> · {p.title} · {p.year} · {p.source}
            {href && (
              <> · <a href={href} target="_blank" rel="noopener noreferrer" className="text-blue-400 hover:text-blue-300 underline">DOI</a></>
            )}
            {' · '}
            {checked.get(p.title) === true
              ? <span className="text-green-400">verified</span>
              : checked.get(p.title) === false
              ? <span className="text-yellow-500">not verified</span>
              : <span className="text-gray-500">not checked yet</span>}
          </div>
        )
      })}
    </div>
  )
}

// ── Read-only view — shown once methodology work has started ──
function AuditView({ audit, onContinue }) {
  const scoreColor = audit?.innovation_score >= 70 ? 'text-green-400' :
                      audit?.innovation_score >= 40 ? 'text-yellow-400' : 'text-red-400'
  return (
    <main className="min-h-screen bg-gray-950 text-white px-4 py-10">
      <div className="max-w-2xl mx-auto space-y-6">
        <div>
          <p className="text-blue-400 text-xs font-medium uppercase tracking-widest mb-1">Step 2 — Innovation Audit</p>
          <h1 className="text-2xl font-bold mb-1">Audit results</h1>
          <p className="text-gray-400 text-sm">
            👁 Viewing your finalized audit — methodology work has already started, so this is a read-only record.
          </p>
        </div>

        {audit?.databases_searched?.length > 0 && (
          <div className="bg-gray-900 border border-gray-800 rounded-2xl p-4">
            <p className="text-gray-500 text-xs font-medium mb-2">Databases searched</p>
            <div className="flex flex-wrap gap-2">
              {audit.databases_searched.map(id => (
                <span key={id} className="text-xs px-2.5 py-1 rounded-full border border-gray-700 bg-gray-800 text-gray-300">
                  {DB_LABELS_VIEW[id] || id}
                </span>
              ))}
            </div>
          </div>
        )}

        {typeof audit?.innovation_score === 'number' && (
          <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6">
            <p className="text-gray-500 text-xs font-medium mb-1">Innovation score</p>
            <p className={`text-3xl font-bold ${scoreColor}`}>{audit.innovation_score}</p>
            {audit.assessment && <p className="text-gray-300 text-sm mt-4">{audit.assessment}</p>}
          </div>
        )}

        {audit?.existing_research && (
          <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6">
            <p className="text-gray-500 text-xs font-medium mb-2">Existing research</p>
            <p className="text-gray-300 text-sm leading-relaxed">{audit.existing_research}</p>
          </div>
        )}

        {audit?.innovation_fields?.length > 0 && (
          <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-2">
            <p className="text-gray-500 text-xs font-medium">Ways to increase innovation</p>
            {audit.innovation_fields.map((field, i) => (
              <div key={i} className="rounded-xl p-3 text-sm leading-relaxed bg-gray-800 border border-gray-700 text-gray-300">
                {field}
              </div>
            ))}
          </div>
        )}

        <ReferencedPapers papers={audit?.referenced_papers} raw={audit?._raw_papers} />

        <button onClick={onContinue}
          className="w-full bg-blue-600 hover:bg-blue-500 text-white font-medium py-3 rounded-xl text-sm transition">
          → View Databases &amp; Papers
        </button>
      </div>
    </main>
  )
}

// The Evidence Gatekeeper run in progress, per project. It lives outside the
// page because a run goes on when the researcher opens another page. After a
// browser reload it is empty, so a run that was cut off starts again.
const gatekeeperRuns = new Map()

export default function Audit() {
  const [summary, setSummary] = useState(null)
  const [audit, setAudit] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  // Audit-request failures (e.g. the backend's 504 "Audit timed out") get
  // their own state so the error screen can offer a Retry that re-runs the
  // audit, without changing how the existing `error` (refine-direction etc.)
  // behaves.
  const [auditError, setAuditError] = useState('')
  // The databases actually being searched in the current run, so the
  // loading screen lists the real set instead of a hard-coded list of all 8.
  const [searchingDbs, setSearchingDbs] = useState([])
  const [selectedField, setSelectedField] = useState(null)

  // --- Evidence Gatekeeper (Objective 2) state ---
  const [gatekeeper, setGatekeeper] = useState(null)   // verification result
  const [gkLoading, setGkLoading] = useState(false)     // running CrossRef checks
  const [gkError, setGkError] = useState('')            // gatekeeper-specific error
  const [downloading, setDownloading] = useState(false) // Excel download in flight
  const [viewData, setViewData] = useState(null)
  const [retrying, setRetrying] = useState(null) // dbId currently being retried, or null
  const [showLessRelevant, setShowLessRelevant] = useState(false) // collapsed by default

  const router = useRouter()
  const hasRun = useRef(false)
  const pollRef = useRef(null)

  // A Gatekeeper run started on a previous mount (now unmounted) keeps
  // running in the background and still saves its result — this just picks
  // that result up once it lands, instead of leaving the button stuck or
  // clickable into a duplicate run.
  const startGatekeeperPoll = (id) => {
    if (pollRef.current) return
    pollRef.current = setInterval(() => {
      const r = getResearch(id)
      const gk = r?.data?.gatekeeper
      if (gk && !gk._pending) {
        setGatekeeper(gk)
        if (r?.data?.audit) setAudit(r.data.audit)
        setGkLoading(false)
        clearInterval(pollRef.current)
        pollRef.current = null
      } else if (!gk) {
        setGkLoading(false)
        setGkError('Verification failed. Make sure the API is running and try again.')
        clearInterval(pollRef.current)
        pollRef.current = null
      }
    }, 2000)
  }

  useEffect(() => () => { if (pollRef.current) clearInterval(pollRef.current) }, [])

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
    crossref: 'Crossref', lens: 'Lens.org', web_of_science: 'Web of Science',
    eric: 'ERIC', arxiv: 'arXiv'
  }
  // The backend's per-paper `source` field uses slightly different strings
  // than the short DB_LABELS above (e.g. Cochrane's papers are labelled
  // "Cochrane Library") — this maps each database id to the exact string
  // used to key audit.database_breakdown, so counts look up correctly.
  const SOURCE_KEYS = {
    pubmed: 'PubMed', semantic_scholar: 'Semantic Scholar', scopus: 'Scopus',
    cochrane: 'Cochrane Library', openalex: 'OpenAlex', europe_pmc: 'Europe PMC',
    crossref: 'Crossref', lens: 'Lens.org', web_of_science: 'Web of Science',
    eric: 'ERIC', arxiv: 'arXiv'
  }

  useEffect(() => {
    if (hasRun.current) return
    hasRun.current = true

    const idEarly = sessionStorage.getItem('active_research_id')
    const rEarly   = idEarly ? getResearch(idEarly) : null
    const started  = (rEarly?.completedSteps?.length || 0) > 0
    // Once methodology work has started, this is a record, not a live
    // flow — show the saved audit from durable storage instead of
    // requiring session-only sessionStorage.summary or re-running the audit.
    if (started && rEarly?.data?.audit) {
      setViewData(rEarly.data.audit)
      setLoading(false)
      return
    }

    // sessionStorage.summary doesn't reliably survive navigating away and
    // back (only straight from Dialogue) — fall back to the durable copy
    // saved alongside the dialogue step so an already-completed audit can
    // still be found without forcing a restart of the whole chat flow.
    const stored = sessionStorage.getItem('summary')
    const s = stored ? JSON.parse(stored) : (rEarly?.data?.dialogue?.summary || null)
    if (s) {
      setSummary(s)
      sessionStorage.setItem('summary', JSON.stringify(s))
    }

    const id = idEarly
    if (id && s) {
      const r = rEarly
      // Only reuse a saved audit if it was generated from these exact keywords —
      // if the researcher edited keywords since (e.g. added a comparator term)
      // and came straight back here, a stale result would silently look current
      // while never actually having searched the new keyword at all.
      const keywordsMatch = r?.data?.audit?._keywords_used
        && JSON.stringify(r.data.audit._keywords_used) === JSON.stringify(s.keywords)
      // Also require a real numeric score: a failed run saved by an older
      // version of this page (a 504 body such as {"detail": "Audit timed
      // out"} has no innovation_score) must be re-run, not shown as "—%".
      const auditIsValid = typeof r?.data?.audit?.innovation_score === 'number'
      if (r?.data?.audit && keywordsMatch && auditIsValid) {
        setAudit(r.data.audit)
        // Restore a previously-saved gatekeeper result — or, if a run was
        // still in progress when the researcher last navigated away, pick
        // up where it left off instead of showing a clickable button.
        const gk = r?.data?.gatekeeper
        if (gk?._pending && gatekeeperRuns.has(id)) {
          setGkLoading(true)
          startGatekeeperPoll(id)
        } else if (gk && !gk._pending) {
          setGatekeeper(gk)
        } else {
          runGatekeeper(r.data.audit, s)
        }
        setLoading(false)
        return
      }
    }

    if (!s) { router.push('/'); return }
    runAudit(s)
  }, [])

  const runAudit = async (s) => {
    setLoading(true)
    // A check of the previous papers that is still running no longer counts.
    const projectId = sessionStorage.getItem('active_research_id')
    gatekeeperRuns.delete(projectId)
    if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null }
    setGkLoading(false)

    // Database choice for this run, in priority order:
    //   1. the researcher's own selection (set on the Database Selector page);
    //   2. the databases the dialogue AI judged relevant to this topic
    //      (summary.suggested_databases) — the backend already scores ONLY
    //      papers from these (innovation_audit.py), so searching the others
    //      on the first run only added time (confirmed live: ERIC + arXiv +
    //      OpenAlex were 693 of 1,498 papers and pushed the run past the
    //      backend's 180 s limit);
    //   3. all databases, only if there are no suggestions at all.
    const storedSelection = sessionStorage.getItem('selected_databases')
    const suggested = (s.suggested_databases || []).filter(id => ALL_DB_IDS.includes(id))
    const selectedDatabases = storedSelection
      ? JSON.parse(storedSelection)
      : (suggested.length ? suggested : ALL_DB_IDS)
    setSearchingDbs(selectedDatabases)
    setAuditError('')

    try {
      const res = await fetch(`${API_BASE}/audit/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          summary: s,
          databases: selectedDatabases
        })
      })
      // A non-2xx response (e.g. 504 "Audit timed out") is a failed run, not
      // a result: show the real reason with a Retry, and never save it.
      if (!res.ok) {
        let detail = `HTTP ${res.status}`
        try {
          const body = await res.json()
          if (body?.detail) detail = `${body.detail} (HTTP ${res.status})`
        } catch {}
        setAuditError(`The Innovation Audit could not complete: ${detail}.`)
        setLoading(false)
        return
      }

      const data = await res.json()

      // Two very different outcomes come back as HTTP 200, and they must NOT
      // be treated the same (QA fix, 2026-10-16):
      //   (a) the SEARCH found no papers -> a real keyword problem, so send
      //       the researcher to the keyword-refine screen.
      //   (b) the search worked but the AI ANALYSIS step failed (error set, or
      //       innovation_score === null, while papers WERE found) -> e.g. an
      //       API rate-limit, out-of-credits, or parse error. That is NOT a
      //       keyword problem, so show the real reason with a Retry instead of
      //       wrongly telling the user their keywords are "too specific".
      const papersFound    = data.papers_found ?? 0
      const analysisFailed = (data.error || data.innovation_score === null) && papersFound > 0

      if (analysisFailed) {
        const reason = data.error_detail || data.error || 'the analysis step returned no score'
        setAuditError(`The Innovation Audit searched successfully (${papersFound} papers) but the AI analysis could not complete: ${reason}. This is an AI-service issue, not a problem with your keywords — please retry.`)
        setLoading(false)
        return
      }

      if (papersFound === 0) {
        const originalDialogue = sessionStorage.getItem('dialogue')
        const parsedDialogue = originalDialogue ? JSON.parse(originalDialogue) : {}
        const originalKeywords = JSON.parse(sessionStorage.getItem('original_keywords') || '[]')
        sessionStorage.setItem('audit_failure', JSON.stringify({
          summary: s,
          original_keywords: originalKeywords,
          user_keywords: s.keywords,
          papers_found: 0,
          original_dialogue: parsedDialogue?.messages || []
        }))
        router.push('/chat')
        return
      }

      // Drop _scored_sample before persisting — it duplicates a subset of
      // _raw_papers, is only used backend-side during scoring, and the
      // frontend never reads it, so storing it only wastes localStorage quota.
      const { _scored_sample, ...slimData } = data
      const dataWithKeywords = { ...slimData, _keywords_used: s.keywords }
      setAudit(dataWithKeywords)
      if (projectId) saveStepData(projectId, 'audit', dataWithKeywords)
      runGatekeeper(dataWithKeywords, s)

    } catch (err) {
      setError(err?.code === 'STORAGE_FULL'
        ? 'The audit ran, but your browser storage is full from other saved projects, so it could not be saved. Delete or export an older research project to free space, then retry. (This is a storage limit, not an API problem.)'
        : 'Could not run audit. Make sure the API is running.')
    }
    setLoading(false)
  }

  // Re-searches a single failed database — same targeted /search/preview
  // call and failed-vs-empty distinction as database-selector.js's own
  // per-database Retry, just available a step earlier so a researcher who
  // stops right after the audit isn't forced to continue on to get it.
  const retryDatabase = async (dbId) => {
    if (!summary) return
    setRetrying(dbId)
    try {
      const res = await fetch(`${API_BASE}/search/preview`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ keywords: summary.keywords || [], databases: [dbId] })
      })
      const data = await res.json()
      const requestFailed = (data.failed_databases || []).includes(dbId)
      const sourceLabel = SOURCE_KEYS[dbId]

      const id   = sessionStorage.getItem('active_research_id')
      const prev = getResearch(id)?.data?.audit || audit
      if (!requestFailed && prev) {
        const updated = {
          ...prev,
          failed_databases: (prev.failed_databases || []).filter(d => d !== dbId),
          database_breakdown: { ...prev.database_breakdown, [sourceLabel]: (data.papers || []).length },
          // Replace any earlier (failed/stale) entries from this database
          // with the fresh ones, so continuing to Database Selector later
          // sees the retried results instead of the original failure.
          _raw_papers: [...(prev._raw_papers || []).filter(p => p.source !== sourceLabel), ...(data.papers || [])],
        }
        setAudit(updated)
        if (id) saveStepData(id, 'audit', updated)
        // New papers: check the whole list again.
        if (data.papers?.length) runGatekeeper(updated, summary)
      }
    } catch {
      // Leave the failed state as-is — the Retry button stays visible.
    }
    setRetrying(null)
  }

  // --- Evidence Gatekeeper: run CrossRef verification on the audit papers ---
  // Starts by itself after every audit. The papers are given as arguments,
  // because the page state may still hold the previous audit.
  const runGatekeeper = async (audit, summary) => {
    if (!audit) return
    const id  = sessionStorage.getItem('active_research_id')
    const run = Symbol('gatekeeper run')
    gatekeeperRuns.set(id, run)
    const isCurrent = () => gatekeeperRuns.get(id) === run
    setGatekeeper(null)
    setGkLoading(true)
    setGkError('')
    // Persist a pending marker immediately, before awaiting the fetch. This
    // request isn't cancelled by navigating away (fetch keeps running, and
    // the .then/.catch below still fires and still saves), so a return
    // visit can tell "already running" apart from "never started" and show
    // a locked, still-loading state instead of letting the button be
    // clicked again into a duplicate run.
    if (id) saveStepData(id, 'gatekeeper', { _pending: true, _startedAt: Date.now() })
    try {
      const res = await fetch(`${API_BASE}/gatekeeper/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ summary, audit })
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = await res.json()
      if (!isCurrent()) return   // the papers changed meanwhile

      // Carry the per-paper relevance judgment (and now stance) back onto
      // audit._raw_papers (same index alignment citation_export.py relies
      // on) so the paper picker on database-selector.js — which reads
      // _raw_papers, not the gatekeeper result — can show the same
      // "likely off-topic" signal instead of researchers picking blind,
      // and so the matched/less-relevant list below can render straight
      // from _raw_papers (it already has `source`, which pv.papers doesn't).
      // Reuses the classification that already ran; no extra AI call.
      const verifiedPapers = data?.paper_verification?.papers || []
      const updatedAudit = {
        ...audit,
        _raw_papers: (audit._raw_papers || []).map((p, i) => ({
          ...p,
          domain_relevant:  verifiedPapers[i]?.domain_relevant,
          stance:           verifiedPapers[i]?.stance,
          relevance_reason: verifiedPapers[i]?.relevance_reason,
          verified:         verifiedPapers[i]?.verified,
          author_match:     verifiedPapers[i]?.author_match,
          doi:              verifiedPapers[i]?.doi,
        })),
      }
      // Persist into research state (standing rule: each step saves its result)
      if (id) {
        saveStepData(id, 'audit', updatedAudit)
        saveStepData(id, 'gatekeeper', data)
      }
      setAudit(updatedAudit)
      setGatekeeper(data)

    } catch (err) {
      if (!isCurrent()) return
      setGkError(err?.code === 'STORAGE_FULL'
        ? 'The check finished, but your browser storage is full, so its result could not be saved. Delete or export an older project and run it again.'
        : 'The check did not finish. Make sure the API is running and try again.')
      // Clear the pending marker so a return visit starts the check again.
      if (id) saveStepData(id, 'gatekeeper', null)
    }
    gatekeeperRuns.delete(id)
    setGkLoading(false)
  }

  // The check service could not be reached: the researcher may go on, and the
  // project keeps a record that the papers were not checked.
  const continueWithoutCheck = () => {
    const record = { _failed: true, _failedAt: Date.now() }
    setGatekeeper(record)
    const id = sessionStorage.getItem('active_research_id')
    if (id) saveStepData(id, 'gatekeeper', record)
    confirmComplete()
  }

  // --- Download the verified-citations Excel from the backend route ---
  const downloadCitations = async () => {
    if (!audit) return
    setDownloading(true)
    try {
      const res = await fetch(`${API_BASE}/gatekeeper/citations.xlsx`, {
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
      const res = await fetch(`${API_BASE}/dialogue/refine_direction`, {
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
    { main: 'Searching selected databases...', sub: searchingDbs.map(id => DB_LABELS[id] || id).join(', ') },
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

  if (auditError) return (
    <main className="min-h-screen bg-gray-950 text-white flex flex-col items-center justify-center gap-4 px-4 text-center">
      <p className="text-red-400">{auditError}</p>
      <div className="flex gap-3">
        <button
          onClick={goBackToChat}
          className="bg-gray-800 hover:bg-gray-700 text-white text-sm font-medium px-5 py-2.5 rounded-xl transition"
        >
          ← Back to Chat
        </button>
        {summary && (
          <button
            onClick={() => runAudit(summary)}
            className="bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium px-5 py-2.5 rounded-xl transition"
          >
            Retry audit
          </button>
        )}
      </div>
    </main>
  )

  if (viewData) return <AuditView audit={viewData} onContinue={() => router.push('/database-selector')} />

  const scoreColor = audit?.innovation_score >= 70 ? 'text-green-400' :
                     audit?.innovation_score >= 40 ? 'text-yellow-400' : 'text-red-400'

  const barColor = audit?.innovation_score >= 70 ? 'bg-green-500' :
                   audit?.innovation_score >= 40 ? 'bg-yellow-500' : 'bg-red-500'

  const scoreWarning = audit?.innovation_score < 30

  // Gatekeeper verification numbers (safe optional chaining)
  const pv = gatekeeper?.paper_verification
  const papersChecked = !!pv || !!gatekeeper?._failed
  const gkVerified = pv?.verified ?? 0
  // QA fix V1: off-topic papers are no longer sent to CrossRef, so the
  // rate is over papers actually CHECKED. Older results (no `checked` key)
  // fall back to the total, as before.
  const gkTotal = pv?.checked ?? pv?.total_papers ?? 0
  const gkNotChecked = pv?.not_checked ?? 0
  const gkUnverified = pv?.unverified ?? 0
  const gkRate = pv?.verification_rate ?? '—'

  // Matched (relevant) papers first, grouped by stance, then everything
  // else — same ordering as citation_export.py's Excel, but rendered live
  // here instead of requiring a download. Reads from audit._raw_papers
  // (not pv.papers) since that's where `source` lives after the merge in
  // runGatekeeper() above.
  const STANCE_PRIORITY = { Completed: 0, Supports: 1, Contrasts: 2, Mentions: 3 }
  const STANCE_STYLE = {
    Completed: 'bg-purple-950 text-purple-300 border-purple-700',
    Supports:  'bg-green-950 text-green-300 border-green-700',
    Contrasts: 'bg-orange-950 text-orange-300 border-orange-700',
    Mentions:  'bg-gray-800 text-gray-400 border-gray-700',
  }
  const classifiedPapers = pv ? (audit?._raw_papers || []) : []
  const matchedPapers = classifiedPapers
    .filter(p => p.domain_relevant === true)
    .slice()
    .sort((a, b) => (STANCE_PRIORITY[a.stance] ?? 4) - (STANCE_PRIORITY[b.stance] ?? 4))
  const lessRelevantPapers = classifiedPapers.filter(p => p.domain_relevant !== true)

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

        {audit?.databases_searched?.length > 0 && (
          <div className="bg-gray-900 border border-gray-800 rounded-2xl p-4">
            <p className="text-gray-500 text-xs font-medium mb-2">Databases searched</p>
            <div className="flex flex-wrap gap-2">
              {audit.databases_searched.map(id => {
                const failed = audit.failed_databases?.includes(id)
                const count  = audit.database_breakdown?.[SOURCE_KEYS[id]] ?? 0
                const style  = failed
                  ? 'border-red-800 bg-red-950 text-red-300'
                  : count > 0
                  ? 'border-green-800 bg-green-950 text-green-300'
                  : 'border-gray-700 bg-gray-800 text-gray-500'
                return (
                  <span key={id} className={`text-xs px-2.5 py-1 rounded-full border flex items-center gap-1.5 ${style}`}>
                    {DB_LABELS[id] || id}: {failed ? 'failed' : count}
                    {failed && (
                      <button
                        onClick={() => retryDatabase(id)}
                        disabled={retrying === id}
                        className="text-red-400 hover:text-white underline disabled:opacity-50 transition"
                      >
                        {retrying === id ? 'Retrying…' : 'Retry'}
                      </button>
                    )}
                  </span>
                )
              })}
            </div>
          </div>
        )}

        {audit?.failed_databases?.length > 0 && (
          <div className="bg-yellow-950 border border-yellow-800 rounded-xl px-4 py-3">
            <p className="text-yellow-400 text-xs leading-relaxed">
              ⚠ <span className="font-medium">Could not search: {audit.failed_databases.map(id => DB_LABELS[id] || id).join(', ')}</span> — the request failed (rate limit or network issue), not a genuine zero-result search. The score above doesn't include whatever these might have found.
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

        <ReferencedPapers papers={audit?.referenced_papers} raw={audit?._raw_papers} />

        {/* ============================================================ */}
        {/* Evidence Gatekeeper (Objective 2) — Zero-Hallucination check */}
        {/* ============================================================ */}
        <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4">
          <div>
            <h2 className="text-sm font-medium text-gray-200">Evidence Gatekeeper — Zero-Hallucination Verification</h2>
            <p className="text-xs text-gray-500 mt-1">
              The papers that fit your topic, and every paper cited above, are looked up in CrossRef and Europe PMC (DOI, title and
              first author) to confirm that they are real, published works. The check starts by itself and must finish before you continue.
            </p>
          </div>

          {/* Run button (shown until a result exists; allows re-running too) */}
          <button
            onClick={() => runGatekeeper(audit, summary)}
            disabled={gkLoading || !audit}
            className="w-full bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-medium py-3 rounded-xl text-sm transition flex items-center justify-center gap-2"
          >
            {gkLoading ? (
              <>
                <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                Verifying citations against CrossRef...
              </>
            ) : (
              pv ? 'Re-run Verification' : 'Verify Citations — Evidence Gatekeeper'
            )}
          </button>

          {gkLoading && (
            <p className="text-xs text-gray-500 text-center">
              This checks each paper individually and may take 3–4 minutes.
            </p>
          )}

          {gkError && (
            <p className="text-red-400 text-xs">{gkError}</p>
          )}
          {gkError && !gkLoading && !papersChecked && (
            <button
              onClick={continueWithoutCheck}
              className="text-gray-400 hover:text-white text-xs underline transition"
            >
              Continue without the check (this is recorded in your audit trail)
            </button>
          )}
          {gatekeeper?._failed && !gkLoading && (
            <p className="text-yellow-400 text-xs">⚠ You continued without the check. The papers of this audit are not verified.</p>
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
                    <div className="text-xs text-gray-500 mt-0.5">Checked</div>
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
                  Verified papers were confirmed in CrossRef or Europe PMC by DOI or title, and by the first
                  author&apos;s surname where both records give one. Unverified papers could not be matched
                  (often preprints, conference abstracts, or very recent records not yet indexed) and are flagged rather
                  than presented as confirmed.
                  {pv?.author_mismatch > 0 && ` ${pv.author_mismatch} of them have a matching record with a different author: check these first.`}
                  {pv?.journal_differs > 0 && ` For ${pv.journal_differs} verified paper(s) the journal name in the record differs from the one in the database.`}
                </p>
                {gkNotChecked > 0 && (
                  <p className="text-gray-500 text-xs mt-2 leading-relaxed">
                    {gkNotChecked} paper(s) classified as off-topic for this research question were not checked against
                    CrossRef (listed as &ldquo;Not checked&rdquo; in the Excel). Every relevant paper, and every paper cited
                    in the analysis above, was checked.
                  </p>
                )}
              </div>

              {/* Matched papers — same ordering as the Excel export, shown
                  live here so a researcher doesn't have to download the
                  file just to see what actually matched. */}
              {matchedPapers.length > 0 && (
                <div className="bg-gray-950 border border-gray-800 rounded-xl p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-sm text-gray-400">Matched papers</span>
                    <span className="text-sm font-medium text-white">{matchedPapers.length}</span>
                  </div>
                  <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
                    {matchedPapers.map((p, i) => (
                      <div key={i} className="bg-gray-900 border border-gray-800 rounded-lg p-3">
                        <div className="flex items-start justify-between gap-2">
                          <p className="text-sm text-white leading-snug">{p.title}</p>
                          {p.stance && (
                            <span className={`shrink-0 text-[10px] font-medium px-2 py-0.5 rounded-full border ${STANCE_STYLE[p.stance] || STANCE_STYLE.Mentions}`}>
                              {p.stance}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-2 mt-1.5 text-[11px] text-gray-500">
                          <span>{p.source || 'N/A'}</span>
                          <span>·</span>
                          <span>{p.year || 'N/A'}</span>
                          {p.verified === false && (
                            <span className="text-yellow-500">
                              {p.author_match === false ? '· author mismatch, please check' : '· unverified'}
                            </span>
                          )}
                        </div>
                        {p.relevance_reason && (
                          <p className="text-xs text-gray-500 mt-1 italic">{p.relevance_reason}</p>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Less relevant papers — collapsed by default, not deleted,
                  not mixed in with the matched list above. */}
              {lessRelevantPapers.length > 0 && (
                <div className="bg-gray-950 border border-gray-800 rounded-xl overflow-hidden">
                  <button
                    onClick={() => setShowLessRelevant(v => !v)}
                    className="w-full flex items-center justify-between p-4 text-sm text-gray-400 hover:text-white transition"
                  >
                    <span>Less relevant ({lessRelevantPapers.length})</span>
                    <span className="text-xs">{showLessRelevant ? '▲ Hide' : '▼ Show'}</span>
                  </button>
                  {showLessRelevant && (
                    <div className="px-4 pb-4 space-y-2 max-h-80 overflow-y-auto">
                      {lessRelevantPapers.map((p, i) => (
                        <div key={i} className="bg-gray-900 border border-gray-800 rounded-lg p-3">
                          <p className="text-sm text-gray-300 leading-snug">{p.title}</p>
                          <div className="flex items-center gap-2 mt-1.5 text-[11px] text-gray-500">
                            <span>{p.source || 'N/A'}</span>
                            <span>·</span>
                            <span>{p.year || 'N/A'}</span>
                          </div>
                          {p.relevance_reason && (
                            <p className="text-xs text-gray-600 mt-1 italic">{p.relevance_reason}</p>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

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
            disabled={!selectedField && !papersChecked}
            className="flex-1 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 disabled:cursor-not-allowed text-white font-medium py-3 rounded-xl text-sm transition"
          >
            {selectedField ? 'Search This Direction →' : !papersChecked && gkLoading ? 'Checking the papers…' : 'Continue with Original Idea →'}
          </button>
        </div>

        {!selectedField && !papersChecked && (
          <p className="text-gray-500 text-xs text-center">
            You can continue when the papers have been checked.
          </p>
        )}

        {selectedField && (
          <p className="text-green-500 text-xs text-center">
            ✓ Direction selected — this will re-search and re-score for this new angle.
          </p>
        )}

      </div>
    </main>
  )
}