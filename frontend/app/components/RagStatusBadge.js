'use client'
import { useEffect, useRef, useState } from 'react'
import { getResearch } from '../lib/researchStore'
import { API_BASE } from '../lib/apiBase'

// Small always-visible indicator of the Zotero full-text RAG index: "preparing"
// while it builds (fired when the user connects Zotero), then "ready" with the
// passage count (auto-hides after a few seconds). Shows ONLY for a research whose
// Zotero source is the web API with a collection connected — otherwise nothing,
// so it never appears where RAG doesn't apply. Honest: if not ready, steps fall
// back to abstracts; the badge says "preparing", never claims readiness it lacks.
export default function RagStatusBadge() {
  const [info, setInfo]     = useState(null)   // {ready, papers, total, chunks} | null
  const [hidden, setHidden] = useState(false)
  const timer     = useRef(null)
  const hideTimer = useRef(null)
  const polls     = useRef(0)

  useEffect(() => {
    let stopped = false
    const stop = () => { if (timer.current) { clearInterval(timer.current); timer.current = null } }

    const check = async () => {
      try {
        const id = typeof window !== 'undefined' ? sessionStorage.getItem('active_research_id') : null
        if (!id) { setInfo(null); return }
        const z = getResearch(id)?.data?.zotero
        if (!z || z.source !== 'web' || z.collectionId == null || z.collectionId === '') {
          setInfo(null); return
        }
        const pid = z.ragIndex?.project_id || ''
        const res = await fetch(`${API_BASE}/rag/status`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(pid ? { project_id: pid }
                                   : { api_key: z.apiKey, collection_key: z.collectionId }),
        })
        if (!res.ok || stopped) return
        const d = await res.json()
        setInfo({ ready: !!d.ready, papers: d.papers_with_text, total: d.papers_total, chunks: d.chunks })
        if (d.ready) {
          setHidden(false)
          if (hideTimer.current) clearTimeout(hideTimer.current)
          hideTimer.current = setTimeout(() => setHidden(true), 8000)  // auto-dismiss when done
          stop()
        } else if (++polls.current >= 36) {
          // ~3 min without readiness: stop polling and hide rather than show an
          // indefinite "preparing" (nothing may be building). Steps still fall back.
          setHidden(true); stop()
        }
      } catch { /* API unreachable — leave the last state, don't crash */ }
    }

    check()
    timer.current = setInterval(check, 5000)
    return () => { stopped = true; stop(); if (hideTimer.current) clearTimeout(hideTimer.current) }
  }, [])

  if (!info || hidden) return null
  return (
    <div className={`fixed bottom-4 right-4 z-50 rounded-full px-4 py-2 text-xs font-medium shadow-lg border ${
      info.ready ? 'bg-green-950/90 border-green-700 text-green-300'
                 : 'bg-blue-950/90 border-blue-700 text-blue-200'}`}>
      {info.ready
        ? `✓ Full-text index ready${info.chunks != null ? ` — ${info.chunks} passages` : ''}`
        : '⏳ Preparing full-text index…'}
    </div>
  )
}
