// ============================================================
// Astra-Pub: RESEARCH TYPE STEP REGISTRY
// ------------------------------------------------------------
// Single source of truth for "which steps does each research
// type have". The app reads this to:
//   - render the step map / navigator (playbook page)
//   - decide which workspace page each step opens
//   - drive locking/unlocking (gating)
//   - build the per-step Claude peer-review focus
//
// PRINCIPLE (from the thesis):
//   - Every step is REAL researcher work, recorded + auditable.
//     No "acknowledge only" steps.
//   - Each step can be peer-reviewed individually by Claude.
//     Peer review NEVER gates completion — user decides.
//   - Every completed step remains EDITABLE — researcher can
//     return and refine at any time.
//   - The app OWNS the data (vFINAL = single source of truth).
//     External tools (Zotero, Rayyan, scite) are OPTIONAL
//     orchestrated assists, never mandatory detours.
//   - Keywords and databases are LOCKED after research type
//     is selected — changing them would invalidate extracted data.
//
// Status legend for the `pageStatus` field (build tracking only):
//   'exists'   -> a working page already implements this step
//   'partial'  -> a page exists but needs work to match the spec
//   'tobuild'  -> no page yet; must be created
//   'shared'   -> handled within another step's page (sub-section)
// ============================================================

// ============================================================
// 1. SYSTEMATIC REVIEW — PRISMA 2020 (13 steps)
// ============================================================
export const SYSTEMATIC_REVIEW_STEPS = [
  {
    number: 1,
    key: 'pico',
    label: 'Define PICO & research question',
    page: '/pico',
    pageStatus: 'exists',
    reviewFocus:
      'Each PICO element specific and operationalizable; primary vs secondary outcomes distinguished; research question derives clearly from PICO and is answerable by a systematic review.',
  },
  {
    number: 2,
    key: 'registration',
    label: 'Register protocol (PROSPERO / OSF / INPLASY)',
    page: '/registration',
    pageStatus: 'exists',
    reviewFocus:
      'Registration reported per PRISMA 2020 Item 24a: register name and registration number recorded, or the review stated as not registered with the reason; where the protocol can be accessed (Item 24b).',
  },
  {
    number: 3,
    key: 'search_strategy',
    label: 'Build search strategy (MeSH + Boolean)',
    page: '/search',
    pageStatus: 'partial',
    reviewFocus:
      'Controlled vocabulary (MeSH/Emtree) combined with free-text terms using Boolean operators; search string derived directly from PICO; date limits, language limits, and database-specific adaptations documented.',
  },
  {
    number: 4,
    key: 'search_execute',
    label: 'Execute database search & deduplicate',
    page: '/literature',
    pageStatus: 'partial',
    reviewFocus:
      'Every database, register and other source searched is specified with the date it was last searched (PRISMA 2020 Item 6), and its result count recorded; deduplication method stated; total records after deduplication documented and mathematically consistent.',
  },
  {
    number: 5,
    key: 'screen_title_abstract',
    label: 'Title/abstract screening',
    page: '/screening',
    pageStatus: 'exists',
    reviewFocus:
      'Inclusion/exclusion criteria applied consistently; title/abstract screened count matches records after deduplication; screening tool noted; single-reviewer limitation disclosed if applicable.',
  },
  {
    number: 6,
    key: 'resolve_conflicts',
    label: 'Resolve reviewer conflicts (or disclose limitation)',
    page: '/screening',
    pageStatus: 'shared',
    reviewFocus:
      'If dual screening: conflict resolution method described and inter-rater reliability reported. If single reviewer: limitation explicitly acknowledged for disclosure in manuscript (PRISMA 2020 Items 8 and 23c).',
  },
  {
    number: 7,
    key: 'screen_full_text',
    label: 'Full-text screening & exclusion reasons',
    page: '/screening',
    pageStatus: 'shared',
    reviewFocus:
      'Full-text assessed and excluded counts are consistent; reasons for each full-text exclusion recorded per PRISMA 2020 Item 16b; final included study count documented.',
  },
  {
    number: 8,
    key: 'extraction',
    label: 'Data extraction into vFINAL Excel',
    page: '/extraction',
    pageStatus: 'exists',
    reviewFocus:
      'Standardised extraction form used consistently across all included studies; vFINAL Excel is the single source of truth; all key fields (population, intervention, comparator, outcomes, study design, sample size) captured.',
  },
  {
    number: 9,
    key: 'risk_of_bias',
    label: 'Risk-of-bias assessment (Cochrane RoB 2)',
    page: '/quality',
    pageStatus: 'exists',
    reviewFocus:
      'Appropriate tool used for included study designs (RoB 2 for RCTs, ROBINS-I for observational); bias assessed at study and outcome level; overall judgement per study recorded; high-risk studies flagged.',
  },
  {
    number: 10,
    key: 'synthesis',
    label: 'Synthesise results (narrative or meta-analysis)',
    page: '/synthesizer',
    pageStatus: 'exists',
    reviewFocus:
      'Synthesis method justified by data type and research question; if meta-analysis: heterogeneity (I²) reported, pooled effect sizes with confidence intervals; if narrative: findings clearly tied back to the research question.',
  },
  {
    number: 11,
    key: 'flow_diagram',
    label: 'Generate PRISMA 2020 flow diagram',
    page: '/reporting',
    pageStatus: 'partial',
    reviewFocus:
      'All four PRISMA 2020 phases present (Identification, Screening, Eligibility, Included); all counts mathematically consistent with screening steps; diagram ready for manuscript submission.',
  },
  {
    number: 12,
    key: 'manuscript',
    label: 'Write manuscript (PRISMA 2020 27-item checklist)',
    page: '/reporting',
    pageStatus: 'shared',
    reviewFocus:
      'All 27 PRISMA 2020 items addressed in the manuscript; limitations section includes single-reviewer disclosure if applicable; abstract structured per journal requirements.',
  },
  {
    number: 13,
    key: 'submit',
    label: 'Assemble submission package',
    page: '/packager',
    pageStatus: 'partial',
    reviewFocus:
      'Package complete: manuscript (.docx), PRISMA flow diagram (.png), cover letter (.docx), PRISMA checklist (.pdf), vFINAL Excel, verified citations — all files present and submission-ready.',
  },
]

// ============================================================
// 2. META-ANALYSIS — PRISMA 2020 + MOOSE (14 steps)
// ============================================================
export const META_ANALYSIS_STEPS = [
  {
    number: 1,
    key: 'research_question',
    label: 'Define research question & PICO',
    page: '/pico',
    pageStatus: 'exists',
    reviewFocus:
      'Research question clearly states the exposure/intervention and outcome to be pooled; PICO operationalizable; quantitative pooling of effect sizes is appropriate for this question.',
  },
  {
    number: 2,
    key: 'registration',
    label: 'Register protocol (PROSPERO)',
    page: '/registration',
    pageStatus: 'exists',
    reviewFocus:
      'Protocol registered prospectively in PROSPERO; statistical methods pre-specified including planned subgroup analyses and heterogeneity assessment.',
  },
  {
    number: 3,
    key: 'search_strategy',
    label: 'Comprehensive search strategy',
    page: '/search',
    pageStatus: 'partial',
    reviewFocus:
      'Search strategy comprehensive enough to minimise publication bias; grey literature and unpublished studies considered; multiple bibliographic databases and trial registers searched; no language or date restrictions unless justified.',
  },
  {
    number: 4,
    key: 'search_execute',
    label: 'Execute search & deduplicate',
    page: '/literature',
    pageStatus: 'partial',
    reviewFocus:
      'Each database, date searched, and result count documented; deduplication method stated; total records after deduplication mathematically consistent.',
  },
  {
    number: 5,
    key: 'screen_title_abstract',
    label: 'Title/abstract screening',
    page: '/screening',
    pageStatus: 'exists',
    reviewFocus:
      'Inclusion/exclusion criteria applied; screened count matches records after dedup; screening tool noted; inter-rater reliability reported if dual screening.',
  },
  {
    number: 6,
    key: 'screen_full_text',
    label: 'Full-text screening & exclusion reasons',
    page: '/screening',
    pageStatus: 'shared',
    reviewFocus:
      'Full-text assessed and excluded counts consistent; all exclusion reasons recorded per PRISMA Item 16b; final included study count documented.',
  },
  {
    number: 7,
    key: 'extraction',
    label: 'Data extraction (effect sizes, SD, N per group)',
    page: '/extraction',
    pageStatus: 'exists',
    reviewFocus:
      'Effect size data extracted consistently: means, SDs, sample sizes per group, or pre-calculated effect sizes with confidence intervals; missing data handling documented.',
  },
  {
    number: 8,
    key: 'risk_of_bias',
    label: 'Risk-of-bias assessment per study',
    page: '/quality',
    pageStatus: 'exists',
    reviewFocus:
      'Appropriate risk-of-bias tool used per study design; bias assessed at outcome level; influence of high-risk studies on pooled estimates considered in sensitivity analysis.',
  },
  {
    number: 9,
    key: 'pooling',
    label: 'Statistical pooling (fixed / random effects)',
    page: '/synthesizer',
    pageStatus: 'exists',
    reviewFocus:
      'Choice between fixed and random effects model justified; pooled effect size with 95% CI reported; statistical model appropriate for the data structure.',
  },
  {
    number: 10,
    key: 'heterogeneity',
    label: 'Heterogeneity analysis (I², Cochran Q, subgroups)',
    page: '/synthesizer',
    pageStatus: 'shared',
    reviewFocus:
      'I² and Cochran Q reported; heterogeneity interpreted in context; pre-specified subgroup analyses conducted; meta-regression if sufficient studies; tau² reported for random effects.',
  },
  {
    number: 11,
    key: 'publication_bias',
    label: 'Publication bias assessment (funnel plot, Egger\'s)',
    page: '/synthesizer',
    pageStatus: 'shared',
    reviewFocus:
      'Funnel plot generated if ≥10 studies; Egger\'s or Begg\'s test conducted; trim-and-fill analysis if asymmetry detected; limitations of publication bias assessment acknowledged.',
  },
  {
    number: 12,
    key: 'flow_diagram',
    label: 'Generate PRISMA 2020 flow diagram',
    page: '/reporting',
    pageStatus: 'partial',
    reviewFocus:
      'All PRISMA 2020 phases present; counts mathematically consistent; diagram submission-ready.',
  },
  {
    number: 13,
    key: 'manuscript',
    label: 'Write manuscript (PRISMA + MOOSE checklist)',
    page: '/reporting',
    pageStatus: 'shared',
    reviewFocus:
      'PRISMA 2020 27 items and MOOSE checklist both addressed; forest plot and funnel plot included; statistical methods fully described; limitations of meta-analysis acknowledged.',
  },
  {
    number: 14,
    key: 'submit',
    label: 'Assemble submission package',
    page: '/packager',
    pageStatus: 'partial',
    reviewFocus:
      'Package complete: manuscript, forest plot, funnel plot, PRISMA flow diagram, cover letter, PRISMA + MOOSE checklists, vFINAL Excel, verified citations.',
  },
]

// ============================================================
// 3. SCOPING REVIEW — PRISMA-ScR 2018 (11 steps)
// Note: NO quality/risk-of-bias assessment — correct per PRISMA-ScR
// ============================================================
export const SCOPING_REVIEW_STEPS = [
  {
    number: 1,
    key: 'research_question',
    label: 'Define research question (PCC framework)',
    page: '/pico',
    pageStatus: 'exists',
    reviewFocus:
      'Research question uses PCC (Population, Concept, Context) framework appropriate for scoping; question maps the breadth of evidence rather than synthesising a specific effect; scope is explicitly defined.',
  },
  {
    number: 2,
    key: 'registration',
    label: 'Register protocol (OSF / INPLASY)',
    page: '/registration',
    pageStatus: 'exists',
    reviewFocus:
      'Protocol registered; inclusion/exclusion criteria pre-specified and broad enough for a scoping review; no quality threshold applied at eligibility stage.',
  },
  {
    number: 3,
    key: 'search_strategy',
    label: 'Build broad, exhaustive search strategy',
    page: '/search',
    pageStatus: 'partial',
    reviewFocus:
      'Search strategy is broad and exhaustive — scoping reviews require wider nets than systematic reviews; multiple databases including grey literature; no study design filters unless justified.',
  },
  {
    number: 4,
    key: 'search_execute',
    label: 'Execute search & deduplicate',
    page: '/literature',
    pageStatus: 'partial',
    reviewFocus:
      'All databases, dates, and result counts documented; deduplication method stated; total records mathematically consistent.',
  },
  {
    number: 5,
    key: 'screen_title_abstract',
    label: 'Title/abstract screening',
    page: '/screening',
    pageStatus: 'exists',
    reviewFocus:
      'Inclusion criteria applied broadly as appropriate for scoping; screened count matches records after dedup; screening decisions documented.',
  },
  {
    number: 6,
    key: 'screen_full_text',
    label: 'Full-text screening (broader inclusion than SR)',
    page: '/screening',
    pageStatus: 'shared',
    reviewFocus:
      'Full-text screening applies broader eligibility than a systematic review; exclusion reasons documented; final included source count recorded.',
  },
  {
    number: 7,
    key: 'charting',
    label: 'Data charting (key characteristics — no quality assessment)',
    page: '/extraction',
    pageStatus: 'exists',
    reviewFocus:
      'Charting form captures key characteristics: author, year, country, study design, population, concept, context, key findings; no critical appraisal conducted — acceptable for a scoping review, since PRISMA-ScR treats appraisal as optional (Items 12 and 16, reported only "if done").',
  },
  {
    number: 8,
    key: 'synthesis',
    label: 'Collate & summarise (thematic or narrative)',
    page: '/synthesizer',
    pageStatus: 'exists',
    reviewFocus:
      'Results collated and summarised by theme or concept; tables and figures used to map the evidence; findings answer the scoping question without quantitative pooling.',
  },
  {
    number: 9,
    key: 'flow_diagram',
    label: 'Generate PRISMA-ScR flow diagram',
    page: '/reporting',
    pageStatus: 'partial',
    reviewFocus:
      'PRISMA-ScR flow diagram present with all phases; counts consistent; diagram correctly labelled as PRISMA-ScR (not standard PRISMA 2020).',
  },
  {
    number: 10,
    key: 'manuscript',
    label: 'Write manuscript (22-item PRISMA-ScR checklist)',
    page: '/reporting',
    pageStatus: 'shared',
    reviewFocus:
      'All 22 PRISMA-ScR items addressed; manuscript clearly states no quality assessment was conducted and explains why this is appropriate for a scoping review; implications for future research identified.',
  },
  {
    number: 11,
    key: 'submit',
    label: 'Assemble submission package',
    page: '/packager',
    pageStatus: 'partial',
    reviewFocus:
      'Package complete: manuscript, PRISMA-ScR flow diagram, cover letter, PRISMA-ScR checklist, charting Excel, verified citations — submission-ready.',
  },
]

// ============================================================
// 4. UMBRELLA REVIEW — PRIOR 2022 (13 steps)
// ============================================================
export const UMBRELLA_REVIEW_STEPS = [
  {
    number: 1,
    key: 'research_question',
    label: 'Define research question (reviews of reviews)',
    page: '/pico',
    pageStatus: 'exists',
    reviewFocus:
      'Research question explicitly targets existing systematic reviews and meta-analyses (not primary studies); PICO adapted to review-level evidence; scope justifies an umbrella review over a new systematic review.',
  },
  {
    number: 2,
    key: 'registration',
    label: 'Register protocol (PROSPERO)',
    page: '/registration',
    pageStatus: 'exists',
    reviewFocus:
      'Protocol registered in PROSPERO; eligibility criteria restrict inclusion to systematic reviews and/or meta-analyses; AMSTAR 2 pre-specified as quality assessment tool.',
  },
  {
    number: 3,
    key: 'search_strategy',
    label: 'Search strategy (SRs & meta-analyses only)',
    page: '/search',
    pageStatus: 'partial',
    reviewFocus:
      'Search strategy targets systematic reviews and meta-analyses specifically; filters applied to restrict to review-level evidence; multiple bibliographic databases searched, each specified with its search date (PRIOR 2022 Item 6).',
  },
  {
    number: 4,
    key: 'search_execute',
    label: 'Execute search & deduplicate',
    page: '/literature',
    pageStatus: 'partial',
    reviewFocus:
      'All databases, dates, result counts documented; deduplication stated; total records consistent.',
  },
  {
    number: 5,
    key: 'screen_title_abstract',
    label: 'Title/abstract screening',
    page: '/screening',
    pageStatus: 'exists',
    reviewFocus:
      'Eligibility criteria correctly restrict to systematic reviews; screened count matches post-dedup records; screening documented.',
  },
  {
    number: 6,
    key: 'screen_full_text',
    label: 'Full-text screening',
    page: '/screening',
    pageStatus: 'shared',
    reviewFocus:
      'Full-text eligibility confirmed as systematic reviews; exclusion reasons documented; final included review count recorded.',
  },
  {
    number: 7,
    key: 'quality_amstar',
    label: 'Quality of included reviews (AMSTAR 2)',
    page: '/quality',
    pageStatus: 'exists',
    reviewFocus:
      'AMSTAR 2 applied to every included systematic review; overall confidence rating (high/moderate/low/critically low) assigned per review; critically low confidence reviews flagged for sensitivity analysis.',
  },
  {
    number: 8,
    key: 'extraction',
    label: 'Data extraction from included reviews',
    page: '/extraction',
    pageStatus: 'exists',
    reviewFocus:
      'Data extracted at review level: PICO of each included review, number of primary studies, total participants, effect estimates, heterogeneity measures; extraction consistent across all included reviews.',
  },
  {
    number: 9,
    key: 'overlap',
    label: 'Overlap assessment (corrected covered area — CCA)',
    page: '/umbrella-overlap',
    pageStatus: 'exists',
    reviewFocus:
      'Primary study overlap across included reviews quantified using corrected covered area (CCA); overlap categorised as slight (<5%), moderate (5-10%), high (10-15%), or very high (>15%); implications for interpretation discussed.',
  },
  {
    number: 10,
    key: 'synthesis',
    label: 'Synthesis & certainty of evidence (GRADE)',
    page: '/synthesizer',
    pageStatus: 'exists',
    reviewFocus:
      'Evidence synthesised across included reviews; GRADE applied to assess certainty of evidence for each outcome; high overlap handled appropriately; conclusions grounded in certainty ratings.',
  },
  {
    number: 11,
    key: 'flow_diagram',
    label: 'Generate PRIOR 2022 flow diagram',
    page: '/reporting',
    pageStatus: 'partial',
    reviewFocus:
      'Flow diagram follows PRIOR 2022 format; all phases present; counts mathematically consistent; diagram labelled as umbrella review flow.',
  },
  {
    number: 12,
    key: 'manuscript',
    label: 'Write manuscript (PRIOR 2022 checklist)',
    page: '/reporting',
    pageStatus: 'shared',
    reviewFocus:
      'PRIOR 2022 checklist items addressed; CCA reported; GRADE certainty ratings presented per outcome; limitations include overlap discussion and quality of included reviews.',
  },
  {
    number: 13,
    key: 'submit',
    label: 'Assemble submission package',
    page: '/packager',
    pageStatus: 'partial',
    reviewFocus:
      'Package complete: manuscript, flow diagram, cover letter, PRIOR checklist, AMSTAR 2 summary table, extraction Excel, verified citations — submission-ready.',
  },
]

// ============================================================
// 5. RCT PROTOCOL — SPIRIT 2025 (13 steps)
// Note: This is a prospective TRIAL DESIGN, not a literature review.
// No database search or screening steps — different workflow entirely.
// ============================================================
export const RCT_STEPS = [
  {
    number: 1,
    key: 'pico_objectives',
    label: 'Define PICO & trial objectives',
    page: '/pico',
    pageStatus: 'exists',
    reviewFocus:
      'Primary and secondary objectives clearly stated; PICO operationalizable as a trial (intervention vs control); hypothesis explicitly stated as directional or non-directional; estimand defined.',
  },
  {
    number: 2,
    key: 'registration',
    label: 'Trial registration (ClinicalTrials.gov or a WHO primary registry)',
    page: '/registration',
    pageStatus: 'exists',
    reviewFocus:
      'Trial registered in a WHO-approved registry before enrolment begins (SPIRIT 2025 Item 4 requirement); registration number recorded; protocol publicly accessible.',
  },
  {
    number: 3,
    key: 'eligibility',
    label: 'Participant eligibility criteria',
    page: '/rct-eligibility',
    pageStatus: 'exists',
    reviewFocus:
      'Inclusion and exclusion criteria operationalizable and clinically justified; criteria specific enough to define a homogeneous population; setting and locations where data will be collected described.',
  },
  {
    number: 4,
    key: 'interventions',
    label: 'Interventions — detailed description of each arm',
    page: '/rct-interventions',
    pageStatus: 'exists',
    reviewFocus:
      'Each intervention described with sufficient detail for replication (SPIRIT 2025 Item 15); control/comparator described; procedures for each arm documented; fidelity monitoring plan stated.',
  },
  {
    number: 5,
    key: 'outcomes',
    label: 'Outcomes — primary & secondary with measurement tools',
    page: '/rct-outcomes',
    pageStatus: 'exists',
    reviewFocus:
      'Primary outcome pre-specified and clinically meaningful; secondary outcomes listed; measurement tools validated; timepoints for each outcome assessment defined; outcome assessor qualification stated.',
  },
  {
    number: 6,
    key: 'sample_size',
    label: 'Sample size & power calculation',
    page: '/rct-samplesize',
    pageStatus: 'exists',
    reviewFocus:
      'Power calculation shows: assumed effect size (justified), alpha level, power (≥80%), resulting sample size with attrition adjustment; software or formula used stated; clinically meaningful effect size justified.',
  },
  {
    number: 7,
    key: 'randomisation',
    label: 'Randomisation — sequence generation & allocation ratio',
    page: '/rct-randomisation',
    pageStatus: 'exists',
    reviewFocus:
      'Method of sequence generation described (e.g. computer-generated, random number table); allocation ratio stated; stratification or blocking described if used; method guarantees unpredictability.',
  },
  {
    number: 8,
    key: 'allocation_concealment',
    label: 'Allocation concealment mechanism',
    page: '/rct-randomisation',
    pageStatus: 'shared',
    reviewFocus:
      'Mechanism used to implement allocation concealment described (e.g. central telephone randomisation, sealed envelopes); concealment maintained until moment of assignment; no opportunity for foreknowledge.',
  },
  {
    number: 9,
    key: 'blinding',
    label: 'Blinding — who is blinded and how',
    page: '/rct-blinding',
    pageStatus: 'exists',
    reviewFocus:
      'Explicitly states who is blinded: participants, care providers, outcome assessors, data analysts; method of blinding described; if blinding not possible, reason stated and impact on bias discussed.',
  },
  {
    number: 10,
    key: 'statistical_methods',
    label: 'Statistical analysis plan (ITT & per-protocol)',
    page: '/rct-analysis',
    pageStatus: 'exists',
    reviewFocus:
      'Primary analysis method pre-specified; intention-to-treat (ITT) analysis planned; per-protocol analysis described; missing data handling defined; subgroup analyses pre-specified with justification.',
  },
  {
    number: 11,
    key: 'flow_diagram',
    label: 'Generate planned participant-flow diagram',
    page: '/reporting',
    pageStatus: 'partial',
    reviewFocus:
      'Planned participant-flow diagram shows: enrolled, allocated, follow-up, analysed for each arm (planned/target numbers for a protocol); all dropout and exclusion counts present; mathematically consistent across arms.',
  },
  {
    number: 12,
    key: 'manuscript',
    label: 'Write manuscript (SPIRIT 2025 34-item checklist)',
    page: '/reporting',
    pageStatus: 'shared',
    reviewFocus:
      'SPIRIT 2025 protocol items addressed as appropriate for a protocol; trial registration number or a clear statement of intent to register included; SPIRIT checklist completed; harms monitoring and data-monitoring plans described.',
  },
  {
    number: 13,
    key: 'submit',
    label: 'Assemble submission package',
    page: '/packager',
    pageStatus: 'partial',
    reviewFocus:
      'Package complete: manuscript, planned participant-flow diagram, cover letter, SPIRIT 2025 checklist, statistical analysis plan, ethics approval plan — submission-ready.',
  },
]

// ============================================================
// 6. COHORT STUDY — STROBE 2007 (12 steps)
// Note: Observational prospective or retrospective study design.
// No randomisation — exposure is observed, not assigned.
// ============================================================
export const COHORT_STUDY_STEPS = [
  {
    number: 1,
    key: 'research_question',
    label: 'Define research question & objectives',
    page: '/pico',
    pageStatus: 'exists',
    reviewFocus:
      'Research question appropriate for a cohort design (exposure → outcome over time); exposure and outcome clearly defined; prospective vs retrospective design decision justified; hypothesis stated.',
  },
  {
    number: 2,
    key: 'study_design',
    label: 'Study design & setting',
    page: '/cohort-design',
    pageStatus: 'exists',
    reviewFocus:
      'Study design stated as cohort (prospective or retrospective); setting described including location, dates of data collection, follow-up period; data sources described (medical records, registry, survey); study period justified.',
  },
  {
    number: 3,
    key: 'participants',
    label: 'Participants — eligibility, source & recruitment',
    page: '/cohort-participants',
    pageStatus: 'exists',
    reviewFocus:
      'Eligibility criteria for exposed and unexposed groups clearly defined; source population described; recruitment method documented; matching criteria stated if matched cohort; number eligible, recruited, and enrolled reported.',
  },
  {
    number: 4,
    key: 'exposure',
    label: 'Exposure definition & measurement',
    page: '/cohort-exposure',
    pageStatus: 'exists',
    reviewFocus:
      'Exposure clearly defined and operationalizable; measurement method described (self-report, clinical measurement, records); exposure categories defined if categorical; potential for exposure misclassification assessed.',
  },
  {
    number: 5,
    key: 'outcomes',
    label: 'Outcome definition & follow-up assessment',
    page: '/cohort-outcomes',
    pageStatus: 'exists',
    reviewFocus:
      'Primary and secondary outcomes clearly defined; outcome ascertainment method described (blinded assessors preferred); follow-up period stated; loss to follow-up handling defined; competing risks considered.',
  },
  {
    number: 6,
    key: 'confounders',
    label: 'Confounders — identification & control methods',
    page: '/cohort-confounders',
    pageStatus: 'exists',
    reviewFocus:
      'All major confounders identified with justification; measurement method for each confounder described; statistical control method stated (multivariable regression, propensity score, stratification); residual confounding acknowledged.',
  },
  {
    number: 7,
    key: 'data_sources',
    label: 'Data sources & measurement instruments',
    page: '/extraction',
    pageStatus: 'exists',
    reviewFocus:
      'All data sources listed with reliability information; measurement instruments validated where applicable; data collection procedures described; inter-rater reliability for key measures reported.',
  },
  {
    number: 8,
    key: 'statistical_methods',
    label: 'Statistical methods & sensitivity analyses',
    page: '/synthesizer',
    pageStatus: 'exists',
    reviewFocus:
      'Primary statistical method appropriate for cohort data (Cox regression, logistic regression, Poisson); confounders included in multivariable model; sensitivity analyses planned for key assumptions; missing data approach defined.',
  },
  {
    number: 9,
    key: 'bias',
    label: 'Bias assessment (selection, information, confounding)',
    page: '/quality',
    pageStatus: 'exists',
    reviewFocus:
      'Selection bias assessed: cohort entry criteria, dropout patterns; information bias assessed: exposure and outcome measurement quality; confounding bias assessed: completeness of confounder control; direction and magnitude of bias discussed.',
  },
  {
    number: 10,
    key: 'results_followup',
    label: 'Results & follow-up — STROBE flow diagram',
    page: '/reporting',
    pageStatus: 'partial',
    reviewFocus:
      'STROBE flow diagram shows numbers at each stage: eligible, recruited, follow-up, analysed; dropout reasons described; follow-up duration reported; main results presented with effect estimates and confidence intervals.',
  },
  {
    number: 11,
    key: 'manuscript',
    label: 'Write manuscript (22-item STROBE checklist)',
    page: '/reporting',
    pageStatus: 'shared',
    reviewFocus:
      'All 22 STROBE items addressed; limitations section covers selection bias, information bias, and residual confounding; generalisability discussed; funding and conflicts of interest declared.',
  },
  {
    number: 12,
    key: 'submit',
    label: 'Assemble submission package',
    page: '/packager',
    pageStatus: 'partial',
    reviewFocus:
      'Package complete: manuscript, STROBE flow diagram, cover letter, STROBE checklist, data extraction table, statistical analysis plan — submission-ready.',
  },
]

// ============================================================
// 7. COMPLETED RCT — CONSORT 2025 (15 steps)
// Note: reports a trial that HAS been conducted (real results). The design
// steps (3-10) reuse the SPIRIT RCT method pages at the SAME step numbers so
// their hardcoded markStepComplete(3..10) still lines up; steps 11-12 add the
// actual RESULTS (flow/baseline/outcomes/harms + analysis) that a protocol
// does not have. Governed by CONSORT 2025 (SPIRIT 2025 is the protocol).
// ============================================================
export const RCT_COMPLETED_STEPS = [
  {
    number: 1,
    key: 'pico_objectives',
    label: 'Define PICO & trial objectives',
    page: '/pico',
    pageStatus: 'exists',
    reviewFocus:
      'Primary and secondary objectives clearly stated (including any harm-related); PICO operationalised as the trial that was run (intervention vs control); hypothesis stated.',
  },
  {
    number: 2,
    key: 'registration',
    label: 'Trial registration (ClinicalTrials.gov or a WHO primary registry)',
    page: '/registration',
    pageStatus: 'exists',
    reviewFocus:
      'Trial was prospectively registered before enrolment (CONSORT 2025 Item 2); registry name, registration number (with URL) and date recorded; protocol/SAP access stated.',
  },
  {
    number: 3,
    key: 'eligibility',
    label: 'Participant eligibility criteria',
    page: '/rct-eligibility',
    pageStatus: 'exists',
    reviewFocus:
      'Eligibility criteria for participants (and sites/those delivering the intervention) operationalised and clinically justified; settings and locations where data were collected described.',
  },
  {
    number: 4,
    key: 'interventions',
    label: 'Interventions — as delivered (incl. fidelity)',
    page: '/rct-interventions',
    pageStatus: 'exists',
    reviewFocus:
      'Each intervention described in replicable detail (CONSORT 2025 Item 13); what was actually delivered vs planned (fidelity) and concomitant care captured for the Results.',
  },
  {
    number: 5,
    key: 'outcomes',
    label: 'Outcomes — primary & secondary with measurement tools',
    page: '/rct-outcomes',
    pageStatus: 'exists',
    reviewFocus:
      'Pre-specified primary and secondary outcomes, measurement method, and timepoints defined (CONSORT 2025 Item 14) — these drive the outcome-results entry.',
  },
  {
    number: 6,
    key: 'sample_size',
    label: 'Sample size & power calculation',
    page: '/rct-samplesize',
    pageStatus: 'exists',
    reviewFocus:
      'How the sample size was determined with assumptions (CONSORT 2025 Item 16); any interim analyses and stopping guidelines; the achieved sample should reconcile with the participant flow.',
  },
  {
    number: 7,
    key: 'randomisation',
    label: 'Randomisation — sequence generation & allocation ratio',
    page: '/rct-randomisation',
    pageStatus: 'exists',
    reviewFocus:
      'Method of sequence generation; type of randomisation and any restriction (blocking/stratification); allocation ratio (CONSORT 2025 Item 17).',
  },
  {
    number: 8,
    key: 'allocation_concealment',
    label: 'Allocation concealment mechanism',
    page: '/rct-randomisation',
    pageStatus: 'shared',
    reviewFocus:
      'Mechanism used to implement the allocation sequence and conceal it until assignment; who generated the sequence, enrolled participants, and assigned them (CONSORT 2025 Items 18-19).',
  },
  {
    number: 9,
    key: 'blinding',
    label: 'Blinding — who was blinded and how',
    page: '/rct-blinding',
    pageStatus: 'exists',
    reviewFocus:
      'Who was blinded after assignment (participants, providers, assessors) and how; similarity of interventions; any unblinding (CONSORT 2025 Item 20).',
  },
  {
    number: 10,
    key: 'statistical_methods',
    label: 'Statistical analysis plan (ITT & per-protocol)',
    page: '/rct-analysis',
    pageStatus: 'exists',
    reviewFocus:
      'Statistical methods for comparing groups on each outcome and harms; the analysis population (ITT/per-protocol); handling of missing data; pre-specified vs post-hoc analyses (CONSORT 2025 Item 21).',
  },
  {
    number: 11,
    key: 'results',
    label: 'Enter trial results (flow, baseline, outcomes, harms)',
    page: '/rct-results',
    pageStatus: 'tobuild',
    reviewFocus:
      'ACTUAL results entered by the researcher: participant flow with losses/exclusions and reasons, recruitment dates, baseline table, each outcome per group with effect estimate + 95% CI, and harms (CONSORT 2025 Items 22-28). Nothing is invented — only what the trial produced.',
  },
  {
    number: 12,
    key: 'synthesis',
    label: 'Analyse results (effect estimates & precision)',
    page: '/synthesizer',
    pageStatus: 'exists',
    reviewFocus:
      'Analysis appropriate for the primary-outcome type (ANCOVA/logistic/Cox); effect estimate with 95% CI reported for each outcome; computed estimates reconcile with the entered per-arm data.',
  },
  {
    number: 13,
    key: 'flow_diagram',
    label: 'Generate CONSORT participant-flow diagram',
    page: '/reporting',
    pageStatus: 'partial',
    reviewFocus:
      'CONSORT participant-flow diagram showing enrolment, allocation, follow-up and analysis for each arm with ACTUAL numbers; losses/exclusions with reasons; mathematically consistent and reconciling with the numbers analysed.',
  },
  {
    number: 14,
    key: 'manuscript',
    label: 'Write manuscript (CONSORT 2025 30-item checklist)',
    page: '/reporting',
    pageStatus: 'shared',
    reviewFocus:
      'All applicable CONSORT 2025 items addressed; every outcome reported with effect estimate and precision; harms reported; limitations and generalisability discussed; claims consistent with the results.',
  },
  {
    number: 15,
    key: 'submit',
    label: 'Assemble submission package',
    page: '/packager',
    pageStatus: 'partial',
    reviewFocus:
      'Package complete: manuscript (.docx), CONSORT flow diagram (.png), cover letter, CONSORT 2025 checklist (.pdf), data-availability statement — submission-ready.',
  },
]

// ============================================================
// REGISTRY — research type key → metadata + steps
// ============================================================
export const RESEARCH_TYPE_REGISTRY = {
  SYSTEMATIC_REVIEW: {
    label: 'Systematic Review',
    checklist: 'PRISMA 2020',
    steps: SYSTEMATIC_REVIEW_STEPS,
    hasFinalReview: true,
  },
  META_ANALYSIS: {
    label: 'Meta-Analysis',
    checklist: 'PRISMA 2020 + MOOSE',
    steps: META_ANALYSIS_STEPS,
    hasFinalReview: true,
  },
  SCOPING_REVIEW: {
    label: 'Scoping Review',
    checklist: 'PRISMA-ScR 2018',
    steps: SCOPING_REVIEW_STEPS,
    hasFinalReview: true,
  },
  UMBRELLA_REVIEW: {
    label: 'Umbrella Review',
    checklist: 'PRIOR 2022',
    steps: UMBRELLA_REVIEW_STEPS,
    hasFinalReview: true,
  },
  RCT: {
    label: 'RCT Protocol',
    checklist: 'SPIRIT 2025',
    steps: RCT_STEPS,
    hasFinalReview: true,
  },
  RCT_COMPLETED: {
    label: 'Completed RCT',
    checklist: 'CONSORT 2025',
    steps: RCT_COMPLETED_STEPS,
    hasFinalReview: true,
  },
  COHORT_STUDY: {
    label: 'Cohort Study',
    checklist: 'STROBE 2007',
    steps: COHORT_STUDY_STEPS,
    hasFinalReview: true,
  },
}

// ============================================================
// HELPERS
// ============================================================

// Return the ordered steps for a research type key, or [] if not defined.
export function getStepsForType(researchTypeKey) {
  const entry = RESEARCH_TYPE_REGISTRY[researchTypeKey]
  if (!entry || !entry.steps) return []
  return entry.steps
}

// Return metadata (label, checklist, hasFinalReview) for a type.
export function getTypeMeta(researchTypeKey) {
  const entry = RESEARCH_TYPE_REGISTRY[researchTypeKey]
  if (!entry) return null
  return {
    label: entry.label,
    checklist: entry.checklist,
    hasFinalReview: entry.hasFinalReview,
  }
}

// Is this research type fully defined (has its step list)?
export function isTypeImplemented(researchTypeKey) {
  return !!RESEARCH_TYPE_REGISTRY[researchTypeKey]?.steps
}

// Total step count for a type (0 if undefined).
export function getStepCount(researchTypeKey) {
  return getStepsForType(researchTypeKey).length
}

// Get all types that are fully implemented (for UI display).
export function getImplementedTypes() {
  return Object.entries(RESEARCH_TYPE_REGISTRY)
    .filter(([, entry]) => !!entry.steps)
    .map(([key, entry]) => ({
      key,
      label: entry.label,
      checklist: entry.checklist,
      stepCount: entry.steps.length,
    }))
}