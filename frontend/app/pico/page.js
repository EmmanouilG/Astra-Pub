'use client'
import { useState, useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { getResearch, saveStepData, saveStepReview, markStepComplete, markDependentsStale } from '../lib/researchStore'
import { getStepsForType } from '../lib/stepRegistry'
import { parseLabeledSections } from '../lib/parseLabeledSections'
import { API_BASE } from '../lib/apiBase'
import ReadingReport from '../components/ReadingReport'

// QA fix (E1, 2026-10-15): facts about existing reviews (search dates,
// databases, scope) must come from their PUBLISHED records, fetched by DOI
// from Europe PMC during the Innovation Audit (audit.existing_reviews) --
// never from the model's memory. The same block goes into the draft and the
// review prompts, so the draft is written from it and the review checks it.
const verifiedReviewsBlock = (a, mode) => {
  const reviews = Array.isArray(a?.existing_reviews) ? a.existing_reviews : []
  const records = reviews.length
    ? reviews.map(r => [
        `[Paper #${r.n}] ${r.title} (${r.year}). ${r.authors} ${r.journal}. DOI: ${r.doi}. Publication types: ${(r.pub_types || []).join(', ')}`,
        r.objectives ? `Objectives: ${r.objectives}` : null,
        r.search_methods ? `Search methods: ${r.search_methods}` : null,
        r.selection_criteria ? `Selection criteria: ${r.selection_criteria}` : null,
        r.abstract ? `Abstract: ${r.abstract}` : null,
      ].filter(Boolean).join('\n')).join('\n\n')
    : 'None available.'
  const rules = mode === 'draft'
    ? `RULES — existing reviews and tool context (the Value Statement and every PICO element must obey these):
- State a fact about any existing review (its search dates, databases, scope, comparators, findings, conclusions, or how many times / in what years it was updated) ONLY if that fact appears in the VERIFIED EXISTING REVIEWS records above, using their exact wording. The "Existing Research Summary" and "Innovation Score" given earlier are UNVERIFIED tool context — never copy review facts, version years, or update counts from them.
- Cite an existing review ONLY for a claim its own record explicitly supports. Never attribute to a review a conclusion its record does not state, and do not omit a record's directly relevant contrary finding.
- Do NOT write the Innovation Score, or any tool-generated novelty/innovation metric or percentage, into the Value Statement, the research question, or any PICO element. A methodological framework contains no tool scores.
- If no records are available, do not state the dates, databases, coverage, findings, or versions of any existing review.`
    : `ALSO CHECK: Compare every claim in the framework and Value Statement about an existing review (search dates, databases searched, scope, comparators, findings) against the records above. Report as an issue any claim that contradicts them or that they do not support, quoting the record. If no records are available, flag any specific search date or coverage claimed for an existing review as unverified. Still end with exactly one VERDICT line as instructed above.`
  return `\n\nVERIFIED EXISTING REVIEWS (copied verbatim from their published records, retrieved from Europe PMC by DOI):\n${records}\n\n${rules}`
}

// For a Zotero-induced PICO, the "#N" citations in the framework refer to the
// papers in the researcher's chosen collection (the induction's provenance),
// NOT the innovation audit's existing-review records. Grounding the review in
// the audit records instead made the reviewer conflate two different #N
// numberings — flagging real source papers as "unverified" and mis-identifying
// others. Ground it in the SOURCE papers so the numbering matches.
//
// onServer: the server puts the papers' full text in the place of the mark (see
// zoteroRef), because whole papers do not fit in the browser's storage. Projects
// saved before that have no paper ids and still use their saved excerpts.
const SOURCE_TEXTS_MARK = '{{ZOTERO_SOURCE_TEXTS}}'
const READ_RULE = `
- Each paper has a READ line that says how much of it was available: "full text" is the whole paper; "selected passages", "first part only" and "full text (incomplete in Zotero)" are parts of it; "abstract only" and "title only" are just that. For anything less than the full text, a claim that the SOURCE TEXT does not cover is "not verifiable from what was read", not false.`
const zoteroRef = (provenance) => {
  const id = sessionStorage.getItem('active_research_id')
  const z = id ? getResearch(id)?.data?.zotero : null
  const papers = Array.isArray(provenance) ? provenance : []
  if (!papers.length || !papers.every(p => p.id) || !z?.source || z.collectionId == null || z.collectionId === '') return null
  return {
    source: z.source, api_key: z.source === 'web' ? (z.apiKey || '') : '', collection: String(z.collectionId),
    papers: papers.map(p => ({ n: p.n, id: p.id, title: p.title })),
  }
}

const verifiedSourcePapersBlock = (provenance, mode = 'review', onServer = false) => {
  const papers = Array.isArray(provenance) ? provenance : []
  const records = onServer ? SOURCE_TEXTS_MARK : papers.length
    ? papers.map(p => {
        const list = Array.isArray(p.authors) ? p.authors : []
        const au = list.slice(0, 3).join(', ') + (list.length > 3 ? ' et al.' : '')
        const head = `[Paper #${p.n}] ${au || 'Unknown'} (${p.year || 'n.d.'}). ${p.title}. DOI: ${p.doi || 'n/a'}.`
        // The backend bounds the excerpt to the induction's own per_paper budget
        // — render it as-is so there is ONE cap site; a second cap here would
        // silently shrink what the reviewer sees and desync it from the drafter.
        const trunc = p.truncated
          ? `\n    ⚠ ABSTRACT TRUNCATED at ~${String(p.excerpt || '').length} chars — content beyond this point was NOT available to the drafter or this review.`
          : ''
        const body = p.excerpt
          ? `\n    SOURCE TEXT: ${String(p.excerpt)}${trunc}`
          : (p.has_text ? '  (source text not available to this review)' : '  (title only — no abstract)')
        return head + body
      }).join('\n')
    : 'None available.'
  // Draft mode (primary-study types): the researcher's curated papers are
  // BACKGROUND to ground this design's rationale, NOT a framework to copy. The
  // trial/cohort P/I/C/O is the researcher's own prospective design.
  if (mode === 'draft') {
    return `\n\nRESEARCHER'S CURATED BACKGROUND PAPERS — the source text of the papers the researcher collected in their reference library:
${records}

RULES — use these as BACKGROUND to ground your design, not as a framework to copy:
- The P/I/C/O you draft is the researcher's OWN prospective study design informed by this background — do NOT simply copy the eligibility, intervention, comparator, or outcomes of these papers; design to address the gap or uncertainty they reveal.
- State a fact about prior evidence (what earlier studies found, their effect sizes, dosing, populations, limitations) in the Value Statement or rationale ONLY if a paper's SOURCE TEXT above supports it, using its wording; attribute it to the paper. Do NOT invent prior-evidence facts or figures not present above.
- A paper marked "(title only)" supports only what its title states; a paper marked "ABSTRACT TRUNCATED" has content beyond the cutoff that was unavailable.${onServer ? READ_RULE : ''}
- Where these papers do not settle a design decision (e.g. a specific dose), say it is a design decision for the researcher to justify rather than asserting an unsupported value.`
  }
  return `\n\nSOURCE PAPERS — the papers this PICO was induced from, each with the SOURCE TEXT it was drawn from. The framework's "#N" citations refer to THESE, by number, in this exact order:
${records}

RULES — verify the framework against the source papers above:
- A paper the framework cites as "#N" IS VERIFIED when a [Paper #N] above matches it by that number. Do NOT flag such a paper as "unverified" and do NOT map the framework's #N to any other list.
- CLAIM CHECK (most important): for every factual claim the framework attributes to a paper — comparator, intervention agent/dose/route/duration, population, outcome measure — check it against that paper's SOURCE TEXT. If the SOURCE TEXT states something DIFFERENT (e.g. the framework says the comparator is "vitamin B6" but the source text says the control group received "placebo"), flag it as a FACTUAL ERROR, name the paper, and quote the contradicting phrase from the SOURCE TEXT. Do not pass a claim as correct unless the source text supports it.
- A paper marked "(title only)" can only support what its title states — flag any claim attributed to it that goes beyond the title.
- A paper marked "ABSTRACT TRUNCATED" had text beyond the shown cutoff that was unavailable: treat any claim about it that the shown SOURCE TEXT does not cover as "not fully verifiable (abstract truncated)" — neither confirmed nor denied — and recommend checking that paper's full text.${onServer ? READ_RULE : ''}
- Do NOT invent or assume facts about these papers beyond the SOURCE TEXT/title given here.
Still end with exactly one VERDICT line as instructed above.`
}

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

export default function PicoPage() {
  const [pico, setPico] = useState({ P: '', I: '', C: '', O: '', question: '', valueStatement: '' })
  const [picoLoading, setPicoLoading]     = useState(false)
  const [picoError, setPicoError]         = useState(null)
  const [picoReview, setPicoReview]       = useState(null)
  const [picoVerifying, setPicoVerifying] = useState(false)
  const [picoComplete, setPicoComplete]   = useState(false)
  const [totalSteps, setTotalSteps]       = useState(13)
  const [researchTypeKey, setResearchTypeKey] = useState(null)
  // User-facing name of the framework for the chosen type: scoping uses PCC,
  // cohort uses PECO, everything else (SR/Meta/Umbrella/RCT) uses PICO. Used
  // for every label the researcher reads so the wording matches their type.
  const frameworkLabel = researchTypeKey === 'SCOPING_REVIEW' ? 'PCC'
    : researchTypeKey === 'COHORT_STUDY' ? 'PECO' : 'PICO'

  // Zotero-driven PICO drafting: for review types the researcher chooses whether
  // to induce the PICO from their Zotero collection or draft from the dialogue.
  // draftSource: null (still choosing) | 'zotero' | 'dialogue'.
  const [draftSource, setDraftSource] = useState(null)
  // Re-open the Zotero picker to induce again even though a PICO already exists
  // — so a researcher who added/removed papers in Zotero (or benefits from an
  // improved induction) can refresh the PICO instead of being stuck with the
  // first draft.
  const [reinduce, setReinduce] = useState(false)
  // Re-open the source chooser (Zotero vs dialogue) for a research that already
  // has a PICO — e.g. one auto-drafted before the chooser existed, or to switch
  // source. Lets any research reach the Zotero grounding option.
  const [rechoose, setRechoose] = useState(false)
  const [zMode, setZMode]             = useState(null)   // null (pick) | 'web' | 'local'
  const [zKey, setZKey]               = useState('')
  const [zUser, setZUser]             = useState('')
  const [zConnected, setZConnected]   = useState(false)
  const [zLibCount, setZLibCount]     = useState(0)
  const [zDir, setZDir]               = useState('')
  const [zColls, setZColls]           = useState([])
  const [zSel, setZSel]               = useState(null)
  const [zBusy, setZBusy]             = useState(false)
  const [zErr, setZErr]               = useState('')
  const [zProvenance, setZProvenance] = useState([])
  const [zSkipped, setZSkipped]       = useState(0)      // papers above the size limit
  // Set when Zotero failed to give some full texts: the researcher decides
  // whether to draft from what was read. {papers, skipped, proceed}
  const [zConfirm, setZConfirm]       = useState(null)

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
    setResearchTypeKey(r.researchTypeKey || null)
    if (r.data?.pico) {
      const d = r.data.pico
      setPico({ P: d.P || '', I: d.I || '', C: d.C || '', O: d.O || '', question: d.question || '', valueStatement: d.valueStatement || '' })
      if (d.complete) setPicoComplete(true)
      if (r.reviews?.[1]) setPicoReview(r.reviews[1])
      // Restore Zotero provenance so a re-run review still grounds in the
      // source papers (not the audit records) after a reload.
      if (d.source === 'zotero' && Array.isArray(d.provenance) && d.provenance.length) {
        setZProvenance(d.provenance)
        setZSkipped(d.papersSkipped || 0)
        setDraftSource('zotero')
      }
      return
    }
    // Every PICO-based type now lets the researcher choose the source: ground it
    // in their Zotero library, or draft from the dialogue & audit. Review types
    // INDUCE the PICO from those papers; primary-study types (RCT, cohort) GROUND
    // a type-specific draft in them (the design stays the researcher's own, the
    // background/claims are grounded). No type auto-drafts — the chooser shows first.
    setPicoLoading(false)
  }, [])

  // typeKey is passed explicitly rather than read from the researchTypeKey
  // state variable — setResearchTypeKey() in the mount effect above only
  // schedules a re-render, so a synchronous draftPICO() call in the same
  // tick would otherwise close over the pre-update (null) state value and
  // silently fall back to the generic Systematic Review prompt.
  // zProv is passed explicitly (not read from state) because the Zotero fetch
  // calls draftPICO in the same tick it sets zProvenance — a state read here
  // would close over the pre-update (empty) value.
  const draftPICO = async (typeKey, zProv = zProvenance) => {
    setPicoLoading(true)
    setPicoError(null)
    try {
      const summary = sessionStorage.getItem('final_summary')
      const audit   = sessionStorage.getItem('audit')
      const s       = summary ? JSON.parse(summary) : {}
      const a       = audit   ? JSON.parse(audit)   : {}
      const isRctCompleted = typeKey === 'RCT_COMPLETED'
      const isRCT     = typeKey === 'RCT' || isRctCompleted
      const isUmbrella = typeKey === 'UMBRELLA_REVIEW'
      const isScoping = typeKey === 'SCOPING_REVIEW'
      const isCohort  = typeKey === 'COHORT_STUDY'
      const isMeta    = typeKey === 'META_ANALYSIS'
      const prompt = isCohort ? `You are a STROBE 2007 observational cohort study methodology expert.
Based on the following research information, draft the core study design elements for this COHORT STUDY
protocol using a PECO framework (Population, Exposure, Comparison, Outcome) — the exposure-based analogue
of PICO used for observational/etiological research questions. This PECO defines the researcher's OWN
study (who will be enrolled, how exposure status is defined, what the reference/unexposed group is, and
what outcome will be measured over follow-up) — it is NOT eligibility criteria for selecting studies in
a literature review.

Research Title: ${s.title || 'Unknown'}
Research Goal: ${s.goal || 'Unknown'}
Keywords: ${s.keywords?.join(', ') || 'Unknown'}
Innovation Score: ${a.innovation_score || 'Unknown'}%
Existing Research Summary: ${a.existing_research?.slice(0, 300) || 'Unknown'}

Generate the framework and respond in this EXACT format (use these exact labels, each on its own line):
P: [Population — eligibility criteria for participants to be enrolled in the cohort, with specific characteristics, recruitment source, and setting]
I: [Exposure — the exposure being studied, defined clearly enough to classify each participant as exposed or unexposed, including how and when exposure is measured. Label this element "Exposure" in your own writing even though the field key is I.]
C: [Comparison — the unexposed or reference-level comparison group within the cohort]
O: [Outcome — the health outcome(s) being measured, how they will be ascertained, and over what follow-up period]
QUESTION: [One clear, answerable question about the association between the exposure and outcome, framed as an observational (not interventional) research question]
VALUE: [2-3 sentences on what real-world value this cohort study adds, what gap it fills, and who benefits]

Be specific and operationalizable. Each element should be clear enough to inform participant recruitment,
exposure ascertainment, and confounder identification (STROBE Items 3, 6, 7).` : isRCT ? `You are a ${isRctCompleted ? 'CONSORT 2025 completed randomised controlled trial' : 'SPIRIT 2025 randomised controlled trial (protocol)'} methodology expert.
Based on the following research information, draft the core trial design elements (PICO) for this ${isRctCompleted ? 'completed trial (the trial that was actually run)' : 'RCT protocol'}.
This PICO defines the trial itself (participant eligibility, the intervention and control arms, and
trial outcomes) — it is NOT eligibility criteria for selecting studies in a review.

Research Title: ${s.title || 'Unknown'}
Research Goal: ${s.goal || 'Unknown'}
Keywords: ${s.keywords?.join(', ') || 'Unknown'}
Innovation Score: ${a.innovation_score || 'Unknown'}%
Existing Research Summary: ${a.existing_research?.slice(0, 300) || 'Unknown'}

Generate the framework and respond in this EXACT format (use these exact labels, each on its own line):
P: [Population — eligibility criteria for participants to be enrolled in the trial, with specific characteristics]
I: [Intervention — the experimental arm, described with enough detail for replication]
C: [Comparator — the control/standard-care arm]
O: [Outcome — primary and secondary trial outcomes, specific, clinical, and measurable]
QUESTION: [One clear, answerable hypothesis/research question for the trial]
VALUE: [2-3 sentences on what real-world value this trial adds, what clinical gap it fills, and who benefits]

Be specific and operationalizable. Each element should be clear enough to inform trial design, participant
screening, and sample size calculation.` : isUmbrella ? `You are an umbrella review methodology expert following PRIOR 2022.
Based on the following research information, draft a PICO framework for an UMBRELLA REVIEW (a review of
existing systematic reviews and/or meta-analyses). This is critical: every element must describe
eligibility for INCLUDING REVIEWS, not eligibility for including primary studies or trial participants.
P must describe the population covered by eligible reviews (not "participants" of a trial), I must
describe the intervention/exposure those reviews examine, and — most importantly — this PICO must specify
that only systematic reviews and/or meta-analyses are eligible units of inclusion, not individual RCTs
or observational studies.

Research Title: ${s.title || 'Unknown'}
Research Goal: ${s.goal || 'Unknown'}
Keywords: ${s.keywords?.join(', ') || 'Unknown'}
Innovation Score: ${a.innovation_score || 'Unknown'}%
Existing Research Summary: ${a.existing_research?.slice(0, 300) || 'Unknown'}

Generate a PICO framework and respond in this EXACT format (use these exact labels, each on its own line):
P: [MUST begin with the literal phrase "Systematic reviews and/or meta-analyses of" followed by the population those reviews cover — e.g. "Systematic reviews and/or meta-analyses of adults aged 18+ with depression..." — NEVER write this as bare trial/participant eligibility like "Adults aged 18+ diagnosed with depression"; that is WRONG for an umbrella review]
I: [Intervention/Exposure — what the eligible reviews must examine]
C: [Comparison — what the eligible reviews must compare against, if applicable]
O: [Outcome — what outcomes the eligible reviews must report]
QUESTION: [One clear research question, explicitly framed as synthesising existing reviews, not primary studies — e.g. "What is the pooled/synthesised evidence, as reported across existing systematic reviews and meta-analyses, for..."]
VALUE: [2-3 sentences on what gap this umbrella review fills relative to the existing systematic reviews/meta-analyses it will synthesise, and who benefits]

Be specific and operationalizable. Each element must be clear enough that a researcher could apply it to
decide whether to include or exclude a REVIEW (not a primary study) found during screening. The P element
in particular is checked automatically for the phrase "systematic review" or "meta-analys" — a response
without it will be rejected as incorrect, so do not omit it.` : isScoping ? `You are a scoping review methodology expert following PRISMA-ScR 2018 and JBI scoping review guidance.
Based on the following research information, draft a PCC (Population, Concept, Context) framework for
this SCOPING REVIEW. This is critical: scoping reviews use PCC, not PICO. There is no intervention/
comparator/outcome eligibility requirement — the purpose is to map the extent, range, and nature of
existing literature, not to test a specific effect or hypothesis. Eligibility should be framed broadly
enough to capture heterogeneous study designs and sources.

Research Title: ${s.title || 'Unknown'}
Research Goal: ${s.goal || 'Unknown'}
Keywords: ${s.keywords?.join(', ') || 'Unknown'}
Innovation Score: ${a.innovation_score || 'Unknown'}%
Existing Research Summary: ${a.existing_research?.slice(0, 300) || 'Unknown'}

Generate a PCC framework and respond in this EXACT format (use these exact labels, each on its own line):
P: [Population — who or what is the focus of the review, described broadly enough to capture the range of relevant literature]
I: [Concept — the core concept(s) being explored (e.g. an intervention, phenomenon, technology, or issue), described broadly rather than as a single testable exposure. Label this element "Concept" in your own writing even though the field key is I.]
C: [Context — the setting, geographic location, cultural factors, healthcare context, or specific circumstances relevant to the review. Label this element "Context" in your own writing even though the field key is C.]
QUESTION: [One clear, broad research question appropriate for mapping/scoping literature — NOT phrased as testing an intervention's effect against a comparator, e.g. "What is known about X among Y in Z context?"]
VALUE: [2-3 sentences on what gap this scoping review fills by mapping the existing literature, and who benefits (e.g. researchers designing future primary studies or systematic reviews)]

Be broad and exploratory rather than narrow and testable. Do NOT draft a comparator or an outcome — those
belong to PICO-based reviews, not PCC-based scoping reviews.` : `You are a ${isMeta ? 'meta-analysis methodology expert following PRISMA 2020 and MOOSE' : 'systematic review methodology expert'}.
Based on the following research information, draft a PICO framework for ${isMeta ? 'a meta-analysis (a systematic review with quantitative pooling of effect sizes)' : 'a systematic review'}.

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
      // Ground the draft in the researcher's Zotero papers when they chose that
      // source (grounding, not induction — the type-specific design above stays
      // the researcher's own), otherwise in the audit's verified existing-review
      // records. One grounding source so the "#N" numbering stays consistent.
      const zRef = zoteroRef(zProv)
      const groundingBlock = (zProv && zProv.length > 0)
        ? verifiedSourcePapersBlock(zProv, 'draft', !!zRef)
        : verifiedReviewsBlock(a, 'draft')
      const res  = await fetch(`${API_BASE}/review/step`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: prompt + groundingBlock, zotero: zRef }) })
      const data = await res.json()
      if (data.verdict === 'ERROR') setPicoError(data.feedback)
      else parsePICOResponse(data.feedback, zProv)
    } catch {
      setPicoError('Could not auto-draft PICO. Please fill in the fields manually.')
    }
    setPicoLoading(false)
  }

  const parsePICOResponse = (text, prov = zProvenance) => {
    if (!text) return
    const r = parseLabeledSections(text, ['P', 'I', 'C', 'O', 'QUESTION', 'VALUE'])
    const parsed = { P: r.P, I: r.I, C: r.C, O: r.O, question: r.QUESTION, valueStatement: r.VALUE }
    setPico(parsed)
    if (!r.P && !r.I && !r.O) {
      setPicoError('Claude drafted a response but it could not be parsed into PICO fields. Please fill in the fields manually, or retry.')
    } else {
      // Persist the draft immediately — without this, a reload/crash between
      // drafting and clicking Review/Complete silently loses the AI's work,
      // since persistPico() otherwise only fires from those two actions.
      persistPico(parsed, prov)
    }
  }

  // prov and skipped are passed by callers that set them in the same tick, where
  // the state still holds the previous value.
  const persistPico = (extra = {}, prov = zProvenance, skipped = zSkipped) => {
    const id = sessionStorage.getItem('active_research_id')
    if (!id) return
    // Persist the Zotero provenance with the PICO so the review step can ground
    // in the source papers even after a reload.
    const zoteroExtra = prov.length ? { source: 'zotero', provenance: prov, papersSkipped: skipped } : {}
    saveStepData(id, 'pico', { ...pico, ...zoteroExtra, ...extra })
    markDependentsStale(id, 'pico')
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
      const auditRaw = sessionStorage.getItem('audit')
      const a       = auditRaw ? JSON.parse(auditRaw) : {}
      const isRctCompleted = researchTypeKey === 'RCT_COMPLETED'
      const isRCT     = researchTypeKey === 'RCT' || isRctCompleted
      const isUmbrella = researchTypeKey === 'UMBRELLA_REVIEW'
      const isScoping = researchTypeKey === 'SCOPING_REVIEW'
      const isCohort  = researchTypeKey === 'COHORT_STUDY'
      const isMeta    = researchTypeKey === 'META_ANALYSIS'
      const prompt = isCohort ? `You are a strict STROBE 2007 observational cohort study methodology expert.
Verify this PECO / cohort study design framework. This defines the researcher's OWN observational study
(participant eligibility, exposure definition, comparison/reference group, outcome ascertainment) — it is
NOT eligibility criteria for selecting studies in a systematic review, so do not apply PRISMA or evaluate
it as review inclusion criteria. Do not penalise the absence of randomisation or blinding — this is an
observational cohort study, not a trial.

Research Title: ${s.title || 'Unknown'}

PECO:
P (Population): ${pico.P}
E (Exposure, stored in the I field): ${pico.I}
C (Comparison / reference group): ${pico.C}
O (Outcome): ${pico.O}
Research Question: ${pico.question}
Research Value Statement: ${pico.valueStatement}

SCOPE — assess the study's PECO / research question ONLY: whether P/E/C/O correctly frame the observational study. The items below are each collected in a LATER pipeline step, so do NOT require them here and do NOT withhold approval for their absence (note in at most one line that they are set later, if relevant): detailed participant eligibility, recruitment source and setting (STROBE Item 6 — participants step); the exposure measurement method, instrument and timing (STROBE Item 7 — exposure step); outcome ascertainment method and follow-up schedule (STROBE Item 7 — outcome step); confounder identification and control (STROBE Item 7 — confounders step); data sources and measurement instruments (STROBE Item 8 — data-sources step); and the statistical methods and sensitivity analyses (STROBE Item 12 — analysis step). A design decision the framework appropriately defers to a later step is NOT a deficiency.

Verify each element against STROBE 2007 (at the design-question level):
1. P — Is the population specific enough to frame the cohort (who, condition, general setting)? Do NOT demand the exact recruitment source or operational eligibility — those are set in the participants step.
2. Exposure — Is the exposure defined clearly enough to understand what is studied and how participants would be classified as exposed/unexposed? Do NOT demand the exact measurement instrument or timing — that is set in the exposure step.
3. Comparison — Is the unexposed/reference group clearly defined?
4. O — Is the outcome specific and measurable? Do NOT demand the exact ascertainment method or follow-up schedule — those are set in the outcome/follow-up steps.
5. Research Question — Is it framed as an observational association question (exposure → outcome), not a hypothesis requiring randomisation?
6. Value Statement — Does it clearly articulate the study's contribution and the gap it fills, with claims about prior studies grounded in the source papers above?

A PECO whose elements are correct and grounded should be APPROVED even when downstream protocol detail (eligibility operationalisation, exposure/outcome measurement, confounders, analysis) is not yet specified.

For each issue found, state exactly what needs to be changed and why.

End with exactly one of:
VERDICT: APPROVED
VERDICT: NEEDS WORK` : isRCT ? `You are a strict ${isRctCompleted ? 'CONSORT 2025 completed randomised controlled trial' : 'SPIRIT 2025 randomised controlled trial (protocol)'} methodology expert.
Verify this PICO / trial design framework for ${isRctCompleted ? 'a completed trial' : 'an RCT protocol'}. This defines the trial itself
(participant eligibility, intervention and control arms, trial outcomes) — it is NOT eligibility
criteria for selecting studies in a systematic review, so do not apply PRISMA or evaluate it as
review inclusion criteria.

Research Title: ${s.title || 'Unknown'}

PICO:
P (Population): ${pico.P}
I (Intervention): ${pico.I}
C (Comparator): ${pico.C}
O (Outcome): ${pico.O}
Research Question: ${pico.question}
Research Value Statement: ${pico.valueStatement}

SCOPE — assess the trial's PICO / design question ONLY: ${isRctCompleted ? 'CONSORT 2025 Item 7' : 'SPIRIT 2025 Item 10'} (objectives) and whether P/I/C/O correctly frame the trial. The items below are each collected in a LATER pipeline step, so do NOT require them here and do NOT withhold approval for their absence (note in at most one line that they are set later, if relevant): detailed eligibility operationalisation — exact cognitive/organ-function cut-offs, washout periods, full contraindication list (${isRctCompleted ? 'Item 12' : 'Item 10'} — eligibility step); full intervention replication detail — exact mg dose, formulation, manufacturer, precise timing, NPO/missed-dose and concomitant-medication rules (${isRctCompleted ? 'Item 13' : 'Item 11'} — interventions step); outcome measurement instruments, exact assessment schedule, adjudication rules and multiplicity handling (${isRctCompleted ? 'Item 14' : 'Item 12'} — outcomes step); sample size and power inputs (${isRctCompleted ? 'Item 16a' : 'Item 14'} — sample-size step); randomisation sequence generation, block sizes, allocation ratio and concealment mechanism (${isRctCompleted ? 'Items 17-19' : 'Items 16a-16b'} — randomisation & allocation steps); the blinding mechanism (${isRctCompleted ? 'Item 20' : 'Item 17'} — blinding step); and the statistical analysis plan, ITT/per-protocol and missing-data handling (${isRctCompleted ? 'Item 21' : 'Item 20'} — analysis-plan step). A design decision the framework explicitly and appropriately defers to a later step is NOT a deficiency.

Verify each element against ${isRctCompleted ? 'CONSORT 2025' : 'SPIRIT 2025'} (at the design-question level):
1. P — Is the population specific enough to frame the trial (age, condition, clinical/surgical setting)? Do NOT demand exact eligibility cut-offs, washout periods, or the full contraindication list — those are set in the eligibility step.
2. I — Is the intervention/experimental arm clearly identified (agent, route, and the general regimen)? Do NOT demand the exact mg dose, formulation, manufacturer, or missed-dose rules — those are set in the interventions step.
3. C — Is the comparator/control condition clearly defined? (${isRctCompleted ? 'CONSORT 2025 Item 13' : 'SPIRIT 2025 Item 15'})
4. O — Are the primary and secondary outcomes named, clinical, and measurable, and do they include important harms / adverse events? Do NOT demand exact measurement instruments, assessment schedules, or a multiplicity plan — those are set in the outcomes step.
5. Research Question — Does it clearly state the trial's hypothesis, framed as testing an intervention via randomisation (not as a review question)? (${isRctCompleted ? 'CONSORT 2025 Item 7' : 'SPIRIT 2025 Item 10'})
6. Value Statement — Does it articulate the trial's contribution and the clinical gap it fills, with every claim about prior studies grounded in the source papers above? It need not state the final dose or sample size (set later).

A PICO whose elements are correct, grounded, and cover primary + secondary outcomes (including harms) should be APPROVED even when downstream protocol detail (exact eligibility, dose, sample size, randomisation mechanics, analysis plan) is not yet specified.

For each issue found, state exactly what needs to be changed and why.

End with exactly one of:
VERDICT: APPROVED
VERDICT: NEEDS WORK` : isUmbrella ? `You are a strict umbrella review methodology expert following PRIOR 2022.
Verify this PICO framework for an UMBRELLA REVIEW (a review of existing systematic reviews and/or
meta-analyses). This PICO must define eligibility for INCLUDING REVIEWS, not primary studies or trial
participants — flag it as a critical failure if P/I/C/O describe primary-study-level eligibility
(e.g. "adults diagnosed with X") instead of review-level eligibility (e.g. "systematic reviews and/or
meta-analyses of adults with X").

Research Title: ${s.title || 'Unknown'}

PICO:
P (Population): ${pico.P}
I (Intervention/Exposure): ${pico.I}
C (Comparison): ${pico.C}
O (Outcome): ${pico.O}
Research Question: ${pico.question}
Research Value Statement: ${pico.valueStatement}

Verify each element against PRIOR 2022 criteria:
1. P — Does it explicitly restrict eligibility to systematic reviews and/or meta-analyses (not individual RCTs or primary studies), and specify the population those reviews must cover?
2. I — Does it specify the intervention/exposure the eligible reviews must examine?
3. C — Is the comparison the eligible reviews must report clearly defined, if applicable?
4. O — Are the outcomes the eligible reviews must report specific and measurable?
5. Research Question — Is it explicitly framed as synthesising existing reviews (not primary studies)?
6. Value Statement — Does it articulate the gap relative to the existing systematic reviews/meta-analyses this umbrella review will synthesise?

For each issue found, state exactly what needs to be changed and why.

End with exactly one of:
VERDICT: APPROVED
VERDICT: NEEDS WORK` : isScoping ? `You are a strict scoping review methodology expert following PRISMA-ScR 2018 and JBI scoping review guidance.
Verify this PCC (Population, Concept, Context) framework for a SCOPING REVIEW. This is critical: scoping
reviews use PCC, not PICO — flag it as a critical failure if this framework has been drafted as a
narrow, testable PICO question (e.g. specifying a comparator/control condition or a single measurable
effect outcome) rather than a broad, exploratory PCC framework appropriate for mapping literature.

Research Title: ${s.title || 'Unknown'}

PCC Framework:
P (Population): ${pico.P}
Concept: ${pico.I}
Context: ${pico.C}
Research Question: ${pico.question}
Research Value Statement: ${pico.valueStatement}

Verify each element against PRISMA-ScR 2018 / JBI scoping review criteria:
1. P — Is the population broad enough to capture the relevant literature, not narrowly restricted like a trial eligibility criterion?
2. Concept — Is the core concept (intervention, phenomenon, technology, or issue) described broadly, without specifying a single testable exposure or a comparator?
3. Context — Is the setting, location, or circumstance relevant to the review clearly defined?
4. Research Question — Is it phrased as a broad, exploratory mapping question (e.g. "What is known about...") rather than a hypothesis-testing or effect-size question?
5. Value Statement — Does it articulate the gap this scoping review fills by mapping the literature, and who benefits?
6. Critical check — Does this framework wrongly include a comparator or a single measurable outcome, which would indicate it was drafted as PICO instead of PCC?

For each issue found, state exactly what needs to be changed and why.

End with exactly one of:
VERDICT: APPROVED
VERDICT: NEEDS WORK` : `You are a strict ${isMeta ? 'meta-analysis methodology expert following PRISMA 2020 and MOOSE' : 'systematic review methodology expert following PRISMA 2020'}.
Verify this PICO framework for ${isMeta ? 'a meta-analysis (a systematic review with quantitative pooling of effect sizes)' : 'a systematic review'}.

Research Title: ${s.title || 'Unknown'}

PICO:
P (Population): ${pico.P}
I (Intervention/Exposure): ${pico.I}
C (Comparison): ${pico.C}
O (Outcome): ${pico.O}
Research Question: ${pico.question}
Research Value Statement: ${pico.valueStatement}

SCOPE — assess the PICO / objectives ONLY (PRISMA 2020 Item 4, the question framework). The following belong to LATER pipeline steps, so do NOT require them here and do NOT withhold approval for their absence (note in at most one line that they are specified later, if relevant): a priori inclusion/exclusion eligibility criteria, including study-design and illness-duration thresholds (Item 5 — search/screening steps); outcome measurement instruments, scale ranges, and minimal clinically important differences (Items 10a & 12 — extraction step); and the synthesis approach such as pairwise vs network meta-analysis (Item 13 — synthesizer step). Judge the PICO on whether its elements are correct, specific enough to frame the review, grounded in the source text, and complete (benefits AND harms) — NOT on full protocol readiness.

Verify each element:
1. P — Is the population specific enough to frame the review (who; condition/setting)? Do NOT demand a precise a priori eligibility criterion — that is set later.
2. I — Is the intervention/exposure clearly defined?
3. C — Is/are the comparator(s) clearly defined and correctly attributed to the right source studies?
4. O — Are the outcomes specific and clinically meaningful, with primary and secondary distinguished, AND do they include important harms / adverse events? (Cochrane MECIR requires considering harms, not only benefits — flag their absence, but do NOT demand scale ranges or MCIDs here.)
5. Research Question — Does it derive from the PICO and is it answerable by a systematic review?
6. Value Statement — Does it state the real-world contribution and gap WITHOUT pre-empting the review's findings, and are all claims about the source studies or existing reviews grounded in the text above?

For each issue found, state exactly what needs to be changed and why. A PICO whose elements are correct, grounded, and cover both benefits and harms should be APPROVED even when downstream protocol detail (eligibility, measurement instruments, synthesis method) is not yet specified.

End with exactly one of:
VERDICT: APPROVED
VERDICT: NEEDS WORK`
      // A Zotero-induced PICO's "#N" citations refer to the collection's source
      // papers, not the audit's existing-review records — ground the review in
      // those so the numbering matches and real source papers aren't flagged
      // "unverified".
      const zRef = zoteroRef(zProvenance)
      const groundingBlock = zProvenance.length > 0
        ? verifiedSourcePapersBlock(zProvenance, 'review', !!zRef)
        : verifiedReviewsBlock(a, 'review')
      const res  = await fetch(`${API_BASE}/review/step`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: prompt + groundingBlock, zotero: zRef }) })
      const data = await res.json()
      const result = { stepNumber: 1, stepLabel: `Define ${frameworkLabel}`, verdict: data.verdict, feedback: data.feedback, timestamp: Date.now() }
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
  const hasContent = researchTypeKey === 'SCOPING_REVIEW'
    ? pico.P.trim() && pico.I.trim() && pico.C.trim()
    : pico.P.trim() && pico.I.trim() && pico.O.trim()

  const verdictConfig = {
    APPROVED: {
      border: 'border-green-700', bg: 'bg-green-950/40', badge: 'bg-green-800 text-green-200',
      icon: '✓', title: 'Review Passed',
      message: researchTypeKey === 'RCT_COMPLETED'
        ? 'Claude found no methodological issues. Your PICO meets CONSORT 2025 standards. You may complete the step or continue refining.'
        : researchTypeKey === 'RCT'
        ? 'Claude found no methodological issues. Your PICO meets SPIRIT 2025 standards. You may complete the step or continue refining.'
        : researchTypeKey === 'UMBRELLA_REVIEW'
        ? 'Claude found no methodological issues. Your PICO meets PRIOR 2022 standards. You may complete the step or continue refining.'
        : researchTypeKey === 'SCOPING_REVIEW'
        ? 'Claude found no methodological issues. Your PCC framework meets PRISMA-ScR 2018 standards. You may complete the step or continue refining.'
        : researchTypeKey === 'COHORT_STUDY'
        ? 'Claude found no methodological issues. Your PECO framework meets STROBE 2007 standards. You may complete the step or continue refining.'
        : researchTypeKey === 'META_ANALYSIS'
        ? 'Claude found no methodological issues. Your PICO meets PRISMA 2020 + MOOSE standards. You may complete the step or continue refining.'
        : 'Claude found no methodological issues. Your PICO meets PRISMA 2020 standards. You may complete the step or continue refining.',
    },
    'NEEDS WORK': {
      border: 'border-yellow-700', bg: 'bg-yellow-950/40', badge: 'bg-yellow-800 text-yellow-200',
      icon: '⚠', title: 'Issues Identified — Review Feedback',
      message: `Claude identified specific issues to address. Read the feedback below, edit the fields above, and re-run review — or complete the step if you have considered the points and are satisfied with your ${frameworkLabel}.`,
    },
    ERROR: {
      border: 'border-red-800', bg: 'bg-red-950/40', badge: 'bg-red-800 text-red-200',
      icon: '✕', title: 'Review Error',
      message: 'Could not connect to the review service. You can still complete the step manually.',
    },
  }

  // Remember the Zotero connection on the research project (source + key + collection).
  const saveZoteroConn = (patch) => {
    const id = sessionStorage.getItem('active_research_id')
    if (!id) return
    const prev = getResearch(id)?.data?.zotero || {}
    saveStepData(id, 'zotero', { ...prev, ...patch })
  }

  const loadZoteroCollections = async (mode = zMode, key = zKey) => {
    setZBusy(true); setZErr(''); setZColls([]); setZConnected(false)
    try {
      const url  = mode === 'web' ? `${API_BASE}/zotero/web/collections` : `${API_BASE}/zotero/collections`
      const body = mode === 'web' ? { api_key: key } : {}
      const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      if (!res.ok) {
        let d = `HTTP ${res.status}`; try { const b = await res.json(); if (b?.detail) d = b.detail } catch {}
        if (mode === 'web' && res.status === 401) setZErr(`Zotero didn't accept that key: ${d}`)
        else if (mode === 'local' && res.status === 404) setZErr('No Zotero library found on this computer (looked for ~/Zotero). Open Zotero once, or use the web option.')
        else setZErr(`Could not load collections: ${d}`)
        setZBusy(false); return
      }
      const data = await res.json()
      setZDir(data.dir || ''); setZUser(data.user || ''); setZLibCount(data.library_count || 0)
      const cols = (data.collections || []).filter(c => c.item_count > 0)
      // Web: papers often sit in "My Library" with no collection — offer the whole library.
      if (mode === 'web' && data.library_count > 0)
        cols.unshift({ id: '__ALL__', name: 'Entire library (all papers)', item_count: data.library_count })
      setZColls(cols); setZConnected(true)
      saveZoteroConn(mode === 'web' ? { source: 'web', apiKey: key } : { source: 'local' })
      if (!cols.length) setZErr('No papers found. Add papers to Zotero' + (mode === 'web' ? ' and let it sync, then reconnect.' : ', then retry.'))
    } catch { setZErr('Could not reach the Astra-Pub API (is the backend running on port 8000?).') }
    setZBusy(false)
  }

  const induceFromZotero = async (acceptPartial = false) => {
    if (zSel == null) return
    setZBusy(true); setZErr(''); setZConfirm(null)
    try {
      const url  = zMode === 'web' ? `${API_BASE}/zotero/web/induce_pico` : `${API_BASE}/zotero/induce_pico`
      const body = zMode === 'web'
        ? { api_key: zKey, collection_key: zSel, research_type: researchTypeKey, accept_partial: acceptPartial }
        : { collection_id: zSel, research_type: researchTypeKey, accept_partial: acceptPartial }
      const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      if (!res.ok) { let d = `HTTP ${res.status}`; try { const b = await res.json(); if (b?.detail) d = b.detail } catch {}; setZErr(`Could not induce a ${frameworkLabel}: ${d}.`); setZBusy(false); return }
      const data = await res.json()
      if (data.error) { setZErr(data.error); setZBusy(false); return }
      const skipped = data.reading?.skipped || 0
      if (data.needs_confirmation) {
        setZConfirm({ papers: data.provenance || [], skipped, proceed: () => induceFromZotero(true) })
        setZBusy(false); return
      }
      const p = data.pico || {}
      const induced = { P: p.P || '', I: p.I || '', C: p.C || '', O: p.O || '', question: p.question || '', valueStatement: p.value || '' }
      setPico(induced)
      setZProvenance(data.provenance || [])
      setZSkipped(skipped)
      const col = zColls.find(c => c.id === zSel)
      saveZoteroConn({ collectionId: zSel, collectionName: col?.name || '' })
      setPicoReview(null)
      setReinduce(false)   // re-induction done — return to the result/edit view
      persistPico(induced, data.provenance || [], skipped)
    } catch { setZErr(`Could not reach the Astra-Pub API while inducing the ${frameworkLabel}.`) }
    setZBusy(false)
  }

  // Primary-study types (RCT, cohort): read the researcher's chosen Zotero
  // collection and GROUND a type-specific draft in it — we do NOT induce the
  // design from the papers (that is a review operation). We fetch the papers'
  // provenance (no LLM), then run the type-specific drafter with their full text as
  // background. The provenance is passed to draftPICO explicitly (state update is
  // async) and also set so the Step-1 review grounds in the same papers.
  const groundFromZotero = async () => {
    if (zSel == null) return
    setZBusy(true); setZErr(''); setZConfirm(null)
    try {
      const url  = zMode === 'web' ? `${API_BASE}/zotero/web/papers` : `${API_BASE}/zotero/papers`
      const body = zMode === 'web' ? { api_key: zKey, collection_key: zSel } : { collection_id: zSel }
      const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      if (!res.ok) { let d = `HTTP ${res.status}`; try { const b = await res.json(); if (b?.detail) d = b.detail } catch {}; setZErr(`Could not read your Zotero papers: ${d}.`); setZBusy(false); return }
      const data = await res.json()
      const prov = data.provenance || []
      if (!prov.length) { setZErr('No usable papers found in that collection (need at least a title).'); setZBusy(false); return }
      const skipped = data.reading?.skipped || 0
      const draft = async () => {
        setZConfirm(null)
        setZProvenance(prov)
        setZSkipped(skipped)
        const col = zColls.find(c => c.id === zSel)
        saveZoteroConn({ collectionId: zSel, collectionName: col?.name || '' })
        setPicoReview(null)
        setReinduce(false)
        await draftPICO(researchTypeKey, prov)
      }
      if (data.reading?.failed) { setZConfirm({ papers: prov, skipped, proceed: draft }); setZBusy(false); return }
      await draft()
    } catch { setZErr('Could not reach the Astra-Pub API while reading your papers.') }
    setZBusy(false)
  }

  const reviewTypes = ['SYSTEMATIC_REVIEW', 'META_ANALYSIS', 'SCOPING_REVIEW', 'UMBRELLA_REVIEW']
  // Review types INDUCE the PICO from the Zotero papers; primary-study types
  // (RCT, cohort) GROUND a type-specific draft in them. The chooser is shown for
  // every type now — only the Zotero action below differs.
  const isReviewType = reviewTypes.includes(researchTypeKey)
  const hasPicoContent = !!(pico.P || pico.I || pico.C || pico.O || pico.question || pico.valueStatement)
  const showChooser = !picoComplete && !picoLoading && ((draftSource === null && !hasPicoContent) || rechoose)
  const showZoteroPicker = draftSource === 'zotero' && !picoComplete && (!hasPicoContent || reinduce)

  return (
    <main className="min-h-screen bg-gray-950 text-white px-4 py-10">
      <div className="max-w-2xl mx-auto space-y-6">

        <div>
          <p className="text-blue-400 text-xs font-medium uppercase tracking-widest mb-1">Step 1 of {totalSteps}</p>
          <h1 className="text-2xl font-bold mb-1">
            {(researchTypeKey === 'RCT' || researchTypeKey === 'RCT_COMPLETED') ? 'Define PICO & trial objectives' : researchTypeKey === 'SCOPING_REVIEW' ? 'Define PCC & research question' : researchTypeKey === 'COHORT_STUDY' ? 'Define PECO & research question' : 'Define PICO & research question'}
          </h1>
          {researchTypeKey === 'RCT_COMPLETED' ? (
            <p className="text-gray-400 text-sm">
              PICO is the foundation of your completed trial report — it defines who was enrolled, the
              intervention and control arms, and the trial outcomes that were measured. Claude has drafted a
              PICO from your title, keywords, and audit. Edit any field. You can optionally request review and
              complete the step whenever you judge it ready.
            </p>
          ) : researchTypeKey === 'RCT' ? (
            <p className="text-gray-400 text-sm">
              PICO is the foundation of your trial protocol — it defines participant eligibility, the
              intervention and control arms, and trial outcomes. Claude has drafted a PICO from your title,
              keywords, and audit. Edit any field. You can optionally request review and
              complete the step whenever you judge it ready.
            </p>
          ) : researchTypeKey === 'COHORT_STUDY' ? (
            <p className="text-gray-400 text-sm">
              PECO (Population, Exposure, Comparison, Outcome) is the foundation of your cohort study —
              it defines who will be enrolled, how exposure status is classified, what the unexposed/
              reference group is, and what outcome will be measured over follow-up. This is your own
              observational study design, not eligibility criteria for a literature review. Claude has
              drafted a PECO framework from your title, keywords, and audit. Edit any field. You can
              optionally request review and complete the step whenever you judge it ready.
            </p>
          ) : researchTypeKey === 'SCOPING_REVIEW' ? (
            <p className="text-gray-400 text-sm">
              PCC (Population, Concept, Context) is the foundation of your scoping review — unlike PICO,
              it has no comparator or outcome requirement, since the purpose is to map the extent, range,
              and nature of existing literature rather than test a specific effect. Claude has drafted a
              PCC framework from your title, keywords, and audit. Edit any field. You can optionally
              request review and complete the step whenever you judge it ready.
            </p>
          ) : researchTypeKey === 'UMBRELLA_REVIEW' ? (
            <p className="text-gray-400 text-sm">
              PICO is the foundation of your umbrella review — but unlike a standard review, it defines
              eligibility for including existing <strong>systematic reviews and/or meta-analyses</strong>,
              not primary studies. Claude has drafted a review-level PICO from your title, keywords, and
              audit. Edit any field. You can optionally request review and complete the step whenever you
              judge it ready.
            </p>
          ) : (
            <p className="text-gray-400 text-sm">
              PICO is the foundation of your {researchTypeKey === 'META_ANALYSIS' ? 'meta-analysis' : 'systematic review'} — it defines your research question and
              determines which studies you include or exclude. Claude has drafted a PICO from your title,
              keywords, and audit. Edit any field. You can optionally request review and
              complete the step whenever you judge it ready.
            </p>
          )}
        </div>

        {picoError && (
          <div className="bg-yellow-950 border border-yellow-700 rounded-xl px-4 py-3 flex items-center justify-between">
            <p className="text-yellow-300 text-xs">{picoError}</p>
            <button onClick={() => draftPICO(researchTypeKey)} className="text-yellow-400 hover:text-white text-xs ml-4 transition">Retry draft</button>
          </div>
        )}

        {showChooser ? (
          <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-white font-semibold text-sm">How should Astra-Pub draft your {researchTypeKey === 'SCOPING_REVIEW' ? 'PCC' : 'PICO'}?</p>
                <p className="text-gray-400 text-xs mt-1">Ground it in the papers you curated in Zotero, or draft from your dialogue &amp; innovation audit. You can review and edit it either way.</p>
              </div>
              {rechoose && hasPicoContent && (
                <button onClick={() => setRechoose(false)} className="shrink-0 text-gray-500 hover:text-white text-xs transition whitespace-nowrap">← keep current</button>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button onClick={() => { setDraftSource('zotero'); setRechoose(false); setZMode(null); setZErr('') }}
                className="text-left border border-gray-700 hover:border-blue-500 rounded-xl p-4 transition">
                <p className="text-white text-sm font-medium">📚 From my Zotero papers</p>
                <p className="text-gray-500 text-xs mt-1">{isReviewType
                  ? `Reads your Zotero papers (web) and induces the ${researchTypeKey === 'SCOPING_REVIEW' ? 'PCC' : 'PICO'} from them — grounded and traceable to each one.`
                  : 'Reads your Zotero papers (web) and grounds the draft in them — the design stays yours, with the background traceable to each paper.'}</p>
              </button>
              <button onClick={() => { setDraftSource('dialogue'); setRechoose(false); setZProvenance([]); draftPICO(researchTypeKey, []) }}
                className="text-left border border-gray-700 hover:border-blue-500 rounded-xl p-4 transition">
                <p className="text-white text-sm font-medium">💬 From the dialogue &amp; audit</p>
                <p className="text-gray-500 text-xs mt-1">Drafts the {researchTypeKey === 'SCOPING_REVIEW' ? 'PCC' : 'PICO'} from your research idea, keywords and innovation audit.</p>
              </button>
            </div>
          </div>
        ) : showZoteroPicker ? (
          <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <p className="text-white font-semibold text-sm">Draft {researchTypeKey === 'SCOPING_REVIEW' ? 'PCC' : 'PICO'} from your Zotero papers</p>
              <button onClick={() => { setDraftSource(null); setZMode(null); setZConnected(false); setZErr(''); setZConfirm(null); setZSel(null); setReinduce(false) }} className="text-gray-500 hover:text-white text-xs transition">← change source</button>
            </div>
            {zErr && <div className="bg-red-950 border border-red-800 rounded-xl px-3 py-2 text-red-400 text-xs">{zErr}</div>}

            {/* Pick where the library lives */}
            {zMode === null ? (
              <div className="space-y-3">
                <p className="text-gray-400 text-xs">Where is your Zotero library?</p>
                <button onClick={() => setZMode('web')}
                  className="w-full text-left border border-gray-800 hover:border-blue-500 hover:bg-gray-800 rounded-xl px-4 py-3 transition">
                  <span className="text-sm font-medium">My Zotero account (web)</span>
                  <span className="block text-xs text-gray-500 mt-0.5">Reads your synced library — works from anywhere. Needs a Zotero API key.</span>
                </button>
              </div>
            ) : zBusy ? (
              <div className="flex items-center gap-3 py-2">
                <div className="w-4 h-4 border-2 border-blue-400 border-t-transparent rounded-full animate-spin" />
                <p className="text-blue-400 text-sm">{isReviewType ? `Reading the full text of your Zotero papers and inducing the ${frameworkLabel}…` : 'Reading the full text of your Zotero papers and drafting from them…'} This can take a few minutes for a large collection.</p>
              </div>
            ) : zConfirm ? (
              <div className="space-y-3">
                <p className="text-yellow-200 text-xs">Zotero did not give the full text of some papers. Try again, or continue with what was read.</p>
                <ReadingReport papers={zConfirm.papers} skipped={zConfirm.skipped} />
                <div className="flex gap-3">
                  <button onClick={() => isReviewType ? induceFromZotero() : groundFromZotero()}
                    className="flex-1 bg-blue-600 hover:bg-blue-500 text-white rounded-xl py-3 text-sm font-medium transition">Try again</button>
                  <button onClick={zConfirm.proceed}
                    className="flex-1 border border-gray-700 hover:border-yellow-500 text-white rounded-xl py-3 text-sm font-medium transition">Continue with what was read</button>
                </div>
              </div>
            ) : (zMode === 'web' && !zConnected) ? (
              <div className="space-y-3">
                <p className="text-xs text-gray-500">
                  Create a read-only key at{' '}
                  <a href="https://www.zotero.org/settings/keys/new" target="_blank" rel="noreferrer" className="text-blue-400 underline">zotero.org/settings/keys</a>{' '}
                  (allow library read access), then paste it. Make sure your papers are synced.
                </p>
                <input type="password" value={zKey} onChange={e => setZKey(e.target.value)} placeholder="Zotero API key"
                  className="w-full bg-gray-800 border border-gray-700 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-blue-500" />
                <button onClick={() => loadZoteroCollections('web', zKey)} disabled={!zKey.trim()}
                  className="w-full bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white rounded-xl py-3 text-sm font-medium transition">
                  Connect Zotero →
                </button>
              </div>
            ) : (
              <>
                {zMode === 'local' && zDir && <p className="text-gray-600 text-xs">Library: {zDir}</p>}
                {zMode === 'web' && zUser && <p className="text-gray-600 text-xs">Zotero account: {zUser}</p>}
                <div className="space-y-1 max-h-60 overflow-y-auto">
                  {zColls.map(c => (
                    <label key={c.id} className={`flex items-center justify-between gap-3 px-3 py-2 rounded-xl cursor-pointer border ${zSel === c.id ? 'border-blue-500 bg-gray-800' : 'border-gray-800 hover:bg-gray-800/50'}`}>
                      <span className="flex items-center gap-2 text-sm">
                        <input type="radio" name="zcol" checked={zSel === c.id} onChange={() => setZSel(c.id)} />
                        {c.name}
                      </span>
                      <span className="text-gray-500 text-xs">{c.item_count} papers</span>
                    </label>
                  ))}
                </div>
                {zColls.length > 0 && (
                  <button onClick={() => isReviewType ? induceFromZotero() : groundFromZotero()} disabled={zSel == null}
                    className="w-full bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white rounded-xl py-3 text-sm font-medium transition">
                    {isReviewType ? `Induce ${frameworkLabel} from these papers →` : 'Draft grounded in these papers →'}
                  </button>
                )}
                <button onClick={() => loadZoteroCollections()} className="text-gray-500 hover:text-white text-xs transition">↻ reload</button>
              </>
            )}
          </div>
        ) : (
        <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6">
          {picoLoading ? (
            <div className="flex items-center gap-3 py-4">
              <div className="w-5 h-5 border-2 border-blue-400 border-t-transparent rounded-full animate-spin" />
              <p className="text-blue-400 text-sm">Claude is drafting your {researchTypeKey === 'SCOPING_REVIEW' ? 'PCC framework' : researchTypeKey === 'COHORT_STUDY' ? 'PECO framework' : 'PICO'}...</p>
            </div>
          ) : (
            <div className="space-y-4">
              {!picoComplete && (
                <div className="flex justify-end">
                  <button onClick={() => { setRechoose(true); setZErr('') }}
                    title="Re-draft from a different source — your Zotero papers or the dialogue & audit."
                    className="text-xs text-gray-500 hover:text-white transition">↺ Re-draft (change source)</button>
                </div>
              )}
              {draftSource === 'zotero' && (
                <div className="flex items-center justify-between gap-3">
                  {zProvenance.length > 0 ? (
                    <span className="flex-1 bg-green-950/40 border border-green-800 rounded-xl px-3 py-2 text-green-300 text-xs">
                      {isReviewType
                        ? `✓ ${frameworkLabel} induced from ${zProvenance.length} Zotero paper${zProvenance.length !== 1 ? 's' : ''} — every element is grounded in your collection. Review and edit below.`
                        : `✓ Drafted with ${zProvenance.length} Zotero paper${zProvenance.length !== 1 ? 's' : ''} as background — the design is yours; its rationale is grounded in your collection. Review and edit below.`}
                    </span>
                  ) : <span className="flex-1" />}
                  <button onClick={() => { setReinduce(true); setZErr('') }}
                    title={isReviewType
                      ? 'Re-run the induction from your Zotero collection — use this after adding or removing papers in Zotero.'
                      : 'Re-draft grounded in your Zotero collection — use this after adding or removing papers in Zotero.'}
                    className="shrink-0 text-xs text-blue-300 hover:text-white underline whitespace-nowrap transition">{isReviewType ? '↺ Re-induce from Zotero' : '↺ Re-draft from Zotero'}</button>
                </div>
              )}
              {draftSource === 'zotero' && <ReadingReport papers={zProvenance} skipped={zSkipped} />}
              <EditableField label="P — Population" value={pico.P}
                onChange={v => { setPico(prev => ({ ...prev, P: v })); setPicoReview(null) }}
                hint={researchTypeKey === 'UMBRELLA_REVIEW'
                  ? 'What population must ELIGIBLE REVIEWS cover? This describes review-level eligibility, not trial/study participants.'
                  : researchTypeKey === 'SCOPING_REVIEW'
                  ? 'Who or what is the focus of the review? Describe broadly enough to capture the range of relevant literature.'
                  : researchTypeKey === 'COHORT_STUDY'
                  ? 'Who will be enrolled in the cohort? Be specific: age, condition, setting, recruitment source.'
                  : 'Who are the participants? Be specific: age, condition, setting, characteristics.'} />
              <EditableField label={researchTypeKey === 'SCOPING_REVIEW' ? 'C — Concept' : researchTypeKey === 'COHORT_STUDY' ? 'E — Exposure' : 'I — Intervention / Exposure'} value={pico.I}
                onChange={v => { setPico(prev => ({ ...prev, I: v })); setPicoReview(null) }}
                hint={researchTypeKey === 'UMBRELLA_REVIEW'
                  ? 'What intervention/exposure must the eligible reviews have examined?'
                  : researchTypeKey === 'SCOPING_REVIEW'
                  ? 'The core concept being explored (an intervention, phenomenon, technology, or issue) — described broadly, not as a single testable exposure.'
                  : researchTypeKey === 'COHORT_STUDY'
                  ? 'What exposure is being studied? Define it clearly enough to classify each participant as exposed or unexposed, and specify how/when it is measured.'
                  : 'What is being studied? Define it clearly enough to apply to any study.'} />
              {researchTypeKey === 'SCOPING_REVIEW' ? (
                <EditableField label="C — Context" value={pico.C}
                  onChange={v => { setPico(prev => ({ ...prev, C: v })); setPicoReview(null) }}
                  hint="The setting, geographic location, cultural factors, or specific circumstances relevant to the review." />
              ) : researchTypeKey === 'COHORT_STUDY' ? (
                <EditableField label="C — Comparison (unexposed / reference group)" value={pico.C}
                  onChange={v => { setPico(prev => ({ ...prev, C: v })); setPicoReview(null) }}
                  hint="Who is the unexposed or reference-level comparison group within the cohort?" />
              ) : (
                <EditableField label="C — Comparison" value={pico.C}
                  onChange={v => { setPico(prev => ({ ...prev, C: v })); setPicoReview(null) }}
                  hint="Compared to what? If no comparator applies, explain why." />
              )}
              {researchTypeKey !== 'SCOPING_REVIEW' && (
                <EditableField label="O — Outcome" value={pico.O}
                  onChange={v => { setPico(prev => ({ ...prev, O: v })); setPicoReview(null) }}
                  hint={researchTypeKey === 'COHORT_STUDY'
                    ? 'What health outcome is being measured? Specify how it will be ascertained and over what follow-up period.'
                    : 'What is being measured? List primary and secondary outcomes.'} />
              )}
              <div className="border-t border-gray-700 pt-4">
                <EditableField label={researchTypeKey === 'SCOPING_REVIEW' ? 'Research Question (derived from PCC)' : researchTypeKey === 'COHORT_STUDY' ? 'Research Question (derived from PECO)' : 'Research Question (derived from PICO)'} value={pico.question}
                  onChange={v => { setPico(prev => ({ ...prev, question: v })); setPicoReview(null) }}
                  hint={researchTypeKey === 'SCOPING_REVIEW' ? 'One broad, exploratory question that follows from P, Concept, Context — not a hypothesis-testing question.' : researchTypeKey === 'COHORT_STUDY' ? 'One clear, answerable question about the association between exposure and outcome — an observational question, not one requiring randomisation.' : 'One clear, answerable question that follows from P, I, C, O.'} rows={2} />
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
                      <span className="text-xs text-gray-500">Step 1 — Claude Review</span>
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
                    {picoVerifying ? 'Reviewing...' : picoReview ? '↺ Re-run Review' : '🔍 Review'}
                  </button>
                  <button onClick={completeStep}
                    className="flex-1 bg-green-600 hover:bg-green-500 text-white text-sm font-medium py-2.5 rounded-xl transition">
                    ✓ Verify &amp; Complete Step
                  </button>
                </div>
              )}

              {!picoComplete && !hasContent && (
                <p className="text-yellow-400 text-xs">⚠ Fill in at least {researchTypeKey === 'SCOPING_REVIEW' ? 'Population, Concept, and Context' : researchTypeKey === 'COHORT_STUDY' ? 'Population, Exposure, and Outcome' : 'Population, Intervention, and Outcome'} to continue.</p>
              )}

              {picoComplete && (
                <div className="bg-green-950 border border-green-700 rounded-xl px-4 py-3 flex items-center justify-between">
                  <p className="text-green-400 text-sm font-medium">✓ Step 1 Complete — {researchTypeKey === 'SCOPING_REVIEW' ? 'PCC framework' : researchTypeKey === 'COHORT_STUDY' ? 'PECO framework' : 'PICO'} defined and confirmed</p>
                  <button onClick={() => setPicoComplete(false)} className="text-gray-500 hover:text-white text-xs transition">Edit</button>
                </div>
              )}
            </div>
          )}
        </div>
        )}

        <button onClick={goToPlaybook}
          className="w-full bg-gray-900 border border-gray-800 hover:border-gray-600 text-gray-400 hover:text-white text-sm font-medium py-3 rounded-2xl transition">
          ← Back to Steps
        </button>

      </div>
    </main>
  )
}