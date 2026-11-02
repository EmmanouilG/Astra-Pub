'use client'
import { useState, useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { getResearch, saveStepData, saveStepReview, markStepComplete, markDependentsStale, clearStale } from '../lib/researchStore'
import { getStepsForType } from '../lib/stepRegistry'
import { STEP_LABELS } from '../lib/stepDependencies'
import { API_BASE } from '../lib/apiBase'

// Step 11 (Completed RCT / CONSORT 2025): the researcher enters the trial's
// ACTUAL results — recruitment, reasons for losses/exclusions, baseline table,
// per-outcome effect estimates with precision, and harms (CONSORT Items 22-28).
// IMPORTANT: this step does NOT auto-draft anything. Trial results are the
// researcher's own data; Astra never invents an effect size, CI, or harm. The
// page only pre-fills the outcome NAMES from the pre-specified outcomes (Step 5)
// so results are recorded against them; every value is entered by the researcher.

function Field({ label, value, onChange, hint, rows = 2, placeholder }) {
  return (
    <div className="space-y-1">
      <p className="text-xs text-gray-500 font-medium">{label}</p>
      <textarea value={value || ''} onChange={e => onChange(e.target.value)} rows={rows} placeholder={placeholder}
        className="w-full bg-gray-800 border border-gray-700 rounded-xl px-3 py-2 text-sm text-white placeholder-gray-600 focus:outline-none focus:border-blue-500 resize-none" />
      {hint && <p className="text-gray-600 text-xs">{hint}</p>}
    </div>
  )
}

function Cell({ value, onChange, placeholder }) {
  return (
    <input type="text" value={value || ''} onChange={e => onChange(e.target.value)} placeholder={placeholder}
      className="w-full bg-gray-800 border border-gray-700 rounded-lg px-2.5 py-2 text-xs text-white placeholder-gray-600 focus:outline-none focus:border-blue-500" />
  )
}

const emptyOutcome = () => ({ name: '', intervention: '', comparator: '', effect: '', ci: '', p: '' })

export default function RctResultsPage() {
  const [data, setData] = useState({
    recruitmentDates: '', stoppingReason: '',
    lossReasonsIntervention: '', lossReasonsComparator: '',
    baseline: '', harms: '', ancillary: '',
    outcomes: [emptyOutcome()],
  })
  const [loading, setLoading]     = useState(false)
  const [review, setReview]       = useState(null)
  const [verifying, setVerifying] = useState(false)
  const [complete, setComplete]   = useState(false)
  const [totalSteps, setTotalSteps] = useState(15)
  const [staleWarning, setStaleWarning] = useState(null)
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
    if (r.staleSteps?.rctResults) setStaleWarning(r.staleSteps.rctResults)
    if (r.data?.rctResults) {
      const d = r.data.rctResults
      setData({
        recruitmentDates: d.recruitmentDates || '', stoppingReason: d.stoppingReason || '',
        lossReasonsIntervention: d.lossReasonsIntervention || '', lossReasonsComparator: d.lossReasonsComparator || '',
        baseline: d.baseline || '', harms: d.harms || '', ancillary: d.ancillary || '',
        outcomes: (d.outcomes && d.outcomes.length) ? d.outcomes : [emptyOutcome()],
      })
      if (d.complete) setComplete(true)
      if (r.reviews?.[11]) setReview(r.reviews[11])
      return
    }
    // First visit: pre-fill the outcome NAMES from the pre-specified outcomes
    // (Step 5) so the researcher records results against them. Values stay empty
    // — nothing about the trial's results is generated or guessed.
    const o = r.data?.rctOutcomes
    if (o) {
      const names = []
      if ((o.primary || '').trim()) names.push(o.primary.trim())
      ;(o.secondary || '').split('\n').map(s => s.replace(/^[-•\s]+/, '').trim()).filter(Boolean).forEach(n => names.push(n))
      if (names.length) {
        setData(prev => ({ ...prev, outcomes: names.map(n => ({ ...emptyOutcome(), name: n })) }))
      }
    }
  }, [])

  const persist = (extra = {}) => {
    const id = sessionStorage.getItem('active_research_id')
    if (!id) return
    saveStepData(id, 'rctResults', { ...data, ...extra })
    markDependentsStale(id, 'rctResults')
    clearStale(id, 'rctResults')
  }

  const dismissStaleWarning = () => {
    const id = sessionStorage.getItem('active_research_id')
    if (id) clearStale(id, 'rctResults')
    setStaleWarning(null)
  }

  const set = (patch) => { setData(p => ({ ...p, ...patch })); setReview(null) }
  const setOutcome = (i, patch) => {
    setData(p => ({ ...p, outcomes: p.outcomes.map((o, idx) => idx === i ? { ...o, ...patch } : o) }))
    setReview(null)
  }
  const addOutcome = () => setData(p => ({ ...p, outcomes: [...p.outcomes, emptyOutcome()] }))
  const removeOutcome = (i) => setData(p => ({ ...p, outcomes: p.outcomes.filter((_, idx) => idx !== i) }))

  const requestReview = async () => {
    setVerifying(true)
    try {
      const r = getResearch(sessionStorage.getItem('active_research_id'))
      const outcomesText = data.outcomes.map((o, i) =>
        `${i + 1}. ${o.name || '(unnamed)'} — intervention: ${o.intervention || '[not reported]'}; comparator: ${o.comparator || '[not reported]'}; effect estimate: ${o.effect || '[not reported]'}; 95% CI: ${o.ci || '[not reported]'}; p: ${o.p || '[not reported]'}`
      ).join('\n')
      const prompt = `You are a strict RCT reporting methodology expert following CONSORT 2025 (COMPLETED-trial reporting).
Review the ACTUAL results a researcher has entered for their completed trial. Judge ONLY what is present — never invent or supply a missing number; a missing field is a reporting gap to flag.

Research Title: ${r?.title || 'Unknown'}

Recruitment & follow-up dates: ${data.recruitmentDates || '[not reported]'}
Why the trial ended / was stopped: ${data.stoppingReason || '[not reported]'}
Reasons for losses/exclusions after randomisation — intervention arm: ${data.lossReasonsIntervention || '[not reported]'}
Reasons for losses/exclusions after randomisation — comparator arm: ${data.lossReasonsComparator || '[not reported]'}
Baseline characteristics table: ${data.baseline || '[not reported]'}

Outcomes (CONSORT Item 26 — each needs an effect estimate AND its precision):
${outcomesText}

Harms (CONSORT Item 27): ${data.harms || '[not reported]'}
Other/ancillary analyses (Item 28): ${data.ancillary || '[not reported]'}

Check per CONSORT 2025 (Items 22-28):
1. Does EVERY outcome have both an effect estimate and a precision measure (e.g. 95% CI)? Name any outcome missing either.
2. Are reasons for losses/exclusions after randomisation reported for each arm?
3. Is a baseline characteristics table present for each group?
4. Are harms reported for each group (or explicitly none observed)?
5. Are recruitment/follow-up dates reported?
6. Flag any internal inconsistency, but do NOT propose specific values — only identify gaps.

End with exactly one of:
VERDICT: APPROVED
VERDICT: NEEDS WORK`
      const res  = await fetch(`${API_BASE}/review/step`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt }) })
      const json = await res.json()
      const result = { stepNumber: 11, stepLabel: 'Trial Results', verdict: json.verdict, feedback: json.feedback, timestamp: Date.now() }
      setReview(result)
      const id = sessionStorage.getItem('active_research_id')
      if (id) { saveStepReview(id, 11, result); persist() }
    } catch {
      setReview({ verdict: 'ERROR', feedback: 'Could not connect to API.', timestamp: Date.now() })
    }
    setVerifying(false)
  }

  const completeStep = () => {
    setComplete(true)
    persist({ complete: true })
    const id = sessionStorage.getItem('active_research_id')
    if (id) markStepComplete(id, 11)
  }

  const hasContent = data.outcomes.some(o => o.name.trim() && (o.effect.trim() || o.intervention.trim()))

  const verdictConfig = {
    APPROVED:     { border: 'border-green-700',  bg: 'bg-green-950/40',  badge: 'bg-green-800 text-green-200',  icon: '✓', title: 'Review Passed', message: 'Claude found the entered results complete against CONSORT 2025 Items 22-28.' },
    'NEEDS WORK': { border: 'border-yellow-700', bg: 'bg-yellow-950/40', badge: 'bg-yellow-800 text-yellow-200', icon: '⚠', title: 'Gaps Identified — Review Feedback', message: 'Claude identified reporting gaps. Fill in the missing results and re-run — or complete if you are satisfied.' },
    ERROR:        { border: 'border-red-800',    bg: 'bg-red-950/40',    badge: 'bg-red-800 text-red-200',      icon: '✕', title: 'Review Error', message: 'Could not connect to the review service. You can still complete the step manually.' },
  }

  return (
    <main className="min-h-screen bg-gray-950 text-white px-4 py-10">
      <div className="max-w-2xl mx-auto space-y-6">

        <div>
          <p className="text-blue-400 text-xs font-medium uppercase tracking-widest mb-1">Step 11 of {totalSteps}</p>
          <h1 className="text-2xl font-bold mb-1">Trial Results — Flow, Baseline, Outcomes &amp; Harms</h1>
          <p className="text-gray-400 text-sm">
            Enter your completed trial&apos;s <span className="text-white">actual results</span> (CONSORT 2025 Items 22-28).
            The participant-flow <span className="text-white">numbers</span> are entered on the Reporting step; here you record the
            reasons for losses/exclusions, the baseline table, each outcome&apos;s effect estimate with its precision, and harms.
          </p>
        </div>

        <div className="bg-amber-950/40 border border-amber-800 rounded-xl px-4 py-3">
          <p className="text-amber-300 text-xs leading-relaxed">
            🔒 Astra does <span className="font-semibold">not</span> draft or invent trial results — these are your data. Only the
            outcome <span className="font-semibold">names</span> are pre-filled from your pre-specified outcomes (Step 5); every value is yours to enter.
          </p>
        </div>

        {staleWarning && (
          <div className="bg-yellow-950/40 border border-yellow-700 rounded-2xl px-5 py-4 flex items-start justify-between gap-4">
            <p className="text-yellow-300 text-xs leading-relaxed">
              ⚠ {STEP_LABELS[staleWarning.source] || staleWarning.source} was edited after this step was completed — review this step to confirm it&apos;s still consistent.
            </p>
            <button onClick={dismissStaleWarning} className="text-yellow-500 hover:text-yellow-300 text-xs font-medium shrink-0">Dismiss</button>
          </div>
        )}

        {/* Recruitment */}
        <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4">
          <p className="text-blue-400 text-xs font-medium uppercase tracking-wide">Recruitment &amp; follow-up (Item 23)</p>
          <Field label="Recruitment and follow-up dates" value={data.recruitmentDates} onChange={v => set({ recruitmentDates: v })}
            placeholder="e.g. Recruited Jan 2023 – Jun 2023; followed up to Dec 2023" hint="Dates defining the recruitment and follow-up periods." />
          <Field label="Why the trial ended or was stopped" value={data.stoppingReason} onChange={v => set({ stoppingReason: v })}
            placeholder="e.g. Reached target sample size; or stopped early for…" hint="State the reason the trial ended (or that it completed as planned)." />
        </div>

        {/* Losses / exclusions reasons */}
        <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4">
          <p className="text-blue-400 text-xs font-medium uppercase tracking-wide">Losses &amp; exclusions after randomisation — reasons (Item 22)</p>
          <Field label="Intervention arm — reasons" value={data.lossReasonsIntervention} onChange={v => set({ lossReasonsIntervention: v })}
            placeholder="e.g. 2 withdrew consent, 1 lost to follow-up" hint="The flow NUMBERS go on the Reporting step; record the reasons here." />
          <Field label="Comparator arm — reasons" value={data.lossReasonsComparator} onChange={v => set({ lossReasonsComparator: v })}
            placeholder="e.g. 3 lost to follow-up (moved away)" />
        </div>

        {/* Baseline */}
        <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4">
          <p className="text-blue-400 text-xs font-medium uppercase tracking-wide">Baseline characteristics (Item 25)</p>
          <Field label="Baseline demographic &amp; clinical characteristics, per group" value={data.baseline} onChange={v => set({ baseline: v })}
            placeholder="e.g. Age (mean±SD): intervention 64±8, comparator 63±9; % female: 52 vs 49; …" rows={5}
            hint="A table/summary of baseline characteristics for each group (your actual data)." />
        </div>

        {/* Outcomes & estimation */}
        <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4">
          <div className="flex items-center justify-between">
            <p className="text-blue-400 text-xs font-medium uppercase tracking-wide">Outcomes &amp; estimation (Item 26)</p>
            <button onClick={addOutcome} className="text-blue-400 hover:text-blue-200 text-xs font-medium transition">+ Add outcome</button>
          </div>
          <p className="text-gray-600 text-xs">Each outcome needs a result per group, an effect estimate, and its precision (95% CI). Leave a field blank rather than guessing.</p>
          {data.outcomes.map((o, i) => (
            <div key={i} className="border border-gray-800 rounded-xl p-3 space-y-2">
              <div className="flex items-center gap-2">
                <Cell value={o.name} onChange={v => setOutcome(i, { name: v })} placeholder={`Outcome ${i + 1} name (e.g. mean change in HbA1c at 12 wk)`} />
                {data.outcomes.length > 1 && (
                  <button onClick={() => removeOutcome(i)} className="text-gray-600 hover:text-red-400 text-xs shrink-0 px-1" title="Remove">✕</button>
                )}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Cell value={o.intervention} onChange={v => setOutcome(i, { intervention: v })} placeholder="Intervention arm result" />
                <Cell value={o.comparator} onChange={v => setOutcome(i, { comparator: v })} placeholder="Comparator arm result" />
                <Cell value={o.effect} onChange={v => setOutcome(i, { effect: v })} placeholder="Effect estimate (e.g. MD −1.2 / RR 0.78)" />
                <Cell value={o.ci} onChange={v => setOutcome(i, { ci: v })} placeholder="95% CI (e.g. −2.1 to −0.3)" />
                <Cell value={o.p} onChange={v => setOutcome(i, { p: v })} placeholder="p-value (optional)" />
              </div>
            </div>
          ))}
        </div>

        {/* Harms */}
        <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4">
          <p className="text-blue-400 text-xs font-medium uppercase tracking-wide">Harms (Item 27)</p>
          <Field label="Important harms or unintended effects, per group" value={data.harms} onChange={v => set({ harms: v })}
            placeholder="e.g. Serious adverse events: intervention 3, comparator 2; most common: nausea (12 vs 4). State 'none observed' if applicable." rows={4} />
          <Field label="Other / ancillary analyses (Item 28, optional)" value={data.ancillary} onChange={v => set({ ancillary: v })}
            placeholder="Subgroup or sensitivity analyses — label each as pre-specified or exploratory." rows={2} />
        </div>

        {review && (() => {
          const cfg = verdictConfig[review.verdict] || verdictConfig['ERROR']
          return (
            <div className={`rounded-xl border p-4 space-y-3 ${cfg.border} ${cfg.bg}`}>
              <div className="flex items-center justify-between">
                <span className={`text-xs font-bold px-3 py-1 rounded-full ${cfg.badge}`}>{cfg.icon} {cfg.title}</span>
                <span className="text-xs text-gray-500">Step 11 — Claude Review</span>
              </div>
              <p className={`text-xs leading-relaxed ${review.verdict === 'APPROVED' ? 'text-green-300' : review.verdict === 'NEEDS WORK' ? 'text-yellow-300' : 'text-red-300'}`}>{cfg.message}</p>
              {review.feedback && (
                <div className="bg-gray-900 rounded-xl p-4 max-h-64 overflow-y-auto">
                  <pre className="text-gray-300 text-xs leading-relaxed whitespace-pre-wrap font-sans">{review.feedback}</pre>
                </div>
              )}
            </div>
          )
        })()}

        {!complete && hasContent && (
          <div className="flex gap-3">
            <button onClick={requestReview} disabled={verifying}
              className="flex-1 bg-purple-700 hover:bg-purple-600 disabled:opacity-50 text-white text-sm font-medium py-2.5 rounded-xl transition">
              {verifying ? 'Reviewing...' : review ? '↺ Re-run Review' : '🔍 Review'}
            </button>
            <button onClick={completeStep}
              className="flex-1 bg-green-600 hover:bg-green-500 text-white text-sm font-medium py-2.5 rounded-xl transition">
              ✓ Verify &amp; Complete Step
            </button>
          </div>
        )}

        {!complete && !hasContent && (
          <p className="text-yellow-400 text-xs">⚠ Enter at least one outcome with a result and effect estimate to continue.</p>
        )}

        {complete && (
          <div className="bg-green-950 border border-green-700 rounded-xl px-4 py-3 flex items-center justify-between">
            <p className="text-green-400 text-sm font-medium">✓ Step 11 Complete — trial results recorded</p>
            <button onClick={() => setComplete(false)} className="text-gray-500 hover:text-white text-xs transition">Edit</button>
          </div>
        )}

        <button onClick={() => router.push('/playbook')}
          className="w-full bg-gray-900 border border-gray-800 hover:border-gray-600 text-gray-400 hover:text-white text-sm font-medium py-3 rounded-2xl transition">
          ← Back to Steps
        </button>

      </div>
    </main>
  )
}
