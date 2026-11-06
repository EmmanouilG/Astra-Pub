'use client'
import { useState, useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { getResearch, saveStepData, markDependentsStale } from '../lib/researchStore'
import { API_BASE } from '../lib/apiBase'

// Zotero -> PICO import. Two sources, same downstream:
//   • local — the backend reads the user's local ~/Zotero (only when self-run on
//     their PC). Full-text cache available -> best grounding.
//   • web   — the backend reads the user's SYNCED library via api.zotero.org with
//     their API key. Works hosted (Vercel/Railway) for anyone. Abstracts reliable;
//     full PDFs only where the user's Zotero storage has them.
// Either way the papers flow into the same PICO inducer; the user reviews/edits.
export default function ZoteroImportPage() {
  const router = useRouter()
  const hasRun = useRef(false)

  const [rid, setRid]                 = useState(null)
  const [source, setSource]           = useState(null)   // null (picker) | 'local' | 'web'
  const [apiKey, setApiKey]           = useState('')
  const [connected, setConnected]     = useState(false)
  const [dir, setDir]                 = useState('')
  const [user, setUser]               = useState('')
  const [collections, setCollections] = useState([])
  const [selected, setSelected]       = useState(null)
  const [loadingCols, setLoadingCols] = useState(false)
  const [inducing, setInducing]       = useState(false)
  const [error, setError]             = useState('')
  const [result, setResult]           = useState(null)   // {pico, provenance, papers_with_text}
  const [indexing, setIndexing]       = useState('idle') // idle | running | done | error (web RAG index)
  const [indexStats, setIndexStats]   = useState(null)

  // Persist the Zotero connection on the research project, so the link is
  // remembered (and future "new paper added -> re-induce" can compare against it).
  // The API key lives in the user's own browser (localStorage) alongside their project.
  const saveConn = (patch) => {
    if (!rid) return
    const prev = getResearch(rid)?.data?.zotero || {}
    saveStepData(rid, 'zotero', { ...prev, ...patch })
  }

  useEffect(() => {
    if (hasRun.current) return
    hasRun.current = true
    const id = sessionStorage.getItem('active_research_id')
    if (!id) { router.push('/'); return }
    setRid(id)
    // Resume a saved connection if one exists.
    const saved = getResearch(id)?.data?.zotero
    if (saved?.source === 'local') {
      setSource('local'); loadCollections('local')
    } else if (saved?.source === 'web' && saved?.apiKey) {
      setSource('web'); setApiKey(saved.apiKey); loadCollections('web', saved.apiKey)
    }
  }, [])

  const loadCollections = async (src = source, key = apiKey) => {
    setLoadingCols(true); setError(''); setCollections([]); setConnected(false)
    try {
      const url  = src === 'web' ? `${API_BASE}/zotero/web/collections` : `${API_BASE}/zotero/collections`
      const body = src === 'web' ? { api_key: key } : {}
      const res = await fetch(url, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (!res.ok) {
        let detail = `HTTP ${res.status}`
        try { const b = await res.json(); if (b?.detail) detail = b.detail } catch {}
        if (src === 'web' && res.status === 401)
          setError(`Zotero didn't accept that key: ${detail}`)
        else if (src === 'local' && res.status === 404)
          setError('No Zotero library found on this computer (looked for ~/Zotero). Open Zotero once, or use the web option.')
        else
          setError(`Could not load collections: ${detail}`)
        setLoadingCols(false); return
      }
      const data = await res.json()
      setDir(data.dir || ''); setUser(data.user || '')
      const cols = (data.collections || []).filter(c => c.item_count > 0)
      // Web: papers often live in "My Library" (no collection). Offer the whole
      // library so the user needn't reorganise Zotero to run a review.
      if (src === 'web' && data.library_count > 0)
        cols.unshift({ id: '__ALL__', name: 'Entire library (all papers)', item_count: data.library_count })
      setCollections(cols); setConnected(true)
      if (src === 'web') saveConn({ source: 'web', apiKey: key })
      else saveConn({ source: 'local' })
      if (!cols.length)
        setError('No papers found. Add papers to Zotero' +
                 (src === 'web' ? ' and let it sync, then reconnect.' : ', then reload.'))
    } catch {
      setError(src === 'web'
        ? 'Could not reach the Astra-Pub API while contacting Zotero.'
        : 'Could not reach the Astra-Pub API. Make sure the backend is running on port 8000.')
    }
    setLoadingCols(false)
  }

  // Build the full-library RAG index when the user proceeds with a WEB collection.
  // Fired in parallel with PICO induction and NOT awaited, so reviewing the PICO
  // covers the indexing time; by the time the user reaches extraction it is ready.
  // This is an ENHANCEMENT — on failure, later steps still work from abstracts, so
  // indexing errors are shown softly, never as a hard error that blocks the review.
  const buildRagIndex = async (key, collKey) => {
    if (!key || !collKey) return
    setIndexing('running'); setIndexStats(null)
    try {
      const res = await fetch(`${API_BASE}/rag/index`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ api_key: key, collection_key: collKey }),
      })
      if (!res.ok) { setIndexing('error'); return }
      const data = await res.json()
      setIndexStats(data); setIndexing('done')
      saveConn({ ragIndex: {
        project_id: data.project_id, chunks: data.chunks,
        papers_with_text: data.papers_with_text, papers_total: data.papers_total,
      } })
    } catch { setIndexing('error') }
  }

  const induce = async () => {
    if (selected == null) return
    setInducing(true); setError(''); setResult(null)
    if (source === 'web') buildRagIndex(apiKey, selected)  // parallel, non-blocking
    try {
      const url  = source === 'web' ? `${API_BASE}/zotero/web/induce_pico` : `${API_BASE}/zotero/induce_pico`
      const body = source === 'web' ? { api_key: apiKey, collection_key: selected } : { collection_id: selected }
      const res = await fetch(url, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (!res.ok) {
        let detail = `HTTP ${res.status}`
        try { const b = await res.json(); if (b?.detail) detail = b.detail } catch {}
        setError(`Could not induce a PICO: ${detail}.`); setInducing(false); return
      }
      const data = await res.json()
      if (data.error) { setError(data.error); setInducing(false); return }
      const col = collections.find(c => c.id === selected)
      saveConn({ collectionId: selected, collectionName: col?.name || '' })
      setResult(data)
    } catch {
      setError('Could not reach the Astra-Pub API while inducing the PICO.')
    }
    setInducing(false)
  }

  const setField = (k, v) => setResult(r => ({ ...r, pico: { ...r.pico, [k]: v } }))

  const useThisPico = () => {
    if (!rid || !result) return
    const p = result.pico
    saveStepData(rid, 'pico', {
      P: p.P || '', I: p.I || '', C: p.C || '', O: p.O || '',
      question: p.question || '', valueStatement: p.value || '',
      source: 'zotero',
    })
    markDependentsStale(rid, 'pico')
    const screening = sessionStorage.getItem('screening')
    const sc = screening ? JSON.parse(screening) : {}
    sc.framework_elements = { population: p.P, intervention: p.I, comparison: p.C, outcome: p.O, research_question: p.question }
    sessionStorage.setItem('screening', JSON.stringify(sc))
    router.push('/pico')
  }

  const changeSource = () => {
    setSource(null); setConnected(false); setCollections([]); setSelected(null)
    setError(''); setResult(null)
  }

  const field = (label, k, rows = 3) => (
    <div className="space-y-1">
      <p className="text-xs text-green-400 font-medium">{label}</p>
      <textarea
        value={result.pico[k] || ''} onChange={e => setField(k, e.target.value)} rows={rows}
        className="w-full bg-gray-800 border border-gray-700 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-blue-500 resize-none"
      />
    </div>
  )

  const total = result?.provenance?.length || 0
  const withText = result?.papers_with_text || 0

  return (
    <main className="min-h-screen bg-gray-950 text-white px-4 py-10">
      <div className="max-w-3xl mx-auto space-y-6">
        <div>
          <h1 className="text-2xl font-bold">Import from Zotero</h1>
          <p className="text-gray-400 text-sm mt-1">
            Astra-Pub reads every paper you curated in Zotero and drafts a PICO grounded only in
            them (each element cited back to your papers) — you review and edit. Nothing is guessed
            from outside your collection.
          </p>
          {source === 'local' && dir && <p className="text-gray-600 text-xs mt-1">Local library: {dir}</p>}
          {source === 'web' && user && <p className="text-gray-600 text-xs mt-1">Zotero account: {user}</p>}
        </div>

        {error && <div className="bg-red-950 border border-red-800 rounded-xl px-4 py-3 text-red-400 text-sm">{error}</div>}

        {/* STEP 0 — choose where the library lives */}
        {!result && source === null && (
          <div className="bg-gray-900 border border-gray-800 rounded-2xl p-5 space-y-3">
            <p className="text-sm text-gray-300 font-medium">Where is your Zotero library?</p>
            <button
              onClick={() => { setSource('web') }}
              className="w-full text-left border border-gray-800 hover:border-blue-500 hover:bg-gray-800 rounded-xl px-4 py-3 transition"
            >
              <span className="text-sm font-medium">My Zotero account (web)</span>
              <span className="block text-xs text-gray-500 mt-0.5">Reads your synced library — works from anywhere. Needs a Zotero API key.</span>
            </button>
            <button
              onClick={() => { setSource('local'); loadCollections('local') }}
              className="w-full text-left border border-gray-800 hover:border-blue-500 hover:bg-gray-800 rounded-xl px-4 py-3 transition"
            >
              <span className="text-sm font-medium">My computer (local folder)</span>
              <span className="block text-xs text-gray-500 mt-0.5">Reads ~/Zotero on this machine. Only when you run Astra-Pub locally. Best full-text grounding.</span>
            </button>
          </div>
        )}

        {/* STEP 1 (web) — connect with an API key */}
        {!result && source === 'web' && !connected && (
          <div className="bg-gray-900 border border-gray-800 rounded-2xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <p className="text-sm text-gray-300 font-medium">Connect your Zotero account</p>
              <button onClick={changeSource} className="text-xs text-gray-500 hover:text-gray-300">← change source</button>
            </div>
            <p className="text-xs text-gray-500">
              Create a read-only key at{' '}
              <a href="https://www.zotero.org/settings/keys/new" target="_blank" rel="noreferrer" className="text-blue-400 underline">
                zotero.org/settings/keys
              </a>{' '}
              (allow library read access), then paste it here. Make sure your papers are synced.
            </p>
            <input
              type="password" value={apiKey} onChange={e => setApiKey(e.target.value)}
              placeholder="Zotero API key"
              className="w-full bg-gray-800 border border-gray-700 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-blue-500"
            />
            <button
              onClick={() => loadCollections('web', apiKey)} disabled={!apiKey.trim() || loadingCols}
              className="w-full bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white rounded-xl py-3 text-sm font-medium transition"
            >
              {loadingCols ? 'Connecting…' : 'Connect Zotero →'}
            </button>
          </div>
        )}

        {/* STEP 2 — pick a collection (both sources) */}
        {!result && ((source === 'local') || (source === 'web' && connected)) && (
          <div className="bg-gray-900 border border-gray-800 rounded-2xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <p className="text-sm text-gray-300 font-medium">Choose the collection for this review</p>
              <button onClick={changeSource} className="text-xs text-gray-500 hover:text-gray-300">← change source</button>
            </div>
            {loadingCols ? (
              <p className="text-gray-500 text-sm">Reading your Zotero collections…</p>
            ) : (
              <div className="space-y-1 max-h-72 overflow-y-auto">
                {collections.map(c => (
                  <label key={c.id} className={`flex items-center justify-between gap-3 px-3 py-2 rounded-xl cursor-pointer border ${selected === c.id ? 'border-blue-500 bg-gray-800' : 'border-gray-800 hover:bg-gray-850'}`}>
                    <span className="flex items-center gap-2 text-sm">
                      <input type="radio" name="col" checked={selected === c.id} onChange={() => setSelected(c.id)} />
                      {c.name}
                    </span>
                    <span className="text-gray-500 text-xs">{c.item_count} papers</span>
                  </label>
                ))}
              </div>
            )}
            <button
              onClick={induce} disabled={selected == null || inducing}
              className="w-full bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white rounded-xl py-3 text-sm font-medium transition"
            >
              {inducing ? 'Reading papers and inducing PICO…' : 'Induce PICO from this collection →'}
            </button>
          </div>
        )}

        {result && (
          <div className="space-y-5">
            {source === 'web' && indexing !== 'idle' && (
              <div className={`rounded-xl px-4 py-3 text-xs border ${
                indexing === 'done' ? 'bg-green-950/60 border-green-800 text-green-400'
                : indexing === 'error' ? 'bg-gray-900 border-gray-700 text-gray-400'
                : 'bg-blue-950/50 border-blue-800 text-blue-300'}`}>
                {indexing === 'running' && '⏳ Indexing your library’s full text for deeper grounding in later steps (extraction reads across whole papers, not just abstracts)…'}
                {indexing === 'done' && indexStats &&
                  `✓ Full-text index ready — ${indexStats.papers_with_text}/${indexStats.papers_total} papers, ${indexStats.chunks} passages. Extraction will draft from the relevant passages across each paper, not a truncated prefix.`}
                {indexing === 'error' && 'Full-text indexing didn’t complete — later steps still work from abstracts and will say “not reported” rather than guess.'}
              </div>
            )}
            <div className="bg-green-950 border border-green-800 rounded-2xl p-5 space-y-3">
              <p className="text-green-400 font-medium text-sm">
                ✓ PICO induced from {total} papers — {withText}/{total} had an abstract or full text
                {source === 'web' && withText < total ? ' (web libraries often expose abstracts only)' : ''}. Review and edit below.
              </p>
              {field('P — Population', 'P')}
              {field('I — Intervention', 'I')}
              {field('C — Comparison', 'C')}
              {field('O — Outcome', 'O', 4)}
              {field('Research question', 'question')}
              {field('Value statement', 'value', 4)}
            </div>

            <div className="bg-gray-900 border border-gray-800 rounded-2xl p-5">
              <p className="text-sm text-gray-400 font-medium mb-2">Papers this PICO is grounded in</p>
              <ol className="space-y-1 text-xs text-gray-400 list-decimal list-inside">
                {(result.provenance || []).map(p => (
                  <li key={p.n}>
                    {(p.authors?.[0] || '—')}{p.authors?.length > 1 ? ' et al.' : ''} ({p.year}) — {p.title}
                    {p.doi ? ` · DOI ${p.doi}` : ''}{!p.has_text ? ' · (title only)' : ''}
                  </li>
                ))}
              </ol>
            </div>

            <div className="flex gap-3">
              <button onClick={() => setResult(null)} className="flex-1 bg-gray-800 hover:bg-gray-700 text-white rounded-xl py-3 text-sm font-medium">↺ Pick a different collection</button>
              <button onClick={useThisPico} className="flex-1 bg-green-600 hover:bg-green-500 text-white rounded-xl py-3 text-sm font-medium">Use this PICO → Review</button>
            </div>
          </div>
        )}
      </div>
    </main>
  )
}
