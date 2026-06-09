'use client'
import { useState, useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import {
  getResearch,
  saveStepData,
  markStepComplete,
  saveStepReview,
} from '../lib/researchStore'

const QUALITY_TOOLS = [
  {
    id:          'rob2',
    label:       'ROB-2',
    fullLabel:   'Revised Cochrane Risk of Bias Tool',
    forTypes:    'Randomised controlled trials (RCTs)',
    domains:     ['Randomisation process', 'Deviations from intervention', 'Missing outcome data', 'Measurement of the outcome', 'Selection of reported results'],
  },
  {
    id:          'robins-i',
    label:       'ROBINS-I',
    fullLabel:   'Risk Of Bias In Non-randomised Studies of Interventions',
    forTypes:    'Non-randomised intervention studies',
    domains:     ['Confounding', 'Selection of participants', 'Classification of interventions', 'Deviations from interventions', 'Missing data', 'Measurement of outcomes', 'Selection of reported results'],
  },
  {
    id:          'casp',
    label:       'CASP',
    fullLabel:   'Critical Appraisal Skills Programme',
    forTypes:    'Qualitative studies, systematic reviews, cohort studies',
    domains:     ['Research aim clarity', 'Methodology appropriateness', 'Design justification', 'Data collection', 'Researcher-participant relationship', 'Ethical considerations', 'Data analysis rigor', 'Clear findings', 'Value of research'],
  },
  {
    id:          'newcastle-ottawa',
    label:       'Newcastle-Ottawa Scale',
    fullLabel:   'Newcastle-Ottawa Scale',
    forTypes:    'Observational studies (cohort and case-control)',
    domains:     ['Selection of study groups', 'Comparability of groups', 'Ascertainment of exposure/outcome'],
  },
  {
    id:          'mixed-methods',
    label:       'Mixed Methods Appraisal Tool',
    fullLabel:   'Mixed Methods Appraisal Tool (MMAT)',
    forTypes:    'Mixed methods studies',
    domains:     ['Qualitative criteria', 'Quantitative criteria', 'Mixed methods criteria'],
  },
  {
    id:          'amstar2',
    label:       'AMSTAR-2',
    fullLabel:   'A MeaSurement Tool to Assess systematic Reviews-2',
    forTypes:    'Systematic reviews (for umbrella reviews)',
    domains:     ['PICO components', 'Protocol registration', 'Study design justification', 'Search strategy', 'Duplicate selection', 'Data extraction', 'Excluded studies list', 'Study characteristics', 'Risk of bias', 'Funding sources', 'Meta-analysis methods', 'Impact of risk of bias', 'Heterogeneity', 'Publication bias', 'Conflicts of interest'],
  },
  {
    id:          'custom',
    label:       'Custom / Other',
    fullLabel:   'Custom Quality Assessment Tool',
    forTypes:    'Specify in notes below',
    domains:     [],
  },
]

const JUDGEMENTS = ['Low risk', 'Some concerns', 'High risk']
const OVERALL_JUDGEMENTS = ['Overall low risk', 'Overall moderate risk', 'Overall high risk', 'Critically high risk']

function StudyRow({ study, tool, onUpdate, onRemove }) {
  const domains = tool?.domains || []

  return (
    <div className="bg-gray-800 rounded-xl p-4 space-y-3">
      <div className="flex items-center justify-between gap-3">
        <input
          type="text"
          value={study.citation || ''}
          onChange={e => onUpdate({ ...study, citation: e.target.value })}
          placeholder="Author, Year (e.g. Smith et al., 2022)"
          className="flex-1 bg-gray-700 border border-gray-600 rounded-lg px-3 py-1.5 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-blue-500"
        />
        <button onClick={onRemove} className="text-red-500 hover:text-red-300 text-xs shrink-0">Remove</button>
      </div>
      {domains.length > 0 && (
        <div className="space-y-2">
          {domains.map(domain => (
            <div key={domain} className="flex items-center justify-between gap-3">
              <span className="text-gray-400 text-xs flex-1">{domain}</span>
              <select
                value={study.domains?.[domain] || ''}
                onChange={e => onUpdate({ ...study, domains: { ...(study.domains || {}), [domain]: e.target.value } })}
                className="bg-gray-700 border border-gray-600 rounded-lg px-2 py-1 text-xs text-white focus:outline-none focus:border-blue-500"
              >
                <option value="">Select</option>
                {JUDGEMENTS.map(j => <option key={j} value={j}>{j}</option>)}
              </select>
            </div>
          ))}
        </div>
      )}
      <div className="flex items-center justify-between gap-3 pt-1 border-t border-gray-700">
        <span className="text-gray-300 text-xs font-medium">Overall judgement</span>
        <select
          value={study.overallJudgement || ''}
          onChange={e => onUpdate({ ...study, overallJudgement: e.target.value })}
          className="bg-gray-700 border border-gray-600 rounded-lg px-2 py-1 text-xs text-white focus:outline-none focus:border-blue-500"
        >
          <option value="">Select</option>
          {OVERALL_JUDGEMENTS.map(j => <option key={j} value={j}>{j}</option>)}
        </select>
      </div>
    </div>
  )
}

export default function QualityPage() {
  const [research, setResearch]         = useState(null)
  const [selectedTool, setSelectedTool] = useState(null)
  const [customTool, setCustomTool]     = useState('')
  const [studies, setStudies]           = useState([])
  const [summary, setSummary]           = useState('')
  const [overallJudgement, setOverallJudgement] = useState('')
  const [highRiskHandling, setHighRiskHandling] = useState('')
  const [notes, setNotes]               = useState('')

  const [checks, setChecks] = useState({
    toolSelected:      false,
    allStudiesAssessed: false,
    summaryWritten:    false,
    highRiskAddressed: false,
    judgementRecorded: false,
  })

  const [reviewing, setReviewing]       = useState(false)
  const [reviewResult, setReviewResult] = useState(null)
  const [activeTab, setActiveTab]       = useState('tool')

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

    if (r.data?.quality) {
      const d = r.data.quality
      setSelectedTool(d.tool || null)
      setCustomTool(d.customTool || '')
      setStudies(d.studies || [])
      setSummary(d.summary || '')
      setOverallJudgement(d.overallJudgement || '')
      setHighRiskHandling(d.highRiskHandling || '')
      setNotes(d.notes || '')
      if (r.reviews?.[7]) setReviewResult(r.reviews[7])
      return
    }

    // Suggest tool based on review type
    const reviewType = r.researchTypeKey
    if (reviewType === 'UMBRELLA_REVIEW') setSelectedTool('amstar2')
    else if (reviewType === 'QUALITATIVE_SYNTHESIS') setSelectedTool('casp')
    else if (reviewType === 'META_ANALYSIS' || reviewType === 'SYSTEMATIC_REVIEW') setSelectedTool('rob2')
  }, [])

  const toolDetails = QUALITY_TOOLS.find(t => t.id === selectedTool)

  const addStudy = () => {
    setStudies(prev => [...prev, { id: Date.now(), citation: '', domains: {}, overallJudgement: '' }])
    setReviewResult(null)
  }

  const updateStudy = (id, updated) => {
    setStudies(prev => prev.map(s => s.id === id ? updated : s))
    setReviewResult(null)
  }

  const removeStudy = (id) => {
    setStudies(prev => prev.filter(s => s.id !== id))
    setReviewResult(null)
  }

  const saveData = () => {
    const id = sessionStorage.getItem('active_research_id')
    if (!id) return
    const data = {
      tool: selectedTool,
      toolLabel: toolDetails?.label || customTool,
      toolFullLabel: toolDetails?.fullLabel || customTool,
      customTool,
      studies,
      summary,
      overallJudgement,
      highRiskHandling,
      notes,
    }
    saveStepData(id, 'quality', data)
    sessionStorage.setItem('quality', JSON.stringify(data))
  }

  const toggleCheck = (key) => {
    setChecks(prev => ({ ...prev, [key]: !prev[key] }))
    setReviewResult(null)
  }

  const highRiskCount = studies.filter(s =>
    s.overallJudgement?.toLowerCase().includes('high') ||
    s.overallJudgement?.toLowerCase().includes('critical')
  ).length

  const allChecked = Object.values(checks).every(Boolean)
  const hasMinData = selectedTool && studies.length > 0 && summary && overallJudgement
  const canReview  = allChecked && hasMinData

  const requestReview = async () => {
    setReviewing(true)
    saveData()
    const id = sessionStorage.getItem('active_research_id')
    const r  = id ? getResearch(id) : null

    const studySummary = studies.map(s =>
      `  - ${s.citation || 'Unknown'}: ${s.overallJudgement || 'Not assessed'}`
    ).join('\n')

    const prompt = `You are a strict systematic review methodology expert following PRISMA 2020.
Reviewing Step 7 (Quality Assessment).

Research Title  : ${r?.data?.setup?.title || 'Unknown'}
Review Type     : ${r?.data?.setup?.reviewTypeLabel || 'Unknown'}
Studies included: ${studies.length}

Quality Assessment Tool: ${toolDetails?.fullLabel || customTool || 'Not selected'}
Appropriate for        : ${toolDetails?.forTypes || 'Unknown'}

Studies assessed:
${studySummary || '  None recorded'}

High/critical risk studies: ${highRiskCount} of ${studies.length}
Overall judgement: ${overallJudgement}

Summary: ${summary}

High-risk study handling: ${highRiskHandling || 'Not described'}

Notes: ${notes || 'None'}

Check per PRISMA 2020:
1. Is the selected quality assessment tool appropriate for the study designs included?
   (RCTs → ROB-2, observational → ROBINS-I/Newcastle-Ottawa, qualitative → CASP, SRs → AMSTAR-2)
2. Have all ${studies.length} included studies been assessed?
3. Is risk of bias assessed at both study level and outcome level where applicable?
4. Are high/critical risk studies (${highRiskCount}) handled appropriately in the synthesis plan?
5. Is the overall quality judgement reasonable given the individual assessments?
6. Will the quality assessment be reported transparently per PRISMA 2020 Items 12 and 22?

End with exactly one of:
VERDICT: APPROVED
VERDICT: NEEDS WORK`

    try {
      const res = await fetch('http://localhost:8000/review/step', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ prompt })
      })
      const data   = await res.json()
      const result = {
        stepNumber: 7,
        stepLabel:  'Quality Assessment',
        verdict:    data.verdict,
        feedback:   data.feedback,
        timestamp:  Date.now(),
      }
      setReviewResult(result)
      if (id) saveStepReview(id, 7, result)
    } catch {
      setReviewResult({ verdict: 'ERROR', feedback: 'Could not connect to API.', timestamp: Date.now() })
    }
    setReviewing(false)
  }

  const confirmComplete = () => {
    saveData()
    const id = sessionStorage.getItem('active_research_id')
    if (id) markStepComplete(id, 7)
    router.push('/extraction')
  }

  return (
    <main className="min-h-screen bg-gray-950 text-white px-4 py-10">
      <div className="max-w-2xl mx-auto space-y-6">

        <div>
          <p className="text-blue-400 text-xs font-medium uppercase tracking-widest mb-1">Step 7 of 9</p>
          <h1 className="text-2xl font-bold mb-1">Quality Assessment</h1>
          <p className="text-gray-400 text-sm">
            Assess the risk of bias and methodological quality of your included studies.
            The tool must match the study designs in your review.
          </p>
        </div>

        {/* Tabs */}
        <div className="flex gap-2 flex-wrap">
          {['tool', 'studies', 'summary'].map(tab => (
            <button key={tab} onClick={() => setActiveTab(tab)}
              className={`px-4 py-2 rounded-xl text-sm font-medium transition capitalize ${
                activeTab === tab ? 'bg-blue-600 text-white' : 'bg-gray-900 text-gray-400 hover:text-white border border-gray-800'
              }`}>
              {tab === 'studies' ? `Studies (${studies.length})` : tab}
            </button>
          ))}
        </div>

        {/* ── Tool tab ── */}
        {activeTab === 'tool' && (
          <div className="space-y-4">
            <div className="bg-gray-800 border border-gray-700 rounded-xl px-4 py-3">
              <p className="text-gray-400 text-xs leading-relaxed">
                Select the tool that matches your included study designs.
                Using the wrong tool is a common reason for rejection at Q1 journals.
              </p>
            </div>

            <div className="space-y-2">
              {QUALITY_TOOLS.map(tool => (
                <button key={tool.id}
                  onClick={() => { setSelectedTool(tool.id); setReviewResult(null) }}
                  className={`w-full px-5 py-4 rounded-xl border text-left transition ${
                    selectedTool === tool.id
                      ? 'border-blue-500 bg-blue-950/60'
                      : 'border-gray-700 bg-gray-900 hover:border-gray-500'
                  }`}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex-1">
                      <p className="text-white font-medium text-sm">{tool.label}</p>
                      <p className="text-gray-400 text-xs mt-0.5">{tool.fullLabel}</p>
                      <p className="text-blue-400 text-xs mt-1">For: {tool.forTypes}</p>
                    </div>
                    {selectedTool === tool.id && (
                      <span className="text-blue-400 shrink-0">✓</span>
                    )}
                  </div>
                  {selectedTool === tool.id && tool.domains.length > 0 && (
                    <div className="mt-3 pt-3 border-t border-gray-700">
                      <p className="text-gray-500 text-xs mb-1">Assessment domains:</p>
                      <div className="flex flex-wrap gap-1">
                        {tool.domains.map(d => (
                          <span key={d} className="text-xs bg-gray-800 text-gray-300 px-2 py-0.5 rounded-lg">{d}</span>
                        ))}
                      </div>
                    </div>
                  )}
                </button>
              ))}
            </div>

            {selectedTool === 'custom' && (
              <div>
                <label className="block text-xs text-gray-400 mb-1">Specify tool name</label>
                <input type="text" value={customTool}
                  onChange={e => setCustomTool(e.target.value)}
                  placeholder="e.g. JBI Critical Appraisal Tool"
                  className="w-full bg-gray-800 border border-gray-700 rounded-xl px-3 py-2.5 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-blue-500"
                />
              </div>
            )}
          </div>
        )}

        {/* ── Studies tab ── */}
        {activeTab === 'studies' && (
          <div className="space-y-4">
            {!selectedTool && (
              <div className="bg-yellow-950 border border-yellow-800 rounded-xl px-4 py-3">
                <p className="text-yellow-300 text-xs">⚠ Select a quality assessment tool first (Tool tab).</p>
              </div>
            )}

            {selectedTool && (
              <>
                <div className="bg-gray-800 border border-gray-700 rounded-xl px-4 py-3">
                  <p className="text-gray-400 text-xs">
                    Using: <span className="text-white font-medium">{toolDetails?.label || customTool}</span> —
                    Add each included study and rate it across the domains.
                  </p>
                </div>

                <div className="space-y-3">
                  {studies.map(study => (
                    <StudyRow
                      key={study.id}
                      study={study}
                      tool={toolDetails}
                      onUpdate={updated => updateStudy(study.id, updated)}
                      onRemove={() => removeStudy(study.id)}
                    />
                  ))}
                </div>

                <button onClick={addStudy}
                  className="w-full bg-gray-900 border border-gray-700 hover:border-blue-500 text-gray-300 hover:text-white text-sm font-medium py-3 rounded-xl transition">
                  + Add Study
                </button>

                {studies.length > 0 && (
                  <div className="bg-gray-900 border border-gray-800 rounded-xl px-4 py-3">
                    <div className="flex justify-between text-xs text-gray-400 mb-2">
                      <span>Studies assessed</span>
                      <span className="text-white font-medium">{studies.length}</span>
                    </div>
                    <div className="flex justify-between text-xs text-gray-400 mb-2">
                      <span>High / critical risk</span>
                      <span className={highRiskCount > 0 ? 'text-red-400 font-medium' : 'text-green-400 font-medium'}>
                        {highRiskCount}
                      </span>
                    </div>
                    <div className="flex justify-between text-xs text-gray-400">
                      <span>Low / moderate risk</span>
                      <span className="text-green-400 font-medium">{studies.length - highRiskCount}</span>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* ── Summary tab ── */}
        {activeTab === 'summary' && (
          <div className="space-y-4">
            <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4">
              <div>
                <label className="block text-xs text-gray-400 mb-1">
                  Overall quality judgement <span className="text-red-400">*</span>
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {OVERALL_JUDGEMENTS.map(j => (
                    <button key={j} onClick={() => { setOverallJudgement(j); setReviewResult(null) }}
                      className={`px-3 py-2.5 rounded-xl border text-left text-sm transition ${
                        overallJudgement === j
                          ? j.includes('low') ? 'border-green-500 bg-green-950/60 text-green-200'
                          : j.includes('moderate') ? 'border-yellow-500 bg-yellow-950/60 text-yellow-200'
                          : 'border-red-500 bg-red-950/60 text-red-200'
                          : 'border-gray-700 bg-gray-800 text-gray-400 hover:border-gray-500'
                      }`}>
                      {j}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs text-gray-400 mb-1">
                  Quality assessment summary <span className="text-red-400">*</span>
                </label>
                <textarea value={summary}
                  onChange={e => { setSummary(e.target.value); setReviewResult(null) }}
                  rows={4}
                  placeholder="Summarise the quality of the included studies. Describe the overall risk of bias and how it may affect your conclusions..."
                  className="w-full bg-gray-800 border border-gray-700 rounded-xl px-3 py-2 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-blue-500 resize-none"
                />
              </div>

              {highRiskCount > 0 && (
                <div>
                  <label className="block text-xs text-gray-400 mb-1">
                    How will high-risk studies be handled in the synthesis?
                  </label>
                  <textarea value={highRiskHandling}
                    onChange={e => { setHighRiskHandling(e.target.value); setReviewResult(null) }}
                    rows={3}
                    placeholder="e.g. Sensitivity analysis excluding high-risk studies; results presented separately; limitations acknowledged..."
                    className="w-full bg-gray-800 border border-gray-700 rounded-xl px-3 py-2 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-blue-500 resize-none"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs text-gray-400 mb-1">Notes</label>
                <textarea value={notes}
                  onChange={e => setNotes(e.target.value)}
                  rows={2}
                  placeholder="Any additional observations about study quality..."
                  className="w-full bg-gray-800 border border-gray-700 rounded-xl px-3 py-2 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-blue-500 resize-none"
                />
              </div>
            </div>
          </div>
        )}

        {/* Checklist */}
        {hasMinData && (
          <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4">
            <div>
              <h2 className="text-sm font-medium text-white mb-1">Step 7 — Researcher Checklist</h2>
              <p className="text-gray-500 text-xs">Confirm each item before requesting Claude's review.</p>
            </div>
            <div className="space-y-3">
              {[
                { key: 'toolSelected',       label: `I confirm ${toolDetails?.label || customTool} is the appropriate tool for the study designs included in my review` },
                { key: 'allStudiesAssessed', label: `All ${studies.length} included studies have been assessed for risk of bias` },
                { key: 'summaryWritten',     label: 'The quality assessment summary accurately reflects the individual study assessments' },
                { key: 'highRiskAddressed',  label: highRiskCount > 0
                    ? `I have described how the ${highRiskCount} high/critical risk studies will be handled in the synthesis`
                    : 'No high or critical risk studies were identified — confirmed' },
                { key: 'judgementRecorded',  label: `The overall quality judgement (${overallJudgement}) is consistent with the individual assessments` },
              ].map(item => (
                <div key={item.key} onClick={() => toggleCheck(item.key)}
                  className={`flex items-start gap-3 p-3 rounded-xl border cursor-pointer transition ${
                    checks[item.key] ? 'border-green-700 bg-green-950/40' : 'border-gray-700 bg-gray-800 hover:border-gray-500'
                  }`}>
                  <div className={`w-5 h-5 rounded border-2 flex items-center justify-center shrink-0 mt-0.5 transition ${
                    checks[item.key] ? 'border-green-500 bg-green-500' : 'border-gray-500'
                  }`}>
                    {checks[item.key] && <span className="text-white text-xs">✓</span>}
                  </div>
                  <p className={`text-sm leading-relaxed ${checks[item.key] ? 'text-green-200' : 'text-gray-300'}`}>
                    {item.label}
                  </p>
                </div>
              ))}
            </div>
            {!allChecked && (
              <p className="text-gray-600 text-xs">Complete all checklist items to request Claude's review.</p>
            )}
          </div>
        )}

        {/* Claude review */}
        {canReview && (
          <div className="space-y-4">
            {reviewResult && (
              <div className={`rounded-2xl border p-5 space-y-3 ${
                reviewResult.verdict === 'APPROVED'   ? 'bg-green-950/40 border-green-700' :
                reviewResult.verdict === 'NEEDS WORK' ? 'bg-yellow-950/40 border-yellow-700' :
                'bg-red-950/40 border-red-800'
              }`}>
                <div className="flex items-center justify-between">
                  <p className="text-sm font-medium text-white">Claude Review — Step 7</p>
                  <span className={`text-xs font-bold px-3 py-1 rounded-full ${
                    reviewResult.verdict === 'APPROVED'   ? 'bg-green-800 text-green-200' :
                    reviewResult.verdict === 'NEEDS WORK' ? 'bg-yellow-800 text-yellow-200' :
                    'bg-red-800 text-red-200'
                  }`}>{reviewResult.verdict}</span>
                </div>
                <div className="bg-gray-900 rounded-xl p-4 max-h-64 overflow-y-auto">
                  <pre className="text-gray-300 text-xs leading-relaxed whitespace-pre-wrap font-sans">
                    {reviewResult.feedback}
                  </pre>
                </div>
                {reviewResult.verdict === 'NEEDS WORK' && (
                  <button onClick={requestReview} disabled={reviewing}
                    className="text-xs text-gray-500 hover:text-white transition">
                    {reviewing ? 'Reviewing...' : '↺ Edit above and request another review'}
                  </button>
                )}
              </div>
            )}

            {!reviewResult && (
              <button onClick={requestReview} disabled={reviewing}
                className="w-full bg-purple-700 hover:bg-purple-600 disabled:opacity-50 text-white font-medium py-3 rounded-xl text-sm transition">
                {reviewing ? 'Claude is reviewing...' : '🔍 Request Claude Review →'}
              </button>
            )}

            {reviewResult?.verdict === 'APPROVED' && (
              <button onClick={confirmComplete}
                className="w-full bg-green-600 hover:bg-green-500 text-white font-medium py-3 rounded-xl text-sm transition">
                Confirm & Continue to Data Extraction →
              </button>
            )}

            {reviewResult?.verdict === 'NEEDS WORK' && (
              <div className="bg-yellow-950 border border-yellow-800 rounded-xl px-4 py-3">
                <p className="text-yellow-300 text-xs leading-relaxed">
                  ⚠ Claude has flagged issues that must be resolved before continuing.
                  Edit the fields above to address the feedback, then request another review.
                </p>
              </div>
            )}
          </div>
        )}

        <button onClick={() => router.push('/screening')}
          className="w-full bg-gray-900 border border-gray-800 hover:border-gray-600 text-gray-400 hover:text-white text-sm font-medium py-3 rounded-2xl transition">
          ← Back to Screening
        </button>

      </div>
    </main>
  )
}