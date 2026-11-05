'use client'
import { useState, useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { getResearch, saveStepReview, buildFinalReviewPrompt } from '../lib/researchStore'
import { getTypeMeta } from '../lib/stepRegistry'
import { API_BASE } from '../lib/apiBase'

export default function FinalReviewPage() {
  const [research, setResearch]     = useState(null)
  const [typeMeta, setTypeMeta]     = useState(null)
  const [reviewing, setReviewing]   = useState(false)
  const [reviewResult, setReviewResult] = useState(null)
  const [loading, setLoading]       = useState(true)
  const [showSubmissionFiles, setShowSubmissionFiles] = useState(false)
  const [selectedFiles, setSelectedFiles] = useState({})
  const [bulkDownloading, setBulkDownloading] = useState(false)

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
    setTypeMeta(getTypeMeta(r.researchTypeKey || 'SYSTEMATIC_REVIEW'))

    // Restore previous final review if exists
    if (r.reviews?.final) setReviewResult(r.reviews.final)

    setLoading(false)
  }, [])

  // ── Submission package downloads ────────────────────────────
  // Merges the researcher's final Step 13 (packager) content with the
  // Step 11-12 (reporting) content it's built from, so a download works
  // even if the researcher never revisited Step 13 after editing Step 11.
  const buildPackagePayload = () => {
    const pkg = research?.data?.packager  || {}
    const rep = research?.data?.reporting || {}
    const isRCTPayload = research?.researchTypeKey === 'RCT' || research?.researchTypeKey === 'RCT_COMPLETED'
    return {
      research_type:       research?.researchTypeKey || 'SYSTEMATIC_REVIEW',
      manuscript_sections: (pkg.manuscript_sections && Object.keys(pkg.manuscript_sections).length)
        ? pkg.manuscript_sections : (rep.sections || {}),
      cover_letter:        pkg.cover_letter   || rep.coverLetter   || '',
      target_journal:      pkg.target_journal || rep.targetJournal || '',
      flow_diagram:        isRCTPayload
        ? ((pkg.rct_flow_diagram && Object.keys(pkg.rct_flow_diagram).length) ? pkg.rct_flow_diagram : (rep.rctFlow || {}))
        : ((pkg.flow_diagram && Object.keys(pkg.flow_diagram).length) ? pkg.flow_diagram : (rep.flow || {})),
      author_checklist:    (pkg.author_checklist?.length ? pkg.author_checklist : (rep.authorChecklistItems || rep.prismaChecklistItems)) || [],
      // Full per-item checklist (with status) so the packaged PDF lists every
      // item AND the "N of M items addressed" count line (markdown_from_full_checklist,
      // api.py), matching the Step-14 submission download. reporting persists
      // prismaChecklistFull; without this the package PDF dropped the count line.
      author_checklist_full: (pkg.author_checklist_full?.length ? pkg.author_checklist_full : (rep.authorChecklistFull || rep.prismaChecklistFull)) || [],
      search:              research?.data?.search  || null,
      rob_data:            research?.data?.quality || null,
    }
  }

  // vFINAL Excel uses a different payload shape (research/screening/access/
  // extraction), matching extraction/page.js's buildVFinalPayload().
  const buildVFinalPayload = () => {
    const ext = research?.data?.extraction || {}
    const studies = ext.studies || []
    return {
      research: {
        title: research?.title || 'Untitled research',
        review_type: typeMeta?.label || research?.researchTypeKey || 'Systematic Review',
        // Reporting standard for this type (e.g. "PRISMA-ScR 2018") so the vFINAL
        // Screening sheet names the correct standard instead of a hardcoded one.
        standard: typeMeta?.checklist || 'PRISMA 2020',
      },
      // `source` is the Source DATABASE column; s.source is the AI-draft
      // provenance (abstract / full text / title only), NOT a database, so
      // record 'N/A' — same fix as extraction/page.js (commit 190b7de) rather
      // than mislabelling the provenance as a database in the vFINAL sheet.
      screening: studies.map((s, i) => ({
        id: i + 1, citation: s.citation || `Study ${i + 1}`, source: 'N/A',
        ta_decision: 'Include', ft_decision: 'Include', exclusion_reason: '',
      })),
      access: studies.map((s, i) => ({
        id: i + 1, citation: s.citation || `Study ${i + 1}`,
        access_status: s.access_status || '', source_url: s.source_url || '', date_obtained: s.date_obtained || '',
      })),
      extraction: {
        fields: ext.fields || [],
        studies: studies.map((s, i) => ({ id: i + 1, citation: s.citation || `Study ${i + 1}`, values: s.values || {} })),
      },
    }
  }

  const downloadFile = async (url, payload, filename) => {
    try {
      const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const blob = await res.blob()
      const objUrl = URL.createObjectURL(blob)
      const a = document.createElement('a'); a.href = objUrl; a.download = filename; a.click(); URL.revokeObjectURL(objUrl)
    } catch {
      alert(`Could not download ${filename}. Make sure the step it depends on has been completed.`)
    }
  }

  // RCT has no literature search, risk-of-bias assessment of other studies,
  // or multi-study data extraction — those are systematic-review-specific
  // deliverables, so they're omitted from the RCT submission package.
  const isRCT = research?.researchTypeKey === 'RCT'
  const isRctCompleted = research?.researchTypeKey === 'RCT_COMPLETED'
  const isUmbrella = research?.researchTypeKey === 'UMBRELLA_REVIEW'
  const isScoping = research?.researchTypeKey === 'SCOPING_REVIEW'
  const isCohort = research?.researchTypeKey === 'COHORT_STUDY'
  const isMeta = research?.researchTypeKey === 'META_ANALYSIS'
  const checklistShortLabel = isUmbrella ? 'PRIOR' : isScoping ? 'PRISMA-ScR' : isCohort ? 'STROBE' : 'PRISMA'
  const checklistFullLabel  = isUmbrella ? 'PRIOR 2022' : isScoping ? 'PRISMA-ScR 2018' : isCohort ? 'STROBE 2007' : isMeta ? 'PRISMA 2020 + MOOSE' : 'PRISMA 2020'
  const submissionFiles = isRctCompleted ? [
    { key: 'manuscript',      label: 'Manuscript',               ext: '.docx', icon: '📄', url: `${API_BASE}/packager/manuscript`,      filename: 'Manuscript.docx',          build: buildPackagePayload },
    { key: 'cover_letter',    label: 'Cover Letter',              ext: '.docx', icon: '✉️', url: `${API_BASE}/packager/cover_letter`,    filename: 'Cover_Letter.docx',        build: buildPackagePayload },
    { key: 'checklist',       label: 'CONSORT 2025 Checklist',    ext: '.pdf',  icon: '✅', url: `${API_BASE}/packager/checklist`,       filename: 'CONSORT_Checklist.pdf',    build: buildPackagePayload },
    { key: 'flow_diagram',    label: 'CONSORT Participant Flow Diagram', ext: '.png', icon: '📊', url: `${API_BASE}/packager/flow_diagram`, filename: 'CONSORT_Flow_Diagram.png', build: buildPackagePayload },
  ] : isRCT ? [
    { key: 'manuscript',      label: 'Manuscript',               ext: '.docx', icon: '📄', url: `${API_BASE}/packager/manuscript`,      filename: 'Manuscript.docx',          build: buildPackagePayload },
    { key: 'cover_letter',    label: 'Cover Letter',              ext: '.docx', icon: '✉️', url: `${API_BASE}/packager/cover_letter`,    filename: 'Cover_Letter.docx',        build: buildPackagePayload },
    { key: 'checklist',       label: 'SPIRIT 2025 Checklist',     ext: '.pdf',  icon: '✅', url: `${API_BASE}/packager/checklist`,       filename: 'SPIRIT_Checklist.pdf',     build: buildPackagePayload },
    { key: 'flow_diagram',    label: 'Participant Flow Diagram',  ext: '.png',  icon: '📊', url: `${API_BASE}/packager/flow_diagram`,    filename: 'Participant_Flow_Diagram.png', build: buildPackagePayload },
  ] : isScoping ? [
    { key: 'manuscript',      label: 'Manuscript',               ext: '.docx', icon: '📄', url: `${API_BASE}/packager/manuscript`,      filename: 'Manuscript.docx',          build: buildPackagePayload },
    { key: 'cover_letter',    label: 'Cover Letter',              ext: '.docx', icon: '✉️', url: `${API_BASE}/packager/cover_letter`,    filename: 'Cover_Letter.docx',        build: buildPackagePayload },
    { key: 'checklist',       label: `${checklistFullLabel} Checklist`,     ext: '.pdf',  icon: '✅', url: `${API_BASE}/packager/checklist`,       filename: `${checklistShortLabel}_Checklist.pdf`,     build: buildPackagePayload },
    { key: 'flow_diagram',    label: `${checklistShortLabel} Flow Diagram`,       ext: '.png',  icon: '📊', url: `${API_BASE}/packager/flow_diagram`,    filename: `${checklistShortLabel}_Flow_Diagram.png`,  build: buildPackagePayload },
    { key: 'search_strategy', label: 'Search Strategy',           ext: '.docx', icon: '🔍', url: `${API_BASE}/packager/search_strategy`, filename: 'Search_Strategy.docx',     build: buildPackagePayload },
    { key: 'vfinal',          label: 'Charting Data (vFINAL)',    ext: '.xlsx', icon: '📈', url: `${API_BASE}/extraction/vfinal.xlsx`,   filename: 'vFINAL_Charting.xlsx',     build: buildVFinalPayload },
  ] : isCohort ? [
    { key: 'manuscript',      label: 'Manuscript',               ext: '.docx', icon: '📄', url: `${API_BASE}/packager/manuscript`,      filename: 'Manuscript.docx',          build: buildPackagePayload },
    { key: 'cover_letter',    label: 'Cover Letter',              ext: '.docx', icon: '✉️', url: `${API_BASE}/packager/cover_letter`,    filename: 'Cover_Letter.docx',        build: buildPackagePayload },
    { key: 'checklist',       label: `${checklistFullLabel} Checklist`,     ext: '.pdf',  icon: '✅', url: `${API_BASE}/packager/checklist`,       filename: `${checklistShortLabel}_Checklist.pdf`,     build: buildPackagePayload },
    { key: 'flow_diagram',    label: `${checklistShortLabel} Flow Diagram`,       ext: '.png',  icon: '📊', url: `${API_BASE}/packager/flow_diagram`,    filename: `${checklistShortLabel}_Flow_Diagram.png`,  build: buildPackagePayload },
    { key: 'vfinal',          label: 'Data Sources (vFINAL)',     ext: '.xlsx', icon: '📈', url: `${API_BASE}/extraction/vfinal.xlsx`,   filename: 'vFINAL_DataSources.xlsx',  build: buildVFinalPayload },
  ] : [
    { key: 'manuscript',      label: 'Manuscript',               ext: '.docx', icon: '📄', url: `${API_BASE}/packager/manuscript`,      filename: 'Manuscript.docx',          build: buildPackagePayload },
    { key: 'cover_letter',    label: 'Cover Letter',              ext: '.docx', icon: '✉️', url: `${API_BASE}/packager/cover_letter`,    filename: 'Cover_Letter.docx',        build: buildPackagePayload },
    { key: 'checklist',       label: `${checklistFullLabel} Checklist`,     ext: '.pdf',  icon: '✅', url: `${API_BASE}/packager/checklist`,       filename: `${checklistShortLabel}_Checklist.pdf`,     build: buildPackagePayload },
    { key: 'flow_diagram',    label: `${checklistShortLabel} Flow Diagram`,       ext: '.png',  icon: '📊', url: `${API_BASE}/packager/flow_diagram`,    filename: `${checklistShortLabel}_Flow_Diagram.png`,  build: buildPackagePayload },
    { key: 'search_strategy', label: 'Search Strategy',           ext: '.docx', icon: '🔍', url: `${API_BASE}/packager/search_strategy`, filename: 'Search_Strategy.docx',     build: buildPackagePayload },
    { key: 'rob_summary',     label: 'Risk-of-Bias Summary',      ext: '.png',  icon: '🚦', url: `${API_BASE}/packager/rob_summary`,     filename: 'Risk_of_Bias_Summary.png', build: buildPackagePayload },
    { key: 'vfinal',          label: 'Extraction Data (vFINAL)',  ext: '.xlsx', icon: '📈', url: `${API_BASE}/extraction/vfinal.xlsx`,   filename: 'vFINAL_Extraction.xlsx',   build: buildVFinalPayload },
  ]

  // ── Multi-select bulk download (ZIP) ────────────────────────
  const isSelected     = (key) => selectedFiles[key] !== false  // undefined = selected by default
  const toggleSelected = (key) => setSelectedFiles(prev => ({ ...prev, [key]: !isSelected(key) }))
  const allSelected    = submissionFiles.every(f => isSelected(f.key))
  const toggleSelectAll = () => {
    const next = {}
    submissionFiles.forEach(f => { next[f.key] = !allSelected })
    setSelectedFiles(next)
  }

  const downloadSelected = async () => {
    const chosen = submissionFiles.filter(f => isSelected(f.key))
    if (chosen.length === 0) return
    setBulkDownloading(true)
    const payload = { ...buildPackagePayload(), files: chosen.map(f => f.key) }
    if (chosen.some(f => f.key === 'vfinal')) payload.vfinal = buildVFinalPayload()
    try {
      const res = await fetch(`${API_BASE}/packager/submission_zip`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const blob = await res.blob()
      const objUrl = URL.createObjectURL(blob)
      const a = document.createElement('a'); a.href = objUrl; a.download = 'Submission_Package.zip'; a.click(); URL.revokeObjectURL(objUrl)
    } catch {
      alert('Could not download the submission package. Make sure the selected files\' steps have been completed.')
    }
    setBulkDownloading(false)
  }

  const runFinalReview = async () => {
    setReviewing(true)
    const id = sessionStorage.getItem('active_research_id')
    const r  = id ? getResearch(id) : null
    if (!r) { setReviewing(false); return }

    const prompt = buildFinalReviewPrompt(r)

    try {
      const res = await fetch(`${API_BASE}/review/step`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ prompt })
      })
      const data = await res.json()
      const feedback = data.feedback || ''
      const isReady = feedback.includes('READY FOR SUBMISSION') && !feedback.includes('NOT YET READY')
      const verdict = isReady ? 'READY FOR SUBMISSION' : 'NOT YET READY'
      const result = {
  verdict,
  feedback,
  timestamp: Date.now(),
}
      setReviewResult(result)
      if (id) saveStepReview(id, 'final', result)
    } catch {
      setReviewResult({
        verdict:  'ERROR',
        feedback: 'Could not connect to API. Make sure the API server is reachable.',
        timestamp: Date.now(),
      })
    }
    setReviewing(false)
  }

  if (loading) return (
    <main className="min-h-screen bg-gray-950 text-white flex items-center justify-center">
      <p className="text-gray-400">Loading...</p>
    </main>
  )

  const verdictConfig = {
    'READY FOR SUBMISSION': {
      border:  'border-green-700',
      bg:      'bg-green-950/40',
      badge:   'bg-green-800 text-green-200',
      icon:    '✓',
      title:   'Ready for Submission',
      message: 'Claude has reviewed all steps holistically and found your research meets the required standards. You may proceed to assemble your final submission package.',
    },
    'NOT YET READY': {
      border:  'border-yellow-700',
      bg:      'bg-yellow-950/40',
      badge:   'bg-yellow-800 text-yellow-200',
      icon:    '⚠',
      title:   'Not Yet Ready',
      message: 'Claude identified issues that should be addressed before submission. Review the feedback below, go back to the relevant steps to make corrections, then re-run this review.',
    },
    'ERROR': {
      border:  'border-red-800',
      bg:      'bg-red-950/40',
      badge:   'bg-red-800 text-red-200',
      icon:    '✕',
      title:   'Review Error',
      message: 'Could not connect to the review service.',
    },
  }

  return (
    <main className="min-h-screen bg-gray-950 text-white px-4 py-10">
      <div className="max-w-2xl mx-auto space-y-6">

        {/* Header */}
        <div>
          <p className="text-purple-400 text-xs font-medium uppercase tracking-widest mb-1">
            Final Peer Review
          </p>
          <h1 className="text-2xl font-bold mb-1">
            Full {typeMeta?.label} Check
          </h1>
          <p className="text-gray-400 text-sm">
            Claude will now review your entire research holistically — checking consistency
            across all steps, {typeMeta?.checklist} compliance, and whether the work is ready for submission.
            This is not a summary of individual steps; it is an honest academic verdict on
            the complete research.
          </p>
        </div>

        {/* What this review checks */}
        <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-3">
          <h2 className="text-sm font-medium text-white">What Claude checks in this review</h2>
          <div className="space-y-2">
            {(isRctCompleted ? [
              'Consistency across all steps — does the completed-trial report tell a coherent story?',
              'PICO/trial objectives match the eligibility, interventions, and outcomes reported',
              'Participant flow is internally consistent and reconciles with the numbers analysed',
              'Each outcome is reported per group with an effect estimate and its precision (95% CI)',
              'Harms are reported for each group; the analysis matches the pre-specified plan',
              'No contradictions between steps',
              `All ${typeMeta?.checklist} reporting items addressed`,
              'All limitations, potential bias, and generalisability disclosed',
              'Report is ready for submission to a Q1 journal',
            ] : isRCT ? [
              'Consistency across all steps — does the protocol tell a coherent story?',
              'PICO/trial objectives match the eligibility criteria, interventions, and outcomes',
              'Sample size calculation is consistent with the planned participant flow diagram',
              'Randomisation and allocation concealment are consistent with the blinding plan',
              'Statistical analysis plan matches the defined outcomes',
              'No contradictions between steps',
              `All ${typeMeta?.checklist} reporting items addressed`,
              'All limitations properly disclosed',
              'Protocol is ready for submission to a Q1 journal',
            ] : isCohort ? [
              'Consistency across all steps — does the cohort study tell a coherent story?',
              'PECO (exposure and outcome) matches the study design, participants, and follow-up',
              'Confounders are identified with a stated control method; residual confounding acknowledged',
              'Statistical methods are appropriate for cohort data (e.g. Cox, logistic, Poisson)',
              'Selection, information, and confounding bias are assessed',
              'No contradictions between steps',
              `All ${typeMeta?.checklist} reporting items addressed`,
              'All limitations properly disclosed',
              'Study is ready for submission to a Q1 journal',
            ] : [
              'Consistency across all steps — does the research tell a coherent story?',
              isScoping ? 'PCC matches the search terms and charting criteria' : 'PICO matches the search keywords and screening criteria',
              'Synthesis method is appropriate for the research question',
              `${checklistShortLabel} flow diagram counts are consistent with screening steps`,
              'No contradictions between steps',
              `All ${typeMeta?.checklist} reporting items addressed`,
              'All limitations properly disclosed',
              'Research is ready for submission to a Q1 journal',
            ]).map((item, i) => (
              <div key={i} className="flex gap-2 items-start">
                <span className="text-purple-400 text-xs shrink-0 mt-0.5">→</span>
                <p className="text-gray-300 text-xs leading-relaxed">{item}</p>
              </div>
            ))}
          </div>
        </div>

        {/* Research summary */}
        <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-3">
          <h2 className="text-sm font-medium text-white">Research being reviewed</h2>
          <div className="space-y-2">
            <div className="flex gap-3">
              <span className="text-gray-500 text-xs w-24 shrink-0">Title</span>
              <span className="text-gray-200 text-xs leading-relaxed">{research?.title || 'Unknown'}</span>
            </div>
            <div className="flex gap-3">
              <span className="text-gray-500 text-xs w-24 shrink-0">Type</span>
              <span className="text-gray-200 text-xs">{typeMeta?.label}</span>
            </div>
            <div className="flex gap-3">
              <span className="text-gray-500 text-xs w-24 shrink-0">Checklist</span>
              <span className="text-gray-200 text-xs">{typeMeta?.checklist}</span>
            </div>
            <div className="flex gap-3">
              <span className="text-gray-500 text-xs w-24 shrink-0">Steps done</span>
              <span className="text-gray-200 text-xs">{research?.completedSteps?.length || 0} completed</span>
            </div>
          </div>
        </div>

        {/* Review result */}
        {reviewResult && (() => {
          const cfg = verdictConfig[reviewResult.verdict] || verdictConfig['ERROR']
          return (
            <div className={`rounded-2xl border p-5 space-y-4 ${cfg.border} ${cfg.bg}`}>
              <div className="flex items-center justify-between">
                <span className={`text-xs font-bold px-3 py-1.5 rounded-full ${cfg.badge}`}>
                  {cfg.icon} {cfg.title}
                </span>
                <span className="text-xs text-gray-500">
                  {new Date(reviewResult.timestamp).toLocaleString()}
                </span>
              </div>
              <p className={`text-xs leading-relaxed ${
                reviewResult.verdict === 'READY FOR SUBMISSION' ? 'text-green-300' :
                reviewResult.verdict === 'NOT YET READY' ? 'text-yellow-300' :
                'text-red-300'
              }`}>
                {cfg.message}
              </p>
              {reviewResult.feedback && (
                <div className="bg-gray-900 rounded-xl p-4 max-h-96 overflow-y-auto">
                  <pre className="text-gray-300 text-xs leading-relaxed whitespace-pre-wrap font-sans">
                    {reviewResult.feedback}
                  </pre>
                </div>
              )}
            </div>
          )
        })()}

        {/* Submission files — available once a final review has run */}
        {reviewResult && !showSubmissionFiles && (
          <button
            onClick={() => setShowSubmissionFiles(true)}
            className="w-full bg-gray-800 hover:bg-gray-700 border border-gray-700 text-white font-medium py-4 rounded-2xl text-sm transition">
            📦 Download Submission Files
          </button>
        )}

        {reviewResult && showSubmissionFiles && (
          <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4">
            <div>
              <h2 className="text-sm font-medium text-white mb-1">📦 Submission Files</h2>
              <p className="text-gray-500 text-xs">
                {reviewResult.verdict === 'READY FOR SUBMISSION'
                  ? `Everything a researcher typically needs to submit ${isRCT ? 'an RCT protocol' : isUmbrella ? 'an umbrella review' : isScoping ? 'a scoping review' : isCohort ? 'a cohort study' : 'a systematic review'} to a journal. Choose whatever you still need — you may have already downloaded some of these in earlier steps.`
                  : 'Available now for your records, but Claude has not yet marked this research ready — check the feedback above before submitting anywhere.'}
              </p>
            </div>

            <button
              onClick={toggleSelectAll}
              className="text-xs text-blue-400 hover:text-blue-300 transition">
              {allSelected ? 'Deselect all' : 'Select all'}
            </button>

            <div className="space-y-2">
              {submissionFiles.map(file => (
                <div key={file.key} className={`border rounded-xl px-4 py-3 flex items-center justify-between gap-4 transition ${
                  isSelected(file.key) ? 'bg-gray-800 border-gray-700' : 'bg-gray-900 border-gray-800 opacity-60'
                }`}>
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      onClick={() => toggleSelected(file.key)}
                      className={`w-5 h-5 rounded border-2 flex items-center justify-center shrink-0 cursor-pointer transition ${
                        isSelected(file.key) ? 'border-blue-500 bg-blue-500' : 'border-gray-500'
                      }`}>
                      {isSelected(file.key) && <span className="text-white text-xs">✓</span>}
                    </div>
                    <span className="text-lg shrink-0">{file.icon}</span>
                    <p className="text-white text-sm font-medium truncate">{file.label} <span className="text-gray-500 font-normal">({file.ext})</span></p>
                  </div>
                  <button
                    onClick={() => downloadFile(file.url, file.build(), file.filename)}
                    className="bg-gray-700 hover:bg-gray-600 text-white text-xs font-medium px-4 py-2 rounded-xl transition shrink-0">
                    ↓ Download
                  </button>
                </div>
              ))}
            </div>

            <button
              onClick={downloadSelected}
              disabled={bulkDownloading || submissionFiles.every(f => !isSelected(f.key))}
              className="w-full bg-blue-700 hover:bg-blue-600 disabled:opacity-50 text-white font-medium py-3 rounded-xl text-sm transition">
              {bulkDownloading
                ? 'Building ZIP...'
                : `⬇ Download Selected (${submissionFiles.filter(f => isSelected(f.key)).length}) as ZIP`}
            </button>
          </div>
        )}

        {/* Run / re-run button */}
        <button
          onClick={runFinalReview}
          disabled={reviewing}
          className="w-full bg-purple-700 hover:bg-purple-600 disabled:opacity-50 text-white font-medium py-4 rounded-2xl text-sm transition">
          {reviewing
            ? 'Claude is reviewing your research...'
            : reviewResult
            ? '↺ Re-run Final Peer Review'
            : '★ Run Final Peer Review'}
        </button>

        {reviewing && (
          <div className="flex items-center gap-3 justify-center">
            <div className="w-4 h-4 border-2 border-purple-400 border-t-transparent rounded-full animate-spin" />
            <p className="text-purple-400 text-xs">
              Reviewing all {research?.completedSteps?.length} steps holistically...
            </p>
          </div>
        )}

        <button
          onClick={() => router.push('/playbook')}
          className="w-full bg-gray-900 border border-gray-800 hover:border-gray-600 text-gray-400 hover:text-white text-sm font-medium py-3 rounded-2xl transition">
          ← Back to Steps
        </button>

      </div>
    </main>
  )
}