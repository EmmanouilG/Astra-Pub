'use client'
import { getStepCount, getTypeMeta, getStepsForType } from '../lib/stepRegistry'
import { useState, useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import {
  getResearch,
  saveStepData,
  markStepComplete,
  saveStepReview,
  markDependentsStale,
  clearStale,
} from '../lib/researchStore'
import { STEP_LABELS } from '../lib/stepDependencies'
import { getDeclarations, declarationsReviewText, missingDeclarations } from '../lib/declarations'
import DeclarationsForm from '../components/DeclarationsForm'
import { autoDetectChecklistItems } from '../lib/checklistAutodetect'
import { API_BASE } from '../lib/apiBase'
import { PRISMA_2020_CHECKLIST_VERSION, migratePrismaChecks } from '../lib/prismaChecklistMigration'

const REFERENCE_STATUS = {
  verified:    { label: 'Verified',        style: 'bg-green-950 text-green-300 border-green-700' },
  check:       { label: 'Details differ',  style: 'bg-yellow-950 text-yellow-300 border-yellow-700' },
  not_found:   { label: 'Not found',       style: 'bg-red-950 text-red-300 border-red-700' },
  not_checked: { label: 'Not checked',     style: 'bg-gray-800 text-gray-400 border-gray-700' },
}

// Check of the manuscript's own reference list (reference_checker.py). It is
// required before the manuscript step can be completed, again after each change.
function ReferenceCheck({ references, check, current, checking, error, onCheck, onContinueWithout }) {
  const c = check?.counts
  return (
    <div className="bg-gray-950 border border-gray-800 rounded-xl p-4 space-y-3">
      <div>
        <p className="text-sm text-white font-medium">Reference check (required)</p>
        <p className="text-gray-500 text-xs mt-0.5 leading-relaxed">
          Looks up every reference in CrossRef and Europe PMC and compares title, authors, year and journal. No AI is used.
        </p>
      </div>
      <button onClick={onCheck} disabled={checking || !references.trim()}
        className="w-full bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-sm font-medium py-2.5 rounded-xl transition">
        {checking ? 'Checking the references… (up to a few minutes)' : check && !check.failed ? '↺ Check the references again' : 'Check the references'}
      </button>
      {!references.trim() && <p className="text-gray-500 text-xs">Write your reference list first.</p>}
      {error && (
        <div className="space-y-1">
          <p className="text-red-400 text-xs">{error}</p>
          <button onClick={onContinueWithout} className="text-gray-400 hover:text-white text-xs underline transition">
            Continue without the check (this is recorded in your audit trail)
          </button>
        </div>
      )}
      {check && !current && !checking && references.trim() && (
        <p className="text-yellow-400 text-xs">⚠ The reference list changed after this check. Please check it again.</p>
      )}
      {check?.failed && current && (
        <p className="text-yellow-400 text-xs">⚠ You continued without the check. These references are not verified.</p>
      )}
      {c && (
        <>
          <p className="text-gray-300 text-xs">
            {c.total} references: {c.verified} verified, {c.check} with different details, {c.not_found} not found{c.not_checked > 0 ? `, ${c.not_checked} not checked` : ''}.
            {(c.check > 0 || c.not_found > 0) && ' Correct these, or check them by hand.'}
          </p>
          <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
            {(check.results || []).map(r => {
              const s = REFERENCE_STATUS[r.status] || REFERENCE_STATUS.not_checked
              return (
                <div key={r.n} className="bg-gray-900 border border-gray-800 rounded-lg p-3">
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-xs text-gray-300 leading-relaxed min-w-0 break-words">{r.n}. {r.reference}</p>
                    <span className={`shrink-0 text-[10px] font-medium px-2 py-0.5 rounded-full border ${s.style}`}>{s.label}</span>
                  </div>
                  {(r.notes || []).map((note, i) => <p key={i} className="text-xs text-yellow-400/80 mt-1 break-words">{note}</p>)}
                  {r.record?.doi && (
                    <a href={`https://doi.org/${r.record.doi}`} target="_blank" rel="noopener noreferrer"
                      className="text-xs text-blue-400 hover:text-blue-300 underline break-all">{r.record.source} record</a>
                  )}
                </div>
              )
            })}
          </div>
        </>
      )}
    </div>
  )
}

// Which step numbers this page (/reporting) covers, per research type.
// SR, Umbrella Review, RCT: 11,12. Meta-Analysis: 12,13. Scoping Review:
// 9,10. Cohort Study: 10,11 (labelled "results & flow" + manuscript).
function getReportingStepNumbers(researchTypeKey) {
  const steps = getStepsForType(researchTypeKey || 'SYSTEMATIC_REVIEW')
  const nums = steps.filter(s => s.page === '/reporting').map(s => s.number)
  return nums.length === 2 ? nums : [11, 12]
}

// PRISMA 2020 checklist — the OFFICIAL 27 items, numbering and topics of
// Page et al., BMJ 2021;372:n71, Table 1 (verified against the published table,
// 2026-12-15; the same list as PRISMA_2020_ITEMS in api.py). One row per item;
// items with sub-items (10, 13, 16, 20, 23, 24) carry them in the label so none
// is dropped. The previous list used PRISMA-2009-style numbering (5 = protocol,
// 22 = summary of findings, no effect-measures / reporting-bias / certainty
// items) under a "PRISMA 2020" heading — see PRISMA_2009_TO_2020 below for how
// ticks saved under that old numbering are carried over.
const PRISMA_CHECKLIST_ITEMS = [
  { section: 'Title',             item: 1,  label: 'Title — identifies the report as a systematic review' },
  { section: 'Abstract',          item: 2,  label: 'Abstract — see the PRISMA 2020 for Abstracts checklist' },
  { section: 'Introduction',      item: 3,  label: 'Rationale — the rationale for the review in the context of existing knowledge' },
  { section: 'Introduction',      item: 4,  label: 'Objectives — an explicit statement of the objective(s) or question(s) the review addresses' },
  { section: 'Methods',           item: 5,  label: 'Eligibility criteria — inclusion and exclusion criteria, and how studies were grouped for the syntheses' },
  { section: 'Methods',           item: 6,  label: 'Information sources — all databases, registers, websites, organisations, reference lists and other sources, with the date each was last searched or consulted' },
  { section: 'Methods',           item: 7,  label: 'Search strategy — full search strategies for ALL databases, registers and websites, including any filters and limits used' },
  { section: 'Methods',           item: 8,  label: 'Selection process — how eligibility was decided: how many reviewers screened each record, whether independently, any automation tools' },
  { section: 'Methods',           item: 9,  label: 'Data collection process — how data were collected: how many reviewers, whether independently, how data were obtained or confirmed, any automation tools' },
  { section: 'Methods',           item: 10, label: 'Data items — (10a) outcomes for which data were sought; (10b) all other variables sought, and assumptions about missing or unclear information' },
  { section: 'Methods',           item: 11, label: 'Study risk of bias assessment — tool(s) used, how many reviewers assessed each study and whether independently' },
  { section: 'Methods',           item: 12, label: 'Effect measures — the effect measure(s) used for each outcome (e.g. risk ratio, mean difference)' },
  { section: 'Methods',           item: 13, label: 'Synthesis methods — (13a) which studies were eligible for each synthesis; (13b) data preparation; (13c) tabulation/display; (13d) synthesis methods and rationale; (13e) exploring heterogeneity; (13f) sensitivity analyses' },
  { section: 'Methods',           item: 14, label: 'Reporting bias assessment — methods used to assess risk of bias due to missing results' },
  { section: 'Methods',           item: 15, label: 'Certainty assessment — methods used to assess certainty (or confidence) in the body of evidence for an outcome (e.g. GRADE)' },
  { section: 'Results',           item: 16, label: 'Study selection — (16a) results of the search and selection, ideally with a flow diagram; (16b) studies that seemed eligible but were excluded, with reasons' },
  { section: 'Results',           item: 17, label: 'Study characteristics — cite each included study and present its characteristics' },
  { section: 'Results',           item: 18, label: 'Risk of bias in studies — risk of bias assessments for each included study' },
  { section: 'Results',           item: 19, label: 'Results of individual studies — for all outcomes, summary statistics per group and an effect estimate with its precision (e.g. 95% CI)' },
  { section: 'Results',           item: 20, label: 'Results of syntheses — (20a) characteristics and risk of bias of contributing studies; (20b) results of each synthesis (estimate, precision, heterogeneity; or direction of effect); (20c) causes of heterogeneity; (20d) sensitivity analyses' },
  { section: 'Results',           item: 21, label: 'Reporting biases — assessments of risk of bias due to missing results for each synthesis assessed' },
  { section: 'Results',           item: 22, label: 'Certainty of evidence — assessments of certainty (or confidence) in the body of evidence for each outcome assessed' },
  { section: 'Discussion',        item: 23, label: 'Discussion — (23a) interpretation in the context of other evidence; (23b) limitations of the evidence; (23c) limitations of the review processes; (23d) implications for practice, policy and research' },
  { section: 'Other information', item: 24, label: 'Registration and protocol — (24a) register name and number, or state the review was not registered; (24b) where the protocol can be accessed, or state none was prepared; (24c) any amendments' },
  { section: 'Other information', item: 25, label: 'Support — sources of financial or non-financial support and the role of the funders or sponsors' },
  { section: 'Other information', item: 26, label: 'Competing interests — declare any competing interests of review authors' },
  { section: 'Other information', item: 27, label: 'Availability of data, code and other materials — which are publicly available and where' },
]


// PRIOR 2022 checklist, flattened to 27 main items (merging a/b/c sub-items
// into one descriptive line, same simplification style as the PRISMA list
// above) — Gates M, Gates A, Pieper D, et al. Reporting guideline for
// overviews of reviews of healthcare interventions: development of the
// PRIOR statement. BMJ 2022;378:e070849. Umbrella Review's own reporting
// standard — distinct from PRISMA 2020, not a variant of it.
const PRIOR_CHECKLIST_ITEMS = [
  { section: 'Title',        item: 1,  label: 'Title identifies the report as an overview of reviews' },
  { section: 'Abstract',     item: 2,  label: 'Abstract provides a comprehensive and accurate summary of purpose, methods, and results' },
  { section: 'Introduction', item: 3,  label: 'Describes the rationale for the overview of reviews in the context of existing knowledge' },
  { section: 'Introduction', item: 4,  label: 'Provides an explicit statement of the objective(s) or question(s) addressed' },
  { section: 'Methods',      item: 5,  label: 'Eligibility criteria specified, including the definition of "systematic review" used and rationale for any supplemental primary studies' },
  { section: 'Methods',      item: 6,  label: 'All information sources (databases, registers, websites, organisations) and search dates specified' },
  { section: 'Methods',      item: 7,  label: 'Full reproducible search strategies presented for all databases and registers' },
  { section: 'Methods',      item: 8,  label: 'Study selection process described, including how overlap in populations/interventions/outcomes was identified and managed during selection' },
  { section: 'Methods',      item: 9,  label: 'Data collection process described, including methods for managing primary study overlap and discrepant data across reviews' },
  { section: 'Methods',      item: 10, label: 'All variables and outcomes for which data were sought are listed and defined' },
  { section: 'Methods',      item: 11, label: 'Methods for assessing risk of bias / methodological quality of included reviews (and primary studies within them, if done) described' },
  { section: 'Methods',      item: 12, label: 'Methods for synthesising results described, including exploration of heterogeneity and any sensitivity analyses' },
  { section: 'Methods',      item: 13, label: 'Methods for assessing risk of bias due to missing results (reporting bias) described' },
  { section: 'Methods',      item: 14, label: 'Methods for assessing certainty (confidence) in the body of evidence described' },
  { section: 'Results',      item: 15, label: 'Results of the search and selection process reported, ideally with a flow diagram, including excluded-but-seemingly-eligible reviews with reasons' },
  { section: 'Results',      item: 16, label: 'Each included systematic review (and supplemental primary study, if any) cited with its characteristics presented' },
  { section: 'Results',      item: 17, label: 'Extent of primary study overlap across included reviews described (e.g. Corrected Covered Area)' },
  { section: 'Results',      item: 18, label: 'Risk of bias / methodological quality assessments presented for each included review (and primary studies within, if done)' },
  { section: 'Results',      item: 19, label: 'Evidence summarised for all outcomes, with meta-analysis results, heterogeneity, and sensitivity analyses reported if done' },
  { section: 'Results',      item: 20, label: 'Risk of bias due to missing results presented for each summary or synthesis assessed' },
  { section: 'Results',      item: 21, label: 'Certainty (confidence) in the body of evidence presented for each outcome' },
  { section: 'Discussion',   item: 22, label: 'Main findings summarised (including discrepancies across reviews), interpreted in context, limitations discussed, and implications for practice/policy/research addressed' },
  { section: 'Other',        item: 23, label: 'Registration and protocol information provided, including any amendments and when they were made' },
  { section: 'Other',        item: 24, label: 'Sources of financial or non-financial support and the role of funders described' },
  { section: 'Other',        item: 25, label: 'Competing interests of the authors declared' },
  { section: 'Other',        item: 26, label: 'Corresponding author contact information and individual author contributions / guarantor described' },
  { section: 'Other',        item: 27, label: 'Availability of data collection forms, extracted data, analytic code, and other materials reported' },
]

// PRISMA-ScR 2018 checklist — Scoping Review's own reporting standard,
// distinct from both PRISMA 2020 and PRIOR 2022 (uses "sources of evidence"
// and "charting" terminology; explicitly makes critical appraisal optional
// since scoping reviews may include heterogeneous evidence types). All 22
// items map directly to the official table, no flattening needed — Tricco
// AC, Lillie E, Zarin W, et al. PRISMA Extension for Scoping Reviews
// (PRISMA-ScR): Checklist and Explanation. Ann Intern Med. 2018;169:467-473.
const PRISMA_SCR_CHECKLIST_ITEMS = [
  { section: 'Title',        item: 1,  label: 'Title identifies the report as a scoping review' },
  { section: 'Abstract',     item: 2,  label: 'Structured summary includes background, objectives, eligibility criteria, sources of evidence, charting methods, results, and conclusions' },
  { section: 'Introduction', item: 3,  label: 'Describes the rationale for the review in context of what is already known, and why a scoping review approach was chosen' },
  { section: 'Introduction', item: 4,  label: 'States explicit questions/objectives with reference to key elements (population, concepts, context)' },
  { section: 'Methods',      item: 5,  label: 'Indicates whether a protocol exists, where it can be accessed, and registration information if available' },
  { section: 'Methods',      item: 6,  label: 'Specifies eligibility criteria for sources of evidence (years, language, publication status) with rationale' },
  { section: 'Methods',      item: 7,  label: 'Describes all information sources searched, including dates of coverage and date of most recent search' },
  { section: 'Methods',      item: 8,  label: 'Presents the full reproducible search strategy for at least one database' },
  { section: 'Methods',      item: 9,  label: 'States the process for selecting sources of evidence (screening and eligibility)' },
  { section: 'Methods',      item: 10, label: 'Describes the data charting process (forms used, independent/duplicate charting, author contact)' },
  { section: 'Methods',      item: 11, label: 'Lists and defines all variables for which data were sought, and any assumptions/simplifications' },
  { section: 'Methods',      item: 12, label: 'If critical appraisal of individual sources of evidence was done, provides rationale and methods used (optional — not required for scoping reviews)', optional: true },
  { section: 'Methods',      item: 13, label: 'Describes the methods of handling and summarising the charted data' },
  { section: 'Results',      item: 14, label: 'Gives numbers of sources screened, assessed for eligibility, and included, with exclusion reasons at each stage (ideally a flow diagram)' },
  { section: 'Results',      item: 15, label: 'For each source of evidence, presents charted characteristics and citations' },
  { section: 'Results',      item: 16, label: 'If done, presents critical appraisal data for included sources of evidence (optional — not required for scoping reviews)', optional: true },
  { section: 'Results',      item: 17, label: 'For each included source, presents the relevant charted data related to the review questions/objectives' },
  { section: 'Results',      item: 18, label: 'Summarises and/or presents the charting results as they relate to the review questions/objectives' },
  { section: 'Discussion',   item: 19, label: 'Summarises main results (concepts, themes, types of evidence available), links to review questions/objectives, considers relevance to key groups' },
  { section: 'Discussion',   item: 20, label: 'Discusses limitations of the scoping review process' },
  { section: 'Discussion',   item: 21, label: 'Provides general interpretation of results with respect to review questions/objectives and implications/next steps' },
  { section: 'Other',        item: 22, label: 'Describes funding sources for included sources of evidence and for the scoping review, and the role of funders' },
]

// SPIRIT 2025 checklist, flattened to 34 rows (merging each item's a/b/c/d
// sub-parts into one descriptive line, same simplification style as the
// PRISMA list above) — SPIRIT 2025 Statement, BMJ 2025;389:e081477
// (doi:10.1136/bmj-2024-081477). SPIRIT 2025 SUPERSEDES SPIRIT 2013, which
// should no longer be used or cited. This is the PROTOCOL reporting standard —
// the correct instrument for a trial protocol. (CONSORT 2010/2025 governs the
// COMPLETED-trial report, whose results items a design-stage protocol cannot
// yet satisfy.) New in 2025: an Open Science section (items 4-8), patient and
// public involvement (item 11), and trial monitoring (item 29); 34 items (was 33).
const SPIRIT_2025_CHECKLIST_ITEMS = [
  { section: 'Administrative information', item: 1,  label: 'Title stating the trial design, population, and interventions, identified as a protocol; and a structured summary including WHO Trial Registration Data Set items' },
  { section: 'Administrative information', item: 2,  label: 'Protocol version — date and identifier' },
  { section: 'Administrative information', item: 3,  label: 'Roles and responsibilities — protocol contributors, sponsor contact, role of sponsor/funders, and coordinating/steering/adjudication/data-management committees' },
  { section: 'Open science', item: 4,  label: 'Trial registration — registry name, identifying number (with URL), and date of registration; or the intended registry if not yet registered' },
  { section: 'Open science', item: 5,  label: 'Where the trial protocol and statistical analysis plan can be accessed' },
  { section: 'Open science', item: 6,  label: 'Where and how the de-identified participant data (with data dictionary), statistical code, and other materials will be accessible' },
  { section: 'Open science', item: 7,  label: 'Sources of funding and other support; and financial and other conflicts of interest for principal investigators and steering committee members' },
  { section: 'Open science', item: 8,  label: 'Dissemination policy — plans to communicate results to participants, professionals, the public and others (registry reporting, plain-language summary, publication)' },
  { section: 'Introduction',   item: 9,  label: 'Background and rationale, including benefits and harms of each intervention, and the explanation for the choice of comparator' },
  { section: 'Introduction',   item: 10, label: 'Specific objectives related to benefits and harms' },
  { section: 'Methods: Patient and public involvement, trial design', item: 11, label: 'Patient and public involvement in the design, conduct, and reporting of the trial (or plans for it) — NEW in SPIRIT 2025' },
  { section: 'Methods: Patient and public involvement, trial design', item: 12, label: 'Trial design — type (e.g. parallel group, crossover), allocation ratio, and framework (superiority, equivalence, non-inferiority, exploratory)' },
  { section: 'Methods: Participants, interventions, outcomes', item: 13, label: 'Trial setting — settings and locations (e.g. community, hospital; countries, sites) where the trial will be conducted' },
  { section: 'Methods: Participants, interventions, outcomes', item: 14, label: 'Eligibility criteria for participants, and if applicable for sites and for individuals who will deliver the interventions' },
  { section: 'Methods: Participants, interventions, outcomes', item: 15, label: 'Intervention and comparator with enough detail for replication; criteria for discontinuing/modifying; adherence strategies; and permitted/prohibited concomitant care' },
  { section: 'Methods: Participants, interventions, outcomes', item: 16, label: 'Primary and secondary outcomes — measurement variable, analysis metric, method of aggregation, and timepoint for each' },
  { section: 'Methods: Participants, interventions, outcomes', item: 17, label: 'Harms — how they are defined and will be assessed (systematically or non-systematically)' },
  { section: 'Methods: Participants, interventions, outcomes', item: 18, label: 'Participant timeline — schedule of enrolment, interventions (incl. run-ins/washouts), assessments and visits; a schematic diagram is recommended' },
  { section: 'Methods: Participants, interventions, outcomes', item: 19, label: 'Sample size — how it was determined, including all supporting assumptions' },
  { section: 'Methods: Participants, interventions, outcomes', item: 20, label: 'Recruitment — strategies for achieving adequate enrolment to reach the target sample size' },
  { section: 'Methods: Assignment of interventions', item: 21, label: 'Randomisation — who generates the allocation sequence and the method; type of randomisation and any stratification/restriction (e.g. blocking)' },
  { section: 'Methods: Assignment of interventions', item: 22, label: 'Allocation concealment mechanism used to implement the random sequence, with steps to conceal it until interventions are assigned' },
  { section: 'Methods: Assignment of interventions', item: 23, label: 'Implementation — whether those who enrol and those who assign participants will have access to the random allocation sequence' },
  { section: 'Methods: Assignment of interventions', item: 24, label: 'Blinding — who will be blinded; how blinding will be achieved and the similarity of interventions; and circumstances/procedure for unblinding' },
  { section: 'Methods: Data collection, management, analysis', item: 25, label: 'Data collection methods (with instrument reliability/validity and quality processes) and plans to promote retention and complete follow-up' },
  { section: 'Methods: Data collection, management, analysis', item: 26, label: 'Data management — plans for data entry, coding, security and storage, including data-quality processes (e.g. double data entry, range checks); where further details can be accessed' },
  { section: 'Methods: Data collection, management, analysis', item: 27, label: 'Statistical methods for primary/secondary outcomes (incl. harms); the analysis population; handling of missing data; and additional analyses (subgroup/sensitivity)' },
  { section: 'Methods: Monitoring', item: 28, label: 'Data monitoring committee — composition, role, independence, and conflicts of interest (or why none is needed); and any interim analyses and stopping guidelines' },
  { section: 'Methods: Monitoring', item: 29, label: 'Trial monitoring — frequency and procedures for monitoring trial conduct; if none, an explanation — NEW in SPIRIT 2025 (replaces the 2013 auditing item)' },
  { section: 'Ethics', item: 30, label: 'Plans for seeking research ethics committee / institutional review board approval' },
  { section: 'Ethics', item: 31, label: 'Plans for communicating important protocol modifications to relevant parties' },
  { section: 'Ethics', item: 32, label: 'Consent or assent — who will obtain it and how; and additional provisions for use of data and biological specimens in ancillary studies, if applicable' },
  { section: 'Ethics', item: 33, label: 'Confidentiality — how personal information is collected, shared, and maintained before, during, and after the trial' },
  { section: 'Ethics', item: 34, label: 'Ancillary and post-trial care — provisions, if any, and compensation for those harmed by trial participation' },
]

// CONSORT 2025 checklist — the reporting standard for a COMPLETED randomised
// trial (SPIRIT 2025 above governs the protocol). Flattened to the 30 main
// items (letter sub-parts merged into one line, same style as the arrays
// above). Hopewell S, et al. CONSORT 2025 statement. JAMA/Lancet/BMJ/PLoS Med
// 2025 (doi:10.1371/journal.pmed.1004587). NEW vs 2010: Open Science (items
// 2-5), patient & public involvement (8), harms definition (15) + harms
// results (27), intervention fidelity/concomitant care (24). The Results
// items (22-28) require the trial's ACTUAL data.
const CONSORT_2025_CHECKLIST_ITEMS = [
  { section: 'Title & Abstract', item: 1,  label: 'Title identifies the study as a randomised trial; abstract gives a structured summary of trial design, methods, results, and conclusions' },
  { section: 'Open science', item: 2,  label: 'Trial registration — registry name, registration number (with URL), and date of registration' },
  { section: 'Open science', item: 3,  label: 'Where the full trial protocol and statistical analysis plan can be accessed' },
  { section: 'Open science', item: 4,  label: 'Availability of the de-identified participant-level data, statistical code, and other materials' },
  { section: 'Open science', item: 5,  label: 'Sources of funding and the role of funders; and each author’s financial and other conflicts of interest' },
  { section: 'Introduction', item: 6,  label: 'Scientific background and rationale for the trial' },
  { section: 'Introduction', item: 7,  label: 'Specific objectives or hypotheses, including any relating to harms' },
  { section: 'Methods', item: 8,  label: 'Patient and public involvement in the design, conduct, or reporting of the trial (or its absence)' },
  { section: 'Methods', item: 9,  label: 'Trial design (e.g. parallel, factorial), allocation ratio, and framework (superiority, non-inferiority, equivalence)' },
  { section: 'Methods', item: 10, label: 'Important changes to methods after trial commencement, with reasons' },
  { section: 'Methods', item: 11, label: 'Settings and locations where the data were collected' },
  { section: 'Methods', item: 12, label: 'Eligibility criteria for participants (and, where applicable, for sites and those delivering the interventions)' },
  { section: 'Methods', item: 13, label: 'The interventions for each group with enough detail to allow replication, including how and when they were administered' },
  { section: 'Methods', item: 14, label: 'Prespecified primary and secondary outcomes — measurement variable, analysis metric, method of aggregation, and time point for each' },
  { section: 'Methods', item: 15, label: 'How harms were defined and how they were identified and assessed' },
  { section: 'Methods', item: 16, label: 'How sample size was determined (with assumptions); and any interim analyses and stopping guidelines' },
  { section: 'Methods', item: 17, label: '(17a) Who generated the random allocation sequence and the method used; (17b) type of randomisation and any restriction (e.g. stratification, blocking and block size)' },
  { section: 'Methods', item: 18, label: 'Mechanism used to implement the allocation sequence and conceal it until interventions were assigned' },
  { section: 'Methods', item: 19, label: 'Implementation — whether the personnel who enrolled and those who assigned participants to the interventions had access to the random allocation sequence' },
  { section: 'Methods', item: 20, label: 'Who was blinded after assignment (participants, care providers, outcome assessors) and how; and similarity of interventions' },
  { section: 'Methods', item: 21, label: 'Statistical methods for comparing groups on primary and secondary outcomes and harms; the analysis population (ITT / per-protocol); handling of missing data; and any additional analyses (subgroup/sensitivity), pre-specified vs post-hoc' },
  { section: 'Results', item: 22, label: 'Participant flow per group — numbers randomised, receiving the intended treatment, and analysed for the primary outcome; with losses and exclusions after randomisation and the reasons (flow diagram recommended)' },
  { section: 'Results', item: 23, label: 'Dates defining the recruitment and follow-up periods; and why the trial ended or was stopped' },
  { section: 'Results', item: 24, label: 'What was actually delivered compared with what was planned (fidelity); and concomitant care received by each group' },
  { section: 'Results', item: 25, label: 'A table of baseline demographic and clinical characteristics for each group' },
  { section: 'Results', item: 26, label: 'For each primary and secondary outcome, by group: number included in the analysis, number with available data at the time point, result for each group, the estimated effect size and its precision (e.g. 95% CI); for binary outcomes, both absolute and relative effect sizes' },
  { section: 'Results', item: 27, label: 'All important harms or unintended effects in each group' },
  { section: 'Results', item: 28, label: 'Results of any other analyses performed (e.g. subgroup, sensitivity), distinguishing pre-specified from exploratory' },
  { section: 'Discussion', item: 29, label: 'Interpretation consistent with the results, balancing benefits and harms and considering other relevant evidence' },
  { section: 'Discussion', item: 30, label: 'Trial limitations, sources of potential bias, imprecision, multiplicity, and generalisability (external validity)' },
]

// STROBE 2007 checklist, 22 rows (each item's a/b/c sub-parts are named
// inside its row — sub-item wording checked against the STROBE E&E,
// PMC2020496, 2026-12-15; same simplification style as the
// PRISMA list above) — von Elm E, Altman DG, Egger M, et al. The
// Strengthening the Reporting of Observational Studies in Epidemiology
// (STROBE) Statement: guidelines for reporting observational studies.
// Lancet 2007;370:1453-1457. Cohort-study version of the checklist.
const STROBE_CHECKLIST_ITEMS = [
  { section: 'Title & Abstract', item: 1,  label: 'Title/abstract indicates the study design with a commonly used term; abstract gives a balanced summary of what was done and found' },
  { section: 'Introduction',     item: 2,  label: 'Scientific background and rationale for the investigation explained' },
  { section: 'Introduction',     item: 3,  label: 'Specific objectives, including any pre-specified hypotheses, stated' },
  { section: 'Methods',          item: 4,  label: 'Key elements of study design (cohort) presented early in the paper' },
  { section: 'Methods',          item: 5,  label: 'Setting, locations, and relevant dates (recruitment, exposure, follow-up, data collection) described' },
  { section: 'Methods',          item: 6,  label: '(6a) Eligibility criteria, sources and methods of selection of participants, and methods of follow-up; (6b) for matched studies, matching criteria and number of exposed and unexposed' },
  { section: 'Methods',          item: 7,  label: 'All outcomes, exposures, predictors, confounders, and effect modifiers clearly defined' },
  { section: 'Methods',          item: 8,  label: 'For each variable, sources of data and measurement methods given; comparability of assessment across groups described' },
  { section: 'Methods',          item: 9,  label: 'Efforts to address potential sources of bias described' },
  { section: 'Methods',          item: 10, label: 'How study size was arrived at explained' },
  { section: 'Methods',          item: 11, label: 'How quantitative variables were handled in analyses explained, including any groupings and why' },
  { section: 'Methods',          item: 12, label: 'Statistical methods (including confounder control, subgroup/interaction analyses, missing data, loss to follow-up, sensitivity analyses) described' },
  { section: 'Results',          item: 13, label: 'Numbers of individuals at each stage (eligible, exposed/unexposed, completing follow-up, analysed) reported, ideally with a flow diagram; reasons for non-participation given' },
  { section: 'Results',          item: 14, label: 'Characteristics of participants, exposures, and confounders described; missing data and follow-up time summarised' },
  { section: 'Results',          item: 15, label: 'Numbers of outcome events or summary measures over time reported' },
  { section: 'Results',          item: 16, label: '(16a) Unadjusted and confounder-adjusted estimates with precision (e.g. 95% CI), stating which confounders were adjusted for and why; (16b) category boundaries when continuous variables were categorised; (16c) if relevant, relative risk translated into absolute risk for a meaningful time period' },
  { section: 'Results',          item: 17, label: 'Other analyses performed (subgroup, interaction, sensitivity) reported' },
  { section: 'Discussion',       item: 18, label: 'Key results summarised with reference to study objectives' },
  { section: 'Discussion',       item: 19, label: 'Limitations discussed, including sources and direction/magnitude of potential bias' },
  { section: 'Discussion',       item: 20, label: 'Cautious overall interpretation considering objectives, limitations, multiplicity of analyses, results from similar studies, and other relevant evidence' },
  { section: 'Discussion',       item: 21, label: 'Generalisability (external validity) of the results discussed' },
  { section: 'Other',            item: 22, label: 'Source of funding and role of the funders for the present study and, if applicable, for the original study on which it is based' },
]

// MOOSE (Meta-analyses Of Observational Studies in Epidemiology) checklist —
// 34 items across 6 reporting domains, transcribed verbatim from the official
// Elsevier fillable MOOSE checklist (the publisher version editors/reviewers
// use). Original standard: Stroup DF, Berlin JA, Morton SC, et al. Meta-analysis
// of Observational Studies in Epidemiology (MOOSE): a proposal for reporting.
// JAMA 2000;283(15):2008-2012. Numbered 28+ so a Meta-Analysis's combined
// "PRISMA 2020 + MOOSE" checklist keeps every item key unique (PRISMA 1-27,
// MOOSE 28-62). MOOSE is a *reporting* checklist for observational meta-analyses,
// not an extraction schema — it lives in the reporting/packaging layer only.
const MOOSE_CHECKLIST_ITEMS = [
  { section: 'MOOSE — Background',      item: 28, label: 'Problem definition' },
  { section: 'MOOSE — Background',      item: 29, label: 'Hypothesis statement' },
  { section: 'MOOSE — Background',      item: 30, label: 'Description of study outcome(s)' },
  { section: 'MOOSE — Background',      item: 31, label: 'Type of exposure or intervention used' },
  { section: 'MOOSE — Background',      item: 32, label: 'Type of study design used' },
  { section: 'MOOSE — Background',      item: 33, label: 'Study population' },
  { section: 'MOOSE — Search Strategy', item: 34, label: 'Qualifications of searchers (e.g., librarians and investigators)' },
  { section: 'MOOSE — Search Strategy', item: 35, label: 'Search strategy, including time period included in the synthesis and keywords' },
  { section: 'MOOSE — Search Strategy', item: 36, label: 'Effort to include all available studies, including contact with authors' },
  { section: 'MOOSE — Search Strategy', item: 37, label: 'Databases and registries searched' },
  { section: 'MOOSE — Search Strategy', item: 38, label: 'Search software used, name and version, including special features used (e.g., explosion)' },
  { section: 'MOOSE — Search Strategy', item: 39, label: 'Use of hand searching (e.g., reference lists of obtained articles)' },
  { section: 'MOOSE — Search Strategy', item: 40, label: 'List of citations located and those excluded, including justification' },
  { section: 'MOOSE — Search Strategy', item: 41, label: 'Method for addressing articles published in languages other than English' },
  { section: 'MOOSE — Search Strategy', item: 42, label: 'Method of handling abstracts and unpublished studies' },
  { section: 'MOOSE — Search Strategy', item: 43, label: 'Description of any contact with authors' },
  { section: 'MOOSE — Methods',         item: 44, label: 'Description of relevance or appropriateness of studies assembled for assessing the hypothesis to be tested' },
  { section: 'MOOSE — Methods',         item: 45, label: 'Rationale for the selection and coding of data (e.g., sound clinical principles or convenience)' },
  { section: 'MOOSE — Methods',         item: 46, label: 'Documentation of how data were classified and coded (e.g., multiple raters, blinding, and interrater reliability)' },
  { section: 'MOOSE — Methods',         item: 47, label: 'Assessment of confounding (e.g., comparability of cases and controls in studies where appropriate)' },
  { section: 'MOOSE — Methods',         item: 48, label: 'Assessment of study quality, including blinding of quality assessors; stratification or regression on possible predictors of study results' },
  { section: 'MOOSE — Methods',         item: 49, label: 'Assessment of heterogeneity' },
  { section: 'MOOSE — Methods',         item: 50, label: 'Description of statistical methods (e.g., complete description of fixed or random effects models, justification of whether the chosen models account for predictors of study results, dose-response models, or cumulative meta-analysis) in sufficient detail to be replicated' },
  { section: 'MOOSE — Methods',         item: 51, label: 'Provision of appropriate tables and graphics' },
  { section: 'MOOSE — Results',         item: 52, label: 'Graphic summarizing individual study estimates and the overall estimate (e.g. forest plot)' },
  { section: 'MOOSE — Results',         item: 53, label: 'Table giving descriptive information for each study included' },
  { section: 'MOOSE — Results',         item: 54, label: 'Results of sensitivity testing (e.g., subgroup analysis)' },
  { section: 'MOOSE — Results',         item: 55, label: 'Indication of statistical uncertainty of findings' },
  { section: 'MOOSE — Discussion',      item: 56, label: 'Quantitative assessment of bias (e.g., publication bias)' },
  { section: 'MOOSE — Discussion',      item: 57, label: 'Justification for exclusion (e.g., exclusion of non-English-language citations)' },
  { section: 'MOOSE — Discussion',      item: 58, label: 'Assessment of quality of included studies' },
  { section: 'MOOSE — Conclusions',     item: 59, label: 'Consideration of alternative explanations for observed results' },
  { section: 'MOOSE — Conclusions',     item: 60, label: 'Generalization of the conclusions (i.e., appropriate for the data presented and within the domain of the literature review)' },
  { section: 'MOOSE — Conclusions',     item: 61, label: 'Guidelines for future research' },
  { section: 'MOOSE — Conclusions',     item: 62, label: 'Disclosure of funding source' },
]

// Meta-Analysis reports under BOTH PRISMA 2020 (the base reporting standard +
// flow diagram) AND MOOSE (observational-meta-analysis specifics). The two are
// presented as one section-grouped checklist so a researcher confirms all 62
// items in one place; PRISMA groups render first, then the "MOOSE — ..." groups.
const META_ANALYSIS_CHECKLIST_ITEMS = [...PRISMA_CHECKLIST_ITEMS, ...MOOSE_CHECKLIST_ITEMS]

const MANUSCRIPT_SECTIONS = [
  { key: 'title',         label: 'Title',                    required: true },
  { key: 'abstract',      label: 'Abstract',                 required: true },
  { key: 'introduction',  label: 'Introduction',             required: true },
  { key: 'methods',       label: 'Methods',                  required: true },
  { key: 'results',       label: 'Results',                  required: true },
  { key: 'discussion',    label: 'Discussion',               required: true },
  { key: 'conclusion',    label: 'Conclusion',               required: true },
  { key: 'references',    label: 'References',               required: true },
  { key: 'appendices',    label: 'Appendices / Supplementary', required: false },
]

// Per-section guidance for the "Draft with AI" feature: what each manuscript
// section should contain. Kept terse — the strict grounding rules live in the
// prompt itself (draftSection), so the model writes ONLY from pipeline data.
const SECTION_DRAFT_GUIDE = {
  title:        'One concise title line identifying the study design (e.g. "systematic review and meta-analysis of randomised controlled trials") and the topic. Output the title text only.',
  abstract:     'A structured abstract with Background, Objective, Methods, Results, and Conclusions. State the pooled effect and its uncertainty exactly as in the synthesis data, and keep the conclusion consistent with the GRADE/certainty rating.',
  introduction: 'Background/rationale for the review and an explicit objective framed around the PICO. Reference prior work only if it appears in the data. One to two short paragraphs.',
  methods:      'PRISMA 2020 Methods: protocol/registration status, eligibility criteria, information sources and search, study selection and data extraction (number of reviewers if in the data), risk-of-bias tool, synthesis method with rationale, and certainty (GRADE). Disclose process limitations present in the data (e.g. single reviewer, abstract-level extraction).',
  results:      'Study-selection narrative from the flow counts; study characteristics; per-study risk-of-bias results; individual-study results; synthesis (pooled effect, heterogeneity, sensitivity analyses); and certainty — using only the numbers in the data.',
  discussion:   'Summary of main findings, interpretation in context, strengths and limitations, and implications for practice and research. Claim no more than the synthesis and certainty support.',
  conclusion:   'A brief, cautious conclusion consistent with the pooled effect and its certainty. Do not overstate.',
  references:   'A numbered reference list of ONLY the included studies (use each study\'s full citation string from the data verbatim — it already carries authors, title, journal, year, and volume/pages where known) plus any prior review cited in the manuscript, taking that review\'s authors/journal/year/DOI from the existing_reviews records in the data. Include a DOI or PMID only if it appears in the data; for any field the data does not give, omit it — never invent identifiers, volumes, pages, authors, or journals, and do not write "[not reported]" for a reference.',
  appendices:   'Only supplementary material that exists in the data (e.g. a verbatim search strategy, competing-interests or data-availability statements). Do not fabricate supplementary content.',
}

// SPIRIT 2025 (protocol) section guides for a randomised-trial manuscript — a
// primary study, NOT a systematic review. Sections not overridden fall back to
// the review guide above.
const RCT_SECTION_GUIDE = {
  title:        'A title stating the trial design, population and interventions, identified as a PROTOCOL (SPIRIT 2025 Item 1a). Output the title text only.',
  abstract:     'A structured summary of the trial design and METHODS (SPIRIT 2025 Item 1b), including the WHO Trial Registration Data Set items present in the data: design, participants, interventions for each arm, primary outcome, randomisation, blinding, sample size, and registration. A protocol has NO results — do not write a Results heading or any outcome data.',
  introduction: 'Scientific background and rationale including relevant studies of benefits and harms (Item 9a), the choice of comparator (Item 9b), and the specific objectives related to benefits and harms (Item 10). Cite prior studies only if they appear in the data. One to two short paragraphs.',
  methods:      'SPIRIT 2025 Methods for a TRIAL PROTOCOL, in the FUTURE tense, drawn from the trial-design data fields (eligibility, interventions, outcomes, sample_size, randomisation, blinding, analysis_plan): trial design and framework (Item 12); setting (Item 13); eligibility (Item 14); intervention and comparator, discontinuation criteria, adherence and permitted/prohibited concomitant care (Item 15a-d); outcomes with measurement variable, metric, aggregation and time point (Item 16); how harms will be defined and assessed (Item 17); the participant timeline — schedule of enrolment, interventions, assessments and visits (Item 18); sample size with its assumptions (Item 19); recruitment strategy (Item 20); sequence generation, concealment and implementation (Items 21-23); blinding (Item 24); data collection and management (Items 25-26); statistical methods, the analysis population and missing data (Item 27); monitoring (Items 28-29). Write "not reported" for any detail absent from the data.',
  results:      'A protocol has no results. Write one sentence stating that results are not yet available and will be reported according to CONSORT 2025 when the trial is complete. Do not invent participant numbers or outcomes; the PLANNED participant flow belongs in Methods.',
  discussion:   'Discuss the design rationale and the prior evidence that motivated the trial, anticipated strengths and limitations of the design, and the dissemination plans (Item 8) if in the data. Do not interpret results — there are none yet.',
  conclusion:   'A brief statement that no conclusion about efficacy or safety can be drawn until the trial is completed.',
}

// CONSORT 2025 section guides for a COMPLETED randomised trial (the results
// report). Kept separate from the SPIRIT protocol guide above: a completed
// trial is written in the past tense, reports what actually happened, and its
// Results come from the researcher's entered trial results. Item numbers are
// from the CONSORT 2025 statement (Hopewell et al., BMJ 2025; PMC11996237);
// the two "do not" rules are from its explanation and elaboration
// (PMC11995452, Items 16a and 25). Read 2026-12-15.
const CONSORT_SECTION_GUIDE = {
  title:        'A concise title identifying the study as a randomised trial (CONSORT 2025 Item 1a) and the topic/population. Output the title text only.',
  abstract:     'A structured abstract (CONSORT 2025 Item 1b): Background, Methods (design, participants, interventions, primary outcome, randomisation, blinding), Results (numbers randomised and analysed per group, the primary-outcome effect with its 95% CI, important harms), Conclusions, and the trial registration (registry and number). Past tense. Use ONLY numbers present in trial_results and rct_flow.',
  introduction: 'Scientific background and rationale (Item 6) and the specific objectives related to benefits and harms (Item 7), framed around the PICO. Cite prior studies only if they appear in the data. One to two short paragraphs.',
  methods:      'CONSORT 2025 Methods for a COMPLETED trial, in the PAST TENSE, drawn from the trial-design data: trial design, allocation ratio and framework (Item 9); important changes after commencement (Item 10, or state none recorded); setting (Item 11); eligibility (Item 12); intervention and comparator as specified (Item 13); prespecified outcomes with measurement variable, metric, aggregation and time point (Item 14); how harms were defined and assessed (Item 15); a priori sample size and its assumptions (Item 16a) — never a post hoc power calculation; randomisation: who generated the sequence and how, type and restriction (Item 17), concealment mechanism (Item 18), whether enrolling/assigning staff had access to the sequence (Item 19); blinding (Item 20); statistical methods, the analysis population, missing-data handling and additional analyses (Item 21). Write "not reported" for any detail absent from the data.',
  results:      'CONSORT 2025 Results, from trial_results and rct_flow ONLY: participant flow per group — randomised, received the intended intervention, analysed — with losses and exclusions after randomisation and reasons (Item 22); recruitment and follow-up dates and why the trial ended if relevant (Item 23); intervention as actually delivered and concomitant care (Item 24, or "not reported"); baseline characteristics by group as a descriptive table — never significance tests of baseline differences (Item 25); for each outcome, by group, the numbers analysed, the result per group and the effect estimate with its 95% CI, giving both absolute and relative effects for binary outcomes where the data allow (Item 26); harms in each group (Item 27); other analyses labelled prespecified or post hoc (Item 28). Never invent a number.',
  discussion:   'Interpretation consistent with the results, balancing benefits and harms and considering other relevant evidence (Item 29); limitations — sources of potential bias, imprecision, generalisability and, if relevant, multiplicity (Item 30). Claim no more than the results support.',
  conclusion:   'A brief, cautious conclusion consistent with the primary-outcome result and its precision. Do not overstate.',
  appendices:   'Only material that exists in the data: trial registration (Item 2), where the protocol and statistical analysis plan can be accessed (Item 3), data sharing (Item 4), funding and conflicts of interest (Item 5). Write "not reported" for any of these missing from the data; never invent a registry number or URL.',
}

// STROBE 2007 section guides for an observational cohort-study manuscript.
const COHORT_SECTION_GUIDE = {
  title:        'A concise title indicating the design is an observational cohort study (state "protocol" if no results yet) and the topic/population.',
  abstract:     'A structured abstract per STROBE: Background, Methods (design, setting, participants, exposure, outcomes, confounders, analysis), Results, Conclusions, taken from the study-design data. If the study has no results yet, state that results are not yet available and never fabricate them.',
  introduction: 'Scientific background and rationale, and an explicit objective framed around the PECO (population, exposure, comparison, outcome). One to two short paragraphs.',
  methods:      'STROBE 2007 Methods for an OBSERVATIONAL COHORT STUDY, drawn from the study-design data (design, participants, exposure, outcomes, confounders): study design and setting; participant eligibility, sources and recruitment; exposure definition and measurement; outcome definition and ascertainment with follow-up; confounders and how they are addressed; data sources; and statistical methods. Do NOT describe a literature search, study selection, evidence synthesis, meta-analysis, heterogeneity or GRADE — those are systematic-review concepts and do not apply to a primary cohort study.',
  results:      'STROBE 2007 Results for a COHORT STUDY: participant flow (from the cohort flow data), descriptive/baseline data, outcome data, and the main results (adjusted effect estimates with CIs) — using ONLY numbers in the data. If the study has not been conducted, state that results are not yet available and do NOT fabricate any.',
  discussion:   'Key results, limitations (including sources of bias and confounding), interpretation and generalisability. If no results yet, discuss the design rationale.',
  conclusion:   'A brief, cautious conclusion; if no results yet, state none can be drawn until the study is completed.',
}

// PRISMA-ScR 2018 section guides for a scoping-review manuscript. A scoping
// review MAPS the breadth of evidence: it uses the PCC framework and data
// CHARTING, performs NO critical appraisal and NO synthesis of effects.
const SCOPING_SECTION_GUIDE = {
  title:        'A concise title identifying the design as a scoping review (the phrase "scoping review" should appear, per PRISMA-ScR) and the topic.',
  abstract:     'A structured abstract per PRISMA-ScR (Background, Objectives, Eligibility/Methods, Results, Conclusions). Summarise the breadth and nature of the evidence CHARTED. Do NOT report a pooled effect, risk-of-bias or quality results, or GRADE/certainty — a scoping review neither synthesises effects nor appraises quality.',
  introduction: 'Background and rationale, and an explicit objective framed around the PCC (Population, Concept, Context) — NOT PICO. One to two short paragraphs.',
  methods:      'PRISMA-ScR 2018 Methods for a SCOPING REVIEW, from the pipeline data: protocol/registration (e.g. OSF); the PCC-framed eligibility criteria; information sources and the search; the source-selection process; and the data-CHARTING process with the items charted. State explicitly that a formal critical appraisal / risk-of-bias assessment was NOT conducted; PRISMA-ScR treats critical appraisal as optional (Items 12 and 16 are reported only "if done"), and it is commonly omitted in scoping reviews. Do NOT write "data extraction", name a risk-of-bias tool, apply GRADE, or describe a meta-analysis, heterogeneity, or pooled synthesis of effects.',
  results:      'PRISMA-ScR Results: a selection narrative from the flow counts, then a DESCRIPTIVE MAPPING of the charted sources and their key characteristics (narrative and/or tabular, organised by the charting categories). Do NOT report risk-of-bias results, a pooled effect, heterogeneity, or certainty, and do NOT state or imply that any intervention is effective, beneficial, or promising — a scoping review maps evidence, it does not evaluate it.',
  discussion:   'Summary of the evidence mapped, the gaps identified, and implications for future research or reviews. Discuss the breadth and the limitations of the mapping, not effect sizes, and draw NO effectiveness conclusions.',
  conclusion:   'A brief conclusion about the state of, and gaps in, the evidence base — NOT a judgement of intervention effectiveness.',
}

// PRIOR 2022 section guides for an umbrella review (overview of reviews). The
// unit of analysis is the systematic review/meta-analysis, NOT the primary
// study: eligibility, data collection and appraisal (AMSTAR-2) operate at the
// REVIEW level, with primary-study overlap (CCA) and GRADE certainty.
const UMBRELLA_SECTION_GUIDE = {
  title:        'A concise title identifying the design as an umbrella review / overview of reviews (per PRIOR) and the topic.',
  abstract:     'A structured abstract per PRIOR (Background, Objectives, Methods, Results, Conclusions) for an OVERVIEW OF REVIEWS. Summarise findings AT THE REVIEW LEVEL — the number of included systematic reviews/meta-analyses, their AMSTAR-2 confidence, the degree of primary-study overlap, and GRADE certainty where assessed. Report effects only as summarised from the included reviews, never re-pooled from primary studies.',
  introduction: 'Background and rationale for an overview of existing reviews, and an explicit objective targeting systematic reviews/meta-analyses on the topic. One to two short paragraphs.',
  methods:      'PRIOR 2022 Methods for an UMBRELLA REVIEW, from the pipeline data: protocol/registration; the definition of a systematic review used as the eligibility unit; information sources and the search; the selection process; review-LEVEL data collection; quality assessment of the included reviews with AMSTAR-2 (an overall confidence rating per review); assessment of PRIMARY-STUDY OVERLAP via the corrected covered area (CCA) with an overlap category; and the synthesis method with GRADE certainty per outcome. Do NOT describe primary-study-level data extraction or a primary-study risk-of-bias tool, and do NOT re-pool primary studies — everything operates at the REVIEW level.',
  results:      'PRIOR Results: a selection narrative from the flow counts; the characteristics of the included REVIEWS (for each review, its PICO, the number of primary studies, participants, and the effect estimates as that review reported them); the AMSTAR-2 confidence per review; the corrected covered area (CCA) and overlap category; and the GRADE-rated synthesis across reviews — using ONLY values present in the data. Do NOT present a re-pooled primary-study meta-analysis.',
  discussion:   'Interpretation across the included reviews, the impact of review quality (AMSTAR-2) and overlap (CCA) on the conclusions, strengths and limitations, and implications. Claim no more than the included reviews and the GRADE certainty support.',
  conclusion:   'A brief, cautious conclusion consistent with the review-level evidence and its GRADE certainty; note where high overlap or low-confidence reviews limit what can be concluded.',
}

// The draft prompt embeds the relevant pipeline data as JSON. Drop any array
// over ~40 items (e.g. a raw search-yield corpus) so the prompt stays within
// context — the draft needs the methodology and the included studies, not the
// full retrieved corpus.
function _draftReplacer(key, value) {
  if (Array.isArray(value) && value.length > 40) {
    return `[${value.length} ${key || 'items'} omitted for length]`
  }
  return value
}

function FlowNumber({ label, value, onChange, hint, warning }) {
  return (
    <div className="space-y-1">
      <label className="block text-xs font-medium text-gray-400">{label}</label>
      <input type="text" inputMode="numeric" value={value ? String(value) : ''}
        onChange={e => { const d = e.target.value.replace(/[^0-9]/g, ''); onChange(d === '' ? 0 : parseInt(d, 10)) }}
        placeholder="0"
        className="w-full bg-gray-800 border border-gray-700 rounded-xl px-3 py-2.5 text-sm text-white focus:outline-none focus:border-blue-500"
      />
      {hint    && <p className="text-gray-500 text-xs">{hint}</p>}
      {warning && <p className="text-yellow-400 text-xs">⚠ {warning}</p>}
    </div>
  )
}

function ManuscriptSection({ label, value, onChange, onDraft, required, rows = 5 }) {
  const [editing, setEditing]   = useState(false)
  const [draft, setDraft]       = useState(value || '')
  const [drafting, setDrafting] = useState(false)
  const [draftErr, setDraftErr] = useState('')
  const ref = useRef(null)
  // Open-by-default while the section is still empty; a written section shows a
  // read view with Edit until the researcher reopens it.
  const isOpen = editing || !value
  // Keep the working draft in sync with the saved value whenever we're not
  // actively editing — handles the sections loading in asynchronously.
  useEffect(() => { if (!editing) setDraft(value || '') }, [value, editing])
  // Focus only on an explicit open (Edit / after a draft), not on the passive
  // empty-section state, so the page doesn't scroll-jump between empty sections.
  useEffect(() => { if (editing) ref.current?.focus() }, [editing])
  const save = () => { onChange(draft.trim()); setEditing(false) }
  const doDraft = async () => {
    if (!onDraft) return
    setDrafting(true); setDraftErr('')
    try {
      const text = await onDraft()
      if (text && text.trim()) { setDraft(text.trim()); setEditing(true) }
      else setDraftErr('Could not draft this section — write it manually or retry.')
    } catch {
      setDraftErr('Could not draft this section — write it manually or retry.')
    }
    setDrafting(false)
  }

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <p className="text-xs font-medium text-gray-400">{label}</p>
          {required && <span className="text-red-400 text-xs">*</span>}
          {value && <span className="text-green-400 text-xs">✓</span>}
        </div>
        <div className="flex items-center gap-3">
          {onDraft && (
            <button onClick={doDraft} disabled={drafting}
              className="text-xs text-yellow-400 hover:text-yellow-300 transition disabled:opacity-50">
              {drafting ? 'Drafting…' : (value ? '✨ Redraft with AI' : '✨ Draft with AI')}
            </button>
          )}
          {value && !editing && (
            <button onClick={() => setEditing(true)}
              className="text-xs text-blue-500 hover:text-blue-300 transition">
              Edit
            </button>
          )}
        </div>
      </div>
      {draftErr && <p className="text-red-400 text-xs">{draftErr}</p>}
      {isOpen ? (
        <div className="space-y-2">
          <textarea ref={ref} value={draft} onChange={e => setDraft(e.target.value)} rows={rows}
            placeholder={drafting ? 'Drafting from your pipeline data…' : 'Type here, or use ✨ Draft with AI'}
            className="w-full bg-gray-800 border border-blue-500 rounded-xl px-3 py-2 text-sm text-white focus:outline-none resize-y"
          />
          <div className="flex gap-2">
            <button onClick={save}
              className="bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium px-4 py-1.5 rounded-lg transition">
              Save
            </button>
            {editing && value && (
              <button onClick={() => setEditing(false)}
                className="text-gray-500 hover:text-white text-xs transition">Cancel</button>
            )}
          </div>
        </div>
      ) : (
        <div className="bg-gray-800 rounded-xl px-3 py-3 min-h-12 max-h-48 overflow-y-auto">
          <pre className="text-gray-200 text-sm leading-relaxed whitespace-pre-wrap font-sans">{value}</pre>
        </div>
      )}
    </div>
  )
}

export default function ReportingPage() {
  const [research, setResearch]   = useState(null)
  const isRCT = research?.researchTypeKey === 'RCT'
  const isRctCompleted = research?.researchTypeKey === 'RCT_COMPLETED'
  // A completed RCT shares the participant-FLOW shape with the protocol (same
  // rctFlow state + consistency), so flow-related branches use isRctAny; the
  // checklist, labels, and "planned vs actual" wording switch on isRctCompleted.
  const isRctAny = isRCT || isRctCompleted
  const isUmbrella = research?.researchTypeKey === 'UMBRELLA_REVIEW'
  const isScoping = research?.researchTypeKey === 'SCOPING_REVIEW'
  const isCohort = research?.researchTypeKey === 'COHORT_STUDY'
  const isMeta = research?.researchTypeKey === 'META_ANALYSIS'
  const checklistName = isUmbrella ? 'PRIOR 2022' : isScoping ? 'PRISMA-ScR 2018' : isRctCompleted ? 'CONSORT 2025' : isRCT ? 'SPIRIT 2025' : isCohort ? 'STROBE 2007' : isMeta ? 'PRISMA 2020 + MOOSE' : 'PRISMA 2020'
  // Short label drives the FLOW-DIAGRAM heading/filename, which for a
  // Meta-Analysis is still a PRISMA flow — so it stays 'PRISMA' even though the
  // reporting checklist is the combined PRISMA 2020 + MOOSE set below.
  const checklistShortLabel = isUmbrella ? 'PRIOR' : isScoping ? 'PRISMA-ScR' : isRctCompleted ? 'CONSORT' : isRCT ? 'SPIRIT' : isCohort ? 'STROBE' : 'PRISMA'

  // PRISMA flow diagram numbers (Systematic Review)
  const [flow, setFlow] = useState({
    identified:          0,
    identifiedRegisters: 0,   // of the total identified, how many came from registers (PRISMA 2020)
    otherMethodsIdentified: 0, // PRISMA 2020/ScR second identification arm (supplementary/grey/citation)
    duplicatesRemoved:   0,
    removedAutomation:   0,   // PRISMA 2020: records marked as ineligible by automation tools (before screening)
    removedOther:        0,   // PRISMA 2020: records removed for other reasons (before screening)
    screened:            0,
    excludedAbstract:    0,
    reportsNotRetrieved: 0,   // PRISMA 2020: reports sought for retrieval but full text not obtained
    fullTextAssessed:    0,
    excludedFullText:    0,
    included:            0,       // included from the database/register (screening) arm
    otherMethodsIncluded: 0,  // included from the other-methods arm (merges at inclusion)
    exclusionReasons:    [],  // full-text exclusion reasons recorded at screening (PRISMA 2020 'Reports excluded: reasons')
  })

  // Planned participant-flow diagram (RCT) — a *planned/target* participant flow, since
  // steps 1-10 are protocol design and the trial hasn't actually run yet.
  // This is a normal, recognised artifact for a protocol/grant application —
  // distinct from the results-stage CONSORT diagram, which reports what
  // actually happened after the trial concludes.
  const [rctFlow, setRctFlow] = useState({
    assessedEligibility:      0,
    excludedPreRandomisation: 0,
    randomised:               0,
    allocatedIntervention:    0,
    allocatedComparator:      0,
    excludedPostRandomisationIntervention: 0,
    excludedPostRandomisationComparator:   0,
    lostFollowUpIntervention: 0,
    lostFollowUpComparator:   0,
    analysedIntervention:     0,
    analysedComparator:       0,
  })

  // STROBE flow diagram (Cohort Study) — participant flow through eligibility,
  // enrolment into exposed/unexposed groups (naturally occurring, not
  // randomised), follow-up, and analysis.
  const [cohortFlow, setCohortFlow] = useState({
    assessedEligibility:   0,
    excludedIneligible:    0,
    enrolledExposed:       0,
    enrolledUnexposed:     0,
    lostFollowUpExposed:   0,
    lostFollowUpUnexposed: 0,
    analysedExposed:       0,
    analysedUnexposed:     0,
  })

  // Manuscript sections
  const [sections, setSections] = useState({})

  // Reporting checklist (PRISMA for reviews, SPIRIT 2025 for the RCT protocol)
  const [checkedItems, setCheckedItems] = useState({})
  // Items Astra pre-checked from completed upstream steps (for the "Astra-detected"
  // chip + banner). Informational only — the researcher still owns every box.
  const [autoDetected, setAutoDetected] = useState({})

  // Other fields
  const [targetJournal, setTargetJournal]   = useState('')
  const [coverLetter, setCoverLetter]       = useState('')
  const [declarations, setDeclarations]     = useState(null)

  const [checks, setChecks] = useState({
    flowAccurate:      false,
    manuscriptDone:    false,
    checklistComplete: false,
    coverLetterReady:  false,
    readyToSubmit:     false,
  })

  const [reviewing, setReviewing]       = useState(false)
  const [reviewResult, setReviewResult] = useState(null)
  const [activeTab, setActiveTab]       = useState('flow')
  const [totalSteps, setTotalSteps]     = useState(13)
  const [activeStepNumber, setActiveStepNumber] = useState(11)
  const [reportingStepNumbers, setReportingStepNumbers] = useState([11, 12])
  const [staleWarning, setStaleWarning] = useState(null)
  const [referenceCheck, setReferenceCheck]     = useState(null)   // last check of the reference list
  const [referencesToSave, setReferencesToSave] = useState(null)
  const [checkingRefs, setCheckingRefs]         = useState(false)
  const [refError, setRefError]                 = useState('')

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
    setDeclarations(r.data?.declarations || null)
    if (new URLSearchParams(window.location.search).get('tab') === 'declarations') setActiveTab('declarations')
    // Pre-check checklist items that completed upstream steps already back
    // (Methods/process/objectives/registration). Default-seed here; the saved
    // branch below overrides it for a researcher who has their own checklist state.
    const auto = autoDetectChecklistItems(r.researchTypeKey, r)
    setAutoDetected(auto)
    setCheckedItems(auto)
    setTotalSteps(getStepCount(r.researchTypeKey || 'SYSTEMATIC_REVIEW'))
    const reportSteps = getReportingStepNumbers(r.researchTypeKey)
    setReportingStepNumbers(reportSteps)
    setActiveStepNumber(reportSteps[0])
    const clickedStep = parseInt(sessionStorage.getItem('active_step_number'), 10)
    if (reportSteps.includes(clickedStep)) setActiveStepNumber(clickedStep)
    if (r.staleSteps?.reporting) setStaleWarning(r.staleSteps.reporting)

    if (r.data?.reporting) {
      const d = r.data.reporting
      // Exclusion reasons always come from the screening step (the source of
      // truth), so a flow saved before they were carried over still shows them.
      const screeningReasons = Array.isArray(r.data?.screening?.exclusionReasons)
        ? r.data.screening.exclusionReasons.filter(x => typeof x === 'string' && x.trim()) : []
      setFlow({ ...(d.flow || flow), exclusionReasons: screeningReasons })
      setRctFlow(d.rctFlow || rctFlow)
      setCohortFlow(d.cohortFlow || cohortFlow)
      setSections(d.sections || {})
      setReferenceCheck(d.referenceCheck || null)
      // Seed from auto-detected items ONCE: only if the researcher has no saved
      // checks yet AND we have not already seeded. A returning researcher's own
      // checks/unchecks are kept exactly — auto-detect never re-clobbers them.
      // SR / Meta-Analysis ticks saved under the old PRISMA-2009-style numbering
      // are carried over to the official PRISMA 2020 numbering exactly once.
      const isPrismaFamily = r.researchTypeKey === 'SYSTEMATIC_REVIEW' || r.researchTypeKey === 'META_ANALYSIS'
      const rawSaved = d.checkedItems || {}
      const saved = isPrismaFamily && d.checklistVersion !== PRISMA_2020_CHECKLIST_VERSION
        ? migratePrismaChecks(rawSaved)
        : rawSaved
      const hasChecks = Object.values(saved).some(Boolean)
      setCheckedItems(hasChecks || d.checklistSeeded ? saved : { ...saved, ...auto })
      setTargetJournal(d.targetJournal || '')
      setCoverLetter(d.coverLetter || '')
      if (d.checks) setChecks(d.checks)
      if (r.reviews?.[reportSteps[0]]) setReviewResult(r.reviews[reportSteps[0]])
      return
    }

    // RCT: no literature/screening steps exist to pre-populate from — the
    // planned flow numbers are entered by the researcher, referencing the
    // sample size (step 6) and allocation ratio (step 7) they already wrote.
    if (r.researchTypeKey === 'RCT' || r.researchTypeKey === 'RCT_COMPLETED') return

    // Cohort Study: this is the researcher's own primary study, not a
    // literature review — there are no search/screening steps to pre-populate
    // the flow from. The researcher enters actual/planned enrolment numbers.
    if (r.researchTypeKey === 'COHORT_STUDY') return

    // Pre-populate flow numbers from previous steps
    const lit       = r.data?.literature
    const screening = r.data?.screening
    if (lit) {
      setFlow(prev => ({
        ...prev,
        identified:          lit.totalIdentified || 0,
        identifiedRegisters: lit.registersTotal || 0,
        otherMethodsIdentified: lit.otherMethodsIdentified || 0,
        otherMethodsIncluded:   lit.otherMethodsIncluded || 0,
        duplicatesRemoved:   lit.duplicatesRemoved || 0,
        screened:            lit.afterDedup || 0,
      }))
    }
    if (screening) {
      setFlow(prev => ({
        ...prev,
        excludedAbstract: screening.titleAbstractExcluded || 0,
        reportsNotRetrieved: screening.reportsNotRetrieved || 0,
        fullTextAssessed: screening.fullTextAssessed || 0,
        excludedFullText: screening.fullTextExcluded || 0,
        included:         screening.finalIncluded || 0,
        exclusionReasons: Array.isArray(screening.exclusionReasons) ? screening.exclusionReasons.filter(x => typeof x === 'string' && x.trim()) : [],
      }))
    }
  }, [])

  // This research with the declarations as they stand now (edited on their own tab).
  const currentResearch  = declarations ? { ...research, data: { ...research?.data, declarations } } : research
  const declared         = getDeclarations(currentResearch)
  const fundingStatement = declared.funding
  const notDeclared      = missingDeclarations(currentResearch)

  // ── Flow consistency (Systematic Review — PRISMA) ───────────────
  // Each stage must CONSERVE exactly: a record is either carried forward or
  // excluded with a reason, never created or lost. The per-field hints assert
  // these equalities (screened == identified−duplicates, assessed ==
  // screened−excludedAbstract, included == assessed−excludedFullText); the
  // banner must enforce the SAME equalities, not merely included <= assessed.
  // Otherwise a flow that silently loses studies between eligibility and
  // inclusion (e.g. 5 assessed − 3 excluded yet 5 included) wrongly reads as
  // "consistent" while the per-field hint says it is wrong.
  // Records removed BEFORE screening (PRISMA 2020): duplicates + records marked
  // ineligible by automation tools + records removed for other reasons.
  const removedBeforeScreening = (flow.duplicatesRemoved || 0) + (flow.removedAutomation || 0) + (flow.removedOther || 0)
  const afterDedup     = flow.identified - removedBeforeScreening
  const afterAbstract  = flow.screened - flow.excludedAbstract   // reports sought for retrieval
  const afterFullText  = flow.fullTextAssessed - flow.excludedFullText
  const notRetrieved   = flow.reportsNotRetrieved || 0
  const flowConsistent =
    flow.duplicatesRemoved >= 0 && (flow.removedAutomation || 0) >= 0 && (flow.removedOther || 0) >= 0 &&
    flow.excludedAbstract >= 0 && flow.excludedFullText >= 0 &&
    notRetrieved >= 0 && notRetrieved <= afterAbstract &&
    flow.screened === afterDedup &&
    flow.fullTextAssessed === afterAbstract - notRetrieved &&
    flow.included === afterFullText &&
    flow.included >= 0

  // ── Flow consistency (RCT — planned/target numbers) ───
  const afterExclusion   = rctFlow.assessedEligibility - rctFlow.excludedPreRandomisation
  const allocatedTotal   = rctFlow.allocatedIntervention + rctFlow.allocatedComparator
  const analysedTotal    = rctFlow.analysedIntervention + rctFlow.analysedComparator
  const rctFlowConsistent =
    afterExclusion >= 0 &&
    // CONSORT flow: randomised = assessed − excluded. Enforced for a completed
    // trial always; for a protocol (planned numbers) only once a planned
    // number to be assessed is entered, so a protocol giving just its target
    // sample size is not blocked.
    (isRctCompleted || rctFlow.assessedEligibility > 0 ? rctFlow.randomised === afterExclusion : true) &&
    allocatedTotal === rctFlow.randomised &&
    rctFlow.analysedIntervention <= rctFlow.allocatedIntervention - rctFlow.lostFollowUpIntervention - rctFlow.excludedPostRandomisationIntervention &&
    rctFlow.analysedComparator   <= rctFlow.allocatedComparator   - rctFlow.lostFollowUpComparator   - rctFlow.excludedPostRandomisationComparator

  const updateFlow = (key, value) => {
    setFlow(prev => ({ ...prev, [key]: value }))
    setReviewResult(null)
  }

  const updateRctFlow = (key, value) => {
    setRctFlow(prev => ({ ...prev, [key]: value }))
    setReviewResult(null)
  }

  // ── Flow consistency (Cohort Study — STROBE) ────────────────────
  const cohortAfterExclusion = cohortFlow.assessedEligibility - cohortFlow.excludedIneligible
  const cohortEnrolledTotal  = cohortFlow.enrolledExposed + cohortFlow.enrolledUnexposed
  const cohortFlowConsistent =
    cohortAfterExclusion >= 0 &&
    cohortEnrolledTotal === cohortAfterExclusion &&
    cohortFlow.analysedExposed   <= cohortFlow.enrolledExposed   - cohortFlow.lostFollowUpExposed &&
    cohortFlow.analysedUnexposed <= cohortFlow.enrolledUnexposed - cohortFlow.lostFollowUpUnexposed

  const updateCohortFlow = (key, value) => {
    setCohortFlow(prev => ({ ...prev, [key]: value }))
    setReviewResult(null)
  }

  const updateSection = (key, value) => {
    setSections(prev => ({ ...prev, [key]: value }))
    setReviewResult(null)
  }

  // Grounded per-section manuscript drafting ("Draft with AI"). Builds a prompt
  // from ONLY this research's pipeline data (PICO, search, flow, included
  // studies, risk of bias, synthesis, registration) and asks the model to write
  // one section under strict no-fabrication rules. Mirrors pico/page.js's
  // draftPICO — same /review/step path — and the researcher edits the result.
  // Returns the drafted text, or '' on failure.
  const draftSection = async (sectionKey, sectionLabel) => {
    const d = research?.data || {}
    const guideline = isRctCompleted ? 'CONSORT 2025' : isRCT ? 'SPIRIT 2025' : isUmbrella ? 'PRIOR 2022'
      : isScoping ? 'PRISMA-ScR 2018' : isCohort ? 'STROBE 2007'
      : isMeta ? 'PRISMA 2020 and MOOSE' : 'PRISMA 2020'
    // Grounding is type-conditional: review types get the review-pipeline fields
    // (search, screening, extraction, risk of bias, synthesis); primary-study
    // types (RCT, cohort) get their own design data instead, so the drafter
    // never sees empty review fields and wrongly writes a "no search/synthesis"
    // apology, and HAS the trial/study specifications it needs to write Methods.
    // isRctAny, not isRCT: a COMPLETED trial (RCT_COMPLETED) is a primary
    // study too and must never be grounded with the review pipeline's fields.
    const isReviewType = !isRctAny && !isCohort
    const grounding = {
      title:             research?.title || '',
      review_type:       research?.researchTypeKey || 'SYSTEMATIC_REVIEW',
      pico:              d.pico || null,
      registration:      d.registration || null,
      funding_statement: fundingStatement || null,
      conflict_statement: declared.conflicts || null,
      ethics_approval:   declared.ethics || null,
      informed_consent:  declared.consent || null,
      data_availability: declared.dataAvailability || null,
      target_journal:    targetJournal,
      already_written_sections: sections,
      ...(isReviewType ? {
        search:             d.search || null,
        search_execution:   d.literature || null,          // Step 4: search dates, per-db counts, dedup method/notes
        flow,
        screening:          d.screening || null,            // Step 5: single-reviewer flag, exclusion reasons, two-stage counts
        included_studies:   d.extraction?.studies || null,
        extraction_fields:  d.extraction?.fields || null,
        risk_of_bias:       d.quality || null,
        synthesis:          d.synthesizer || null,
        // Step-3 audit's existing-review records (authors/journal/year/DOI,
        // verified via Europe PMC). Lets the drafter cite a prior review with
        // its real bibliographic details instead of writing "[not reported]".
        existing_reviews:   d.audit?.existing_reviews || null,
      } : {}),
      ...(isRctAny ? {
        rct_flow:        rctFlow,
        eligibility:     d.rctEligibility || null,
        interventions:   d.rctInterventions || null,
        outcomes:        d.rctOutcomes || null,
        sample_size:     d.rctSamplesize || null,
        randomisation:   d.rctRandomisation || null,
        blinding:        d.rctBlinding || null,
        analysis_plan:   d.rctAnalysis || null,
      } : {}),
      // Completed trial (CONSORT): the ACTUAL results the researcher entered,
      // so the Results sections can be drafted from real data (never invented).
      ...(isRctCompleted ? { trial_results: d.rctResults || null } : {}),
      ...(isCohort ? {
        cohort_flow:     cohortFlow,
        design:          d.cohortDesign || null,
        participants:    d.cohortParticipants || null,
        exposure:        d.cohortExposure || null,
        cohort_outcomes: d.cohortOutcomes || null,
        confounders:     d.cohortConfounders || null,
      } : {}),
    }
    const prompt = `You are an expert ${guideline} methodologist and medical writer. Draft ONLY the "${sectionLabel}" section of a manuscript, grounded STRICTLY in the research data provided below.

ABSOLUTE RULES (violating any of these makes the output unusable):
- Use ONLY facts, numbers, studies and citations that appear in the DATA. The DATA is the single source of truth.
- NEVER invent or guess a study, author, year, journal, DOI, PMID, registration/registry number or trial ID (e.g. NCT, EudraCT, ISRCTN, NTR), registration date, sample size, event count, p-value, risk ratio, confidence interval, I2, or any other statistic or identifier. If it is not in the DATA, do not write it — even if you recognise the trial or topic, NEVER supply an identifier, number, date or fact from outside knowledge.
- If a needed detail is absent from the DATA, omit it or write "[not reported]" — never fabricate a plausible value.
- Report every effect estimate with the SAME point value and uncertainty shown in the DATA; do not strengthen it, round the uncertainty away, or drop a sensitivity analysis that weakens it.
- Keep all claims consistent with the certainty/GRADE rating in the DATA; do not overstate.
- Output the section text ONLY — no heading like "${sectionLabel}:", no preamble ("Here is…"), no markdown headers, no commentary.

STYLE — write for a journal, not an internal report:
- Write formal, publishable scientific prose. NEVER mention the research workflow, software, or the data object itself: do not use "the data" / "the DATA" / "pipeline data" / "from the data", "value statement", "seed papers", "execution record" / "pilot execution record", "access status" (e.g. "access status: requested"), "source: abstract", "risk-of-bias data: none", or any field name from the DATA JSON. Refer to the body of evidence as "the included studies", "the identified literature", or "the evidence".
- Use the ${guideline} standard's own terminology consistently.${isScoping ? ' This is a SCOPING review: use "charting" and "sources of evidence" (never "data extraction", "data were extracted", or "the extraction"); DESCRIBE and MAP the evidence only — do NOT state or imply that the intervention is effective, feasible, beneficial, or promising, because a scoping review performs no critical appraisal and no synthesis of effects.' : ''}
- Follow every background or epidemiological claim (disease burden, prevalence, mechanism of action) with [CITATION NEEDED] unless a supporting source is present in the DATA; never present an uncited statistic as an established fact.

SECTION TO WRITE: ${sectionLabel}
WHAT IT SHOULD CONTAIN: ${(isRctCompleted ? CONSORT_SECTION_GUIDE : isRCT ? RCT_SECTION_GUIDE : isCohort ? COHORT_SECTION_GUIDE : isScoping ? SCOPING_SECTION_GUIDE : isUmbrella ? UMBRELLA_SECTION_GUIDE : SECTION_DRAFT_GUIDE)[sectionKey] || SECTION_DRAFT_GUIDE[sectionKey] || 'Write this section grounded strictly in the data.'}

RESEARCH DATA (the single source of truth):
${JSON.stringify(grounding, _draftReplacer, 2)}`
    try {
      const res  = await fetch(`${API_BASE}/review/step`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body:   JSON.stringify({ prompt }),
      })
      const data = await res.json()
      return (data.feedback || '').trim()
    } catch {
      return ''
    }
  }

  const togglePrismaItem = (itemNum) => {
    setCheckedItems(prev => ({ ...prev, [itemNum]: !prev[itemNum] }))
    setReviewResult(null)
  }

  // ── Counts ────────────────────────────────────────────────────
  const requiredSections    = MANUSCRIPT_SECTIONS.filter(s => s.required)
  const completedSections   = requiredSections.filter(s => sections[s.key]?.trim())
  // Sections sent to the reviewer: all required, plus any optional section
  // the researcher actually filled (e.g. Appendices / Supplementary carrying
  // competing-interests or data-availability statements) — so the reviewer
  // judges content that exists instead of flagging it absent.
  const reviewSections      = MANUSCRIPT_SECTIONS.filter(s => s.required || (sections[s.key] || '').trim())
  const checklistItems      = isRctCompleted ? CONSORT_2025_CHECKLIST_ITEMS : isRCT ? SPIRIT_2025_CHECKLIST_ITEMS : isUmbrella ? PRIOR_CHECKLIST_ITEMS : isScoping ? PRISMA_SCR_CHECKLIST_ITEMS : isCohort ? STROBE_CHECKLIST_ITEMS : isMeta ? META_ANALYSIS_CHECKLIST_ITEMS : PRISMA_CHECKLIST_ITEMS
  // Participant-flow field labels: a protocol (SPIRIT) reports PLANNED/target
  // numbers; a completed trial (CONSORT) reports the ACTUAL numbers observed.
  const rl = isRctCompleted ? {
    assessed: 'Assessed for eligibility', excluded: 'Excluded before randomisation', randomised: 'Randomised',
    allocI: 'Allocated — intervention arm', allocC: 'Allocated — comparator arm',
    exclPostI: 'Excluded after randomisation — intervention arm', exclPostC: 'Excluded after randomisation — comparator arm',
    lostI: 'Lost to follow-up — intervention arm', lostC: 'Lost to follow-up — comparator arm',
    analI: 'Analysed — intervention arm', analC: 'Analysed — comparator arm',
  } : {
    assessed: 'Planned to be assessed for eligibility', excluded: 'Planned exclusions before randomisation', randomised: 'Planned to be randomised',
    allocI: 'Planned allocation — intervention arm', allocC: 'Planned allocation — comparator arm',
    lostI: 'Anticipated loss to follow-up — intervention arm', lostC: 'Anticipated loss to follow-up — comparator arm',
    analI: 'Planned to be analysed — intervention arm', analC: 'Planned to be analysed — comparator arm',
  }
  const checklistTotal      = checklistItems.length
  const checkedPrismaCount  = Object.values(checkedItems).filter(Boolean).length
  // Some standards mark items optional/conditional (e.g. PRISMA-ScR items 12 &
  // 16 — critical appraisal — are "if done" and NOT required for a scoping
  // review, which performs no appraisal). Those must NOT read as "missing".
  // applicableTotal / checkedApplicable exclude them so the count, gate, and
  // review prompt are against the items that actually apply. Every non-scoping
  // type has zero optional items, so applicableTotal === checklistTotal and
  // checkedApplicable === checkedPrismaCount there — behaviour is unchanged.
  const optionalCount       = checklistItems.filter(i => i.optional).length
  const applicableTotal     = checklistTotal - optionalCount
  const checkedApplicable   = checklistItems.filter(i => !i.optional && checkedItems[i.item]).length
  const groupedChecklist    = checklistItems.reduce((acc, item) => {
    if (!acc[item.section]) acc[item.section] = []
    acc[item.section].push(item)
    return acc
  }, {})

  // ── Save ──────────────────────────────────────────────────────
  const saveData = (refCheck = referenceCheck) => {
    const id = sessionStorage.getItem('active_research_id')
    if (!id) return
    const data = {
      flow,
      rctFlow,
      cohortFlow,
      sections,
      checkedItems,
      // Marks that the auto-detect seed has been applied once, so re-opening the
      // page never re-adds pre-checks the researcher may have deliberately removed.
      checklistSeeded: true,
      // Which checklist numbering checkedItems uses (SR / Meta: official PRISMA 2020).
      checklistVersion: (research?.researchTypeKey === 'SYSTEMATIC_REVIEW' || research?.researchTypeKey === 'META_ANALYSIS') ? PRISMA_2020_CHECKLIST_VERSION : undefined,
      targetJournal,
      coverLetter,
      fundingStatement,
      prismaFlowComplete:    flowConsistent && flow.included > 0,
      consortFlowComplete:   rctFlowConsistent && rctFlow.randomised > 0,
      strobeFlowComplete:    cohortFlowConsistent && cohortEnrolledTotal > 0,
      manuscriptSections:    Object.keys(sections).filter(k => sections[k]?.trim()),
      // checkedItems is keyed by item NUMBER ("1", "2", ...), not by label —
      // map back to each item's descriptive text so anything downstream
      // (Step 13's checklist tab, the exported PDF) shows the real
      // checklist wording instead of bare numbers.
      authorChecklistItems:  Object.keys(checkedItems)
        .filter(k => checkedItems[k])
        .map(k => checklistItems.find(i => i.item === Number(k))?.label)
        .filter(Boolean),
      // Full checklist with per-item status, so Step 13's exported PDF can list
      // every item (addressed and not), not only the ticked ones.
      authorChecklistFull:  checklistItems.map(i => ({ item: i.item, label: i.label, checked: !!checkedItems[i.item], optional: !!i.optional })),
      checks,
      referenceCheck: refCheck || undefined,
    }
    saveStepData(id, 'reporting', data)
    markDependentsStale(id, 'reporting')
    sessionStorage.setItem('reporting', JSON.stringify(data))
  }

  // ── Check of the reference list ───────────────────────────────
  const referenceText     = (sections.references || '').trim()
  const referencesCurrent = !!referenceText && referenceCheck?.text === referenceText
  const checkReferences = async () => {
    setCheckingRefs(true)
    setRefError('')
    try {
      const res = await fetch(`${API_BASE}/references/check`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ references: referenceText }),
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = await res.json()
      if (!data.counts?.total) throw new Error('no references')
      if (data.counts.not_checked === data.counts.total) throw new Error('no answer')
      const result = { ...data, text: referenceText, checkedAt: Date.now() }
      setReferenceCheck(result)
      setReferencesToSave(result)
    } catch (e) {
      setRefError(e.message === 'no references'
        ? 'No references were recognised in the text. Write one reference per line, or number them.'
        : 'The references could not be checked: the check service did not answer. Please try again.')
    }
    setCheckingRefs(false)
  }
  const continueWithoutReferenceCheck = () => {
    const result = { failed: true, text: referenceText, checkedAt: Date.now() }
    setReferenceCheck(result)
    setReferencesToSave(result)
    setRefError('')
  }
  // Saved here, and not inside the request above, so that text written while
  // the check was running is saved with it.
  useEffect(() => {
    if (!referencesToSave) return
    saveData(referencesToSave)
    setReferencesToSave(null)
  }, [referencesToSave])

  const dismissStaleWarning = () => {
    const id = sessionStorage.getItem('active_research_id')
    if (id) clearStale(id, 'reporting')
    setStaleWarning(null)
  }

  const toggleCheck = (key) => {
    setChecks(prev => ({ ...prev, [key]: !prev[key] }))
    setReviewResult(null)
  }

  const allChecked = Object.values(checks).every(Boolean)
  const flowOk = isRctAny
    ? rctFlowConsistent && rctFlow.randomised > 0
    : isCohort
    ? cohortFlowConsistent && cohortEnrolledTotal > 0
    : flowConsistent && flow.included > 0
  // Minimum checklist items before the researcher can proceed. The 20-item
  // floor was calibrated for the 22-27 item single-standard checklists (all of
  // which stay at 20 via the max). For the 62-item combined PRISMA 2020 + MOOSE
  // list it would be far too lenient (20/62 = 32%), so scale to checklistTotal-7
  // for large lists — keeps every existing type's threshold unchanged.
  // The peer-review prompt below uses this SAME value for its "items addressed"
  // question, so the review and the continue-gate never disagree on the bar
  // (previously the review asked for checklistTotal-2, e.g. 60/62 vs a 55 gate).
  const minChecklistItems = Math.max(20, applicableTotal - 7)
  // This stage covers two PRISMA steps (flow + manuscript), so label the range
  // to match the peer review, which reports on "Steps 11-12".
  const stepRangeLabel = reportingStepNumbers.length > 1
    ? `Steps ${reportingStepNumbers[0]}–${reportingStepNumbers[reportingStepNumbers.length - 1]}`
    : `Step ${activeStepNumber}`
  const hasMinData = flowOk &&
    completedSections.length >= 5 &&
    checkedApplicable >= minChecklistItems

  const canReview = allChecked && hasMinData

  // ── Optional Claude peer review (covers steps 11-12) ──────────
  const requestReview = async () => {
    setReviewing(true)
    saveData()
    const id = sessionStorage.getItem('active_research_id')
    const r  = id ? getResearch(id) : null

    const reportSteps = reportingStepNumbers
    const reportStepsLabel = `Steps ${reportSteps[0]}-${reportSteps[1]}`

    // Per-item checklist status so the reviewer knows WHICH items are addressed
    // vs not, instead of guessing from a bare count (e.g. "23/27") and guessing
    // wrong. Additive to the review prompt only — checklistItems/checkedItems are
    // already computed above.
    const checklistStatus = checklistItems
      .map(i => {
        if (i.optional && !checkedItems[i.item]) {
          return `[N/A] #${i.item} ${i.label} — OPTIONAL / not required for this review type; do NOT flag as missing or not-addressed`
        }
        return `${checkedItems[i.item] ? '[x]' : '[ ]'} #${i.item} ${i.label}`
      })
      .join('\n')

    const prompt = isRctCompleted ? `You are a strict RCT reporting methodology expert following CONSORT 2025 (the reporting standard for COMPLETED randomised trials).
Reviewing ${reportStepsLabel} (CONSORT participant-flow diagram + Manuscript writing) for a COMPLETED trial.

Research Title  : ${r?.title || 'Unknown'}
Review Type     : ${getTypeMeta(r?.researchTypeKey)?.label || 'Unknown'}
Target Journal  : ${targetJournal || 'Not specified'}

IMPORTANT CONTEXT: This trial HAS been conducted — the numbers below are the
ACTUAL participant flow, and the manuscript reports real results. CONSORT 2025
is the correct standard (not SPIRIT, which is for protocols). Treat "[not reported]"
as a genuine gap the authors must fill, never as something to invent.

Actual participant flow:
- Assessed for eligibility: ${rctFlow.assessedEligibility}
- Excluded before randomisation: ${rctFlow.excludedPreRandomisation}
- Randomised: ${rctFlow.randomised}
- Allocated — intervention arm: ${rctFlow.allocatedIntervention}
- Allocated — comparator arm: ${rctFlow.allocatedComparator}
- Excluded after randomisation — intervention arm: ${rctFlow.excludedPostRandomisationIntervention}
- Excluded after randomisation — comparator arm: ${rctFlow.excludedPostRandomisationComparator}
- Lost to follow-up — intervention arm: ${rctFlow.lostFollowUpIntervention}
- Lost to follow-up — comparator arm: ${rctFlow.lostFollowUpComparator}
- Analysed — intervention arm: ${rctFlow.analysedIntervention}
- Analysed — comparator arm: ${rctFlow.analysedComparator}
- Flow arithmetic consistent: ${rctFlowConsistent ? 'Yes' : 'NO — NUMBERS INCONSISTENT'}

Manuscript sections (${completedSections.length}/${requiredSections.length} required written) — FULL CONTENT below; verify what is ACTUALLY reported, not merely that a section exists. "[PLACEHOLDER]" marks a reserved spot — treat as addressed-but-pending:
${reviewSections.map(s => { const t = (sections[s.key] || '').trim(); return `\n----- ${s.label} -----\n${t ? (t.length > 16000 ? t.slice(0, 16000) + ' …[truncated for review only; the full section is complete in the manuscript]' : t) : '(empty — not written)'}` }).join('\n')}

CONSORT 2025 checklist — ${checkedApplicable}/${applicableTotal} items marked addressed. Per-item status below ([x] = addressed, [ ] = not yet); do NOT guess which are missing:
${checklistStatus}
Cover letter: ${coverLetter.length > 50 ? 'Written' : 'Missing or too short'}
${declarationsReviewText(currentResearch)}

Check per CONSORT 2025:
1. Is the participant flow arithmetically consistent (randomised = allocated intervention + allocated comparator; analysed ≤ allocated − lost to follow-up per arm) and do the numbers analysed reconcile with the outcome results?
2. Are losses and exclusions after randomisation reported WITH REASONS?
3. Is EACH primary and secondary outcome reported per group WITH an effect estimate AND its precision (e.g. 95% CI)? Flag any outcome missing an estimate or CI.
4. Are harms reported for each group, and is a baseline characteristics table present?
5. Is prospective trial registration reported (registry, number, date) and where the protocol/SAP can be accessed?
6. Are all required manuscript sections completed, and at least ${minChecklistItems}/${applicableTotal} CONSORT 2025 checklist items addressed?
7. Do the conclusions avoid overstating what the results and their precision support?
8. Is the manuscript ready to move to final submission packaging?

End with exactly one of:
VERDICT: APPROVED
VERDICT: NEEDS WORK` : isRCT ? `You are a strict RCT reporting methodology expert following SPIRIT 2025 (the protocol reporting standard).
Reviewing ${reportStepsLabel} (planned participant-flow diagram + Manuscript writing) for an RCT PROTOCOL.

Research Title  : ${r?.title || 'Unknown'}
Review Type     : ${getTypeMeta(r?.researchTypeKey)?.label || 'Unknown'}
Target Journal  : ${targetJournal || 'Not specified'}

IMPORTANT CONTEXT: This trial has not been conducted yet — steps 1-10 are
protocol design (PICO, eligibility, interventions, outcomes, sample size,
randomisation, blinding, analysis plan). The numbers below are therefore a
PLANNED/TARGET participant flow (a normal artifact for a protocol or grant
application), not actual results. Do not penalise it for being "planned"
rather than "actual" — that is expected and correct at this stage.

Planned participant flow (target numbers):
- Planned to be assessed for eligibility: ${rctFlow.assessedEligibility}
- Planned exclusions before randomisation: ${rctFlow.excludedPreRandomisation}
- Planned to be randomised: ${rctFlow.randomised}
- Planned allocation — intervention arm: ${rctFlow.allocatedIntervention}
- Planned allocation — comparator arm: ${rctFlow.allocatedComparator}
- Anticipated loss to follow-up — intervention arm: ${rctFlow.lostFollowUpIntervention}
- Anticipated loss to follow-up — comparator arm: ${rctFlow.lostFollowUpComparator}
- Planned to be analysed — intervention arm: ${rctFlow.analysedIntervention}
- Planned to be analysed — comparator arm: ${rctFlow.analysedComparator}
- Flow arithmetic consistent: ${rctFlowConsistent ? 'Yes' : 'NO — NUMBERS INCONSISTENT'}

Manuscript sections (${completedSections.length}/${requiredSections.length} required written) — FULL CONTENT below, so verify what is ACTUALLY reported, not merely that a section exists. Check every content-level item (protocol/registration e.g. PROSPERO, verbatim search strategy, risk-of-bias tool and results, synthesis method and its rationale, certainty/GRADE, single- vs dual-reviewer disclosure, data-availability statement, discussion subsections) against THIS text; flag an item as missing ONLY if it is genuinely absent here. "[PLACEHOLDER]" marks a spot the researcher reserved for data not yet available — treat it as addressed-but-pending, neither fabricated nor missing:
${reviewSections.map(s => { const t = (sections[s.key] || '').trim(); return `\n----- ${s.label} -----\n${t ? (t.length > 16000 ? t.slice(0, 16000) + ' …[truncated for review only; the full section is complete in the manuscript]' : t) : '(empty — not written)'}` }).join('\n')}

SPIRIT 2025 checklist — ${checkedPrismaCount}/34 items marked addressed. Per-item status below ([x] = addressed, [ ] = not yet); treat the [ ] items as the ones not yet addressed and do NOT guess which are missing:
${checklistStatus}
Cover letter: ${coverLetter.length > 50 ? 'Written' : 'Missing or too short'}
${declarationsReviewText(currentResearch)}

Check per SPIRIT 2025:
1. Is the planned participant flow arithmetically consistent (randomised = allocated intervention + allocated comparator; analysed ≤ allocated − lost to follow-up per arm)?
2. Does the planned randomised total align with the sample size calculated in Step 6?
3. Are all required manuscript sections completed? (Step 12)
4. Are at least ${minChecklistItems}/34 SPIRIT 2025 checklist items addressed?
5. Are results-dependent sections (Results, Discussion, Harms, Baseline data) appropriately marked as pending trial completion rather than fabricated?
6. Are funding sources and conflicts of interest properly declared?
7. Is the manuscript ready to move to final submission packaging (Step 13)?

End with exactly one of:
VERDICT: APPROVED
VERDICT: NEEDS WORK` : isCohort ? `You are a strict epidemiologist following STROBE 2007.
Reviewing ${reportStepsLabel} (STROBE flow diagram + Manuscript writing) for a COHORT STUDY.

Research Title  : ${r?.title || 'Unknown'}
Review Type     : Cohort Study
Target Journal  : ${targetJournal || 'Not specified'}

IMPORTANT CONTEXT: This is the researcher's OWN observational cohort study — the flow diagram
tracks participant enrolment into naturally-occurring exposed/unexposed groups (not randomised
allocation), not a literature search. Do not evaluate this as a systematic review flow diagram
or penalise the absence of randomisation/blinding.

STROBE Participant Flow:
- Assessed for eligibility: ${cohortFlow.assessedEligibility}
- Excluded — did not meet eligibility criteria: ${cohortFlow.excludedIneligible}
- Enrolled — exposed group: ${cohortFlow.enrolledExposed}
- Enrolled — unexposed group: ${cohortFlow.enrolledUnexposed}
- Lost to follow-up — exposed group: ${cohortFlow.lostFollowUpExposed}
- Lost to follow-up — unexposed group: ${cohortFlow.lostFollowUpUnexposed}
- Analysed — exposed group: ${cohortFlow.analysedExposed}
- Analysed — unexposed group: ${cohortFlow.analysedUnexposed}
- Flow arithmetic consistent: ${cohortFlowConsistent ? 'Yes' : 'NO — NUMBERS INCONSISTENT'}

Manuscript sections (${completedSections.length}/${requiredSections.length} required written) — FULL CONTENT below, so verify what is ACTUALLY reported, not merely that a section exists. Check every content-level STROBE 2007 item for a cohort study (setting and dates, eligibility and follow-up methods, exposure/outcome/confounder definitions and measurement, efforts to address bias, study size, statistical methods incl. confounder control and loss to follow-up, numbers at each stage, follow-up time, outcome events over time, unadjusted and adjusted estimates, limitations, funding) against THIS text; flag an item as missing ONLY if it is genuinely absent here. "[PLACEHOLDER]" marks a spot the researcher reserved for data not yet available — treat it as addressed-but-pending, neither fabricated nor missing:
${reviewSections.map(s => { const t = (sections[s.key] || '').trim(); return `\n----- ${s.label} -----\n${t ? (t.length > 16000 ? t.slice(0, 16000) + ' …[truncated for review only; the full section is complete in the manuscript]' : t) : '(empty — not written)'}` }).join('\n')}

STROBE 2007 checklist — ${checkedPrismaCount}/${checklistTotal} items marked addressed. Per-item status below ([x] = addressed, [ ] = not yet); treat the [ ] items as the ones not yet addressed and do NOT guess which are missing:
${checklistStatus}
Cover letter: ${coverLetter.length > 50 ? 'Written' : 'Missing or too short'}
${declarationsReviewText(currentResearch)}

Check per STROBE 2007:
1. Is the participant flow (eligible → excluded → enrolled exposed/unexposed → lost to follow-up → analysed) arithmetically consistent? (Item 13)
2. Are all required manuscript sections completed? (Step ${reportSteps[1]})
3. Are at least ${minChecklistItems}/${checklistTotal} STROBE 2007 checklist items addressed?
4. Does the manuscript report both unadjusted and confounder-adjusted estimates with 95% CIs, stating which confounders were adjusted for? (Item 16)
5. Are limitations discussed, including selection, information, and confounding bias with direction/magnitude? (Item 19)
6. Are funding sources and conflicts of interest properly declared?
7. Is the manuscript ready to move to final submission packaging (Step ${totalSteps})?

End with exactly one of:
VERDICT: APPROVED
VERDICT: NEEDS WORK` : `You are a strict ${isUmbrella ? 'umbrella review' : isScoping ? 'scoping review' : 'systematic review'} methodology expert following ${checklistName}.
Reviewing ${reportStepsLabel} (${checklistShortLabel} flow diagram + Manuscript writing).

Research Title  : ${r?.title || 'Unknown'}
Review Type     : ${getTypeMeta(r?.researchTypeKey)?.label || 'Unknown'}
Target Journal  : ${targetJournal || 'Not specified'}

${checklistShortLabel} Flow Diagram:
- Records identified: ${flow.identified} (databases ${Math.max(0, (flow.identified || 0) - (flow.identifiedRegisters || 0))}, registers ${flow.identifiedRegisters || 0})
- Duplicates removed: ${flow.duplicatesRemoved}
- Marked ineligible by automation tools: ${flow.removedAutomation || 0}
- Removed for other reasons: ${flow.removedOther || 0}
- Records screened: ${flow.screened}
- Excluded at abstract: ${flow.excludedAbstract}
- Full-text assessed: ${flow.fullTextAssessed}
- Excluded at full-text: ${flow.excludedFullText} (reasons: ${(flow.exclusionReasons || []).join('; ') || 'not recorded'})
- Studies included: ${flow.included}
- Flow consistent: ${flowConsistent ? 'Yes' : 'NO — NUMBERS INCONSISTENT'}

Manuscript sections (${completedSections.length}/${requiredSections.length} required written) — FULL CONTENT below, so verify what is ACTUALLY reported, not merely that a section exists. Check every content-level item (protocol/registration e.g. PROSPERO, verbatim search strategy, risk-of-bias tool and results, synthesis method and its rationale, certainty/GRADE, single- vs dual-reviewer disclosure, data-availability statement, discussion subsections) against THIS text; flag an item as missing ONLY if it is genuinely absent here. "[PLACEHOLDER]" marks a spot the researcher reserved for data not yet available — treat it as addressed-but-pending, neither fabricated nor missing:
${reviewSections.map(s => { const t = (sections[s.key] || '').trim(); return `\n----- ${s.label} -----\n${t ? (t.length > 16000 ? t.slice(0, 16000) + ' …[truncated for review only; the full section is complete in the manuscript]' : t) : '(empty — not written)'}` }).join('\n')}

${checklistName} checklist — ${checkedApplicable}/${applicableTotal}${optionalCount > 0 ? ' applicable' : ''} items marked addressed${optionalCount > 0 ? ` (${optionalCount} optional item${optionalCount > 1 ? 's' : ''} marked [N/A] below are NOT required and must NOT be counted as missing)` : ''}. Per-item status below ([x] = addressed, [ ] = not yet${optionalCount > 0 ? ', [N/A] = optional/not required' : ''}); treat the [ ] items as the ones not yet addressed and do NOT guess which are missing:
${checklistStatus}
Cover letter: ${coverLetter.length > 50 ? 'Written' : 'Missing or too short'}
${declarationsReviewText(currentResearch)}

Check per ${checklistName}:
1. Is the ${checklistShortLabel} flow diagram complete and mathematically consistent? (Step ${reportSteps[0]})
2. Are all required manuscript sections completed? (Step ${reportSteps[1]})
3. Are at least ${minChecklistItems}/${applicableTotal} ${optionalCount > 0 ? 'applicable ' : ''}${checklistName} checklist items addressed?${optionalCount > 0 ? ' (Items marked [N/A] are optional and excluded from this count.)' : ''}
4. Is the manuscript structured per ${checklistName} reporting requirements?
5. Are funding sources and conflicts of interest properly declared?
6. Are all limitations disclosed (including single-reviewer if applicable)?${isUmbrella ? '\n7. Is primary study overlap (CCA) and AMSTAR-2/GRADE quality and certainty reporting adequately reflected in the manuscript?' : isScoping ? '\n7. Does the manuscript correctly use "charting" (not "extraction") and "sources of evidence" (not "studies") terminology, and does it explicitly state that no critical appraisal / risk-of-bias assessment was conducted (optional under PRISMA-ScR Items 12 and 16)?' : ''}
${(isUmbrella || isScoping) ? '8' : '7'}. Is the manuscript ready to move to final submission packaging (Step ${totalSteps})?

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
        stepNumber: reportSteps[0],
        stepLabel:  `${checklistShortLabel} Flow & Manuscript (${reportStepsLabel})`,
        verdict:    data.verdict,
        feedback:   data.feedback,
        timestamp:  Date.now(),
      }
      setReviewResult(result)
      // One review covers both reporting steps — record under each slot
      if (id) {
        saveStepReview(id, reportSteps[0], result)
        saveStepReview(id, reportSteps[1], result)
      }
    } catch {
      setReviewResult({ verdict: 'ERROR', feedback: 'Could not connect to API.', timestamp: Date.now() })
    }
    setReviewing(false)
  }

  // ── User's own action: complete the reporting cluster for this research's type ──
  const confirmComplete = () => {
    if (!referencesCurrent) return
    saveData()
    const id = sessionStorage.getItem('active_research_id')
    if (id) reportingStepNumbers.forEach(n => markStepComplete(id, n))
    router.push('/playbook')
  }

  return (
    <main className="min-h-screen bg-gray-950 text-white px-4 py-10">
      <div className="max-w-2xl mx-auto space-y-6">

        <div>
          <p className="text-blue-400 text-xs font-medium uppercase tracking-widest mb-1">{stepRangeLabel} of {totalSteps}</p>
          <h1 className="text-2xl font-bold mb-1">{isRctCompleted ? 'Participant Flow & Manuscript' : isRCT ? 'Planned Participant Flow & Manuscript' : `${checklistShortLabel} Flow Diagram & Manuscript`}</h1>
          {isRctCompleted ? (
            <p className="text-gray-400 text-sm">
              Enter the trial&apos;s actual participant flow (step {reportingStepNumbers[0]}) and write your manuscript
              sections (step {reportingStepNumbers[1]}), checking compliance with the CONSORT 2025 30-item checklist.
              These are the real numbers observed in the completed trial — they must reconcile with the numbers
              analysed in your results. The final submission package is assembled in the next step.
            </p>
          ) : isRCT ? (
            <p className="text-gray-400 text-sm">
              Complete your planned participant flow (step 11) and write your manuscript
              sections (step 12), checking compliance with the SPIRIT 2025 34-item checklist. Since
              the trial hasn't been conducted yet, the flow numbers are a planned/target enrollment —
              a normal artifact for a protocol. The final submission package is assembled in the next step.
            </p>
          ) : isCohort ? (
            <p className="text-gray-400 text-sm">
              Complete your STROBE participant flow diagram (step {reportingStepNumbers[0]}) — tracking eligibility,
              enrolment into exposed/unexposed groups, follow-up, and analysis — and write your manuscript
              sections (step {reportingStepNumbers[1]}), checking compliance with the STROBE 2007 22-item checklist.
              The final submission package is assembled in the next step.
            </p>
          ) : (
            <p className="text-gray-400 text-sm">
              Complete your {checklistShortLabel} flow diagram (step {reportingStepNumbers[0]}) and write your manuscript sections (step {reportingStepNumbers[1]}),
              checking compliance with the {checklistName} {checklistItems.length}-item checklist. The final submission package
              is assembled in the next step.
            </p>
          )}
        </div>

        {staleWarning && (
          <div className="bg-yellow-950/40 border border-yellow-700 rounded-2xl px-5 py-4 flex items-start justify-between gap-4">
            <p className="text-yellow-300 text-xs leading-relaxed">
              ⚠ {STEP_LABELS[staleWarning.source] || staleWarning.source} was edited after this step was completed — review this step to confirm it's still consistent.
            </p>
            <button onClick={dismissStaleWarning} className="text-yellow-500 hover:text-yellow-300 text-xs font-medium shrink-0">Dismiss</button>
          </div>
        )}

        {/* Progress summary */}
        <div className="grid grid-cols-3 gap-3">
          {[
            { label: 'Flow diagram',  value: flowOk ? '✓' : '–', ok: flowOk },
            { label: 'Manuscript',    value: `${completedSections.length}/${requiredSections.length}`, ok: completedSections.length >= requiredSections.length },
            { label: `${checklistShortLabel} items`,  value: `${checkedApplicable}/${applicableTotal}`, ok: checkedApplicable >= minChecklistItems },
          ].map(stat => (
            <div key={stat.label} className={`bg-gray-900 border rounded-xl p-4 text-center ${stat.ok ? 'border-green-800' : 'border-gray-800'}`}>
              <p className={`text-2xl font-bold ${stat.ok ? 'text-green-400' : 'text-white'}`}>{stat.value}</p>
              <p className="text-gray-500 text-xs mt-1">{stat.label}</p>
            </div>
          ))}
        </div>

        {/* Tabs */}
        <div className="flex gap-2 flex-wrap">
          {['flow', 'manuscript', 'checklist', 'submission', 'declarations'].map(tab => (
            <button key={tab} onClick={() => setActiveTab(tab)}
              className={`px-4 py-2 rounded-xl text-sm font-medium transition capitalize ${
                activeTab === tab ? 'bg-blue-600 text-white' : 'bg-gray-900 text-gray-400 hover:text-white border border-gray-800'
              }`}>
              {tab}{tab === 'declarations' && notDeclared.length > 0 ? ` (${notDeclared.length} to complete)` : ''}
            </button>
          ))}
        </div>

        {/* ── Flow tab (RCT protocol = planned/target; completed RCT = actual) ── */}
        {activeTab === 'flow' && isRctAny && (
          <div className="space-y-4">
            <div className="bg-blue-950 border border-blue-800 rounded-xl px-4 py-3">
              <p className="text-blue-300 text-xs leading-relaxed">
                {isRctCompleted
                  ? '✦ Enter the ACTUAL participant numbers from the completed trial. They must be internally consistent (randomised = allocated across arms; analysed ≤ allocated − lost − excluded after randomisation) and reconcile with the numbers analysed in your results.'
                  : '✦ The trial hasn\'t been conducted yet, so these are planned/target numbers — reference the sample size from Step 6 and the allocation ratio from Step 7 when filling this in.'}
              </p>
            </div>

            <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4">
              <p className="text-blue-400 text-xs font-medium uppercase tracking-wide">Enrollment</p>
              <FlowNumber label={rl.assessed} value={rctFlow.assessedEligibility} onChange={v => updateRctFlow('assessedEligibility', v)} />
              <FlowNumber label={rl.excluded} value={rctFlow.excludedPreRandomisation} onChange={v => updateRctFlow('excludedPreRandomisation', v)}
                hint="Not meeting eligibility criteria + declined to participate + other reasons" />
            </div>

            <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4">
              <p className="text-blue-400 text-xs font-medium uppercase tracking-wide">Randomisation</p>
              <FlowNumber
                label={rl.randomised}
                value={rctFlow.randomised}
                onChange={v => updateRctFlow('randomised', v)}
                hint={isRctCompleted ? `Should equal ${afterExclusion} (assessed minus pre-randomisation exclusions)` : `Should equal ${afterExclusion} (assessed minus pre-randomisation exclusions), and match your Step 6 sample size`}
              />
            </div>

            <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4">
              <p className="text-blue-400 text-xs font-medium uppercase tracking-wide">Allocation</p>
              <FlowNumber label={rl.allocI} value={rctFlow.allocatedIntervention} onChange={v => updateRctFlow('allocatedIntervention', v)} />
              <FlowNumber label={rl.allocC} value={rctFlow.allocatedComparator} onChange={v => updateRctFlow('allocatedComparator', v)}
                hint={`Both arms should sum to ${rctFlow.randomised} (the randomised total)`} />
            </div>

            {isRctCompleted && (
            <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4">
              <p className="text-blue-400 text-xs font-medium uppercase tracking-wide">Excluded after randomisation</p>
              <FlowNumber label={rl.exclPostI} value={rctFlow.excludedPostRandomisationIntervention} onChange={v => updateRctFlow('excludedPostRandomisationIntervention', v)} />
              <FlowNumber label={rl.exclPostC} value={rctFlow.excludedPostRandomisationComparator} onChange={v => updateRctFlow('excludedPostRandomisationComparator', v)}
                hint="Randomised but excluded from the analysis (e.g. primary endpoint not measurable, ineligibility found after allocation). Record the per-arm reasons on the Results step." />
            </div>
            )}

            <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4">
              <p className="text-blue-400 text-xs font-medium uppercase tracking-wide">Follow-Up</p>
              <FlowNumber label={rl.lostI} value={rctFlow.lostFollowUpIntervention} onChange={v => updateRctFlow('lostFollowUpIntervention', v)} />
              <FlowNumber label={rl.lostC} value={rctFlow.lostFollowUpComparator} onChange={v => updateRctFlow('lostFollowUpComparator', v)} />
            </div>

            <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-3">
              <p className="text-blue-400 text-xs font-medium uppercase tracking-wide">Analysis</p>
              <FlowNumber
                label={rl.analI}
                value={rctFlow.analysedIntervention}
                onChange={v => updateRctFlow('analysedIntervention', v)}
                hint={`Should be ≤ ${rctFlow.allocatedIntervention - rctFlow.lostFollowUpIntervention - rctFlow.excludedPostRandomisationIntervention} (allocated − lost${isRctCompleted ? ' − excluded after randomisation' : ''})`}
              />
              <FlowNumber
                label={rl.analC}
                value={rctFlow.analysedComparator}
                onChange={v => updateRctFlow('analysedComparator', v)}
                hint={`Should be ≤ ${rctFlow.allocatedComparator - rctFlow.lostFollowUpComparator - rctFlow.excludedPostRandomisationComparator} (allocated − lost${isRctCompleted ? ' − excluded after randomisation' : ''})`}
              />
            </div>

            <div className={`rounded-xl px-4 py-3 text-xs ${
              rctFlowConsistent && rctFlow.randomised > 0
                ? 'bg-green-950 border border-green-800 text-green-300'
                : rctFlow.randomised === 0
                ? 'bg-gray-800 border border-gray-700 text-gray-500'
                : 'bg-red-950 border border-red-800 text-red-300'
            }`}>
              {rctFlow.randomised === 0
                ? (isRctCompleted ? 'Enter the actual flow diagram numbers above.' : 'Enter your planned flow diagram numbers above.')
                : rctFlowConsistent
                ? `✓ ${isRctCompleted ? 'Participant flow is consistent' : 'Planned flow diagram is consistent'} — ${rctFlow.randomised} ${isRctCompleted ? 'randomised' : 'participants to be randomised'}.`
                : '✕ Numbers are inconsistent — check each stage.'}
            </div>
          </div>
        )}

        {/* ── Flow tab (Cohort Study — STROBE) ── */}
        {activeTab === 'flow' && isCohort && (
          <div className="space-y-4">
            <div className="bg-blue-950 border border-blue-800 rounded-xl px-4 py-3">
              <p className="text-blue-300 text-xs leading-relaxed">
                ✦ Track participants through eligibility assessment, enrolment into the naturally-occurring
                exposed/unexposed groups (this is observational — not randomised allocation), follow-up, and analysis.
              </p>
            </div>

            <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4">
              <p className="text-blue-400 text-xs font-medium uppercase tracking-wide">Eligibility</p>
              <FlowNumber label="Assessed for eligibility" value={cohortFlow.assessedEligibility} onChange={v => updateCohortFlow('assessedEligibility', v)} />
              <FlowNumber label="Excluded — did not meet eligibility criteria" value={cohortFlow.excludedIneligible} onChange={v => updateCohortFlow('excludedIneligible', v)} />
            </div>

            <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4">
              <p className="text-blue-400 text-xs font-medium uppercase tracking-wide">Enrolment</p>
              <FlowNumber
                label="Enrolled — exposed group"
                value={cohortFlow.enrolledExposed}
                onChange={v => updateCohortFlow('enrolledExposed', v)}
                hint={`Both groups should sum to ${cohortAfterExclusion} (assessed minus excluded)`}
              />
              <FlowNumber label="Enrolled — unexposed group" value={cohortFlow.enrolledUnexposed} onChange={v => updateCohortFlow('enrolledUnexposed', v)} />
            </div>

            <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4">
              <p className="text-blue-400 text-xs font-medium uppercase tracking-wide">Follow-Up</p>
              <FlowNumber label="Lost to follow-up — exposed group" value={cohortFlow.lostFollowUpExposed} onChange={v => updateCohortFlow('lostFollowUpExposed', v)} />
              <FlowNumber label="Lost to follow-up — unexposed group" value={cohortFlow.lostFollowUpUnexposed} onChange={v => updateCohortFlow('lostFollowUpUnexposed', v)} />
            </div>

            <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-3">
              <p className="text-blue-400 text-xs font-medium uppercase tracking-wide">Analysis</p>
              <FlowNumber
                label="Analysed — exposed group"
                value={cohortFlow.analysedExposed}
                onChange={v => updateCohortFlow('analysedExposed', v)}
                hint={`Should be ≤ ${cohortFlow.enrolledExposed - cohortFlow.lostFollowUpExposed} (enrolled minus lost to follow-up)`}
              />
              <FlowNumber
                label="Analysed — unexposed group"
                value={cohortFlow.analysedUnexposed}
                onChange={v => updateCohortFlow('analysedUnexposed', v)}
                hint={`Should be ≤ ${cohortFlow.enrolledUnexposed - cohortFlow.lostFollowUpUnexposed} (enrolled minus lost to follow-up)`}
              />
            </div>

            <div className={`rounded-xl px-4 py-3 text-xs ${
              cohortFlowConsistent && cohortEnrolledTotal > 0
                ? 'bg-green-950 border border-green-800 text-green-300'
                : cohortEnrolledTotal === 0
                ? 'bg-gray-800 border border-gray-700 text-gray-500'
                : 'bg-red-950 border border-red-800 text-red-300'
            }`}>
              {cohortEnrolledTotal === 0
                ? 'Enter your flow diagram numbers above.'
                : cohortFlowConsistent
                ? `✓ Flow diagram is consistent — ${cohortEnrolledTotal} participants enrolled.`
                : '✕ Numbers are inconsistent — check each stage.'}
            </div>
          </div>
        )}

        {/* ── Flow tab (Systematic Review — PRISMA) ── */}
        {activeTab === 'flow' && !isRctAny && !isCohort && (
          <div className="space-y-4">
            <div className="bg-blue-950 border border-blue-800 rounded-xl px-4 py-3">
              <p className="text-blue-300 text-xs leading-relaxed">
                ✦ Flow numbers are pre-populated from your search and screening steps. Verify they are
                accurate — these appear directly in your {checklistShortLabel} flow diagram (step {reportingStepNumbers[0]}).
              </p>
            </div>

            <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4">
              <p className="text-blue-400 text-xs font-medium uppercase tracking-wide">Identification</p>
              <FlowNumber label="Records identified (databases + registers)" value={flow.identified} onChange={v => updateFlow('identified', v)} />
              <FlowNumber label="— of which, identified from registers" value={flow.identifiedRegisters} onChange={v => updateFlow('identifiedRegisters', v)} hint={`The flow diagram lists databases (${Math.max(0, (flow.identified || 0) - (flow.identifiedRegisters || 0))}) and registers (${flow.identifiedRegisters || 0}) on separate lines`} />
              <FlowNumber label="Records identified via other methods" value={flow.otherMethodsIdentified} onChange={v => updateFlow('otherMethodsIdentified', v)} hint="PRISMA 2020/ScR second identification arm — supplementary databases, grey literature, citation searching. Pre-filled from Step 4; shown as a separate stream in the flow diagram when > 0." />
              <p className="text-gray-500 text-xs pt-1">Records removed before screening</p>
              <FlowNumber label="Duplicate records removed" value={flow.duplicatesRemoved} onChange={v => updateFlow('duplicatesRemoved', v)} />
              <FlowNumber label="Records marked as ineligible by automation tools" value={flow.removedAutomation || 0} onChange={v => updateFlow('removedAutomation', v)} hint="PRISMA 2020 — 0 if no automation tool excluded records before screening." />
              <FlowNumber label="Records removed for other reasons" value={flow.removedOther || 0} onChange={v => updateFlow('removedOther', v)} hint="PRISMA 2020 — 0 if none. Shown in the flow diagram only when above 0." />
            </div>

            <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4">
              <p className="text-blue-400 text-xs font-medium uppercase tracking-wide">Screening</p>
              <FlowNumber
                label="Records screened (title & abstract)"
                value={flow.screened}
                onChange={v => updateFlow('screened', v)}
                hint={`Should equal ${afterDedup} (identified minus records removed before screening)`}
              />
              <FlowNumber label="Records excluded at title/abstract" value={flow.excludedAbstract} onChange={v => updateFlow('excludedAbstract', v)} />
            </div>

            <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4">
              <p className="text-blue-400 text-xs font-medium uppercase tracking-wide">Retrieval &amp; eligibility (part of the Screening phase in PRISMA 2020)</p>
              <p className="text-gray-400 text-xs">Reports sought for retrieval: <span className="text-white">{afterAbstract}</span> (records screened minus records excluded)</p>
              <FlowNumber
                label="Reports not retrieved (full text not obtained)"
                value={flow.reportsNotRetrieved}
                onChange={v => updateFlow('reportsNotRetrieved', v)}
                hint="PRISMA 2020: reports sought for retrieval but full text not obtained. 0 if all were retrieved."
              />
              <FlowNumber
                label="Reports assessed for eligibility"
                value={flow.fullTextAssessed}
                onChange={v => updateFlow('fullTextAssessed', v)}
                hint={`Should equal ${afterAbstract - notRetrieved} (sought minus not retrieved)`}
              />
              <FlowNumber label="Reports excluded" value={flow.excludedFullText} onChange={v => updateFlow('excludedFullText', v)} />
              <p className="text-gray-400 text-xs leading-relaxed">
                Reasons (from the screening step, printed in the flow diagram):{' '}
                {(flow.exclusionReasons || []).length > 0
                  ? <span className="text-gray-200">{flow.exclusionReasons.join('; ')}</span>
                  : <span className="text-yellow-400">none recorded — PRISMA 2020 asks for the reasons reports were excluded; add them on the screening step</span>}
              </p>
            </div>

            <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-3">
              <p className="text-blue-400 text-xs font-medium uppercase tracking-wide">Included</p>
              <FlowNumber
                label={flow.otherMethodsIncluded > 0 ? "Studies included (databases/registers arm)" : "Studies included in review"}
                value={flow.included}
                onChange={v => updateFlow('included', v)}
                hint={`Should equal ${afterFullText}`}
              />
              <FlowNumber label="Studies included from other methods" value={flow.otherMethodsIncluded} onChange={v => updateFlow('otherMethodsIncluded', v)} hint="Included via the other-methods arm (merges at inclusion). Pre-filled from Step 4." />
              {flow.otherMethodsIncluded > 0 && (
                <p className="text-xs text-gray-400">Total studies included (both arms): <span className="text-blue-300 font-medium">{(flow.included || 0) + (flow.otherMethodsIncluded || 0)}</span></p>
              )}
            </div>

            <div className={`rounded-xl px-4 py-3 text-xs ${
              flowConsistent && flow.included > 0
                ? 'bg-green-950 border border-green-800 text-green-300'
                : flow.included === 0
                ? 'bg-gray-800 border border-gray-700 text-gray-500'
                : 'bg-red-950 border border-red-800 text-red-300'
            }`}>
              {flow.included === 0
                ? 'Enter your flow diagram numbers above.'
                : flowConsistent
                ? `✓ Flow diagram is consistent — ${(flow.included || 0) + (flow.otherMethodsIncluded || 0)} studies included${flow.otherMethodsIncluded > 0 ? ` (${flow.included} from databases + ${flow.otherMethodsIncluded} from other methods)` : ''}.`
                : '✕ Numbers are inconsistent — check each stage.'}
            </div>
          </div>
        )}

        {/* ── Manuscript tab ── */}
        {activeTab === 'manuscript' && (
          <div className="space-y-4">
            <div className="bg-gray-800 border border-gray-700 rounded-xl px-4 py-3">
              <p className="text-gray-400 text-xs">
                Write each section of your manuscript, or use <span className="text-yellow-400">✨ Draft with AI</span> to
                generate a grounded first draft from your pipeline data (PICO, flow, included studies,
                risk of bias, synthesis) — then edit. Required sections are marked with *.
              </p>
            </div>
            <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-6">
              {MANUSCRIPT_SECTIONS.map(s => (
                <div key={s.key} className="space-y-3">
                <ManuscriptSection
                  label={s.label}
                  required={s.required}
                  value={sections[s.key] || ''}
                  onChange={v => updateSection(s.key, v)}
                  onDraft={() => draftSection(s.key, s.label)}
                  rows={s.key === 'methods' || s.key === 'results' ? 8 : 5}
                />
                {s.key === 'references' && (
                  <ReferenceCheck references={sections.references || ''} check={referenceCheck} current={referencesCurrent}
                    checking={checkingRefs} error={refError} onCheck={checkReferences} onContinueWithout={continueWithoutReferenceCheck} />
                )}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ── Checklist tab ── */}
        {activeTab === 'checklist' && (
          <div className="space-y-4">
            <div className="bg-gray-800 border border-gray-700 rounded-xl px-4 py-3 flex items-center justify-between">
              <p className="text-gray-400 text-xs">{checklistName} — {checklistTotal} item reporting checklist{optionalCount > 0 ? ` (${optionalCount} optional, N/A for this review type)` : ''}</p>
              <span className={`text-xs font-bold ${checkedApplicable >= minChecklistItems ? 'text-green-400' : 'text-yellow-400'}`}>
                {checkedApplicable}/{applicableTotal}{optionalCount > 0 ? ' applicable' : ''}
              </span>
            </div>

            {Object.keys(autoDetected).length > 0 && (
              <div className="bg-blue-950/40 border border-blue-800 rounded-xl px-4 py-3">
                <p className="text-blue-300 text-xs leading-relaxed">
                  ✨ Astra pre-checked {Object.keys(autoDetected).length} item{Object.keys(autoDetected).length > 1 ? 's' : ''} it
                  can verify from your completed earlier steps (marked <span className="font-medium">Astra-detected</span>).
                  Review and confirm — you can check or uncheck any item.
                </p>
              </div>
            )}

            {Object.entries(groupedChecklist).map(([section, items]) => (
              <div key={section} className="bg-gray-900 border border-gray-800 rounded-2xl p-5 space-y-3">
                <p className="text-blue-400 text-xs font-medium uppercase tracking-wide">{section}</p>
                {items.map(item => (
                  <div key={item.item}
                    onClick={() => togglePrismaItem(item.item)}
                    className={`flex items-start gap-3 p-2.5 rounded-xl border cursor-pointer transition ${
                      checkedItems[item.item] ? 'border-green-800 bg-green-950/30' : 'border-gray-800 hover:border-gray-600'
                    }`}>
                    <div className={`w-4 h-4 rounded border-2 flex items-center justify-center shrink-0 mt-0.5 transition ${
                      checkedItems[item.item] ? 'border-green-500 bg-green-500' : 'border-gray-600'
                    }`}>
                      {checkedItems[item.item] && <span className="text-white text-xs leading-none">✓</span>}
                    </div>
                    <div className="flex-1 min-w-0">
                      <span className="text-gray-600 text-xs mr-2">#{item.item}</span>
                      {item.optional && !checkedItems[item.item] && (
                        <span className="text-[10px] font-medium text-blue-300 bg-blue-950/40 border border-blue-900 rounded px-1.5 py-0.5 mr-2 align-middle">Optional · N/A</span>
                      )}
                      {autoDetected[item.item] && (
                        <span className="text-[10px] font-medium text-emerald-300 bg-emerald-950/40 border border-emerald-800 rounded px-1.5 py-0.5 mr-2 align-middle">Astra-detected</span>
                      )}
                      <span className={`text-xs leading-relaxed ${checkedItems[item.item] ? 'text-green-200' : item.optional ? 'text-gray-400' : 'text-gray-300'}`}>
                        {item.label}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            ))}
          </div>
        )}

        {/* ── Submission tab ── */}
        {activeTab === 'submission' && (
          <div className="space-y-4">
            <div className="bg-gray-800 border border-gray-700 rounded-xl px-4 py-3">
              <p className="text-gray-400 text-xs">
                These details carry into the submission package (step {totalSteps}). You can draft the cover
                letter and journal target here.
              </p>
            </div>
            <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4">
              <div>
                <label className="block text-xs font-medium text-gray-400 mb-1">Target Journal</label>
                <input type="text" value={targetJournal}
                  onChange={e => setTargetJournal(e.target.value)}
                  placeholder={isRCT ? 'e.g. Trials (BioMed Central)' : isCohort ? 'e.g. BMC Public Health' : 'e.g. Systematic Reviews (BioMed Central)'}
                  className="w-full bg-gray-800 border border-gray-700 rounded-xl px-3 py-2.5 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-gray-400 mb-1">
                  Cover Letter <span className="text-red-400">*</span>
                </label>
                <textarea value={coverLetter}
                  onChange={e => { setCoverLetter(e.target.value); setReviewResult(null) }}
                  rows={8}
                  placeholder={isRctCompleted ? `Dear Editor,

I am pleased to submit our randomised controlled trial titled "${research?.title || '[title]'}" for consideration in [Journal Name].

This trial addresses [brief description of the clinical gap and contribution].

The manuscript follows the CONSORT 2025 reporting guidelines for randomised trials. [Add any specific points relevant to the journal.]

We confirm that this work is original, has not been published elsewhere, and is not under consideration by another journal.

Yours sincerely,
[Author name]` : isRCT ? `Dear Editor,

I am pleased to submit our randomised controlled trial protocol titled "${research?.title || '[title]'}" for consideration in [Journal Name].

This trial addresses [brief description of the clinical gap and contribution].

The manuscript follows the SPIRIT 2025 reporting guidelines for clinical trial protocols. [Add any specific points relevant to the journal.]

We confirm that this work is original, has not been published elsewhere, and is not under consideration by another journal.

Yours sincerely,
[Author name]` : isCohort ? `Dear Editor,

I am pleased to submit our prospective cohort study titled "${research?.title || '[title]'}" for consideration in [Journal Name].

This cohort study addresses [brief description of the gap and contribution], following participants from exposure to outcome over the study period.

The manuscript follows STROBE 2007 reporting guidelines. [Add any specific points relevant to the journal.]

We confirm that this work is original, has not been published elsewhere, and is not under consideration by another journal.

Yours sincerely,
[Author name]` : `Dear Editor,

I am pleased to submit our ${isUmbrella ? 'umbrella review' : isScoping ? 'scoping review' : 'systematic review'} titled "${research?.title || '[title]'}" for consideration in [Journal Name].

This ${isUmbrella ? 'umbrella review' : isScoping ? 'scoping review' : 'review'} addresses [brief description of the gap and contribution].

The manuscript follows ${checklistName} reporting guidelines. [Add any specific points relevant to the journal.]

We confirm that this work is original, has not been published elsewhere, and is not under consideration by another journal.

Yours sincerely,
[Author name]`}
                  className="w-full bg-gray-800 border border-gray-700 rounded-xl px-3 py-2 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-blue-500 resize-none"
                />
              </div>
            </div>
          </div>
        )}

        {/* ── Declarations tab ── */}
        {activeTab === 'declarations' && research && (
          <DeclarationsForm
            researchId={research.id}
            coverLetter={coverLetter}
            onCoverLetterChange={v => { setCoverLetter(v); setReviewResult(null) }}
            onChange={d => { setDeclarations(d); setReviewResult(null) }}
          />
        )}

        {/* Checklist */}
        {hasMinData && (
          <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4">
            <div>
              <h2 className="text-sm font-medium text-white mb-1">Steps {reportingStepNumbers[0]}–{reportingStepNumbers[1]} — Researcher Checklist</h2>
              <p className="text-gray-500 text-xs">Confirm each item. You can optionally request review and complete when ready.</p>
            </div>
            <div className="space-y-3">
              {[
                { key: 'flowAccurate',      label: isRctCompleted
                    ? `CONSORT participant flow is consistent — ${rctFlow.randomised} randomised, ${rctFlow.analysedIntervention + rctFlow.analysedComparator} analysed, numbers reconcile`
                    : isRCT
                    ? `Planned participant flow is consistent — ${rctFlow.randomised} participants to be randomised, matches Step 6 sample size`
                    : isCohort
                    ? `STROBE flow diagram is accurate — ${cohortEnrolledTotal} participants enrolled, numbers consistent`
                    : `${checklistShortLabel} flow diagram is accurate — ${flow.included} studies included, numbers consistent` },
                { key: 'manuscriptDone',    label: `All ${completedSections.length} required manuscript sections are complete and accurate` },
                { key: 'checklistComplete', label: `${checkedApplicable}/${applicableTotal}${optionalCount > 0 ? ' applicable' : ''} ${checklistName} checklist items are addressed in the manuscript${optionalCount > 0 ? ` (${optionalCount} optional item${optionalCount > 1 ? 's' : ''} N/A for this review type)` : ''}` },
                { key: 'coverLetterReady',  label: `Cover letter is drafted and addresses ${targetJournal || 'the target journal'}` },
                { key: 'readyToSubmit',     label: 'I confirm the flow diagram and manuscript are complete and ready for final packaging' },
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
              <p className="text-sm font-medium text-white">Claude Review — Steps {reportingStepNumbers[0]}–{reportingStepNumbers[1]}</p>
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

        {/* Two independent actions (Option C): peer review + completion (marks 11,12) */}
        {canReview && (
          <div className="flex gap-3">
            <button onClick={requestReview} disabled={reviewing}
              className="flex-1 bg-purple-700 hover:bg-purple-600 disabled:opacity-50 text-white text-sm font-medium py-3 rounded-xl transition">
              {reviewing ? 'Reviewing...' : reviewResult ? '↺ Re-run Review' : '🔍 Review'}
            </button>
            <button onClick={confirmComplete} disabled={!referencesCurrent}
              className="flex-1 bg-green-600 hover:bg-green-500 disabled:opacity-50 disabled:cursor-not-allowed text-white text-sm font-medium py-3 rounded-xl transition">
              ✓ Verify &amp; Complete {stepRangeLabel}
            </button>
          </div>
        )}

        {canReview && !referencesCurrent && (
          <p className="text-yellow-400 text-xs">
            ⚠ Check the reference list before you complete this step: Manuscript tab, under References.
          </p>
        )}

        {!hasMinData && (
          <p className="text-yellow-400 text-xs">
            ⚠ Complete a consistent {isRctCompleted ? 'participant flow (≥1 participant randomised)' : isRCT ? 'planned flow diagram (≥1 participant to be randomised)' : isCohort ? 'flow diagram (≥1 participant enrolled)' : 'flow diagram (≥1 study included)'},
            at least 5 manuscript sections, and ≥{minChecklistItems} {checklistName} checklist items, then confirm the checklist to continue.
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