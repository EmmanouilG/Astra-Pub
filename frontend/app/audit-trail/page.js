'use client'
import { useState, useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { getResearch, saveStepData } from '../lib/researchStore'
import { API_BASE } from '../lib/apiBase'

// ── helpers ──────────────────────────────────────────────────

function ScoreBadge({ score }) {
  const n = Number(score) || 0
  const color = n >= 80 ? 'text-green-400 border-green-700 bg-green-950/40'
    : n >= 60 ? 'text-yellow-400 border-yellow-700 bg-yellow-950/40'
    : 'text-red-400 border-red-700 bg-red-950/40'
  return (
    <span className={`text-3xl font-bold px-5 py-2 rounded-2xl border ${color}`}>
      {n}%
    </span>
  )
}

function StatusDot({ ok }) {
  return (
    <span className={`inline-block w-2 h-2 rounded-full mr-2 ${ok ? 'bg-green-400' : 'bg-yellow-400'}`} />
  )
}

function PhaseCard({ phase }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="bg-gray-900 border border-gray-800 rounded-2xl overflow-hidden">
      <button
        onClick={() => setOpen(o => !o)}
        className="w-full flex items-center gap-4 p-5 hover:bg-gray-800/50 transition text-left"
      >
        <div className="w-8 h-8 rounded-full bg-blue-900 border border-blue-700 flex items-center justify-center shrink-0">
          <span className="text-blue-300 text-xs font-bold">{phase.phase}</span>
        </div>
        <div className="flex-1">
          <p className="text-white text-sm font-medium">{phase.name}</p>
          <p className="text-gray-500 text-xs mt-0.5">{phase.timestamp}</p>
        </div>
        <div className="flex items-center gap-3">
          <span className={`text-xs font-medium px-2 py-0.5 rounded-lg ${
            phase.status === 'COMPLETE' ? 'bg-green-900 text-green-300'
            : phase.status === 'PARTIAL' ? 'bg-yellow-900 text-yellow-300'
            : 'bg-gray-800 text-gray-400'
          }`}>{phase.status}</span>
          <span className="text-gray-600 text-xs">{open ? '▲' : '▼'}</span>
        </div>
      </button>

      {open && (
        <div className="px-5 pb-5 space-y-4 border-t border-gray-800 pt-4">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <p className="text-gray-500 text-xs uppercase tracking-wide mb-1">Inputs</p>
              <ul className="space-y-0.5">
                {(phase.inputs || []).map((inp, i) => (
                  <li key={i} className="text-gray-300 text-xs">→ {inp}</li>
                ))}
              </ul>
            </div>
            <div>
              <p className="text-gray-500 text-xs uppercase tracking-wide mb-1">Outputs</p>
              <ul className="space-y-0.5">
                {(phase.outputs || []).map((out, i) => (
                  <li key={i} className="text-gray-300 text-xs">← {out}</li>
                ))}
              </ul>
            </div>
          </div>
          <div>
            <p className="text-gray-500 text-xs uppercase tracking-wide mb-1">Decisions</p>
            <ul className="space-y-1">
              {(phase.decisions || []).map((d, i) => (
                <li key={i} className="flex items-start gap-2 text-xs text-gray-300">
                  <span className="text-blue-500 shrink-0">•</span>{d}
                </li>
              ))}
            </ul>
          </div>
          <div className="bg-gray-800 rounded-xl px-4 py-3">
            <p className="text-gray-500 text-xs uppercase tracking-wide mb-1">Rationale</p>
            <p className="text-gray-300 text-xs leading-relaxed">{phase.rationale}</p>
          </div>
          <div className="flex items-center gap-2">
            <StatusDot ok={phase.reproducible} />
            <span className="text-xs text-gray-400">
              {phase.reproducible ? 'Reproducible — all decisions logged' : 'Partially reproducible'}
            </span>
          </div>
        </div>
      )}
    </div>
  )
}

function DecisionRow({ dec }) {
  return (
    <div className="bg-gray-900 border border-gray-800 rounded-xl p-4 space-y-2">
      <div className="flex items-start justify-between gap-3">
        <div className="flex-1">
          <div className="flex items-center gap-2 mb-1">
            <span className="text-blue-400 text-xs font-mono">{dec.decision_id}</span>
            <span className="text-gray-600 text-xs">•</span>
            <span className="text-gray-400 text-xs">{dec.category}</span>
          </div>
          <p className="text-white text-sm">{dec.decision}</p>
        </div>
        <span className="text-xs text-gray-600 shrink-0">Phase {dec.phase}</span>
      </div>
      <div className="bg-gray-800 rounded-lg px-3 py-2">
        <p className="text-gray-400 text-xs leading-relaxed"><span className="text-gray-600">Rationale: </span>{dec.rationale}</p>
      </div>
      {dec.evidence && (
        <p className="text-gray-600 text-xs">Evidence: {dec.evidence}</p>
      )}
      <p className="text-gray-600 text-xs">Made by: {dec.made_by}</p>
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
  const [research, setResearch]       = useState(null)
  const [auditData, setAuditData]     = useState(null)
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
    if (!id) { router.push('/'); return }
    const r = getResearch(id)
    if (!r) { router.push('/'); return }
    setResearch(r)

    // Load saved audit data if exists
    if (r.data?.auditTrail) {
      setAuditData(r.data.auditTrail)
      setEthicsChecks(r.data.auditTrail._ethicsChecks || {})
    }
  }, [])

  const runAudit = async () => {
    setLoading(true)
    setError(null)
    try {
      const id       = sessionStorage.getItem('active_research_id')
      const r        = id ? getResearch(id) : null
      const summary  = sessionStorage.getItem('final_summary')
      const audit    = sessionStorage.getItem('audit')
      const playbook = sessionStorage.getItem('playbook')
      const screening = sessionStorage.getItem('screening')
      const synthesizer = sessionStorage.getItem('synthesizer')

      const body = {
        summary:    summary    ? JSON.parse(summary)    : r?.data?.setup    || {},
        audit:      audit      ? JSON.parse(audit)      : r?.data?.audit    || {},
        playbook:   playbook   ? JSON.parse(playbook)   : r?.data?.playbook || {},
        screening:  screening  ? JSON.parse(screening)  : r?.data?.screening || {},
        synthesizer: synthesizer ? JSON.parse(synthesizer) : r?.data?.synthesizer || {},
      }

      const res  = await fetch(`${API_BASE}/quality/run`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify(body),
      })
      const data = await res.json()
      setAuditData(data)

      if (id) saveStepData(id, 'auditTrail', { ...data, _ethicsChecks: {} })
    } catch (e) {
      setError('Could not connect to the Quality Engine. Make sure the backend is running on :8000.')
    }
    setLoading(false)
  }

  const toggleEthics = (key) => {
    const next = { ...ethicsChecks, [key]: !ethicsChecks[key] }
    setEthicsChecks(next)
    const id = sessionStorage.getItem('active_research_id')
    if (id && auditData) saveStepData(id, 'auditTrail', { ...auditData, _ethicsChecks: next })
  }

  // Keys must match the /quality/run (run_quality_engine) response shape:
  // phase_audit_trail / rationale_log / reproducibility.score / quality_tool.
  const score = auditData?.reproducibility?.score ?? null
  const phases = auditData?.phase_audit_trail ?? []
  const decisions = auditData?.rationale_log ?? []
  const ethics = auditData?.ethics_checklist ?? []
  const flags = auditData?.risk_flags ?? []
  const qualityAssessment = auditData?.quality_tool ?? null
  const osmMeta = auditData?.osf_metadata ?? null

  const requiredEthics = ethics.filter(e => e.required)
  const requiredDone   = requiredEthics.filter(e => ethicsChecks[`${e.item}`]).length
  const ethicsPct      = requiredEthics.length > 0
    ? Math.round((requiredDone / requiredEthics.length) * 100)
    : 0

  return (
    <main className="min-h-screen bg-gray-950 text-white px-4 py-10">
      <div className="max-w-2xl mx-auto space-y-6">

        {/* Header */}
        <div>
          <p className="text-blue-400 text-xs font-medium uppercase tracking-widest mb-1">Objective 6 — Quality Engine</p>
          <h1 className="text-2xl font-bold mb-1">Audit Trail &amp; Reproducibility</h1>
          <p className="text-gray-400 text-sm">
            Every decision made across all pipeline phases is logged here. This satisfies the
            thesis requirement for audit trails, rationale logs, and ethical transparency.
          </p>
        </div>

        {/* Score card */}
        {score !== null && (
          <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-gray-400 text-xs uppercase tracking-wide mb-1">Reproducibility Score</p>
                <p className="text-gray-500 text-xs mt-1">
                  Based on decision logging completeness, pre-registration, and transparency
                </p>
              </div>
              <ScoreBadge score={score} />
            </div>
            {flags.length > 0 && (
              <div className="mt-4 space-y-2">
                {flags.map((f, i) => (
                  <div key={i} className="flex items-start gap-2 bg-yellow-950/40 border border-yellow-800 rounded-xl px-3 py-2">
                    <span className="text-yellow-400 shrink-0">⚠</span>
                    {typeof f === 'string' ? (
                      <p className="text-yellow-300 text-xs leading-relaxed">{f}</p>
                    ) : (
                      <div className="flex-1">
                        <p className="text-yellow-300 text-xs leading-relaxed font-medium">
                          {f.category ? `${f.category}: ` : ''}{f.detail || f.flag}{f.severity ? ` [${f.severity}]` : ''}
                        </p>
                        {f.recommendation && (
                          <p className="text-yellow-400/70 text-xs leading-relaxed mt-0.5">→ {f.recommendation}</p>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Run button */}
        {!auditData && !loading && (
          <button onClick={runAudit}
            className="w-full bg-blue-700 hover:bg-blue-600 text-white text-sm font-medium py-4 rounded-2xl transition">
            ▶ Generate Quality Audit Trail
          </button>
        )}

        {loading && (
          <div className="flex items-center gap-3 bg-gray-900 border border-gray-800 rounded-2xl px-5 py-5">
            <div className="w-5 h-5 border-2 border-blue-400 border-t-transparent rounded-full animate-spin" />
            <p className="text-blue-400 text-sm">Quality Engine is analysing your pipeline decisions...</p>
          </div>
        )}

        {error && (
          <div className="bg-red-950 border border-red-800 rounded-xl px-4 py-3 flex items-center justify-between">
            <p className="text-red-300 text-xs">{error}</p>
            <button onClick={runAudit} className="text-red-400 hover:text-white text-xs ml-4">Retry</button>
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
                { id: 'quality',   label: 'Assessment' },
              ].map(tab => (
                <button key={tab.id} onClick={() => setActiveTab(tab.id)}
                  className={`px-4 py-2 rounded-xl text-sm font-medium transition ${
                    activeTab === tab.id ? 'bg-blue-600 text-white' : 'bg-gray-900 text-gray-400 hover:text-white border border-gray-800'
                  }`}>
                  {tab.label}
                </button>
              ))}
            </div>

            {/* Audit Trail tab */}
            {activeTab === 'trail' && (
              <div className="space-y-3">
                {phases.length === 0 && (
                  <p className="text-gray-500 text-sm">No phase data recorded yet.</p>
                )}
                {phases.map((phase, i) => (
                  <PhaseCard key={i} phase={phase} />
                ))}
              </div>
            )}

            {/* Decisions tab */}
            {activeTab === 'decisions' && (
              <div className="space-y-3">
                {decisions.length === 0 && (
                  <p className="text-gray-500 text-sm">No decisions recorded yet.</p>
                )}
                {decisions.map((dec, i) => (
                  <DecisionRow key={i} dec={dec} />
                ))}
              </div>
            )}

            {/* Ethics tab */}
            {activeTab === 'ethics' && (
              <div className="space-y-4">
                <div className="bg-gray-900 border border-gray-800 rounded-2xl p-5">
                  <div className="flex items-center justify-between mb-4">
                    <div>
                      <h2 className="text-sm font-medium text-white">Ethical Transparency Checklist</h2>
                      <p className="text-gray-500 text-xs mt-0.5">Confirm each item to ensure ethical compliance</p>
                    </div>
                    <div className="text-right">
                      <p className="text-xl font-bold text-blue-400">{ethicsPct}%</p>
                      <p className="text-xs text-gray-500">{requiredDone}/{requiredEthics.length} required</p>
                    </div>
                  </div>
                  <div className="space-y-2">
                    {ethics.map((item, i) => (
                      <EthicsItem
                        key={i}
                        item={item}
                        checked={!!ethicsChecks[item.item]}
                        onToggle={() => toggleEthics(item.item)}
                      />
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* Quality Assessment tab */}
            {activeTab === 'quality' && (
              <div className="space-y-4">
                {qualityAssessment ? (
                  <>
                    <div className="bg-gray-900 border border-gray-800 rounded-2xl p-5 space-y-3">
                      <div className="flex items-start justify-between">
                        <div>
                          <p className="text-gray-400 text-xs uppercase tracking-wide mb-1">Tool</p>
                          <p className="text-white text-sm font-medium">{qualityAssessment.tool || qualityAssessment.tool_name || '—'}</p>
                        </div>
                        <div className="text-right">
                          <p className="text-gray-400 text-xs uppercase tracking-wide mb-1">Overall</p>
                          <p className={`text-sm font-medium ${
                            (qualityAssessment.overall_judgement || '').toLowerCase().includes('low') ? 'text-green-400'
                            : (qualityAssessment.overall_judgement || '').toLowerCase().includes('high') ? 'text-red-400'
                            : 'text-yellow-400'
                          }`}>{qualityAssessment.overall_judgement || '—'}</p>
                        </div>
                      </div>
                      {qualityAssessment.domains && qualityAssessment.domains.length > 0 && (
                        <div>
                          <p className="text-gray-500 text-xs uppercase tracking-wide mb-2">Domains</p>
                          <div className="flex flex-wrap gap-1">
                            {qualityAssessment.domains.map((d, i) => (
                              <span key={i} className="text-xs bg-gray-800 text-gray-300 px-2 py-0.5 rounded-lg">{d}</span>
                            ))}
                          </div>
                        </div>
                      )}
                      {qualityAssessment.summary && (
                        <div className="bg-gray-800 rounded-xl px-4 py-3">
                          <p className="text-gray-400 text-xs uppercase tracking-wide mb-1">Summary</p>
                          <p className="text-gray-200 text-sm leading-relaxed">{qualityAssessment.summary}</p>
                        </div>
                      )}
                    </div>

                    {osmMeta && (
                      <div className="bg-gray-900 border border-gray-800 rounded-2xl p-5 space-y-3">
                        <p className="text-gray-400 text-xs uppercase tracking-wide">OSF-Ready Metadata</p>
                        <div className="grid grid-cols-2 gap-3 text-xs">
                          {Object.entries(osmMeta).map(([k, v]) => (
                            <div key={k}>
                              <p className="text-gray-600 capitalize">{k.replace(/_/g, ' ')}</p>
                              <p className="text-gray-300">{Array.isArray(v) ? v.join(', ') : String(v)}</p>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </>
                ) : (
                  <p className="text-gray-500 text-sm">No quality assessment data available.</p>
                )}
              </div>
            )}

            {/* Re-run button */}
            <button onClick={runAudit} disabled={loading}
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
