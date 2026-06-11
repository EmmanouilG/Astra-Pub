'use client'
import { useState, useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { getResearch, saveStepData, saveStepReview, markStepComplete } from '../lib/researchStore'
import { getStepsForType } from '../lib/stepRegistry'

function EditableField({ label, value, onChange, hint, rows = 3 }) {
  return (
    <div className="space-y-1">
      <p className="text-xs text-gray-500 font-medium">{label}</p>
      <textarea
        value={value || ''}
        onChange={e => onChange(e.target.value)}
        rows={rows}
        className="w-full bg-gray-800 border border-gray-700 rounded-xl px-3 py-2 text-sm text-white placeholder-gray-600 focus:outline-none focus:border-blue-500 resize-none"
      />
      {hint && <p className="text-gray-600 text-xs">{hint}</p>}
    </div>
  )
}

const PICO_LABELS = ['P', 'I', 'C', 'O', 'QUESTION', 'VALUE']

export default function PicoPage() {
  const [pico, setPico] = useState({ P: '', I: '', C: '', O: '', question: '', valueStatement: '' })
  const [picoLoading, setPicoLoading]     = useState(false)
  const [picoError, setPicoError]         = useState(null)
  const [picoReview, setPicoReview]       = useState(null)
  const [picoVerifying, setPicoVerifying] = useState(false)
  const [picoComplete, setPicoComplete]   = useState(false)
  const [totalSteps, setTotalSteps]       = useState(13)

  const router = useRouter()
  const hasRun = useRef(false)

  useEffect(() => {
    if (hasRun.current) return
    hasRun.current = true
    const id = sessionStorage.getItem('active_research_id')
    if (!id) { router.push('/'); return }
    const r = getResearch(id)
    if (!r) { router.push('/'); return }
    const steps = getStepsForType(r.researchTypeKey)
    if (steps.length) setTotalSteps(steps.length)
    if (r.data?.pico) {
      const d = r.data.pico
      setPico({ P: d.P || '', I: d.I || '', C: d.C || '', O: d.O || '', question: d.question || '', valueStatement: d.valueStatement || '' })
      if (d.complete) setPicoComplete(true)
      if (r.reviews?.[1]) setPicoReview(r.reviews[1])
      return
    }
    draftPICO()
  }, [])

  const draftPICO = async () => {
    setPicoLoading(true)
    setPicoError(null)
    try {
      const summary = sessionStorage.getItem('final_summary')
      const audit   = sessionStorage.getItem('audit')
      const s       = summary ? JSON.parse(summary) : {}
      const a       = audit   ? JSON.parse(audit)   : {}
      const prompt = `You are a systematic review methodology expert.
Based on the following research information, draft a PICO framework for a systematic review.

Research Title: ${s.title || 'Unknown'}
Research Goal: ${s.goal || 'Unknown'}
Keywords: ${s.keywords?.join(', ') || 'Unknown'}
Innovation Score: ${a.innovation_score || 'Unknown'}%
Existing Research Summary: ${a.existing_research?.slice(0, 300) || 'Unknown'}

Generate a PICO framework and respond in this EXACT format (use these exact labels, each on its own line):
P: [Population — who are the participants, with specific characteristics]
I: [Intervention or Exposure — what is being studied]
C: [Comparison — what is it compared to]
O: [Outcome — what is being measured, specific and clinical, primary and secondary]
QUESTION: [One clear research question derived from PICO]
VALUE: [2-3 sentences on what real-world value this research adds, what gap it fills, and who benefits]

Be specific and operationalizable. Each element should be clear enough that a researcher could apply it to decide whether to include or exclude a study.`
      const res  = await fetch('http://localhost:8000/review/step', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt }) })
      const data = await res.json()
      parsePICOResponse(data.feedback)
    } catch {
      setPicoError('Could not auto-draft PICO. Please fill in the fields manually.')
    }
    setPicoLoading(false)
  }

  const parsePICOResponse = (text) => {
    if (!text) return
    const get = (label) => {
      const others = PICO_LABELS.filter(l => l !== label).join('|')
      const regex = new RegExp(`${label}:\\s*([\\s\\S]*?)(?=\\n\\s*(?:${others}):|$)`, 'i')
      const m = text.match(regex)
      return m ? m[1].trim() : ''
    }
    setPico({ P: get('P'), I: get('I'), C: get('C'), O: get('O'), question: get('QUESTION'), valueStatement: get('VALUE') })
  }

  const persistPico = (extra = {}) => {
    const id = sessionStorage.getItem('active_research_id')
    if (!id) return
    saveStepData(id, 'pico', { ...pico, ...extra })
    const screening = sessionStorage.getItem('screening')
    const sc = screening ? JSON.parse(screening) : {}
    sc.framework_elements = { population: pico.P, intervention: pico.I, comparison: pico.C, outcome: pico.O, research_question: pico.question }
    sessionStorage.setItem('screening', JSON.stringify(sc))
  }

  const verifyPICO = async () => {
    setPicoVerifying(true)
    try {
      const summary = sessionStorage.getItem('final_summary')
      const s       = summary ? JSON.parse(summary) : {}
      const prompt = `You are a strict systematic review methodology expert following PRISMA 2020.
Verify this PICO framework for a systematic review.

Research Title: ${s.title || 'Unknown'}

PICO:
P (Population): ${pico.P}
I (Intervention/Exposure): ${pico.I}
C (Comparison): ${pico.C}
O (Outcome): ${pico.O}
Research Question: ${pico.question}
Research Value Statement: ${pico.valueStatement}

Verify each element against PRISMA 2020 criteria:
1. P — Is the population specific and operationalizable?
2. I — Is the intervention/exposure clearly defined and measurable?
3. C — Is the comparison clearly defined?
4. O — Is the outcome specific, clinical, and measurable? Are primary and secondary outcomes distinguished?
5. Research Question — Does it clearly derive from PICO? Is it answerable by a systematic review?
6. Value Statement — Does it clearly articulate the real-world contribution and gap filled?

For each issue found, state exactly what needs to be changed and why.

End with exactly one of:
VERDICT: APPROVED
VERDICT: NEEDS WORK`
      const res  = await fetch('http://localhost:8000/review/step', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt }) })
      const data = await res.json()
      const result = { stepNumber: 1, stepLabel: 'Define PICO', verdict: data.verdict, feedback: data.feedback, timestamp: Date.now() }
      setPicoReview(result)
      const id = sessionStorage.getItem('active_research_id')
      if (id) { saveStepReview(id, 1, result); persistPico() }
    } catch {
      setPicoReview({ verdict: 'ERROR', feedback: 'Could not connect to API.', timestamp: Date.now() })
    }
    setPicoVerifying(false)
  }

  const completeStep = () => {
    setPicoComplete(true)
    persistPico({ complete: true })
    const id = sessionStorage.getItem('active_research_id')
    if (id) markStepComplete(id, 1)
  }

  const goToPlaybook = () => router.push('/playbook')
  const hasContent = pico.P.trim() && pico.I.trim() && pico.O.trim()

  const verdictConfig = {
    APPROVED: {
      border: 'border-green-700', bg: 'bg-green-950/40', badge: 'bg-green-800 text-green-200',
      icon: '✓', title: 'Peer Review Passed',
      message: 'Claude found no methodological issues. Your PICO meets PRISMA 2020 standards. You may complete the step or continue refining.',
    },
    'NEEDS WORK': {
      border: 'border-yellow-700', bg: 'bg-yellow-950/40', badge: 'bg-yellow-800 text-yellow-200',
      icon: '⚠', title: 'Issues Identified — Review Feedback',
      message: 'Claude identified specific issues to address. Read the feedback below, edit the fields above, and re-run peer review — or complete the step if you have considered the points and are satisfied with your PICO.',
    },
    ERROR: {
      border: 'border-red-800', bg: 'bg-red-950/40', badge: 'bg-red-800 text-red-200',
      icon: '✕', title: 'Review Error',
      message: 'Could not connect to the review service. You can still complete the step manually.',
    },
  }

  return (
    <main className="min-h-screen bg-gray-950 text-white px-4 py-10">
      <div className="max-w-2xl mx-auto space-y-6">

        <div>
          <p className="text-blue-400 text-xs font-medium uppercase tracking-widest mb-1">Step 1 of {totalSteps}</p>
          <h1 className="text-2xl font-bold mb-1">Define PICO &amp; research question</h1>
          <p className="text-gray-400 text-sm">
            PICO is the foundation of your systematic review — it defines your research question and
            determines which studies you include or exclude. Claude has drafted a PICO from your title,
            keywords, and audit. Edit any field. You can optionally request Claude&apos;s peer review, and
            complete the step whenever you judge it ready.
          </p>
        </div>

        {picoError && (
          <div className="bg-yellow-950 border border-yellow-700 rounded-xl px-4 py-3 flex items-center justify-between">
            <p className="text-yellow-300 text-xs">{picoError}</p>
            <button onClick={draftPICO} className="text-yellow-400 hover:text-white text-xs ml-4 transition">Retry draft</button>
          </div>
        )}

        <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6">
          {picoLoading ? (
            <div className="flex items-center gap-3 py-4">
              <div className="w-5 h-5 border-2 border-blue-400 border-t-transparent rounded-full animate-spin" />
              <p className="text-blue-400 text-sm">Claude is drafting your PICO...</p>
            </div>
          ) : (
            <div className="space-y-4">
              <EditableField label="P — Population" value={pico.P}
                onChange={v => { setPico(prev => ({ ...prev, P: v })); setPicoReview(null) }}
                hint="Who are the participants? Be specific: age, condition, setting, characteristics." />
              <EditableField label="I — Intervention / Exposure" value={pico.I}
                onChange={v => { setPico(prev => ({ ...prev, I: v })); setPicoReview(null) }}
                hint="What is being studied? Define it clearly enough to apply to any study." />
              <EditableField label="C — Comparison" value={pico.C}
                onChange={v => { setPico(prev => ({ ...prev, C: v })); setPicoReview(null) }}
                hint="Compared to what? If no comparator applies, explain why." />
              <EditableField label="O — Outcome" value={pico.O}
                onChange={v => { setPico(prev => ({ ...prev, O: v })); setPicoReview(null) }}
                hint="What is being measured? List primary and secondary outcomes." />
              <div className="border-t border-gray-700 pt-4">
                <EditableField label="Research Question (derived from PICO)" value={pico.question}
                  onChange={v => { setPico(prev => ({ ...prev, question: v })); setPicoReview(null) }}
                  hint="One clear, answerable question that follows from P, I, C, O." rows={2} />
              </div>
              <div className="border-t border-gray-700 pt-4">
                <EditableField label="Research Value Statement (what this research adds)" value={pico.valueStatement}
                  onChange={v => { setPico(prev => ({ ...prev, valueStatement: v })); setPicoReview(null) }}
                  hint="What gap does this fill? Who benefits? What will be different after this review?" rows={4} />
              </div>

              {picoReview && (() => {
                const cfg = verdictConfig[picoReview.verdict] || verdictConfig['ERROR']
                return (
                  <div className={`rounded-xl border p-4 space-y-3 ${cfg.border} ${cfg.bg}`}>
                    <div className="flex items-center justify-between">
                      <span className={`text-xs font-bold px-3 py-1 rounded-full ${cfg.badge}`}>{cfg.icon} {cfg.title}</span>
                      <span className="text-xs text-gray-500">Step 1 — Claude Peer Review</span>
                    </div>
                    <p className={`text-xs leading-relaxed ${
                      picoReview.verdict === 'APPROVED' ? 'text-green-300' :
                      picoReview.verdict === 'NEEDS WORK' ? 'text-yellow-300' : 'text-red-300'
                    }`}>{cfg.message}</p>
                    {picoReview.feedback && (
                      <div className="bg-gray-900 rounded-xl p-4 max-h-64 overflow-y-auto">
                        <pre className="text-gray-300 text-xs leading-relaxed whitespace-pre-wrap font-sans">{picoReview.feedback}</pre>
                      </div>
                    )}
                  </div>
                )
              })()}

              {!picoComplete && hasContent && (
                <div className="flex gap-3 pt-1">
                  <button onClick={verifyPICO} disabled={picoVerifying}
                    className="flex-1 bg-purple-700 hover:bg-purple-600 disabled:opacity-50 text-white text-sm font-medium py-2.5 rounded-xl transition">
                    {picoVerifying ? 'Reviewing...' : picoReview ? '↺ Re-run Peer Review' : '🔍 Request Peer Review'}
                  </button>
                  <button onClick={completeStep}
                    className="flex-1 bg-green-600 hover:bg-green-500 text-white text-sm font-medium py-2.5 rounded-xl transition">
                    ✓ Verify &amp; Complete Step
                  </button>
                </div>
              )}

              {!picoComplete && !hasContent && (
                <p className="text-yellow-400 text-xs">⚠ Fill in at least Population, Intervention, and Outcome to continue.</p>
              )}

              {picoComplete && (
                <div className="bg-green-950 border border-green-700 rounded-xl px-4 py-3 flex items-center justify-between">
                  <p className="text-green-400 text-sm font-medium">✓ Step 1 Complete — PICO defined and confirmed</p>
                  <button onClick={() => setPicoComplete(false)} className="text-gray-500 hover:text-white text-xs transition">Edit</button>
                </div>
              )}
            </div>
          )}
        </div>

        <button onClick={goToPlaybook}
          className="w-full bg-gray-900 border border-gray-800 hover:border-gray-600 text-gray-400 hover:text-white text-sm font-medium py-3 rounded-2xl transition">
          ← Back to Steps
        </button>

      </div>
    </main>
  )
}