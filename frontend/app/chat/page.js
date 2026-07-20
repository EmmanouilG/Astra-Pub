'use client'
import { useState, useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { saveStepData, markStepComplete, getResearch } from '../lib/researchStore'
import { API_BASE } from '../lib/apiBase'

// ── Read-only view — shown once methodology work has started ──
function DialogueView({ dialogue, onContinue }) {
  const sum = dialogue.summary || {}
  return (
    <main className="min-h-screen bg-gray-950 text-white px-4 py-10">
      <div className="max-w-2xl mx-auto space-y-6">
        <div>
          <p className="text-blue-400 text-xs font-medium uppercase tracking-widest mb-1">Step 1 — Dialogue</p>
          <h1 className="text-2xl font-bold mb-1">Research idea &amp; keywords</h1>
          <p className="text-gray-400 text-sm">
            👁 Viewing your finalized dialogue — methodology work has already started, so this is a read-only record.
          </p>
        </div>
        <div className="bg-green-900 border border-green-700 rounded-2xl px-5 py-4 text-sm space-y-3">
          <div>
            <p className="text-green-500 text-xs mb-0.5">Title</p>
            <p className="text-white text-sm font-medium">{sum.title}</p>
          </div>
          {(dialogue.keywords || sum.keywords || []).length > 0 && (
            <div>
              <p className="text-green-500 text-xs mb-1">Keywords</p>
              <div className="flex flex-wrap gap-1.5">
                {(dialogue.keywords || sum.keywords || []).map((kw, i) => (
                  <span key={i} className="bg-green-800 text-green-200 text-xs px-2 py-0.5 rounded-lg">{kw}</span>
                ))}
              </div>
            </div>
          )}
          {sum.goal && (
            <div>
              <p className="text-green-500 text-xs mb-0.5">Goal</p>
              <p className="text-gray-300 text-xs leading-relaxed">{sum.goal}</p>
            </div>
          )}
        </div>
        <button onClick={onContinue}
          className="w-full bg-blue-600 hover:bg-blue-500 text-white font-medium py-3 rounded-xl text-sm transition">
          → View Audit Results
        </button>
      </div>
    </main>
  )
}

// ── Keyword chips — defined OUTSIDE Chat to prevent focus loss on re-render ──
const KeywordChips = ({
  keywords, onRemove, showInput, setShowInput,
  newKw, setNewKw, onAdd, onKeyDown, inputRef
}) => (
  <div className="flex flex-wrap gap-1.5 items-center">
    {keywords.map((kw, i) => (
      <span key={i} className="group flex items-center gap-1 bg-green-800 text-green-200 text-xs px-2 py-0.5 rounded-lg">
        {kw}
        <button
          onClick={() => onRemove(i)}
          className="text-green-500 hover:text-red-400 transition ml-0.5 leading-none"
        >×</button>
      </span>
    ))}
    {showInput ? (
      <span className="flex items-center gap-1">
        <input
          ref={inputRef}
          value={newKw}
          onChange={e => setNewKw(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder="new keyword"
          className="bg-green-950 border border-green-600 text-green-200 text-xs px-2 py-0.5 rounded-lg w-28 focus:outline-none focus:border-green-400"
        />
        <button onMouseDown={e => e.preventDefault()} onClick={onAdd} className="text-green-400 hover:text-white text-xs transition">✓</button>
        <button onMouseDown={e => e.preventDefault()} onClick={() => { setShowInput(false); setNewKw('') }} className="text-green-700 hover:text-red-400 text-xs transition">✕</button>
      </span>
    ) : (
      <button
        onClick={() => setShowInput(true)}
        className="flex items-center justify-center w-5 h-5 rounded-full border border-green-600 text-green-500 hover:border-green-400 hover:text-green-300 text-xs transition"
      >+</button>
    )}
  </div>
)

// ── Verified box — defined OUTSIDE Chat ──
const VerifiedBox = ({
  sum, keywords, onRemove, showInput, setShowInput,
  newKw, setNewKw, onAdd, onKeyDown, inputRef, onProceed, onBackToChat
}) => (
  <div className="bg-green-900 border border-green-700 rounded-2xl px-5 py-4 text-sm space-y-3">
    <p className="text-green-400 font-medium">✓ Research idea verified</p>
    <div className="space-y-2 pt-1 border-t border-green-800">
      <div>
        <p className="text-green-500 text-xs mb-0.5">Title</p>
        <p className="text-white text-sm font-medium">{sum.title}</p>
      </div>
      {keywords.length > 0 && (
        <div>
          <p className="text-green-500 text-xs mb-1">
            Keywords <span className="text-green-700">(edit below)</span>
          </p>
          <KeywordChips
            keywords={keywords} onRemove={onRemove}
            showInput={showInput} setShowInput={setShowInput}
            newKw={newKw} setNewKw={setNewKw}
            onAdd={onAdd} onKeyDown={onKeyDown} inputRef={inputRef}
          />
        </div>
      )}
      {sum.goal && (
        <div>
          <p className="text-green-500 text-xs mb-0.5">Goal</p>
          <p className="text-gray-300 text-xs leading-relaxed">{sum.goal}</p>
        </div>
      )}
    </div>
    <p className="text-gray-400 text-xs">Keywords saved automatically.</p>
    <div className="flex gap-3 mt-2">
      <button
        onClick={onBackToChat}
        className="flex-1 bg-green-800 hover:bg-green-700 border border-green-600 text-green-200 text-sm font-medium py-2 rounded-xl transition"
      >
        ↑ Back to Chat
      </button>
      <button
        onClick={onProceed}
        className="flex-1 bg-green-600 hover:bg-green-500 text-white text-sm font-medium py-2 rounded-xl transition"
      >
        Continue to Innovation Audit →
      </button>
    </div>
  </div>
)

export default function Chat() {
  const [messages, setMessages]                 = useState([])
  const [dialogueMessages, setDialogueMessages] = useState([])
  const [input, setInput]                       = useState('')
  const [loading, setLoading]                   = useState(false)
  const [ready, setReady]                       = useState(false)
  const [summary, setSummary]                   = useState(null)
  const [editableKeywords, setEditableKeywords] = useState([])
  const [newKeyword, setNewKeyword]             = useState('')
  const [showKeywordInput, setShowKeywordInput] = useState(false)
  const [viewData, setViewData]                 = useState(null)

  const [failureContext, setFailureContext]     = useState(null)
  const [activeTab, setActiveTab]               = useState('refine')

  const [refineMessages, setRefineMessages]     = useState([])
  const [refineDialogue, setRefineDialogue]     = useState([])
  const [refineInput, setRefineInput]           = useState('')
  const [refineLoading, setRefineLoading]       = useState(false)
  const [refineReady, setRefineReady]           = useState(false)
  const [refineSummary, setRefineSummary]       = useState(null)
  const [refineKeywords, setRefineKeywords]     = useState([])
  const [refineNewKeyword, setRefineNewKeyword] = useState('')
  const [refineShowInput, setRefineShowInput]   = useState(false)

  const router          = useRef(useRouter()).current
  const bottomRef       = useRef(null)
  const refineBottomRef = useRef(null)
  const keywordInputRef = useRef(null)
  const refineInputRef  = useRef(null)
  const topRef          = useRef(null)

  useEffect(() => {
    const id = sessionStorage.getItem('active_research_id')
    const r  = id ? getResearch(id) : null
    const started = (r?.completedSteps?.length || 0) > 0
    // Once methodology work has started, this is a record, not a live
    // flow — show the finalized dialogue from durable storage instead of
    // requiring session-only sessionStorage.dialogue (which won't survive
    // a fresh browser session) or re-entering the chat interface.
    if (started && r?.data?.dialogue) {
      setViewData(r.data.dialogue)
      return
    }

    const failureStored = sessionStorage.getItem('audit_failure')
    if (failureStored) {
      const ctx = JSON.parse(failureStored)
      setFailureContext(ctx)
      sessionStorage.removeItem('audit_failure')
      startRefineDialogue(ctx)

      const originalDialogue = ctx.original_dialogue || []
      setDialogueMessages(originalDialogue)
      if (originalDialogue.length > 0) {
        const msgs = originalDialogue
          .filter(m => m.role === 'assistant')
          .map(m => ({ role: 'assistant', text: m.content }))
        setMessages(msgs)
      }
      return
    }

    const stored = sessionStorage.getItem('dialogue')
    if (!stored) { router.push('/'); return }

    const data = JSON.parse(stored)
    setDialogueMessages(data.messages)
    setSummary(data.summary)
    setReady(data.ready)

    if (data.last_message) {
      setMessages([{ role: 'assistant', text: data.last_message }])
    }

    if (data.ready && data.summary?.keywords) {
      setEditableKeywords(data.summary.keywords)
      const alreadySaved = sessionStorage.getItem('original_keywords')
      if (!alreadySaved) {
        sessionStorage.setItem('original_keywords', JSON.stringify(data.summary.keywords))
      }
    }
  }, [])

  const startRefineDialogue = (ctx) => {
    const originalKw = ctx.original_keywords || []
    const userKw     = ctx.user_keywords || []
    const addedKw    = userKw.filter(k => !originalKw.includes(k))
    const removedKw  = originalKw.filter(k => !userKw.includes(k))

    const lines = [
      'I need your help refining your research keywords.',
      '',
      `Your research: ${ctx.summary?.title}`,
      '',
      `Original keywords extracted: ${originalKw.length > 0 ? originalKw.join(', ') : 'none'}`,
    ]
    if (addedKw.length > 0)   lines.push(`Keywords you added: ${addedKw.join(', ')}`)
    if (removedKw.length > 0) lines.push(`Keywords you removed: ${removedKw.join(', ')}`)
    lines.push('')
    lines.push(`What happened: The search returned ${ctx.papers_found} papers with these keywords. This may mean the keyword combination is too specific or changes the core meaning of your research.`)
    lines.push('')
    lines.push(`Let's work together to find the right keywords. Can you tell me more specifically what aspect of your research you want to focus on?`)

    const failureMessage = lines.join('\n')
    setRefineMessages([{ role: 'assistant', text: failureMessage }])
    setRefineDialogue([
      { role: 'user',      content: `My search failed. Original keywords: ${ctx.user_keywords?.join(', ')}. Papers found: ${ctx.papers_found}. Help me refine.` },
      { role: 'assistant', content: failureMessage }
    ])
  }

  // ── Sync keywords ─────────────────────────────────────────────
  useEffect(() => {
    if (!ready) return
    const stored = sessionStorage.getItem('dialogue')
    if (stored) {
      const data = JSON.parse(stored)
      if (data.summary) {
        data.summary.keywords = editableKeywords
        sessionStorage.setItem('dialogue', JSON.stringify(data))
      }
    }
    setSummary(prev => prev ? { ...prev, keywords: editableKeywords } : prev)
  }, [editableKeywords, ready])

  useEffect(() => {
    if (!refineReady || !refineSummary) return
    setRefineSummary(prev => prev ? { ...prev, keywords: refineKeywords } : prev)
  }, [refineKeywords, refineReady])

  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: 'smooth' }) }, [messages])
  useEffect(() => { refineBottomRef.current?.scrollIntoView({ behavior: 'smooth' }) }, [refineMessages])
  useEffect(() => { if (showKeywordInput) keywordInputRef.current?.focus() }, [showKeywordInput])

  // ── Back to Chat ──────────────────────────────────────────────
  const handleBackToChat = () => {
    setReady(false)
    setTimeout(() => topRef.current?.scrollIntoView({ behavior: 'smooth' }), 50)
  }
  const handleRefineBackToChat = () => {
    setRefineReady(false)
    setTimeout(() => topRef.current?.scrollIntoView({ behavior: 'smooth' }), 50)
  }

  // ── Keyword helpers ───────────────────────────────────────────
  const removeKeyword       = (i) => setEditableKeywords(prev => prev.filter((_, idx) => idx !== i))
  const removeRefineKeyword = (i) => setRefineKeywords(prev => prev.filter((_, idx) => idx !== i))

  // Prepend (not append): every downstream database search only uses a prefix of this
  // list (top 3-5 keywords depending on database). Appending would silently place a
  // manually-added keyword past every cutoff, so it would never actually be searched.
  const addKeyword = () => {
    const trimmed = newKeyword.trim()
    if (!trimmed) { setShowKeywordInput(false); return }
    if (!editableKeywords.includes(trimmed)) setEditableKeywords(prev => [trimmed, ...prev])
    setNewKeyword('')
    setShowKeywordInput(false)
  }
  const addRefineKeyword = () => {
    const trimmed = refineNewKeyword.trim()
    if (!trimmed) { setRefineShowInput(false); return }
    if (!refineKeywords.includes(trimmed)) setRefineKeywords(prev => [trimmed, ...prev])
    setRefineNewKeyword('')
    setRefineShowInput(false)
  }
  const handleKeywordKeyDown = (e) => {
    if (e.key === 'Enter')  { e.preventDefault(); addKeyword() }
    if (e.key === 'Escape') { setShowKeywordInput(false); setNewKeyword('') }
  }
  const handleRefineKeywordKeyDown = (e) => {
    if (e.key === 'Enter')  { e.preventDefault(); addRefineKeyword() }
    if (e.key === 'Escape') { setRefineShowInput(false); setRefineNewKeyword('') }
  }

  // ── Send messages ─────────────────────────────────────────────
  const sendMessage = async () => {
    if (!input.trim() || loading) return
    const userText = input.trim()
    setInput('')
    setMessages(prev => [...prev, { role: 'user', text: userText }])
    setLoading(true)
    try {
      const res = await fetch(`${API_BASE}/dialogue/continue`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: dialogueMessages, user_reply: userText })
      })
      const data = await res.json()
      setDialogueMessages(data.messages)
      if (data.last_message) setMessages(prev => [...prev, { role: 'assistant', text: data.last_message }])
      if (data.ready) {
        setReady(true)
        setSummary(data.summary)
        setEditableKeywords(data.summary?.keywords || [])
        sessionStorage.setItem('original_keywords', JSON.stringify(data.summary?.keywords || []))
      }
    } catch {
      setMessages(prev => [...prev, { role: 'assistant', text: 'Connection error. Please try again.' }])
    }
    setLoading(false)
  }

  const sendRefineMessage = async () => {
    if (!refineInput.trim() || refineLoading) return
    const userText = refineInput.trim()
    setRefineInput('')
    setRefineMessages(prev => [...prev, { role: 'user', text: userText }])
    setRefineLoading(true)
    try {
      const res = await fetch(`${API_BASE}/dialogue/continue`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: refineDialogue, user_reply: userText })
      })
      const data = await res.json()
      setRefineDialogue(data.messages)
      if (data.last_message) setRefineMessages(prev => [...prev, { role: 'assistant', text: data.last_message }])
      if (data.ready) {
        setRefineReady(true)
        setRefineSummary(data.summary)
        setRefineKeywords(data.summary?.keywords || [])
        sessionStorage.setItem('original_keywords', JSON.stringify(data.summary?.keywords || []))
      }
    } catch {
      setRefineMessages(prev => [...prev, { role: 'assistant', text: 'Connection error. Please try again.' }])
    }
    setRefineLoading(false)
  }

  const handleKeyDown       = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage() } }
  const handleRefineKeyDown = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendRefineMessage() } }

  // ── Save to localStorage + proceed ───────────────────────────
  const persistDialogue = (finalSummary, dialogueMsgs) => {
    const id = sessionStorage.getItem('active_research_id')
    if (id) {
      const dialogueData = {
        messages: dialogueMsgs,
        summary:  finalSummary,
        keywords: finalSummary.keywords,
        ready:    true,
      }
      saveStepData(id, 'dialogue', dialogueData)
      
    }
  }

  const proceedToAudit = () => {
    const finalSummary = { ...summary, keywords: editableKeywords }
    sessionStorage.setItem('summary', JSON.stringify(finalSummary))

    // ── Persist to localStorage ──
    persistDialogue(finalSummary, dialogueMessages)

    router.push('/audit')
  }

  const proceedRefineToAudit = () => {
    const finalSummary = { ...refineSummary, keywords: refineKeywords }
    sessionStorage.setItem('summary', JSON.stringify(finalSummary))
    sessionStorage.setItem('final_summary', JSON.stringify(finalSummary))

    // ── Persist to localStorage ──
    persistDialogue(finalSummary, refineDialogue)

    router.push('/audit')
  }

  // ── Render ────────────────────────────────────────────────────
  if (viewData) return <DialogueView dialogue={viewData} onContinue={() => router.push('/audit')} />

  return (
    <main className="min-h-screen bg-gray-950 text-white flex flex-col">

      <div ref={topRef} />

      <div className="border-b border-gray-800 px-6 py-4 flex items-center justify-between">
        <div>
          <h1 className="text-lg font-semibold">Astra-Pub</h1>
          <p className="text-xs text-gray-500">
            {failureContext ? 'Keyword Refinement' : 'Step 1 — Dialogue & Keywords'}
          </p>
        </div>
      </div>

      {failureContext ? (
        <div className="flex flex-col flex-1 overflow-hidden">
          <div className="flex border-b border-gray-800 px-4 pt-3 gap-2">
            <button
              onClick={() => setActiveTab('refine')}
              className={`px-4 py-2 rounded-t-xl text-sm font-medium transition ${
                activeTab === 'refine' ? 'bg-gray-900 border border-b-0 border-gray-700 text-white' : 'text-gray-500 hover:text-white'
              }`}
            >🔄 Refine Keywords</button>
            <button
              onClick={() => setActiveTab('original')}
              className={`px-4 py-2 rounded-t-xl text-sm font-medium transition ${
                activeTab === 'original' ? 'bg-gray-900 border border-b-0 border-gray-700 text-white' : 'text-gray-500 hover:text-white'
              }`}
            >💬 Original Conversation</button>
          </div>

          {activeTab === 'refine' && (
            <div className="flex flex-col flex-1 overflow-hidden">
              <div className="flex-1 overflow-y-auto px-4 py-6 space-y-4 max-w-2xl w-full mx-auto">
                <div className="bg-red-950 border border-red-800 rounded-2xl px-5 py-4">
                  <p className="text-red-400 font-medium text-sm mb-2">⚠ Search returned {failureContext.papers_found} papers</p>
                  {failureContext.original_keywords?.length > 0 && (
                    <p className="text-gray-400 text-xs mb-1">Original keywords: <span className="text-gray-300">{failureContext.original_keywords.join(', ')}</span></p>
                  )}
                  {failureContext.user_keywords?.filter(k => !failureContext.original_keywords?.includes(k)).length > 0 && (
                    <p className="text-gray-400 text-xs mb-1">Keywords you added: <span className="text-yellow-400">{failureContext.user_keywords.filter(k => !failureContext.original_keywords?.includes(k)).join(', ')}</span></p>
                  )}
                  {failureContext.original_keywords?.filter(k => !failureContext.user_keywords?.includes(k)).length > 0 && (
                    <p className="text-gray-400 text-xs">Keywords you removed: <span className="text-red-400">{failureContext.original_keywords.filter(k => !failureContext.user_keywords?.includes(k)).join(', ')}</span></p>
                  )}
                </div>
                {refineMessages.map((msg, i) => (
                  <div key={i} className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                    <div className={`max-w-xl px-4 py-3 rounded-2xl text-sm leading-relaxed whitespace-pre-line ${msg.role === 'user' ? 'bg-blue-600 text-white' : 'bg-gray-800 text-gray-100'}`}>{msg.text}</div>
                  </div>
                ))}
                {refineLoading && (
                  <div className="flex justify-start">
                    <div className="bg-gray-800 px-4 py-3 rounded-2xl text-sm text-gray-400">Astra-Pub is thinking...</div>
                  </div>
                )}
                {refineReady && refineSummary && (
                  <VerifiedBox
                    sum={refineSummary} keywords={refineKeywords}
                    onRemove={removeRefineKeyword}
                    showInput={refineShowInput} setShowInput={setRefineShowInput}
                    newKw={refineNewKeyword} setNewKw={setRefineNewKeyword}
                    onAdd={addRefineKeyword} onKeyDown={handleRefineKeywordKeyDown}
                    inputRef={refineInputRef} onProceed={proceedRefineToAudit}
                    onBackToChat={handleRefineBackToChat}
                  />
                )}
                <div ref={refineBottomRef} />
              </div>
              {!refineReady && (
                <div className="border-t border-gray-800 px-4 py-4">
                  <div className="max-w-2xl mx-auto flex gap-3">
                    <textarea value={refineInput} onChange={e => setRefineInput(e.target.value)} onKeyDown={handleRefineKeyDown} rows={2} placeholder="Type your reply..." className="flex-1 bg-gray-800 border border-gray-700 rounded-xl px-4 py-3 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-blue-500 resize-none" />
                    <button onClick={sendRefineMessage} disabled={refineLoading} className="bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white px-5 rounded-xl text-sm font-medium transition">Send</button>
                  </div>
                </div>
              )}
            </div>
          )}

          {activeTab === 'original' && (
            <div className="flex flex-col flex-1 overflow-hidden">
              <div className="flex-1 overflow-y-auto px-4 py-6 space-y-4 max-w-2xl w-full mx-auto">
                {messages.map((msg, i) => (
                  <div key={i} className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                    <div className={`max-w-xl px-4 py-3 rounded-2xl text-sm leading-relaxed ${msg.role === 'user' ? 'bg-blue-600 text-white' : 'bg-gray-800 text-gray-100'}`}>{msg.text}</div>
                  </div>
                ))}
                {loading && <div className="flex justify-start"><div className="bg-gray-800 px-4 py-3 rounded-2xl text-sm text-gray-400">Astra-Pub is thinking...</div></div>}
                {ready && summary && (
                  <VerifiedBox
                    sum={summary} keywords={editableKeywords}
                    onRemove={removeKeyword}
                    showInput={showKeywordInput} setShowInput={setShowKeywordInput}
                    newKw={newKeyword} setNewKw={setNewKeyword}
                    onAdd={addKeyword} onKeyDown={handleKeywordKeyDown}
                    inputRef={keywordInputRef} onProceed={proceedToAudit}
                    onBackToChat={handleBackToChat}
                  />
                )}
                <div ref={bottomRef} />
              </div>
              {!ready && (
                <div className="border-t border-gray-800 px-4 py-4">
                  <div className="max-w-2xl mx-auto flex gap-3">
                    <textarea value={input} onChange={e => setInput(e.target.value)} onKeyDown={handleKeyDown} rows={2} placeholder="Type your reply..." className="flex-1 bg-gray-800 border border-gray-700 rounded-xl px-4 py-3 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-blue-500 resize-none" />
                    <button onClick={sendMessage} disabled={loading} className="bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white px-5 rounded-xl text-sm font-medium transition">Send</button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

      ) : (
        <>
          <div className="flex-1 overflow-y-auto px-4 py-6 space-y-4 max-w-2xl w-full mx-auto">
            {messages.map((msg, i) => (
              <div key={i} className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                <div className={`max-w-xl px-4 py-3 rounded-2xl text-sm leading-relaxed ${msg.role === 'user' ? 'bg-blue-600 text-white' : 'bg-gray-800 text-gray-100'}`}>{msg.text}</div>
              </div>
            ))}
            {loading && <div className="flex justify-start"><div className="bg-gray-800 px-4 py-3 rounded-2xl text-sm text-gray-400">Astra-Pub is thinking...</div></div>}
            {ready && summary && (
              <VerifiedBox
                sum={summary} keywords={editableKeywords}
                onRemove={removeKeyword}
                showInput={showKeywordInput} setShowInput={setShowKeywordInput}
                newKw={newKeyword} setNewKw={setNewKeyword}
                onAdd={addKeyword} onKeyDown={handleKeywordKeyDown}
                inputRef={keywordInputRef} onProceed={proceedToAudit}
                onBackToChat={handleBackToChat}
              />
            )}
            <div ref={bottomRef} />
          </div>
          {!ready && (
            <div className="border-t border-gray-800 px-4 py-4">
              <div className="max-w-2xl mx-auto flex gap-3">
                <textarea value={input} onChange={e => setInput(e.target.value)} onKeyDown={handleKeyDown} rows={2} placeholder="Type your reply..." className="flex-1 bg-gray-800 border border-gray-700 rounded-xl px-4 py-3 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-blue-500 resize-none" />
                <button onClick={sendMessage} disabled={loading} className="bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white px-5 rounded-xl text-sm font-medium transition">Send</button>
              </div>
            </div>
          )}
        </>
      )}
    </main>
  )
}