'use client'
import { useState, useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { getResearch, saveStepData, markDependentsStale } from '../lib/researchStore'
import { API_BASE } from '../lib/apiBase'

// Phase 4 of the Zotero -> PICO integration: let the researcher import a Zotero
// collection they curated and induce a PICO grounded in exactly those papers,
// then hand it to the normal /pico step for review/edit. No login — the backend
// reads the local Zotero library (see zotero_reader.py / zotero_pico.py).
export default function ZoteroImportPage() {
  const router = useRouter()
  const hasRun = useRef(false)

  const [dir, setDir]                 = useState('')
  const [collections, setCollections] = useState([])
  const [selected, setSelected]       = useState(null)
  const [loadingCols, setLoadingCols] = useState(true)
  const [inducing, setInducing]       = useState(false)
  const [error, setError]             = useState('')
  const [result, setResult]           = useState(null)   // {pico, provenance, papers_with_text}

  useEffect(() => {
    if (hasRun.current) return
    hasRun.current = true
    const id = sessionStorage.getItem('active_research_id')
    if (!id) { router.push('/'); return }
    loadCollections()
  }, [])

  const loadCollections = async () => {
    setLoadingCols(true); setError('')
    try {
      const res = await fetch(`${API_BASE}/zotero/collections`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({})
      })
      if (res.status === 404) {
        setError('No Zotero library found on this computer (looked for ~/Zotero). Open Zotero at least once, or set a custom data directory.')
        setLoadingCols(false); return
      }
      const data = await res.json()
      setDir(data.dir || '')
      const cols = (data.collections || []).filter(c => c.item_count > 0)
      setCollections(cols)
      if (!cols.length) setError('Your Zotero library has no collections with papers yet. Add some papers into a collection in Zotero, then reload.')
    } catch {
      setError('Could not reach the Astra-Pub API. Make sure the backend is running on port 8000.')
    }
    setLoadingCols(false)
  }

  const induce = async () => {
    if (selected == null) return
    setInducing(true); setError(''); setResult(null)
    try {
      const res = await fetch(`${API_BASE}/zotero/induce_pico`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ collection_id: selected })
      })
      if (!res.ok) {
        let detail = `HTTP ${res.status}`
        try { const b = await res.json(); if (b?.detail) detail = b.detail } catch {}
        setError(`Could not induce a PICO: ${detail}.`); setInducing(false); return
      }
      const data = await res.json()
      if (data.error) { setError(data.error); setInducing(false); return }
      setResult(data)
    } catch {
      setError('Could not reach the Astra-Pub API while inducing the PICO.')
    }
    setInducing(false)
  }

  const setField = (k, v) => setResult(r => ({ ...r, pico: { ...r.pico, [k]: v } }))

  const useThisPico = () => {
    const id = sessionStorage.getItem('active_research_id')
    if (!id || !result) return
    const p = result.pico
    saveStepData(id, 'pico', {
      P: p.P || '', I: p.I || '', C: p.C || '', O: p.O || '',
      question: p.question || '', valueStatement: p.value || '',
      source: 'zotero',
    })
    markDependentsStale(id, 'pico')
    const screening = sessionStorage.getItem('screening')
    const sc = screening ? JSON.parse(screening) : {}
    sc.framework_elements = { population: p.P, intervention: p.I, comparison: p.C, outcome: p.O, research_question: p.question }
    sessionStorage.setItem('screening', JSON.stringify(sc))
    router.push('/pico')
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

  return (
    <main className="min-h-screen bg-gray-950 text-white px-4 py-10">
      <div className="max-w-3xl mx-auto space-y-6">
        <div>
          <h1 className="text-2xl font-bold">Import from Zotero</h1>
          <p className="text-gray-400 text-sm mt-1">
            Induce your PICO from the papers you curated in Zotero. Astra-Pub reads your local library
            (no login) and grounds every PICO element in your papers — you review and edit.
          </p>
          {dir && <p className="text-gray-600 text-xs mt-1">Library: {dir}</p>}
        </div>

        {error && <div className="bg-red-950 border border-red-800 rounded-xl px-4 py-3 text-red-400 text-sm">{error}</div>}

        {!result && (
          <div className="bg-gray-900 border border-gray-800 rounded-2xl p-5 space-y-3">
            <p className="text-sm text-gray-300 font-medium">Choose the collection for this review</p>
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
            <div className="bg-green-950 border border-green-800 rounded-2xl p-5 space-y-3">
              <p className="text-green-400 font-medium text-sm">
                ✓ PICO induced from {result.provenance?.length || 0} papers
                ({result.papers_with_text} with abstract/full text). Review and edit below.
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
