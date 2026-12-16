'use client'
import { getStepsForType, getTypeMeta } from '../lib/stepRegistry'
import { useState, useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import {
  getResearch,
  saveStepData,
  markStepComplete,
  saveStepReview,
} from '../lib/researchStore'
import { API_BASE } from '../lib/apiBase'

// Which step number this page (/quality) is, per research type.
// SR & Cohort Study: step 9. Meta-Analysis: step 8. Umbrella Review: step 7.
// (Scoping Review doesn't use this page at all — no quality assessment per PRISMA-ScR.)
function getQualityStepNumber(researchTypeKey) {
  const steps = getStepsForType(researchTypeKey || 'SYSTEMATIC_REVIEW')
  const step = steps.find(s => s.page === '/quality')
  return step ? step.number : 9
}

const QUALITY_TOOLS = [
  {
    id:          'rob2',
    label:       'ROB-2',
    fullLabel:   'Revised Cochrane Risk of Bias Tool',
    forTypes:    'Randomised controlled trials (RCTs)',
    domains:     ['Randomisation process', 'Deviations from intervention', 'Missing outcome data', 'Measurement of the outcome', 'Selection of reported results'],
    // RoB 2's overall judgement has exactly three levels — "Low risk of
    // bias / Some concerns / High risk of bias" — with no "moderate" or
    // "critically high" (those are ROBINS-I grades). Override the shared
    // OVERALL_JUDGEMENTS fallback here so RoB 2 uses its own terminology
    // while ROBINS-I and other tools keep theirs.
    // RoB 2 DOMAIN judgements are exactly Low risk / Some concerns / High risk
    // (Cochrane Handbook ch. 8, §8.2.3, verified 2026-12-15). "No information"
    // is an answer to a SIGNALLING QUESTION, which the RoB 2 algorithm then
    // maps to one of the three judgements — it is not itself a domain
    // judgement (unlike ROBINS-I, where it is). A domain that cannot be judged
    // from an abstract is therefore rated "Some concerns" (or "High risk") with
    // the lack of information explained in the notes.
    judgements:        ['Low risk', 'Some concerns', 'High risk'],
    overallJudgements: ['Overall low risk', 'Some concerns', 'Overall high risk'],
  },
  {
    id:          'robins-i',
    label:       'ROBINS-I',
    fullLabel:   'Risk Of Bias In Non-randomised Studies of Interventions',
    forTypes:    'Non-randomised intervention studies',
    domains:     ['Confounding', 'Selection of participants', 'Classification of interventions', 'Deviations from interventions', 'Missing data', 'Measurement of outcomes', 'Selection of reported results'],
    // ROBINS-I has its OWN scale (Sterne et al. 2016, BMJ i4919): Low / Moderate
    // / Serious / Critical / No information — it does NOT use RoB 2's "Some
    // concerns"/"High risk" language. Without these the tool fell back to the
    // RoB-2-flavoured JUDGEMENTS/OVERALL_JUDGEMENTS, which is a methodological
    // error (a reviewer cannot map "Some concerns" onto a ROBINS-I domain).
    // Overall is one of the four risk levels; "No information" is a domain-level
    // response for a domain that cannot be judged (e.g. from an abstract only).
    judgements:        ['Low risk', 'Moderate risk', 'Serious risk', 'Critical risk', 'No information'],
    overallJudgements: ['Low risk', 'Moderate risk', 'Serious risk', 'Critical risk'],
  },
  {
    // ROBINS-E (Higgins et al., Environ Int 2024;186:108602 — read from the PMC
    // full text, 2026-12-15): non-randomised follow-up studies of EXPOSURE
    // effects (e.g. cohort studies). Seven domains; domain and overall
    // judgements Low / Some concerns / High / Very high risk of bias.
    // "No information" is a signalling-question answer, not a judgement.
    id:          'robins-e',
    label:       'ROBINS-E',
    fullLabel:   'Risk Of Bias In Non-randomised Studies - of Exposures',
    forTypes:    'Non-randomised studies of exposure effects (e.g. cohort studies)',
    domains:     ['Confounding', 'Measurement of the exposure', 'Selection of participants into the study (or analysis)', 'Post-exposure interventions', 'Missing data', 'Measurement of the outcome', 'Selection of the reported result'],
    judgements:        ['Low risk of bias', 'Some concerns', 'High risk of bias', 'Very high risk of bias'],
    overallJudgements: ['Low risk of bias', 'Some concerns', 'High risk of bias', 'Very high risk of bias'],
  },
  {
    // CASP Qualitative Studies Checklist (casp-uk.net, 2024 PDF read
    // 2026-12-15): 10 questions, each answered Yes / No / Can't tell. CASP
    // gives no score; the overall line is the reviewer's summary, following
    // CASP's own advice that many "Can't tell" answers mean the findings
    // should be interpreted with caution.
    id:          'casp',
    label:       'CASP (qualitative)',
    fullLabel:   'Critical Appraisal Skills Programme — Qualitative Studies Checklist',
    forTypes:    'Qualitative studies',
    domains:     ['1. Clear statement of aims', '2. Qualitative methodology appropriate', '3. Research design appropriate', '4. Recruitment strategy appropriate', '5. Data collected in a way that addressed the issue', '6. Researcher-participant relationship considered', '7. Ethical issues considered', '8. Data analysis sufficiently rigorous', '9. Clear statement of findings', '10. Value of the research'],
    judgements:        ['Yes', 'No', "Can't tell"],
    overallJudgements: ['Findings trustworthy', 'Interpret with caution', 'Findings not trustworthy'],
    concern:           ['Findings not trustworthy'],
  },
  {
    // CASP Cohort Study Checklist (casp-uk.net, 2024 PDF read 2026-12-15):
    // questions 1-12 (5 and 6 have parts a/b), answered Yes / No / Can't tell.
    id:          'casp-cohort',
    label:       'CASP (cohort)',
    fullLabel:   'Critical Appraisal Skills Programme — Cohort Study Checklist',
    forTypes:    'Cohort studies',
    domains:     ['1. Clearly focused issue', '2. Cohort recruited in an acceptable way', '3. Exposure accurately measured', '4. Outcome accurately measured', '5a. Important confounders identified', '5b. Confounders accounted for in design/analysis', '6a. Follow-up complete enough', '6b. Follow-up long enough', '7. Results of the study (bottom line, RR, ARR)', '8. Results precise', '9. Results believable', '10. Applicable to the local population', '11. Fit with other available evidence', '12. Implications for practice'],
    judgements:        ['Yes', 'No', "Can't tell"],
    overallJudgements: ['Findings trustworthy', 'Interpret with caution', 'Findings not trustworthy'],
    concern:           ['Findings not trustworthy'],
  },
  {
    // Newcastle-Ottawa Scale (OHRI scale PDF read 2026-12-15): star system.
    // Cohort version — Selection: 4 items, max 1 star each (max 4); Comparability:
    // max 2 stars; Outcome: 3 items, max 1 star each (max 3). The case-control
    // version has Exposure (3 items) instead of Outcome. Total max 9 stars.
    // NOS itself defines NO good/fair/poor cut-off, so no total is labelled
    // "of concern" here; the researcher states any threshold used.
    id:          'newcastle-ottawa',
    label:       'Newcastle-Ottawa Scale',
    fullLabel:   'Newcastle-Ottawa Scale',
    forTypes:    'Observational studies (cohort and case-control)',
    domains:     ['Selection (max 4 stars)', 'Comparability (max 2 stars)', 'Outcome (cohort) / Exposure (case-control) (max 3 stars)'],
    domainJudgements: {
      'Selection (max 4 stars)': ['0 stars', '1 star', '2 stars', '3 stars', '4 stars'],
      'Comparability (max 2 stars)': ['0 stars', '1 star', '2 stars'],
      'Outcome (cohort) / Exposure (case-control) (max 3 stars)': ['0 stars', '1 star', '2 stars', '3 stars'],
    },
    overallJudgements: ['9/9 stars', '8/9 stars', '7/9 stars', '6/9 stars', '5/9 stars', '4/9 stars', '3/9 stars', '2/9 stars', '1/9 stars', '0/9 stars'],
    concern:           [],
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
    // AMSTAR-2 has 16 items (Shea et al., BMJ 2017); 7 are critical domains
    // (items 2, 4, 7, 9, 11, 13, 15). Item 13 — "account for RoB in individual
    // studies when interpreting/discussing the results" — is distinct from
    // item 12 ("Impact of risk of bias" on the meta-analysis) and is itself a
    // CRITICAL domain, so omitting it would let a review be over-rated.
    domains:     ['PICO components', 'Protocol registration', 'Study design justification', 'Search strategy', 'Duplicate selection', 'Data extraction', 'Excluded studies list', 'Study characteristics', 'Risk of bias', 'Funding sources', 'Meta-analysis methods', 'Impact of risk of bias', 'RoB considered in interpretation', 'Heterogeneity', 'Publication bias', 'Conflicts of interest'],
    // AMSTAR-2 rates each item Yes/Partial Yes/No — it does not use "risk"
    // language at all, and its overall rating is a confidence grade (High/
    // Moderate/Low/Critically low), not a risk-of-bias judgement. Reusing
    // the RoB-style options here would be methodologically wrong for the
    // tool most umbrella reviews use (PRIOR 2022 Item 11a asks for the method, not a named tool).
    judgements:        ['Yes', 'Partial Yes', 'No'],
    overallJudgements: ['High confidence', 'Moderate confidence', 'Low confidence', 'Critically low confidence'],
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

function StudyRow({ study, allTools, defaultToolId, onUpdate, onRemove }) {
  // Each study can override the review's default tool — real reviews often
  // mix designs (e.g. one RCT among mostly non-randomised studies), and
  // applying a single tool to every study is a real methodological error
  // (confirmed by the Final Peer Review catching ROBINS-I wrongly applied
  // to an RCT that needed RoB 2).
  const studyToolId = study.tool || defaultToolId
  const tool = allTools.find(t => t.id === studyToolId)
  const domains = tool?.domains || []
  const judgementOptions = tool?.judgements || JUDGEMENTS
  const overallJudgementOptions = tool?.overallJudgements || OVERALL_JUDGEMENTS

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
      <div className="flex items-center justify-between gap-3">
        <span className="text-gray-400 text-xs flex-1">Tool for this study</span>
        <select
          value={studyToolId || ''}
          onChange={e => onUpdate({ ...study, tool: e.target.value, domains: {} })}
          className="bg-gray-700 border border-gray-600 rounded-lg px-2 py-1 text-xs text-white focus:outline-none focus:border-blue-500"
        >
          {allTools.map(t => <option key={t.id} value={t.id}>{t.label}</option>)}
        </select>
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
                {(tool?.domainJudgements?.[domain] || judgementOptions).map(j => <option key={j} value={j}>{j}</option>)}
                {/* A value saved earlier that this tool does not allow (e.g. "No
                    information" for a RoB 2 domain) stays visible and flagged,
                    so it is re-judged rather than silently shown as blank. */}
                {study.domains?.[domain] && !(tool?.domainJudgements?.[domain] || judgementOptions).includes(study.domains[domain]) && (
                  <option value={study.domains[domain]} disabled>{study.domains[domain]} — not valid for {tool?.label}; choose again</option>
                )}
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
          {overallJudgementOptions.map(j => <option key={j} value={j}>{j}</option>)}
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
  // Umbrella reviews reach the AMSTAR-2 step (Step 7) BEFORE data extraction
  // (Step 8), so there are no extracted rows to inherit; seed the Studies list
  // straight from the connected Zotero collection instead.
  const [seedingZotero, setSeedingZotero] = useState(false)
  const [seedErr, setSeedErr]             = useState('')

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
  const [totalSteps, setTotalSteps]     = useState(13)

  const router = useRouter()
  const hasRun = useRef(false)

  // Build a one-line citation from a Zotero provenance record.
  const buildCitation = (p) => {
    const authors = Array.isArray(p.authors) ? p.authors : []
    const au = authors.slice(0, 3).join(', ') + (authors.length > 3 ? ' et al.' : '')
    const core = [au, p.year ? `(${p.year}).` : '', p.title ? `${p.title}.` : '']
      .filter(Boolean).join(' ').trim()
    return p.doi ? `${core} DOI: ${p.doi}` : core
  }

  // Seed the Studies list from the connected Zotero collection. Used for umbrella
  // reviews, where extraction (Step 8) runs AFTER this step so r.data.extraction
  // is still empty. Fails soft: on no collection / error, the list stays empty and
  // the researcher can still use "+ Add Study".
  const seedStudiesFromZotero = async (r, tool) => {
    const z = r?.data?.zotero
    if (!z?.source || z.collectionId == null || z.collectionId === '') return
    setSeedErr('')
    setSeedingZotero(true)
    try {
      const url  = z.source === 'web' ? `${API_BASE}/zotero/web/papers` : `${API_BASE}/zotero/papers`
      const body = z.source === 'web'
        ? { api_key: z.apiKey, collection_key: z.collectionId, list_only: true }
        : { collection_id: z.collectionId, list_only: true }
      const res = await fetch(url, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      })
      if (!res.ok) { setSeedErr(`Could not load included reviews from Zotero (${res.status}).`); return }
      const data = await res.json()
      const mkId = () => (typeof crypto !== 'undefined' && crypto.randomUUID)
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2)}`
      const seeded = (data.provenance || [])
        .filter(p => (p.title || '').trim())
        .map(p => ({ id: mkId(), citation: buildCitation(p), tool, domains: {}, overallJudgement: '' }))
      if (seeded.length === 0) { setSeedErr('No papers found in the connected Zotero collection.'); return }
      setStudies(seeded)
      setSelectedTool(tool)
    } catch (e) {
      setSeedErr(`Could not reach the service to load reviews: ${e.message}`)
    } finally {
      setSeedingZotero(false)
    }
  }

  useEffect(() => {
    if (hasRun.current) return
    hasRun.current = true

    const id = sessionStorage.getItem('active_research_id')
    if (!id) { router.push('/'); return }

    const r = getResearch(id)
    if (!r) { router.push('/'); return }
    setResearch(r)
    const steps = getStepsForType(r.researchTypeKey)
    if (steps.length) setTotalSteps(steps.length)

    // Restore any saved RoB data first.
    let restoredStudies = []
    let hadSavedQuality = false
    if (r.data?.quality) {
      hadSavedQuality = true
      const d = r.data.quality
      setSelectedTool(d.tool || null)
      setCustomTool(d.customTool || '')
      restoredStudies = Array.isArray(d.studies) ? d.studies : []
      setStudies(restoredStudies)
      setSummary(d.summary || '')
      setOverallJudgement(d.overallJudgement || '')
      setHighRiskHandling(d.highRiskHandling || '')
      setNotes(d.notes || '')
      if (d.checks) setChecks(d.checks)
      const qStep = getQualityStepNumber(r.researchTypeKey)
      if (r.reviews?.[qStep]) setReviewResult(r.reviews[qStep])
    }

    // The correct default tool for this review type's dominant design.
    const reviewType = r.researchTypeKey
    const suggestedTool =
      reviewType === 'UMBRELLA_REVIEW'                                            ? 'amstar2'
      : reviewType === 'QUALITATIVE_SYNTHESIS'                                    ? 'casp'
      : (reviewType === 'META_ANALYSIS' || reviewType === 'SYSTEMATIC_REVIEW')    ? 'rob2'
      : null

    // Seed the RoB rows from the included+extracted studies (Step 8) whenever the
    // RoB step has NO studies of its own yet. This covers both a fresh visit AND a
    // project where a tool was picked earlier (which auto-saved quality data with an
    // empty study list) — so re-opening Step 9 still inherits the extracted set
    // instead of stranding the researcher at Studies (0). Keeps the RoB set aligned
    // with the extracted set and spares re-typing. Skipped for a Cohort Study, whose
    // Step-8 rows are the researcher's OWN data sources, not included studies to
    // appraise (suggestedTool is null there).
    if (restoredStudies.length === 0 && suggestedTool && reviewType !== 'COHORT_STUDY') {
      const extractionStudies = r.data?.extraction?.studies || []
      const mkId = () => (typeof crypto !== 'undefined' && crypto.randomUUID)
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2)}`
      const seeded = extractionStudies
        .filter(s => (s.citation || '').trim())
        .map(s => ({ id: mkId(), citation: s.citation.trim(), tool: suggestedTool, domains: {}, overallJudgement: '' }))
      if (seeded.length > 0) {
        setStudies(seeded)
        // Seeding (re)initialises the assessment from the extracted set, so apply
        // the review type's correct default tool (e.g. flips a stray ROBINS-I back
        // to RoB 2 for an RCT review). A real in-progress assessment is never
        // reseeded — restoredStudies.length > 0 skips this branch entirely.
        setSelectedTool(suggestedTool)
      } else {
        // No extracted rows to inherit. For an umbrella review that is expected —
        // the AMSTAR-2 step precedes extraction (Step 8) — so seed the included
        // reviews from the connected Zotero collection instead of stranding the
        // researcher at Studies (0). Other types keep today's behaviour.
        if (!hadSavedQuality) setSelectedTool(suggestedTool)
        if (reviewType === 'UMBRELLA_REVIEW') {
          seedStudiesFromZotero(r, suggestedTool)
        }
      }
    } else if (!hadSavedQuality) {
      setSelectedTool(suggestedTool)
    }
  }, [])

  const toolDetails = QUALITY_TOOLS.find(t => t.id === selectedTool)

  const addStudy = () => {
    // Date.now() alone can collide when rows are added within the same
    // millisecond, causing two rows to share an id — since study updates
    // match by id, that silently merges edits across every row sharing it.
    const id = typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`
    setStudies(prev => [...prev, { id, citation: '', tool: selectedTool, domains: {}, overallJudgement: '' }])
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
      checks,
    }
    saveStepData(id, 'quality', data)
    sessionStorage.setItem('quality', JSON.stringify(data))
  }

  const toggleCheck = (key) => {
    setChecks(prev => ({ ...prev, [key]: !prev[key] }))
    setReviewResult(null)
  }

  // "Of concern" is tool-relative: for RoB-style tools, "high"/"critical"
  // risk is bad. For AMSTAR-2, the scale is inverted — "High confidence" is
  // the GOOD outcome, so only "Low confidence"/"Critically low confidence"
  // are concerning. Checking the study's own assigned tool (not just the
  // review's default) keeps this correct in mixed-tool reviews too.
  const isStudyOfConcern = (s) => {
    const j = s.overallJudgement?.toLowerCase() || ''
    const studyTool = QUALITY_TOOLS.find(t => t.id === (s.tool || selectedTool))
    if (studyTool?.id === 'amstar2') return j.includes('low')
    // Tools with their own, non-risk scales list which overall values are of
    // concern (CASP: "not trustworthy"; NOS: none — it defines no cut-off).
    if (Array.isArray(studyTool?.concern)) return studyTool.concern.map(x => x.toLowerCase()).includes(j)
    // 'serious' covers ROBINS-I's Serious grade (no 'high'/'critical' substring);
    // no other tool uses "serious", so this is a safe additive check.
    return j.includes('high') || j.includes('critical') || j.includes('serious')
  }
  const highRiskCount = studies.filter(isStudyOfConcern).length
  // Only studies with an overall judgement actually set are "assessed".
  // Without this, un-assessed rows would be mislabelled low/moderate risk
  // (they are simply not yet of concern), implying a clean bill of health
  // before any appraisal has been done.
  const assessedCount = studies.filter(s => s.overallJudgement).length

  // A cohort study's step is STROBE 2007 Item 9 — "describe any efforts to
  // address potential sources of bias" in the researcher's OWN study. It is a
  // narrative, not an appraisal of included studies: no tool, study rows or
  // overall grade are required (ROBINS-E / Newcastle-Ottawa stay optional).
  const isCohortPage = research?.researchTypeKey === 'COHORT_STUDY'
  const COHORT_CHECK_ITEMS = [
    { key: 'cohortSelection',   label: 'Selection bias addressed — cohort entry/eligibility, representativeness, and loss to follow-up (extent and handling)' },
    { key: 'cohortInformation', label: 'Information bias addressed — exposure and outcome measurement, and whether any misclassification is differential or non-differential' },
    { key: 'cohortConfounding', label: 'Confounding addressed — adequacy of confounder control and residual/unmeasured confounding acknowledged' },
    { key: 'cohortDirection',   label: 'The likely direction and magnitude of each bias are discussed (STROBE 2007 Items 9 and 19)' },
  ]
  const allChecked = isCohortPage
    ? COHORT_CHECK_ITEMS.every(i => checks[i.key])
    : ['toolSelected', 'allStudiesAssessed', 'summaryWritten', 'highRiskAddressed', 'judgementRecorded'].every(k => checks[k])
  const hasMinData = isCohortPage
    ? !!(summary && summary.trim())
    : selectedTool && studies.length > 0 && summary && overallJudgement
  const canReview  = allChecked && hasMinData

  const requestReview = async () => {
    setReviewing(true)
    saveData()
    const id = sessionStorage.getItem('active_research_id')
    const r  = id ? getResearch(id) : null
    const qualityStepNumber = getQualityStepNumber(r?.researchTypeKey)

    // Each study carries its own tool (defaulting to the review's default
    // tool if never overridden) — list it per study so Claude can verify
    // tool-appropriateness individually rather than assuming one tool fits
    // every included study. Domain-level judgements are included per study
    // (not just the overall verdict) so Claude can actually verify PRISMA
    // 2020 Item 12/22 domain-level reporting, rather than only seeing an
    // aggregate label with no way to check how it was reached.
    const studySummary = studies.map(s => {
      const studyToolId = s.tool || selectedTool
      const studyTool = QUALITY_TOOLS.find(t => t.id === studyToolId)
      const domainLines = (studyTool?.domains || []).map(d =>
        `      · ${d}: ${s.domains?.[d] || 'Not assessed'}`
      ).join('\n')
      return `  - ${s.citation || 'Unknown'} (tool: ${studyTool?.label || customTool || 'Not selected'}) — Overall: ${s.overallJudgement || 'Not assessed'}${domainLines ? '\n' + domainLines : ''}`
    }).join('\n')

    const isCohortQ = r?.researchTypeKey === 'COHORT_STUDY'
    const checklistNameQ = getTypeMeta(r?.researchTypeKey)?.checklist || 'PRISMA 2020'
    const expertFramingQ = isCohortQ
      ? 'a strict epidemiologist following STROBE 2007'
      : `a strict ${(getTypeMeta(r?.researchTypeKey)?.label || 'systematic review').toLowerCase()} methodology expert following ${checklistNameQ}`

    // For a cohort study this step is STROBE 2007 Item 9 — describe efforts to
    // address bias in THIS single primary study (selection / information /
    // confounding) — not a risk-of-bias appraisal of a body of included
    // studies. Reframe the per-study/tool note and the check criteria for
    // cohort only; every other type keeps the original wording verbatim.
    const toolNote = isCohortQ
      ? `Note: this is the researcher's OWN single cohort study — assess the bias in THIS study (selection, information, confounding), not a body of included studies. Any appraisal tool (ROBINS-E — the tool for exposure effects — or Newcastle-Ottawa) is only an optional way to structure that self-appraisal.`
      : `Note: each study below may use its own tool (overriding the default) —
verify EACH study's tool matches ITS OWN design, not just the default
(e.g. an RCT must use RoB 2 even if the review's default tool is ROBINS-I).`

    const reviewCriteria = isCohortQ
      ? `Check per STROBE 2007 Item 9 — "describe any efforts to address potential sources of bias" (this is the researcher's OWN cohort study, not a body of included studies):
1. SELECTION bias: are the efforts to address it described — cohort entry/eligibility, representativeness and any volunteer / prevalent-user / collider selection, and loss to follow-up (extent and handling)?
2. INFORMATION bias: are exposure and outcome measurement quality and any misclassification (direction — differential vs non-differential) described, with efforts to reduce it (validated instruments, record-linked or blinded outcome ascertainment)?
3. CONFOUNDING: is the adequacy of confounder control assessed and residual / unmeasured confounding acknowledged, with quantitative approaches where used (e.g. E-values, negative-control outcomes or exposures)? The confounder CONTROL METHOD itself is the statistical-methods step (Item 12) — do not re-demand it here.
4. For each bias, are the likely DIRECTION and MAGNITUDE discussed, not just named?
5. Will these bias efforts be reported transparently in the manuscript's bias / limitations section per STROBE 2007 (Items 9 and 19)?
Do NOT require a scoring tool, per-study grading, or that "all included studies" be assessed — STROBE Item 9 is a bias-mitigation narrative for a single primary study; a ROBINS-E / Newcastle-Ottawa appraisal is acceptable only as an optional supplement.`
      : `Check per ${checklistNameQ}:
1. Is the tool assigned to EACH individual study appropriate for THAT study's own design?
   (RCTs → ROB-2, non-randomised studies of interventions → ROBINS-I, of exposures → ROBINS-E (or Newcastle-Ottawa), qualitative → CASP, SRs → AMSTAR-2.
   Flag any study whose assigned tool doesn't match its own design, even if it matches the default.)
2. Have all ${studies.length} included studies been assessed?
3. Is risk of bias assessed at both study level and outcome level where applicable?
4. Are high/critical risk studies (${highRiskCount}) handled appropriately in the synthesis plan?
5. Is the overall quality judgement reasonable given the individual assessments?
6. Will the quality assessment be reported transparently in the manuscript's risk-of-bias / quality section, per ${checklistNameQ} reporting requirements?`

    // AMSTAR-2 (umbrella reviews only) has a specific overall-rating ALGORITHM that
    // must be enforced — the generic "is the overall judgement reasonable" check let
    // a wrong confidence rating slip. Mirror how the CCA step enforces its formula:
    // make the reviewer recompute each review's rating from its items and flag any
    // that contradict. 7 critical domains per Shea et al. BMJ 2017.
    const isAmstarQ = r?.researchTypeKey === 'UMBRELLA_REVIEW'
    const amstarRule = isAmstarQ
      ? `

AMSTAR-2 OVERALL-RATING ALGORITHM (enforce strictly — do NOT accept a confidence rating that contradicts the item answers):
AMSTAR-2 has 7 CRITICAL domains: items 2 (protocol registered before the review), 4 (adequacy of the literature search), 7 (justified list of excluded studies), 9 (satisfactory risk-of-bias assessment), 11 (appropriate meta-analysis methods), 13 (risk of bias accounted for when interpreting results), 15 (adequate investigation of publication bias). The other 9 items are non-critical.
Apply this to EACH included review, counting a "No" on a critical item as a critical flaw (a "Partial Yes" is a weakness, not a flaw):
- HIGH: no critical flaws and at most one non-critical weakness.
- MODERATE: no critical flaws but more than one non-critical weakness.
- LOW: exactly ONE critical flaw.
- CRITICALLY LOW: MORE THAN ONE critical flaw.
Recompute each review's overall rating from its item answers and FLAG any whose assigned rating does not match — e.g. a review with two critical-domain "No" answers labelled High/Moderate/Low must be CRITICALLY LOW. Do not return APPROVED while any assigned rating contradicts its items. Also confirm items were scored "No" (not left blank) where the review did not report the required information.`
      : ''

    const prompt = `You are ${expertFramingQ}.
Reviewing Step ${qualityStepNumber} (${isCohortQ ? 'Bias assessment — STROBE 2007 Item 9' : 'Risk-of-Bias / Quality Assessment'}).

Research Title  : ${r?.title || 'Unknown'}
Review Type     : ${getTypeMeta(r?.researchTypeKey)?.label || 'Unknown'}
Studies included: ${studies.length}

Default Quality Assessment Tool: ${toolDetails?.fullLabel || customTool || 'Not selected'}
Appropriate for                : ${toolDetails?.forTypes || 'Unknown'}
${toolNote}

Studies assessed (tool shown per study):
${studySummary || '  None recorded'}

High/critical risk studies: ${highRiskCount} of ${studies.length}
Overall judgement: ${overallJudgement}

Summary: ${summary}

High-risk study handling: ${highRiskHandling || 'Not described'}

Notes: ${notes || 'None'}

${reviewCriteria}${amstarRule}

End with exactly one of:
VERDICT: APPROVED
VERDICT: NEEDS WORK`

    try {
      const res = await fetch(`${API_BASE}/review/step`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ prompt })
      })
      const data   = await res.json()
      const result = {
        stepNumber: qualityStepNumber,
        stepLabel:  'Risk-of-Bias / Quality Assessment',
        verdict:    data.verdict,
        feedback:   data.feedback,
        timestamp:  Date.now(),
      }
      setReviewResult(result)
      if (id) saveStepReview(id, qualityStepNumber, result)
    } catch {
      setReviewResult({ verdict: 'ERROR', feedback: 'Could not connect to API.', timestamp: Date.now() })
    }
    setReviewing(false)
  }

  const confirmComplete = () => {
    saveData()
    const id = sessionStorage.getItem('active_research_id')
    if (id) markStepComplete(id, getQualityStepNumber(research?.researchTypeKey))
    router.push('/playbook')
  }

  const qualityStepNumberDisplay = getQualityStepNumber(research?.researchTypeKey)

  return (
    <main className="min-h-screen bg-gray-950 text-white px-4 py-10">
      <div className="max-w-2xl mx-auto space-y-6">

        <div>
          <p className="text-blue-400 text-xs font-medium uppercase tracking-widest mb-1">Step {qualityStepNumberDisplay} of {totalSteps}</p>
          <h1 className="text-2xl font-bold mb-1">{isCohortPage ? 'Bias Assessment (STROBE 2007 Item 9)' : 'Risk-of-Bias / Quality Assessment'}</h1>
          <p className="text-gray-400 text-sm">
            {isCohortPage
              ? 'Describe the efforts made to address potential sources of bias in YOUR cohort study — selection, information and confounding. A structured tool (ROBINS-E or Newcastle-Ottawa) is optional; the written summary is what STROBE asks for.'
              : 'Assess the risk of bias and methodological quality of your included studies. The tool must match the study designs in your review.'}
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
                {isCohortPage
                  ? 'Optional for a cohort study: to structure your self-appraisal, pick ROBINS-E (exposure effects) or Newcastle-Ottawa and add your own study as one row. You can skip this and write the bias summary on the Summary tab.'
                  : 'Select the tool that matches your included study designs. Using the wrong tool is a common reason for rejection at Q1 journals.'}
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
                    Default tool: <span className="text-white font-medium">{toolDetails?.label || customTool}</span> —
                    new studies start with this, but you can change the tool per study below
                    (e.g. RoB 2 for an RCT among otherwise non-randomised studies).
                  </p>
                </div>

                <div className="space-y-3">
                  {studies.map(study => (
                    <StudyRow
                      key={study.id}
                      study={study}
                      allTools={QUALITY_TOOLS}
                      defaultToolId={selectedTool}
                      onUpdate={updated => updateStudy(study.id, updated)}
                      onRemove={() => removeStudy(study.id)}
                    />
                  ))}
                </div>

                <button onClick={addStudy}
                  className="w-full bg-gray-900 border border-gray-700 hover:border-blue-500 text-gray-300 hover:text-white text-sm font-medium py-3 rounded-xl transition">
                  + Add Study
                </button>

                {research?.researchTypeKey === 'UMBRELLA_REVIEW' &&
                 research?.data?.zotero?.collectionId != null && research?.data?.zotero?.collectionId !== '' && (
                  <div className="space-y-1">
                    <button
                      onClick={() => {
                        const hasContent = studies.some(s =>
                          (s.citation || '').trim() ||
                          Object.keys(s.domains || {}).length > 0 ||
                          (s.overallJudgement || '').trim())
                        if (hasContent && !window.confirm('Replace the current studies with the included reviews from your Zotero collection?')) return
                        seedStudiesFromZotero(research, selectedTool || 'amstar2')
                      }}
                      disabled={seedingZotero}
                      className="w-full bg-gray-900 border border-gray-700 hover:border-blue-500 text-gray-300 hover:text-white text-sm font-medium py-3 rounded-xl transition disabled:opacity-50">
                      {seedingZotero ? 'Loading included reviews from Zotero…' : '↻ Load included reviews from Zotero'}
                    </button>
                    {seedErr && <p className="text-yellow-400 text-xs">{seedErr}</p>}
                  </div>
                )}

                {studies.length > 0 && (
                  <div className="bg-gray-900 border border-gray-800 rounded-xl px-4 py-3">
                    <div className="flex justify-between text-xs text-gray-400 mb-2">
                      <span>Studies assessed</span>
                      <span className="text-white font-medium">{assessedCount} / {studies.length}</span>
                    </div>
                    <div className="flex justify-between text-xs text-gray-400 mb-2">
                      <span>High / critical risk</span>
                      <span className={highRiskCount > 0 ? 'text-red-400 font-medium' : 'text-green-400 font-medium'}>
                        {highRiskCount}
                      </span>
                    </div>
                    <div className="flex justify-between text-xs text-gray-400">
                      <span>Low / moderate risk</span>
                      <span className="text-green-400 font-medium">{assessedCount - highRiskCount}</span>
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
                  Overall quality judgement {isCohortPage ? <span className="text-gray-500">(optional for a cohort study)</span> : <span className="text-red-400">*</span>}
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {(toolDetails?.overallJudgements || OVERALL_JUDGEMENTS).map(j => {
                    // AMSTAR-2's confidence scale is inverted vs. RoB-style risk scales:
                    // "High confidence" is the good outcome, "Critically low" is the bad one.
                    const jl = j.toLowerCase()
                    const isGood = toolDetails?.id === 'amstar2' ? jl.includes('high') && !jl.includes('critical') : jl.includes('low') && !jl.includes('critical')
                    const isBad  = Array.isArray(toolDetails?.concern) ? toolDetails.concern.map(x => x.toLowerCase()).includes(jl)
                      : toolDetails?.id === 'amstar2' ? jl.includes('low') : jl.includes('high') || jl.includes('critical') || jl.includes('serious')
                    return (
                    <button key={j} onClick={() => { setOverallJudgement(j); setReviewResult(null) }}
                      className={`px-3 py-2.5 rounded-xl border text-left text-sm transition ${
                        overallJudgement === j
                          ? isGood ? 'border-green-500 bg-green-950/60 text-green-200'
                          : isBad ? 'border-red-500 bg-red-950/60 text-red-200'
                          : 'border-yellow-500 bg-yellow-950/60 text-yellow-200'
                          : 'border-gray-700 bg-gray-800 text-gray-400 hover:border-gray-500'
                      }`}>
                      {j}
                    </button>
                    )
                  })}
                </div>
              </div>

              <div>
                <label className="block text-xs text-gray-400 mb-1">
                  {isCohortPage ? 'Efforts to address potential sources of bias (STROBE 2007 Item 9)' : 'Quality assessment summary'} <span className="text-red-400">*</span>
                </label>
                <textarea value={summary}
                  onChange={e => { setSummary(e.target.value); setReviewResult(null) }}
                  rows={4}
                  placeholder={isCohortPage
                    ? 'Describe the efforts to address selection bias, information bias and confounding in your cohort, and the likely direction and size of any remaining bias...'
                    : 'Summarise the quality of the included studies. Describe the overall risk of bias and how it may affect your conclusions...'}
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
              <h2 className="text-sm font-medium text-white mb-1">Step {qualityStepNumberDisplay} — Researcher Checklist</h2>
              <p className="text-gray-500 text-xs">Confirm each item. You can optionally request review and complete when ready.</p>
            </div>
            <div className="space-y-3">
              {(isCohortPage ? COHORT_CHECK_ITEMS : [
                { key: 'toolSelected',       label: `I confirm each study's assigned tool matches its design (e.g. RoB 2 for RCTs, ${toolDetails?.label || customTool} for the rest)` },
                { key: 'allStudiesAssessed', label: `All ${studies.length} included studies have been assessed for risk of bias` },
                { key: 'summaryWritten',     label: 'The quality assessment summary accurately reflects the individual study assessments' },
                { key: 'highRiskAddressed',  label: highRiskCount > 0
                    ? `I have described how the ${highRiskCount} high/critical risk studies will be handled in the synthesis`
                    : 'No high or critical risk studies were identified — confirmed' },
                { key: 'judgementRecorded',  label: `The overall quality judgement (${overallJudgement}) is consistent with the individual assessments` },
              ]).map(item => (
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
          </div>
        )}

        {/* Optional peer review result */}
        {canReview && reviewResult && (
          <div className={`rounded-2xl border p-5 space-y-3 ${
            reviewResult.verdict === 'APPROVED'   ? 'bg-green-950/40 border-green-700' :
            reviewResult.verdict === 'NEEDS WORK' ? 'bg-yellow-950/40 border-yellow-700' :
            'bg-red-950/40 border-red-800'
          }`}>
            <div className="flex items-center justify-between">
              <p className="text-sm font-medium text-white">Claude Review — Step {qualityStepNumberDisplay}</p>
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
          </div>
        )}

        {/* Two independent actions (Option C) */}
        {canReview && (
          <div className="flex gap-3">
            <button onClick={requestReview} disabled={reviewing}
              className="flex-1 bg-purple-700 hover:bg-purple-600 disabled:opacity-50 text-white text-sm font-medium py-3 rounded-xl transition">
              {reviewing ? 'Reviewing...' : reviewResult ? '↺ Re-run Review' : '🔍 Review'}
            </button>
            <button onClick={confirmComplete}
              className="flex-1 bg-green-600 hover:bg-green-500 text-white text-sm font-medium py-3 rounded-xl transition">
              ✓ Verify &amp; Complete Step
            </button>
          </div>
        )}

        {!canReview && (
          <p className="text-yellow-400 text-xs">
            {isCohortPage
              ? '⚠ Describe the efforts to address bias (selection, information, confounding) and confirm the checklist to continue.'
              : '⚠ Select a tool, assess at least one study, write a summary, choose an overall judgement, and confirm the checklist to continue.'}
          </p>
        )}

        <button onClick={() => router.push('/playbook')}
          className="w-full bg-gray-900 border border-gray-800 hover:border-gray-600 text-gray-400 hover:text-white text-sm font-medium py-3 rounded-2xl transition">
          ← Back to Steps
        </button>

      </div>
    </main>
  )
}