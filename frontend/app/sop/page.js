'use client'
import { useState, useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { getResearch } from '../lib/researchStore'
import { getStepsForType, getTypeMeta } from '../lib/stepRegistry'
import { API_BASE } from '../lib/apiBase'

// ── TOOL MAP: 150+ tools across all research phases ──────────────────────────
const TOOL_MAP = {
  '/pico': {
    phase: 'Protocol Design & PICO',
    tools: [
      'Zotero', 'Google Scholar', 'scite', 'Semantic Scholar', 'Connected Papers',
      'Litmaps', 'ResearchRabbit', 'OpenAlex', 'PubMed', 'PICO Maker (CEBM)',
      'Cochrane PICO Tool', 'Population PICO Builder',
    ],
  },
  '/registration': {
    phase: 'Protocol Registration',
    tools: [
      'PROSPERO', 'OSF Registries', 'INPLASY', 'ClinicalTrials.gov',
      'ANZCTR', 'ISRCTN Registry', 'WHO ICTRP', 'EU Clinical Trials Register',
      'Figshare', 'Zenodo', 'Open Science Framework (OSF)', 'Research Registry',
    ],
  },
  '/search': {
    phase: 'Search Strategy Design',
    tools: [
      'PubMed MeSH Browser', 'Scopus', 'Web of Science', 'Embase', 'Cochrane Library',
      'CINAHL (EBSCO)', 'PsycINFO', 'IEEE Xplore', 'ACM Digital Library', 'ERIC',
      'ProQuest Dissertations', 'LILACS', 'Africa Journals Online (AJOL)',
      'WoS Search Builder', 'Scopus Boolean Validator', 'Polyglot Search Translator',
      'SR-Accelerator (PICO Portal)', 'ISSG Search Filter Resource',
    ],
  },
  '/literature': {
    phase: 'Database Search & Deduplication',
    tools: [
      'Zotero', 'Mendeley', 'EndNote', 'RefWorks', 'Rayyan',
      'Covidence', 'EPPI-Reviewer', 'Abstrackr', 'SysRev', 'DistillerSR',
      'Nested Knowledge', 'ASReview (ML-assisted)', 'Citavi', 'Papers 3',
    ],
  },
  '/screening': {
    phase: 'Title/Abstract & Full-Text Screening',
    tools: [
      'Rayyan', 'Covidence', 'Abstrackr', 'DistillerSR', 'EPPI-Reviewer 4',
      'SysRev', 'ASReview (active learning)', 'Nested Knowledge', 'vFINAL Excel',
      'JBI SUMARI', 'SWIFT-Review', 'Colandr',
    ],
  },
  '/extraction': {
    phase: 'Data Extraction',
    tools: [
      'vFINAL Excel', 'Covidence', 'DistillerSR', 'EPPI-Reviewer',
      'REDCap', 'Qualtrics', 'JBI SUMARI', 'Cochrane RevMan 5',
      'Microsoft Excel + custom template', 'Google Sheets', 'Airtable',
    ],
  },
  '/quality': {
    phase: 'Quality & Risk of Bias Assessment',
    tools: [
      'ROB-2 (Cochrane)', 'ROBINS-I', 'CASP Checklists', 'Newcastle-Ottawa Scale',
      'AMSTAR-2', 'GRADE Pro GDT', 'RobVis (R package)', 'QUADAS-2',
      'QUADAS-C', 'JBI Critical Appraisal Tools', 'MINORS', 'AXIS tool',
      'Mixed Methods Appraisal Tool (MMAT)', 'SIGN Methodology Checklists',
      'CONSORT Risk of Bias', 'ROBIS (for SRs)', 'Cochrane RoB 1.0 (legacy)',
    ],
  },
  '/synthesizer': {
    phase: 'Statistical Synthesis',
    tools: [
      'R (metafor package)', 'R (meta package)', 'R (rmeta)', 'RevMan 5 / RevMan Web',
      'Stata (metan command)', 'JASP', 'SPSS', 'SAS (PROC MIXED)', 'MedCalc',
      'Comprehensive Meta-Analysis (CMA)', 'OpenMeta[Analyst]', 'metaXL (Excel add-in)',
      'GRADE Pro GDT', 'GeMTC (network meta-analysis)', 'R (netmeta)', 'vFINAL Excel',
    ],
  },
  '/reporting': {
    phase: 'PRISMA Flow & Manuscript Writing',
    tools: [
      'PRISMA Flow Diagram Generator', 'EQUATOR Network', 'Astra-Pub Packager',
      'Microsoft Word', 'Overleaf / LaTeX', 'Grammarly', 'iThenticate',
      'Turnitin', 'CONSORT Flow Diagram Tool', 'STROBE Checklist',
      'PRISMA 2020 Checklist', 'MOOSE Checklist', 'PRISMA-ScR Checklist',
    ],
  },
  '/packager': {
    phase: 'Submission Package Assembly',
    tools: [
      'Astra-Pub Packager', 'Microsoft Word', 'Overleaf / LaTeX',
      'ScholarOne Manuscripts', 'Editorial Manager', 'Open Journal Systems (OJS)',
      'Clarivate Journal Finder', 'Elsevier Journal Finder', 'Springer Journal Suggester',
      'JANE (Journal/Author Name Estimator)', 'Grammarly', 'PDF Candy',
    ],
  },

  // ── RCT-specific steps ──────────────────────────────────────────────
  '/rct-eligibility': {
    phase: 'Eligibility Criteria (SPIRIT 2013 Item 10)',
    tools: [
      'ClinicalTrials.gov', 'WHO ICTRP', 'REDCap', 'SPIRIT checklist',
      'SPIRIT 2013 checklist', 'OpenClinica', 'Castor EDC', 'CDISC standards',
    ],
  },
  '/rct-interventions': {
    phase: 'Intervention Description (SPIRIT 2013 Item 11)',
    tools: [
      'REDCap', 'Castor EDC', 'OpenClinica', 'Medidata Rave',
      'Oracle InForm', 'TIDieR checklist', 'SPIRIT 2013 Item 11',
      'Intervention Complexity Assessment (iCAT-SR)',
    ],
  },
  '/rct-outcomes': {
    phase: 'Outcome Measurement (SPIRIT 2013 Item 12)',
    tools: [
      'REDCap', 'COSMIN', 'COMET Initiative', 'ClinRO instruments',
      'Patient-Reported Outcome Measures (PROMs)', 'ePRO/eCOA platforms',
      'PROMIS item banks', 'EQ-5D', 'SF-36',
    ],
  },
  '/rct-samplesize': {
    phase: 'Sample Size & Power (SPIRIT 2013 Item 14)',
    tools: [
      'G*Power 3.1', 'R (pwr package)', 'PASS 2023', 'PS Software',
      'nQuery Advisor', 'Sealed Envelope sample size calculator',
      'SWAT (Study Within A Trial)', 'ClinCalc.com',
    ],
  },
  '/rct-randomisation': {
    phase: 'Randomisation (SPIRIT 2013 Items 16a-16b)',
    tools: [
      'Sealed Envelope', 'RITA (randomisation tool)', 'REDCap randomisation module',
      'Randomize.net', 'MinimPy (minimisation)', 'Clinstat (D. Altman)',
      'SPIRIT 2013 Items 16a-16b',
    ],
  },
  '/rct-blinding': {
    phase: 'Blinding (SPIRIT 2013 Item 17)',
    tools: [
      'REDCap', 'Castor EDC', 'IWRS / IVRS systems', 'Medidata Rave',
      'Blind allocation / pharmacy randomisation', 'Blinding Adequacy Assessment',
      'SPIRIT 2013 Item 17',
    ],
  },
  '/rct-analysis': {
    phase: 'Statistical Analysis Plan (SPIRIT 2013 Item 20)',
    tools: [
      'R', 'Stata', 'SAS', 'SPSS', 'PASS — SAP template',
      'SAP Writing Tool (SAMPL guidelines)', 'R (lme4, nlme)', 'MICE (multiple imputation)',
      'R (survival package)', 'SPIRIT 2013 SAP guidance',
    ],
  },

  // ── Cohort-specific steps ───────────────────────────────────────────
  '/cohort-design': {
    phase: 'Study Design & Setting (STROBE Items 4, 5 & 8)',
    tools: [
      'REDCap', 'NHS Digital', 'CPRD (Clinical Practice Research Datalink)',
      'SAIL Databank', 'UK Biobank', 'STROBE 2007 checklist',
      'DAGitty (causal diagram)', 'RECORD statement',
    ],
  },
  '/cohort-participants': {
    phase: 'Participant Recruitment (STROBE Item 6)',
    tools: [
      'REDCap', 'Disease Registries', 'GP Practice Lists', 'UK Biobank',
      'Hospital Episode Statistics (HES)', 'Clinical Study Tracker',
      'ResearchMatch', 'STROBE Item 6',
    ],
  },
  '/cohort-exposure': {
    phase: 'Exposure Measurement (STROBE Items 7 & 8)',
    tools: [
      'REDCap', 'Wearables / Sensors', 'UK Biobank Accelerometery',
      'Prescription Databases', 'Biobanks', 'CPRD Aurum',
      'ActiGraph', 'Fitbit API', 'NHANES datasets',
    ],
  },
  '/cohort-outcomes': {
    phase: 'Outcome Ascertainment (STROBE Items 7 & 8)',
    tools: [
      'NHS Digital Linkage', 'ONS Death Registers', 'Disease Registries',
      'REDCap', 'ICD-10 coding', 'OPCS-4 (procedures)', 'CPRD Read Codes',
      'Hospital Episode Statistics', 'Cancer Registry',
    ],
  },
  '/cohort-confounders': {
    phase: 'Confounder Control (STROBE Items 12 & 19)',
    tools: [
      'R (tableone)', 'Stata', 'DAGitty (causal diagrams)', 'R (MatchIt)',
      'R (PSweight — propensity scoring)', 'R (cobalt — covariate balance)',
      'Stata (teffects)', 'E-value calculator (VanderWeele)',
    ],
  },

  // ── Umbrella / scoping ──────────────────────────────────────────────
  '/umbrella-overlap': {
    phase: 'Cross-Study Overlap Assessment (PRIOR CCA)',
    tools: [
      'vFINAL Excel (overlap matrix)', 'R (OAtools package)', 'R (CCA overlap formula)',
      'PRIOR 2022 checklist', 'AMSTAR-2', 'ROBIS', 'Cochrane Handbook — umbrella methods',
    ],
  },
  '/final-review': {
    phase: 'Final Peer Review & Submission',
    tools: [
      'Astra-Pub Final Peer Review', 'EQUATOR Network', 'Journal submission portal',
      'ScholarOne', 'Editorial Manager', 'JANE Journal Finder',
      'iThenticate / Turnitin', 'Grammarly', 'PRISMA 2020 checklist (final check)',
    ],
  },
}

// ── Unique tool catalogue for the "150+ tools" display ───────────────────────
const ALL_TOOLS_CATALOGUE = [
  { category: 'Reference Management',        tools: ['Zotero', 'Mendeley', 'EndNote', 'RefWorks', 'Citavi', 'Papers 3'] },
  { category: 'Literature Discovery',        tools: ['Google Scholar', 'Semantic Scholar', 'Connected Papers', 'Litmaps', 'ResearchRabbit', 'OpenAlex', 'scite'] },
  { category: 'Academic Databases',          tools: ['PubMed / MEDLINE', 'Scopus', 'Web of Science', 'Embase', 'Cochrane Library', 'CINAHL (EBSCO)', 'PsycINFO', 'IEEE Xplore', 'ACM Digital Library', 'ERIC', 'ProQuest', 'LILACS', 'Africa Journals Online'] },
  { category: 'Search Strategy',             tools: ['PubMed MeSH Browser', 'Polyglot Search Translator', 'SR-Accelerator', 'ISSG Search Filter Resource', 'WoS Search Builder', 'Scopus Boolean Validator'] },
  { category: 'Protocol Registration',       tools: ['PROSPERO', 'OSF Registries', 'INPLASY', 'ClinicalTrials.gov', 'ANZCTR', 'ISRCTN Registry', 'WHO ICTRP', 'EU Clinical Trials Register', 'Zenodo', 'Figshare', 'Research Registry'] },
  { category: 'Screening & Review Mgmt',     tools: ['Rayyan', 'Covidence', 'Abstrackr', 'DistillerSR', 'EPPI-Reviewer 4', 'ASReview', 'Nested Knowledge', 'SysRev', 'JBI SUMARI', 'Colandr', 'SWIFT-Review'] },
  { category: 'Data Extraction',             tools: ['vFINAL Excel', 'REDCap', 'Qualtrics', 'Airtable', 'Google Sheets', 'Cochrane RevMan 5'] },
  { category: 'Quality / Risk of Bias',      tools: ['ROB-2', 'ROBINS-I', 'CASP', 'Newcastle-Ottawa Scale', 'AMSTAR-2', 'GRADE Pro GDT', 'RobVis', 'QUADAS-2', 'QUADAS-C', 'JBI Appraisal Tools', 'MINORS', 'AXIS', 'MMAT', 'ROBIS', 'SIGN Checklists'] },
  { category: 'Statistical Analysis',        tools: ['R', 'Stata', 'SAS', 'SPSS', 'JASP', 'MedCalc', 'RevMan 5', 'Comprehensive Meta-Analysis', 'OpenMeta[Analyst]', 'metaXL', 'GeMTC', 'R (netmeta)', 'R (metafor)', 'R (meta)', 'R (rmeta)'] },
  { category: 'RCT Data Management',         tools: ['Castor EDC', 'OpenClinica', 'Medidata Rave', 'Oracle InForm', 'CDISC standards'] },
  { category: 'Randomisation',               tools: ['Sealed Envelope', 'RITA', 'REDCap randomisation', 'Randomize.net', 'MinimPy', 'Clinstat'] },
  { category: 'Sample Size',                 tools: ['G*Power 3.1', 'PASS 2023', 'nQuery Advisor', 'PS Software', 'R (pwr)', 'ClinCalc.com'] },
  { category: 'Outcome Instruments',         tools: ['COSMIN', 'COMET Initiative', 'PROMIS', 'EQ-5D', 'SF-36', 'ClinRO instruments', 'ePRO/eCOA platforms'] },
  { category: 'Epidemiological Data Sources',tools: ['UK Biobank', 'CPRD', 'NHS Digital', 'SAIL Databank', 'HES', 'ONS Death Registers', 'NHANES', 'Cancer Registry'] },
  { category: 'Causal Inference',            tools: ['DAGitty', 'R (MatchIt)', 'R (PSweight)', 'R (cobalt)', 'Stata (teffects)', 'E-value calculator'] },
  { category: 'Reporting & Writing',         tools: ['EQUATOR Network', 'PRISMA Flow Generator', 'Grammarly', 'iThenticate', 'Turnitin', 'Microsoft Word', 'Overleaf / LaTeX'] },
  { category: 'Reporting Checklists',        tools: ['PRISMA 2020', 'CONSORT 2010', 'STROBE 2007', 'MOOSE', 'PRISMA-ScR', 'PRIOR 2022', 'TIDieR', 'SPIRIT', 'RECORD', 'SAMPL guidelines'] },
  { category: 'Submission & Publishing',     tools: ['ScholarOne Manuscripts', 'Editorial Manager', 'OJS', 'JANE Journal Finder', 'Elsevier Journal Finder', 'Springer Journal Suggester', 'Clarivate Journal Finder'] },
]

const TOTAL_TOOLS = ALL_TOOLS_CATALOGUE.reduce((acc, c) => acc + c.tools.length, 0)

const VFINAL_STEPS = ['/screening', '/extraction', '/synthesizer', '/reporting', '/packager']

export default function SopPage() {
  const [research, setResearch]   = useState(null)
  const [steps, setSteps]         = useState([])
  const [typeMeta, setTypeMeta]   = useState(null)
  const [activeStep, setActiveStep] = useState(null)
  const [guidance, setGuidance]   = useState({})
  const [loading, setLoading]     = useState({})
  const [completed, setCompleted] = useState([])
  const [view, setView]           = useState('sop') // 'sop' | 'catalogue'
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
    setCompleted(r.completedSteps || [])
    const typeSteps = getStepsForType(r.researchTypeKey)
    setSteps(typeSteps)
    setTypeMeta(getTypeMeta(r.researchTypeKey))
    if (typeSteps.length) setActiveStep(typeSteps[0])
  }, [])

  const getGuidance = async (step) => {
    const key = step.number
    if (guidance[key] || loading[key]) return
    setLoading(prev => ({ ...prev, [key]: true }))
    try {
      const summary  = sessionStorage.getItem('final_summary')
      const s        = summary ? JSON.parse(summary) : {}
      const pico     = research?.data?.pico || {}
      const toolInfo = TOOL_MAP[step.page] || { tools: [], phase: step.label }
      const prompt   = `You are a research methodology expert and tool orchestration specialist.
A researcher is conducting a ${typeMeta?.label} titled: "${s.title || 'Unknown'}"
Population: ${pico.P || 'Unknown'} | Intervention: ${pico.I || 'Unknown'} | Outcome: ${pico.O || 'Unknown'}

They are about to work on Step ${step.number}: "${step.label}" (Phase: ${toolInfo.phase})
Available tools for this step: ${toolInfo.tools.join(', ')}

Provide a concise, actionable Standard Operating Procedure (SOP) for this specific step.
Format your response as numbered instructions (1. 2. 3. etc.).
For each instruction, specify WHICH tool to use and EXACTLY what to do.
Mention vFINAL Excel as the central data hub where applicable.
Keep it practical — a researcher should be able to follow this step-by-step right now.
Maximum 8 instructions. Be specific to their research topic where possible.`
      const res  = await fetch(`${API_BASE}/review/step`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt })
      })
      const data = await res.json()
      setGuidance(prev => ({ ...prev, [key]: data.feedback }))
    } catch {
      setGuidance(prev => ({ ...prev, [key]: 'Could not load AI guidance. Check your backend connection.' }))
    }
    setLoading(prev => ({ ...prev, [key]: false }))
  }

  if (!research || !steps.length) return (
    <main className="min-h-screen bg-gray-950 text-white flex items-center justify-center">
      <p className="text-gray-400">Loading SOP...</p>
    </main>
  )

  const activeTools = activeStep ? (TOOL_MAP[activeStep.page] || { tools: [], phase: activeStep.label }) : null
  const isVFinal    = activeStep ? VFINAL_STEPS.includes(activeStep.page) : false
  const stepStatus  = (n) => completed.includes(n) ? 'completed' : 'pending'

  return (
    <main className="min-h-screen bg-gray-950 text-white px-4 py-10">
      <div className="max-w-4xl mx-auto space-y-6">

        {/* Header */}
        <div>
          <p className="text-blue-400 text-xs font-medium uppercase tracking-widest mb-1">Objective 3 — Tool Orchestrator</p>
          <h1 className="text-2xl font-bold mb-1">Standard Operating Procedure (SOP)</h1>
          <p className="text-gray-400 text-sm">
            Step-by-step tool instructions for your {typeMeta?.label}. Select any step to see
            which tools to use and get AI-generated guidance specific to your research.
          </p>
        </div>

        {/* View toggle */}
        <div className="flex gap-2">
          <button onClick={() => setView('sop')}
            className={`px-4 py-2 rounded-xl text-sm font-medium transition ${view === 'sop' ? 'bg-blue-600 text-white' : 'bg-gray-900 border border-gray-800 text-gray-400 hover:text-white'}`}>
            Step SOP
          </button>
          <button onClick={() => setView('catalogue')}
            className={`px-4 py-2 rounded-xl text-sm font-medium transition ${view === 'catalogue' ? 'bg-blue-600 text-white' : 'bg-gray-900 border border-gray-800 text-gray-400 hover:text-white'}`}>
            Tool Catalogue ({TOTAL_TOOLS}+)
          </button>
        </div>

        {/* Tool Catalogue view */}
        {view === 'catalogue' && (
          <div className="space-y-4">
            <div className="bg-gray-900 border border-gray-800 rounded-2xl px-5 py-4">
              <p className="text-white text-sm font-medium mb-1">{TOTAL_TOOLS} tools across 18 research categories</p>
              <p className="text-gray-500 text-xs">Every tool supported by Astra-Pub's SOP orchestration engine. Each step page maps to the relevant subset.</p>
            </div>
            {ALL_TOOLS_CATALOGUE.map(cat => (
              <div key={cat.category} className="bg-gray-900 border border-gray-800 rounded-2xl p-5">
                <p className="text-blue-400 text-xs font-medium uppercase tracking-wide mb-3">{cat.category} ({cat.tools.length})</p>
                <div className="flex flex-wrap gap-2">
                  {cat.tools.map(tool => (
                    <span key={tool} className={`text-xs px-3 py-1 rounded-lg border font-medium ${
                      tool === 'vFINAL Excel' ? 'bg-blue-950 border-blue-700 text-blue-300'
                      : tool.startsWith('R ') || tool === 'R' ? 'bg-purple-950 border-purple-800 text-purple-300'
                      : 'bg-gray-800 border-gray-700 text-gray-300'
                    }`}>{tool}</span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}

        {view === 'sop' && (<>

        {/* vFINAL Hub banner */}
        <div className="bg-blue-950 border border-blue-700 rounded-2xl px-5 py-4 flex items-start gap-3">
          <span className="text-blue-400 text-lg shrink-0">⬡</span>
          <div>
            <p className="text-blue-200 text-sm font-medium">vFINAL Excel — Central Data Hub</p>
            <p className="text-blue-400 text-xs mt-0.5">
              All screening decisions, extracted data, and quality assessments flow into the vFINAL Excel.
              It is the single source of truth across all steps. Download it from the Extraction step (Step 8).
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">

          {/* Step selector */}
          <div className="md:col-span-1 space-y-2">
            <p className="text-xs text-gray-500 uppercase tracking-wide font-medium mb-2">Steps — {typeMeta?.label}</p>
            {steps.map(step => {
              const status   = stepStatus(step.number)
              const isActive = activeStep?.number === step.number
              return (
                <button key={step.number} onClick={() => setActiveStep(step)}
                  className={`w-full text-left px-4 py-3 rounded-xl border transition text-sm ${
                    isActive
                      ? 'border-blue-600 bg-blue-950/40 text-white'
                      : status === 'completed'
                      ? 'border-green-800 bg-green-950/20 text-green-300 hover:border-green-600'
                      : 'border-gray-800 bg-gray-900 text-gray-400 hover:border-gray-600 hover:text-white'
                  }`}>
                  <div className="flex items-center gap-2">
                    <span className={`w-5 h-5 rounded-full flex items-center justify-center text-xs font-bold shrink-0 ${
                      isActive ? 'bg-blue-600 text-white' :
                      status === 'completed' ? 'bg-green-600 text-white' : 'bg-gray-700 text-gray-400'
                    }`}>
                      {status === 'completed' ? '✓' : step.number}
                    </span>
                    <span className="leading-tight">{step.label}</span>
                  </div>
                </button>
              )
            })}
          </div>

          {/* SOP panel */}
          {activeStep && (
            <div className="md:col-span-2 space-y-4">

              {/* Step header */}
              <div className="bg-gray-900 border border-gray-800 rounded-2xl p-5 space-y-4">
                <div>
                  <p className="text-xs text-gray-500 uppercase tracking-wide">{activeTools?.phase}</p>
                  <h2 className="text-lg font-bold mt-1">Step {activeStep.number} — {activeStep.label}</h2>
                  <p className="text-gray-400 text-xs mt-1 leading-relaxed">{activeStep.reviewFocus}</p>
                </div>

                {/* Tools */}
                <div>
                  <p className="text-xs text-gray-500 mb-2 font-medium">TOOLS FOR THIS STEP</p>
                  <div className="flex flex-wrap gap-2">
                    {activeTools?.tools.map(tool => (
                      <span key={tool} className={`text-xs px-3 py-1 rounded-lg border font-medium ${
                        tool === 'vFINAL Excel'
                          ? 'bg-blue-950 border-blue-700 text-blue-300'
                          : 'bg-gray-800 border-gray-700 text-gray-300'
                      }`}>
                        {tool === 'vFINAL Excel' ? '⬡ ' : ''}{tool}
                      </span>
                    ))}
                  </div>
                </div>

                {isVFinal && (
                  <div className="bg-blue-950/30 border border-blue-800 rounded-xl px-4 py-3">
                    <p className="text-blue-300 text-xs">
                      ⬡ <span className="font-medium">vFINAL Excel is the output hub for this step.</span> All data recorded here
                      flows into the synthesizer, quality engine, and publication packager.
                    </p>
                  </div>
                )}
              </div>

              {/* AI Guidance */}
              <div className="bg-gray-900 border border-gray-800 rounded-2xl p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <p className="text-sm font-medium text-white">AI-Generated SOP for Your Research</p>
                  <button
                    onClick={() => getGuidance(activeStep)}
                    disabled={loading[activeStep.number]}
                    className="text-xs bg-purple-700 hover:bg-purple-600 disabled:opacity-50 text-white font-medium px-4 py-2 rounded-xl transition">
                    {loading[activeStep.number] ? 'Generating...' : guidance[activeStep.number] ? '↺ Regenerate' : '🔧 Generate SOP'}
                  </button>
                </div>

                {!guidance[activeStep.number] && !loading[activeStep.number] && (
                  <p className="text-gray-500 text-sm">
                    Click "Generate SOP" to get step-by-step tool instructions tailored to your
                    specific research title, PICO, and {typeMeta?.checklist} requirements.
                  </p>
                )}

                {loading[activeStep.number] && (
                  <div className="flex items-center gap-3 py-2">
                    <div className="w-4 h-4 border-2 border-purple-400 border-t-transparent rounded-full animate-spin" />
                    <p className="text-purple-400 text-sm">Claude is generating your SOP...</p>
                  </div>
                )}

                {guidance[activeStep.number] && (
                  <div className="bg-gray-950 rounded-xl p-4 max-h-96 overflow-y-auto">
                    <pre className="text-gray-300 text-xs leading-relaxed whitespace-pre-wrap font-sans">
                      {guidance[activeStep.number]}
                    </pre>
                  </div>
                )}
              </div>

              {/* Go to step */}
              <button
                onClick={() => { sessionStorage.setItem('active_step_number', String(activeStep.number)); router.push(activeStep.page) }}
                className="w-full bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium py-3 rounded-2xl transition">
                Go to Step {activeStep.number} →
              </button>

            </div>
          )}
        </div>

        </>)}

        <button onClick={() => router.push('/playbook')}
          className="w-full bg-gray-900 border border-gray-800 hover:border-gray-600 text-gray-400 hover:text-white text-sm font-medium py-3 rounded-2xl transition">
          ← Back to Steps
        </button>

      </div>
    </main>
  )
}
