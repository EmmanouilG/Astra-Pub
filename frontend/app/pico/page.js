'use client'
import { useState, useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { getResearch, saveStepData, saveStepReview, markStepComplete } from '../lib/researchStore'

// ── Editable field ────────────────────────────────────────────
function EditableField({ label, value, onChange, hint, rows = 3 }) {
  return (
    <div className="space-y-1">
      <p className="text-xs text-gray-500 font-medium">{label}</p>
      <textarea
        value={value || ''}
        onChange={e => onChange(e.target.value)}
        rows={rows}
        className="w-full bg-gray-800 border border-gray-700 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-blue-500 resize-none"
      />
      {hint && <p className="text-gray-600 text-xs">{hint}</p>}
    </div>
  )
}

const PICO_LABELS = ['P', 'I', 'C', 'O', 'QUESTION', 'VALUE']

export default function PicoPage() {
  const [pico, setPico] = useState({ P: '', I: '', C: '', O: '', question: '', valueStatement: '' })
  const [picoLoading, setPicoLoading]     = useState(false)
  const [picoReview, setPicoReview]       = useState(null)
  const [picoVerifying, setPicoVerifying] = useState(false)
  const [picoComplete, setPicoComplete]   = useState(false)

  const router = useRouter()
  const hasRun = useRef(false)

  useEffect(() => {
    if (hasRun.current) return
    hasRun.current = true

    const id = sessionStorage.getItem('active_research_id')
    if (!id) { router.push('/'); return }

    const r = getResearch(id)
    if (!r) { router.push('/'); return }

    if (r.data?.pico) {
      const d = r.data.pico
      setPico({
        P: d.P || '', I: d.I || '', C: d.C || '', O: d.O || '',
        question: d.question || '', valueStatement: d.valueStatement || '',
      })
      if (d.complete) setPicoComplete(true)
      if (r.reviews?.[1]) setPicoReview(r.reviews[1])
      return
    }

    draftPICO()
  }, [])

  // ── Auto-draft PICO from Claude ───────────────────────────────
  const draftPICO = async () => {
    setPicoLoading(true)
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

      const res  = await fetch('http://localhost:8000/review/step', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ prompt })
      })
      const data = await res.json()
      parsePICOResponse(data.feedback)
    } catch {
      // Silent fail — user can fill manually
    }
    setPicoLoading(false)
  }

  // Robust parser: each field stops at the NEXT known label (explicit alternation),
  // not a brittle character class — fixes O/C/QUESTION/VALUE bleeding into each other.
  const parsePICOResponse = (text) => {
    if (!text) return
    const get = (label) => {
      const others = PICO_LABELS.filter(l => l !== label).join('|')
      const regex = new RegExp(`${label}:\\s*([\\s\\S]*?)(?=\\n\\s*(?:${others}):|$)`, 'i')
      const m = text.match(regex)
      return m ? m[1].trim() : ''
    }
    setPico({
      P:              get('P'),
      I:              get('I'),
      C:              get('C'),
      O:              get('O'),
      question:       get('QUESTION'),
      valueStatement: get('VALUE'),
    })
  }

  // ── Save PICO into the store's proper data.pico slot ──────────
  const persistPico = (extra = {}) => {
    const id = sessionStorage.getItem('active_research_id')
    if (!id) return
    saveStepData(id, 'pico', { ...pico, ...extra })

    const screening = sessionStorage.getItem('screening')
    const sc = screening ? JSON.parse(screening) : {}
    sc.framework_elements = {
      population:        pico.P,
      intervention:      pico.I,
      comparison:        pico.C,
      outcome:           pico.O,
      research_question: pico.question,
    }
    sessionStorage.setItem('screening', JSON.stringify(sc))
  }

  // ── Optional: request Claude peer review (can run any number of times) ──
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
1. P — Is the population specific and operationalizable? Can a researcher apply it to decide inclusion/exclusion?
2. I — Is the intervention/exposure clearly defined and measurable?
3. C — Is the comparison clearly defined? (Note: some reviews may have no comparator — this is acceptable if justified)
4. O — Is the outcome specific, clinical, and measurable? Are primary and secondary outcomes distinguished?
5. Research Question — Does it clearly derive from PICO? Is it answerable by a systematic review?
6. Value Statement — Does it clearly articulate the real-world contribution and gap filled?

For each issue found, state exactly what needs to be changed and why.

End with exactly one of:
VERDICT: APPROVED
VERDICT: NEEDS WORK`

      const res  = await fetch('http://localhost:8000/review/step', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ prompt })
      })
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

  // ── User's own action: complete the step (independent of review) ──
  const completeStep = () => {
    setPicoComplete(true)
    persistPico({ complete: true })
    const id = sessionStorage.getItem('active_research_id')
    if (id) markStepComplete(id, 1)
  }

  const goToPlaybook = () => router.push('/playbook')

  // Minimal content gate: enough PICO to act on (not a Claude gate).
  const hasContent = pico.P.trim() && pico.I.trim() && pico.O.trim()

  return (
    <main className="min-h-screen bg-gray-950 text-white px-4 py-10">
      <div className="max-w-2xl mx-auto space-y-6">

        <div>
          <p className="text-blue-400 text-xs font-medium uppercase tracking-widest mb-1">Step 1 of 14</p>
          <h1 className="text-2xl font-bold mb-1">Define PICO &amp; research question</h1>
          <p className="text-gray-400 text-sm">
            PICO is the foundation of your systematic review — it defines your research question and
            determines which studies you include or exclude. Claude has drafted a PICO from your title,
            keywords, and audit. Edit any field. You can optionally request Claude&apos;s peer review, and
            complete the step whenever you judge it ready.
          </p>
        </div>

        <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6">
          {picoLoading ? (
            <div className="flex items-center gap-3 py-4">
              <div className="w-5 h-5 border-2 border-blue-400 border-t-transparent rounded-full animate-spin" />
              <p className="text-blue-400 text-sm">Claude is drafting your PICO...</p>
            </div>
          ) : (
            <div className="space-y-4">
              <EditableField label="P — Population" value={pico.P}
                onChange={v => { setPico(prev => ({ ...prev, P: v })) }}
                hint="Who are the participants? Be specific: age, condition, setting, characteristics." />
              <EditableField label="I — Intervention / Exposure" value={pico.I}
                onChange={v => { setPico(prev => ({ ...prev, I: v })) }}
                hint="What is being studied? Define it clearly enough to apply to any study." />
              <EditableField label="C — Comparison" value={pico.C}
                onChange={v => { setPico(prev => ({ ...prev, C: v })) }}
                hint="Compared to what? If no comparator applies, explain why." />
              <EditableField label="O — Outcome" value={pico.O}
                onChange={v => { setPico(prev => ({ ...prev, O: v })) }}
                hint="What is being measured? List primary and secondary outcomes." />

              <div className="border-t border-gray-700 pt-4">
                <EditableField label="Research Question (derived from PICO)" value={pico.question}
                  onChange={v => { setPico(prev => ({ ...prev, question: v })) }}
                  hint="One clear, answerable question that follows from P, I, C, O." rows={2} />
              </div>
              <div className="border-t border-gray-700 pt-4">
                <EditableField label="Research Value Statement (what this research adds)" value={pico.valueStatement}
                  onChange={v => { setPico(prev => ({ ...prev, valueStatement: v })) }}
                  hint="What gap does this fill? Who benefits? What will be different after this review?" rows={4} />
              </div>

              {/* Optional peer review result */}
              {picoReview && (
                <div className={`rounded-xl border p-4 space-y-2 ${
                  picoReview.verdict === 'APPROVED'   ? 'bg-green-950/40 border-green-700' :
                  picoReview.verdict === 'NEEDS WORK' ? 'bg-yellow-950/40 border-yellow-700' :
                  'bg-red-950/40 border-red-800'
                }`}>
                  <div className="flex items-center justify-between">
                    <p className="text-sm font-medium text-white">Claude Peer Review — Step 1</p>
                    <span className={`text-xs font-bold px-3 py-1 rounded-full ${
                      picoReview.verdict === 'APPROVED'   ? 'bg-green-800 text-green-200' :
                      picoReview.verdict === 'NEEDS WORK' ? 'bg-yellow-800 text-yellow-200' :
                      'bg-red-800 text-red-200'
                    }`}>{picoReview.verdict}</span>
                  </div>
                  <div className="bg-gray-900 rounded-xl p-3 max-h-48 overflow-y-auto">
                    <pre className="text-gray-300 text-xs leading-relaxed whitespace-pre-wrap font-sans">
                      {picoReview.feedback}
                    </pre>
                  </div>
                </div>
              )}

              {/* Two independent actions (Option C) */}
              {!picoComplete && hasContent && (
                <div className="flex gap-3">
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
                <div className="space-y-3">
                  <div className="bg-green-950 border border-green-700 rounded-xl px-4 py-3 flex items-center justify-between">
                    <p className="text-green-400 text-sm font-medium">✓ Step 1 Complete — PICO defined and confirmed</p>
                    <button onClick={() => setPicoComplete(false)}
                      className="text-gray-500 hover:text-white text-xs transition">Edit</button>
                  </div>
                  <button onClick={goToPlaybook}
                    className="w-full bg-blue-600 hover:bg-blue-500 text-white font-medium py-3 rounded-xl text-sm transition">
                    Back to Steps →
                  </button>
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