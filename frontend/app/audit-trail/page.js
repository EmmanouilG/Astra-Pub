'use client'
import { useState, useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { getResearch, saveStepData } from '../lib/researchStore'
import { buildAuditProject } from '../lib/auditPayload'
import { API_BASE } from '../lib/apiBase'

// ── helpers ──────────────────────────────────────────────────

const SCORE_COLORS = {
  green:  'text-green-400 border-green-700 bg-green-950/40',
  yellow: 'text-yellow-400 border-yellow-700 bg-yellow-950/40',
  red:    'text-red-400 border-red-700 bg-red-950/40',
}

const STATUS = {
  'COMPLETE':    { label: 'Complete',    style: 'bg-green-900 text-green-300' },
  'IN PROGRESS': { label: 'In progress', style: 'bg-yellow-900 text-yellow-300' },
  'NOT STARTED': { label: 'Not started', style: 'bg-gray-800 text-gray-400' },
}

// Dates are stored as milliseconds or ISO text; shown in the researcher's own time.
function when(value) {
  if (!value) return ''
  const d = new Date(value)
  return isNaN(d) ? '' : d.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })
}

function PhaseCard({ phase }) {
  const [open, setOpen] = useState(false)
  const status = STATUS[phase.status] || STATUS['NOT STARTED']
  const date = when(phase.completed_at) || phase.date_note
  const recorded = phase.recorded || []
  const missing = phase.missing || []
  return (
    <div className="bg-gray-900 border border-gray-800 rounded-2xl overflow-hidden">
      <button
        onClick={() => setOpen(o => !o)}
        aria-expanded={open}
        className="w-full flex items-center gap-4 p-5 hover:bg-gray-800/50 transition text-left"
      >
        <div className="w-8 h-8 rounded-full bg-blue-900 border border-blue-700 flex items-center justify-center shrink-0">
          <span className="text-blue-300 text-xs font-bold">{phase.phase}</span>
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-white text-sm font-medium">{phase.step ? `Step ${phase.step}: ` : ''}{phase.name}</p>
          {phase.status !== 'NOT STARTED' && (
            <p className="text-gray-500 text-xs mt-0.5">{date || 'Date not recorded'}</p>
          )}
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <span className={`text-xs font-medium px-2 py-0.5 rounded-lg ${status.style}`}>{status.label}</span>
          <span className="text-gray-600 text-xs">{open ? '▲' : '▼'}</span>
        </div>
      </button>

      {open && (
        <div className="px-5 pb-5 space-y-4 border-t border-gray-800 pt-4">
          {recorded.length > 0 && (
            <div>
              <p className="text-gray-500 text-xs uppercase tracking-wide mb-1">Recorded</p>
              <ul className="space-y-1">
                {recorded.map((r, i) => (
                  <li key={i} className="flex items-start gap-2 text-xs text-gray-300 break-words">
                    <span className="text-green-500 shrink-0">✓</span><span className="min-w-0">{r}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {missing.length > 0 && (
            <div>
              <p className="text-gray-500 text-xs uppercase tracking-wide mb-1">Not recorded</p>
              <ul className="space-y-1">
                {missing.map((m, i) => (
                  <li key={i} className="flex items-start gap-2 text-xs text-yellow-300">
                    <span className="shrink-0">–</span><span>{m}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {phase.status === 'NOT STARTED' && recorded.length === 0 && missing.length === 0 && (
            <p className="text-gray-500 text-xs">Nothing is recorded for this step yet.</p>
          )}
          {phase.rationale && (
            <div className="bg-gray-800 rounded-xl px-4 py-3">
              <p className="text-gray-500 text-xs uppercase tracking-wide mb-1">Reason</p>
              <p className="text-gray-300 text-xs leading-relaxed">{phase.rationale}</p>
            </div>
          )}
          {phase.status !== 'NOT STARTED' && (
            <div className="text-xs text-gray-500 space-y-0.5">
              <p>Made by: {phase.made_by}</p>
              {when(phase.saved_at) && <p>Last saved: {when(phase.saved_at)}</p>}
              {phase.review && <p>AI review: {phase.review.verdict}{when(phase.review.at) ? ` (${when(phase.review.at)})` : ''}</p>}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function DecisionRow({ dec }) {
  return (
    <div className="bg-gray-900 border border-gray-800 rounded-xl p-4 space-y-2">
      <div className="flex items-start justify-between gap-3">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 mb-1">
            <span className="text-blue-400 text-xs font-mono">{dec.decision_id}</span>
            <span className="text-gray-600 text-xs">•</span>
            <span className="text-gray-400 text-xs">{dec.category}</span>
          </div>
          <p className="text-white text-sm break-words">{dec.decision}</p>
        </div>
        {dec.step && <span className="text-xs text-gray-500 shrink-0">Step {dec.step}</span>}
      </div>
      <div className="bg-gray-800 rounded-lg px-3 py-2">
        <p className="text-gray-400 text-xs leading-relaxed"><span className="text-gray-500">Reason: </span>{dec.rationale}</p>
      </div>
      {dec.evidence && <p className="text-gray-500 text-xs break-words">{dec.evidence}</p>}
      <p className="text-gray-500 text-xs">Made by: {dec.made_by}{when(dec.at) ? ` · ${when(dec.at)}` : ''}</p>
    </div>
  )
}

function EthicsItem({ item, checked, onToggle }) {
  return (
    <div
      onClick={onToggle}
      className={`flex items-start gap-3 p-3 rounded-xl border cursor-pointer transition ${
        checked ? 'border-green-700 bg-green-950/30' : 'border-gray-700 bg-gray-900 hover:border-gray-500'
      }`}
    >
      <div className={`w-5 h-5 rounded border-2 flex items-center justify-center shrink-0 mt-0.5 transition ${
        checked ? 'border-green-500 bg-green-500' : 'border-gray-500'
      }`}>
        {checked && <span className="text-white text-xs">✓</span>}
      </div>
      <div className="flex-1">
        <p className={`text-sm leading-relaxed ${checked ? 'text-green-200' : 'text-gray-300'}`}>
          {item.item}
        </p>
        {item.required && (
          <span className="text-red-400 text-xs">Required</span>
        )}
      </div>
    </div>
  )
}

// ── main page ─────────────────────────────────────────────────

export default function AuditTrailPage() {
  const [auditData, setAuditData]     = useState(null)
  const [outdated, setOutdated]       = useState(false)   // saved by an older version of this page
  const [loading, setLoading]         = useState(false)
  const [error, setError]             = useState(null)
  const [activeTab, setActiveTab]     = useState('trail')
  const [ethicsChecks, setEthicsChecks] = useState({})
  const router = useRouter()
  const hasRun = useRef(false)

  useEffect(() => {
    if (hasRun.current) return
    hasRun.current = true
    const id = sessionStorage.getItem('active_research_id')
    const r = id ? getResearch(id) : null
    if (!r) { router.push('/'); return }

    const saved = r.data?.auditTrail
    if (!saved) return
    setEthicsChecks(saved._ethicsChecks || {})
    if (saved.version === 2) setAuditData(saved)
    else setOutdated(true)
  }, [])

  // Builds the audit trail from the saved project. Ticks are kept.
  const generate = async (checks = ethicsChecks) => {
    setLoading(true)
    setError(null)
    try {
      const id = sessionStorage.getItem('active_research_id')
      const r  = id ? getResearch(id) : null
      if (!r) { router.push('/'); return }
      const project = buildAuditProject(r)

      const res = await fetch(`${API_BASE}/quality/run`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({
          summary:     project.data.dialogue?.summary || {},
          audit:       project.data.audit || {},
          playbook:    project.data.playbook || {},
          screening:   project.data.screening || {},
          synthesizer: project.data.synthesizer || {},
          project,
          ethics_checks: checks,
        }),
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = await res.json()
      setAuditData(data)
      setOutdated(false)
      saveStepData(id, 'auditTrail', { ...data, _ethicsChecks: checks })
    } catch (e) {
      setError(e?.code === 'STORAGE_FULL'
        ? 'The audit trail was made but could not be saved: your browser storage is full. Delete or export an older project first.'
        : 'The audit trail could not be generated. Make sure the API is running and try again.')
    }
    setLoading(false)
  }

  const score     = auditData?.reproducibility ?? null
  const phases    = auditData?.phase_audit_trail ?? []
  const decisions = auditData?.rationale_log ?? []
  const ethics    = auditData?.ethics_checklist ?? []
  const flags     = auditData?.risk_flags ?? []
  const tool      = auditData?.quality_tool ?? null
  const osfMeta   = auditData?.osf_metadata ?? null

  const requiredEthics = ethics.filter(e => e.required)
  const requiredDone   = requiredEthics.filter(e => ethicsChecks[e.item]).length
  const ethicsPct      = requiredEthics.length > 0
    ? Math.round((requiredDone / requiredEthics.length) * 100)
    : 0

  const toggleEthics = (key) => {
    const next = { ...ethicsChecks, [key]: !ethicsChecks[key] }
    setEthicsChecks(next)
    const id = sessionStorage.getItem('active_research_id')
    if (id && auditData) saveStepData(id, 'auditTrail', { ...auditData, _ethicsChecks: next })
  }
  // Ticks made after the score was calculated
  const ticksChanged = ethics.some(e => (e.status === 'CONFIRMED') !== !!ethicsChecks[e.item])

  return (
    <main className="min-h-screen bg-gray-950 text-white px-4 py-10">
      <div className="max-w-2xl mx-auto space-y-6">

        {/* Header */}
        <div>
          <p className="text-blue-400 text-xs font-medium uppercase tracking-widest mb-1">Quality Engine</p>
          <h1 className="text-2xl font-bold mb-1">Audit Trail &amp; Reproducibility</h1>
          <p className="text-gray-400 text-sm">
            What is recorded in this project: each step, the decisions with their reasons, and what is still missing.
            It is built from your saved work, without AI. Where no date or reason was saved, it says so.
          </p>
        </div>

        {outdated && !auditData && (
          <div className="bg-yellow-950/40 border border-yellow-800 rounded-xl px-4 py-3">
            <p className="text-yellow-300 text-xs leading-relaxed">
              The saved audit trail was made by an older version of Astra-Pub. Generate it again to see the current one.
              Your ethics ticks are kept.
            </p>
          </div>
        )}

        {/* Score card */}
        {score && (
          <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4">
            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="text-gray-400 text-xs uppercase tracking-wide mb-1">Reproducibility score</p>
                <p className="text-white text-sm">{score.grade}</p>
                <p className="text-gray-500 text-xs mt-1">
                  How much of what another researcher needs is recorded. It does not say how good the research is.
                </p>
              </div>
              <span className={`text-3xl font-bold px-5 py-2 rounded-2xl border ${SCORE_COLORS[score.color] || SCORE_COLORS.red}`}>
                {score.score}%
              </span>
            </div>
            <div className="space-y-2">
              {(score.breakdown || []).map(b => (
                <div key={b.id} className="bg-gray-800 rounded-xl px-4 py-3">
                  <div className="flex items-center justify-between gap-3 text-xs">
                    <span className="text-gray-200">{b.category}</span>
                    <span className="text-gray-400 text-right">{b.note} · {b.score}/{b.max} points</span>
                  </div>
                  {b.missing?.length > 0 && (
                    <p className="text-yellow-400/80 text-xs mt-1 leading-relaxed">Missing: {b.missing.join('; ')}</p>
                  )}
                </div>
              ))}
            </div>
            {flags.length > 0 && (
              <div className="space-y-2">
                {flags.map((f, i) => (
                  <div key={i} className="flex items-start gap-2 bg-yellow-950/40 border border-yellow-800 rounded-xl px-3 py-2">
                    <span className="text-yellow-400 shrink-0">⚠</span>
                    <div className="flex-1">
                      <p className="text-yellow-300 text-xs leading-relaxed font-medium">{f.category}: {f.detail} [{f.severity}]</p>
                      {f.recommendation && (
                        <p className="text-yellow-400/70 text-xs leading-relaxed mt-0.5">→ {f.recommendation}</p>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
            <p className="text-gray-600 text-xs">
              Generated: {auditData.generated_at} (server time). Generate it again after you change the project.
            </p>
          </div>
        )}

        {/* Run button */}
        {!auditData && !loading && (
          <button onClick={() => generate()}
            className="w-full bg-blue-700 hover:bg-blue-600 text-white text-sm font-medium py-4 rounded-2xl transition">
            ▶ Generate Audit Trail
          </button>
        )}

        {loading && (
          <div className="flex items-center gap-3 bg-gray-900 border border-gray-800 rounded-2xl px-5 py-5">
            <div className="w-5 h-5 border-2 border-blue-400 border-t-transparent rounded-full animate-spin" />
            <p className="text-blue-400 text-sm">Reading your saved project...</p>
          </div>
        )}

        {error && (
          <div className="bg-red-950 border border-red-800 rounded-xl px-4 py-3 flex items-center justify-between">
            <p className="text-red-300 text-xs">{error}</p>
            <button onClick={() => generate()} className="text-red-400 hover:text-white text-xs ml-4">Retry</button>
          </div>
        )}

        {/* Tabs */}
        {auditData && (
          <>
            <div className="flex gap-2 flex-wrap">
              {[
                { id: 'trail',     label: `Audit Trail (${phases.length})` },
                { id: 'decisions', label: `Decisions (${decisions.length})` },
                { id: 'ethics',    label: `Ethics (${ethicsPct}%)` },
                { id: 'quality',   label: 'Tool & OSF' },
              ].map(tab => (
                <button key={tab.id} onClick={() => setActiveTab(tab.id)}
                  className={`px-4 py-2 rounded-xl text-sm font-medium transition ${
                    activeTab === tab.id ? 'bg-blue-600 text-white' : 'bg-gray-900 text-gray-400 hover:text-white border border-gray-800'
                  }`}>
                  {tab.label}
                </button>
              ))}
            </div>

            {activeTab === 'trail' && (
              <div className="space-y-3">
                {phases.map(phase => <PhaseCard key={phase.phase} phase={phase} />)}
              </div>
            )}

            {activeTab === 'decisions' && (
              <div className="space-y-3">
                {decisions.length === 0 && (
                  <p className="text-gray-500 text-sm">No decisions recorded yet.</p>
                )}
                {decisions.map(dec => <DecisionRow key={dec.decision_id} dec={dec} />)}
              </div>
            )}

            {activeTab === 'ethics' && (
              <div className="bg-gray-900 border border-gray-800 rounded-2xl p-5">
                <div className="flex items-center justify-between mb-4">
                  <div>
                    <h2 className="text-sm font-medium text-white">Ethical Transparency Checklist</h2>
                    <p className="text-gray-500 text-xs mt-0.5">Tick only what is done. Astra-Pub cannot check these items for you.</p>
                  </div>
                  <div className="text-right">
                    <p className="text-xl font-bold text-blue-400">{ethicsPct}%</p>
                    <p className="text-xs text-gray-500">{requiredDone}/{requiredEthics.length} required</p>
                  </div>
                </div>
                <div className="space-y-2">
                  {ethics.map(item => (
                    <EthicsItem
                      key={item.item}
                      item={item}
                      checked={!!ethicsChecks[item.item]}
                      onToggle={() => toggleEthics(item.item)}
                    />
                  ))}
                </div>
                {ticksChanged && (
                  <button onClick={() => generate()} disabled={loading}
                    className="mt-4 w-full bg-blue-700 hover:bg-blue-600 disabled:opacity-50 text-white text-sm font-medium py-3 rounded-xl transition">
                    Update the score with these ticks
                  </button>
                )}
              </div>
            )}

            {activeTab === 'quality' && (
              <div className="space-y-4">
                {tool && (
                  <div className="bg-gray-900 border border-gray-800 rounded-2xl p-5 space-y-3">
                    <div>
                      <p className="text-gray-400 text-xs uppercase tracking-wide mb-1">Tool for judging a study of this type</p>
                      <p className="text-white text-sm font-medium">{tool.tool}{tool.full_name ? ` — ${tool.full_name}` : ''}</p>
                      <p className="text-gray-500 text-xs mt-1">A suggestion for readers and reviewers. Astra-Pub does not fill it in.</p>
                    </div>
                    {tool.domains?.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {tool.domains.map((d, i) => (
                          <span key={i} className="text-xs bg-gray-800 text-gray-300 px-2 py-0.5 rounded-lg">{d}</span>
                        ))}
                      </div>
                    )}
                  </div>
                )}
                {osfMeta && (
                  <div className="bg-gray-900 border border-gray-800 rounded-2xl p-5 space-y-3">
                    <p className="text-gray-400 text-xs uppercase tracking-wide">Project details for OSF</p>
                    {Object.entries(osfMeta).map(([k, v]) => (
                      <div key={k} className="text-xs">
                        <p className="text-gray-500 first-letter:uppercase">{k.replace(/_/g, ' ')}</p>
                        <p className="text-gray-300 break-words">{Array.isArray(v) ? v.join(', ') : String(v)}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Re-run button */}
            <button onClick={() => generate()} disabled={loading}
              className="w-full bg-gray-900 border border-gray-700 hover:border-blue-600 text-gray-400 hover:text-blue-300 text-sm font-medium py-3 rounded-2xl transition disabled:opacity-50">
              {loading ? 'Running...' : '↺ Regenerate Audit Trail'}
            </button>
          </>
        )}

        <button onClick={() => router.push('/playbook')}
          className="w-full bg-gray-900 border border-gray-800 hover:border-gray-600 text-gray-400 hover:text-white text-sm font-medium py-3 rounded-2xl transition">
          ← Back to Steps
        </button>

      </div>
    </main>
  )
}
