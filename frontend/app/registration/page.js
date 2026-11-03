'use client'
import { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import {
  getResearch,
  saveStepData,
  markStepComplete,
  saveStepReview,
  getRegistrationPath,
  getRegistrationSkipReason,
} from '../lib/researchStore'
import { getStepsForType, getTypeMeta } from '../lib/stepRegistry'
import { API_BASE } from '../lib/apiBase'

export default function RegistrationPage() {
  const [research, setResearch]         = useState(null)
  const [regPath, setRegPath]           = useState(null) // 'prospero' | 'alternative' | 'none'
  const [skipReason, setSkipReason]     = useState('')

  // PROSPERO fields
  const [regNumber, setRegNumber]       = useState('')
  const [regDate, setRegDate]           = useState('')
  const [prospective, setProspective]   = useState(null) // true | false

  // Alternative / trial registry fields (shared state, different registry options per path)
  const [registryName, setRegistryName] = useState('OSF Registries')
  const [altRegNumber, setAltRegNumber] = useState('')
  const [altRegLink, setAltRegLink]     = useState('')

  // Justification (all paths can use this as fallback)
  const [useJustification, setUseJustification] = useState(false)
  const [justification, setJustification]       = useState('')

  const [checks, setChecks] = useState({
    understoodPath:    false,
    registeredBefore:  false,
    auditRecorded:     false,
  })

  const [reviewing, setReviewing]       = useState(false)
  const [reviewResult, setReviewResult] = useState(null)
  const [error, setError]               = useState('')
  const [totalSteps, setTotalSteps]     = useState(13)

  const router = useRouter()

  useEffect(() => {
    const id = sessionStorage.getItem('active_research_id')
    if (!id) { router.push('/'); return }

    const r = getResearch(id)
    if (!r) { router.push('/'); return }
    setResearch(r)
    const steps = getStepsForType(r.researchTypeKey)
    if (steps.length) setTotalSteps(steps.length)

    // Determine registration path from review type + domain
    const path   = getRegistrationPath(r.researchTypeKey, r.domainKey)
    const reason = getRegistrationSkipReason(r.researchTypeKey, r.domainKey)
    setRegPath(path)
    setSkipReason(reason)

    // Default registry choice depends on path — clinical trials pick
    // ClinicalTrials.gov by default, reviews pick OSF Registries.
    if (!r.data?.registration && path === 'trial_registry') {
      setRegistryName('ClinicalTrials.gov')
    }

    // Restore saved data if exists
    if (r.data?.registration) {
      const d = r.data.registration
      setRegNumber(d.registrationNumber || '')
      setRegDate(d.registrationDate || '')
      setProspective(d.prospective ?? null)
      setRegistryName(d.registryName || (path === 'trial_registry' ? 'ClinicalTrials.gov' : 'OSF Registries'))
      setAltRegNumber(d.altRegistrationNumber || '')
      setAltRegLink(d.altRegistrationLink || '')
      setJustification(d.justification || '')
      setUseJustification(!!d.justification && !d.registrationNumber && !d.altRegistrationNumber)
      // Map the persisted checks back onto the UI checkbox keys. On the
      // justify path the confirmation is stored as justificationConfirmed
      // (honest audit key); restore it onto the registeredBefore checkbox so
      // it shows ticked. Older saved data used registeredBefore directly.
      if (d.checks) setChecks({
        understoodPath:   !!d.checks.understoodPath,
        registeredBefore: !!(d.checks.registeredBefore ?? d.checks.justificationConfirmed),
        auditRecorded:    !!d.checks.auditRecorded,
      })
    }

    if (r.reviews?.[2]) setReviewResult(r.reviews[2])

    // Auto-complete if not applicable
    if (path === 'none') {
      handleAutoSkip(id, r, reason)
    }
  }, [])

  // ── Auto-skip for non-applicable review types ─────────────────
  const handleAutoSkip = (id, r, reason) => {
    const data = { skipped: true, skipReason: reason, path: 'none' }
    saveStepData(id, 'registration', data)
    markStepComplete(id, 2)
  }

  const toggleCheck = (key) => setChecks(prev => ({ ...prev, [key]: !prev[key] }))

  // ── Validation ────────────────────────────────────────────────
  const validateProspero = (num) => /^CRD\d{8,11}$/.test(num.trim())
  const validateNCT      = (num) => /^NCT\d{8}$/.test(num.trim())

  const isFormValid = () => {
    if (useJustification) return justification.trim().length >= 50
    if (regPath === 'prospero') {
      return regNumber.trim() && validateProspero(regNumber) && prospective !== null
    }
    if (regPath === 'alternative') {
      return (altRegNumber.trim() || altRegLink.trim()) && registryName.trim()
    }
    if (regPath === 'trial_registry') {
      const idValid = registryName === 'ClinicalTrials.gov'
        ? altRegNumber.trim() && validateNCT(altRegNumber)
        : (altRegNumber.trim() || altRegLink.trim())
      return idValid && registryName.trim() && prospective !== null
    }
    return false
  }

  const allChecked  = Object.values(checks).every(Boolean)
  const canReview   = allChecked && isFormValid()

  // ── Save data ─────────────────────────────────────────────────
  const saveData = () => {
    const id = sessionStorage.getItem('active_research_id')
    if (!id) return

    const data = {
      path:                  regPath,
      skipped:               useJustification,
      registrationNumber:    regPath === 'prospero' && !useJustification ? regNumber.trim() : null,
      registrationDate:      regPath === 'prospero' && !useJustification ? regDate : null,
      prospective:           (regPath === 'prospero' || regPath === 'trial_registry') && !useJustification ? prospective : null,
      registryName:          (regPath === 'alternative' || regPath === 'trial_registry') && !useJustification ? registryName : null,
      altRegistrationNumber: (regPath === 'alternative' || regPath === 'trial_registry') && !useJustification ? altRegNumber.trim() : null,
      altRegistrationLink:   (regPath === 'alternative' || regPath === 'trial_registry') && !useJustification ? altRegLink.trim() : null,
      justification:         useJustification ? justification.trim() : null,
      // On the justify-not-registering path, the "registeredBefore" checkbox
      // actually confirms the justification is accurate (see its conditional
      // label), not that a registration happened. Persist it under an honest
      // key so the audit trail never records registeredBefore:true alongside
      // skipped:true — a contradiction the Final Peer Review correctly flags.
      checks: useJustification
        ? { understoodPath: checks.understoodPath, justificationConfirmed: checks.registeredBefore, auditRecorded: checks.auditRecorded }
        : checks,
    }

    saveStepData(id, 'registration', data)
    sessionStorage.setItem('registration', JSON.stringify(data))
    return data
  }

  // ── Claude review ─────────────────────────────────────────────
  const requestReview = async () => {
    setError('')
    setReviewing(true)
    const data = saveData()
    const id   = sessionStorage.getItem('active_research_id')
    const r    = id ? getResearch(id) : null

    const regSummary = useJustification
      ? `No registration — justification provided: "${justification.trim()}"`
      : regPath === 'prospero'
        ? `PROSPERO — Number: ${regNumber}, Date: ${regDate || 'not provided'}, Prospective: ${prospective ? 'Yes' : 'No (retrospective)'}`
        : regPath === 'trial_registry'
          ? `${registryName} — Number/ID: ${altRegNumber || 'not provided'}, Link: ${altRegLink || 'not provided'}, Prospective: ${prospective ? 'Yes' : 'No (retrospective)'}`
          : `${registryName} — Number/ID: ${altRegNumber || 'not provided'}, Link: ${altRegLink || 'not provided'}`

    const isTrial = regPath === 'trial_registry'
    const checklistName = getTypeMeta(r?.researchTypeKey)?.checklist || 'PRISMA 2020'
    const isPrismaFamily = checklistName.startsWith('PRISMA 2020')
    const expertLabel = isTrial
      ? `RCT methodology expert following ${checklistName}`
      : `systematic review methodology expert following ${checklistName}`
    const checkHeading = isTrial
      ? `Check per ${checklistName} ${r?.researchTypeKey === 'RCT_COMPLETED' ? 'Item 2' : 'Item 4'}:`
      : isPrismaFamily
        ? 'Check per PRISMA 2020 Item 2:'
        : `Check per ${checklistName}'s prospective-registration requirement:`
    const prompt = `You are a strict ${expertLabel}.
Reviewing Step 2 (${isTrial ? 'Trial Registration' : 'Protocol Registration'}).

Research Title : ${r?.title || 'Unknown'}
Review Type    : ${getTypeMeta(r?.researchTypeKey)?.label || 'Unknown'}
Domain         : ${r?.data?.setup?.domainLabel || 'Unknown'}
Registration path determined: ${regPath}

Registration details:
${regSummary}

${isTrial ? `${checkHeading}
1. Is a recognised clinical trial registry used (ClinicalTrials.gov, WHO ICTRP, ISRCTN, EU-CTR, etc.)?
2. If ClinicalTrials.gov: does the number follow NCT format (NCT followed by 8 digits)?
3. Was it registered BEFORE enrolment/recruitment began? Flag retrospective registration as non-compliant and require disclosure in the manuscript.
4. If justification provided: is it academically acceptable for not registering prospectively?
5. Will this registration status be transparent and reportable in the manuscript (trial registration number in the abstract)?` : `${checkHeading}
1. Is the registration path (${regPath}) correct for this review type and domain?
2. If PROSPERO: does the number follow CRD format (CRD followed by 8-11 digits)?
3. If PROSPERO: was it registered BEFORE the search started? Flag retrospective registration as non-compliant.
4. If alternative registry (OSF/INPLASY): is the registration credible and properly documented?
5. If justification provided: is it academically acceptable for not registering?
6. Will this registration status be transparent and reportable in the manuscript?`}

End with exactly one of:
VERDICT: APPROVED
VERDICT: NEEDS WORK`

    try {
      const res = await fetch(`${API_BASE}/review/step`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ prompt })
      })
      const resData = await res.json()
      const result  = {
        stepNumber: 2,
        stepLabel:  'Protocol Registration',
        verdict:    resData.verdict,
        feedback:   resData.feedback,
        timestamp:  Date.now(),
      }
      setReviewResult(result)
      if (id) saveStepReview(id, 2, result)
    } catch {
      setReviewResult({ verdict: 'ERROR', feedback: 'Could not connect to API.', timestamp: Date.now() })
    }
    setReviewing(false)
  }

  const confirmComplete = () => {
    saveData()
    const id = sessionStorage.getItem('active_research_id')
    if (id) markStepComplete(id, 2)
    router.push('/playbook')
  }

  // ── Not applicable — auto-skipped ─────────────────────────────
  if (regPath === 'none') return (
    <main className="min-h-screen bg-gray-950 text-white px-4 py-10">
      <div className="max-w-2xl mx-auto space-y-6">
        <div>
          <p className="text-blue-400 text-xs font-medium uppercase tracking-widest mb-1">Step 2 of {totalSteps}</p>
          <h1 className="text-2xl font-bold mb-1">Protocol Registration</h1>
        </div>
        <div className="bg-gray-900 border border-gray-700 rounded-2xl p-6 space-y-3">
          <p className="text-yellow-400 font-medium text-sm">— Not applicable for your review type</p>
          <p className="text-gray-300 text-sm leading-relaxed">{skipReason}</p>
          <p className="text-gray-500 text-xs mt-2">
            This has been automatically recorded in your audit trail for full transparency.
          </p>
        </div>
        <button onClick={() => router.push('/playbook')}
          className="w-full bg-blue-600 hover:bg-blue-500 text-white font-medium py-3 rounded-xl text-sm transition">
          ✓ Recorded — Back to Steps →
        </button>
      </div>
    </main>
  )

  // ── Loading ───────────────────────────────────────────────────
  if (!regPath) return (
    <main className="min-h-screen bg-gray-950 text-white flex items-center justify-center">
      <div className="w-6 h-6 border-2 border-blue-400 border-t-transparent rounded-full animate-spin" />
    </main>
  )

  // The registration requirement itself is universal (PROSPERO-required types must
  // register prospectively), but only PRISMA-2020-family checklists actually number
  // it "Item 2" — citing that item number for a PRIOR 2022 (or other non-PRISMA)
  // type would be a fabricated claim, so those get a name-only reference instead.
  const checklistNameDisplay = getTypeMeta(research?.researchTypeKey)?.checklist || 'PRISMA 2020'
  const isPrismaFamilyDisplay = checklistNameDisplay.startsWith('PRISMA 2020')
  const registrationRequirementLabel = isPrismaFamilyDisplay
    ? `${checklistNameDisplay} Item 2`
    : `the ${checklistNameDisplay} reporting standard`

  return (
    <main className="min-h-screen bg-gray-950 text-white px-4 py-10">
      <div className="max-w-2xl mx-auto space-y-6">

        <div>
          <p className="text-blue-400 text-xs font-medium uppercase tracking-widest mb-1">Step 2 of {totalSteps}</p>
          <h1 className="text-2xl font-bold mb-1">{regPath === 'trial_registry' ? 'Trial Registration' : 'Protocol Registration'}</h1>
          {regPath === 'trial_registry' ? (
            <p className="text-gray-400 text-sm">
              Register your trial <span className="text-white font-medium">before</span> enrolment
              begins. This is required by {research?.researchTypeKey === 'RCT_COMPLETED' ? 'CONSORT 2025 (Item 2)' : 'SPIRIT 2025 Item 4'} for transparency and to prevent
              selective outcome reporting.
            </p>
          ) : (
            <p className="text-gray-400 text-sm">
              Register your protocol <span className="text-white font-medium">before</span> running
              your search. This is required by {registrationRequirementLabel} for transparency and reproducibility.
            </p>
          )}
        </div>

        {/* What is registration info box */}
        <div className="bg-gray-900 border border-gray-800 rounded-2xl p-5 space-y-2">
          <h2 className="text-sm font-medium text-white">{regPath === 'trial_registry' ? 'Why register your trial?' : 'Why register your protocol?'}</h2>
          {regPath === 'trial_registry' ? (
            <p className="text-gray-400 text-sm leading-relaxed">
              Prospective trial registration prevents selective outcome reporting and
              publication bias, and lets readers verify the trial was conducted as planned.
              It is a mandatory requirement of {research?.researchTypeKey === 'RCT_COMPLETED' ? 'CONSORT 2025 (Item 2)' : 'SPIRIT 2025 (Item 4)'} and most Q1 journals —
              many require the registration number in the abstract.
            </p>
          ) : (
            <p className="text-gray-400 text-sm leading-relaxed">
              Registering your review protocol before searching prevents duplication,
              reduces publication bias, and increases transparency. It is a mandatory
              requirement of {isPrismaFamilyDisplay ? `${checklistNameDisplay} (Item 2)` : `the ${checklistNameDisplay} reporting standard`} and most Q1 journals.
            </p>
          )}
          {regPath === 'prospero' && (
            <a href="https://www.crd.york.ac.uk/prospero/" target="_blank" rel="noopener noreferrer"
              className="inline-block text-blue-400 hover:text-blue-300 text-xs underline transition mt-1">
              → Register on PROSPERO (crd.york.ac.uk)
            </a>
          )}
          {regPath === 'alternative' && (
            <div className="flex gap-4 mt-1">
              <a href="https://osf.io/registries" target="_blank" rel="noopener noreferrer"
                className="text-blue-400 hover:text-blue-300 text-xs underline transition">
                → OSF Registries (osf.io/registries)
              </a>
              <a href="https://inplasy.com" target="_blank" rel="noopener noreferrer"
                className="text-blue-400 hover:text-blue-300 text-xs underline transition">
                → INPLASY (inplasy.com)
              </a>
            </div>
          )}
          {regPath === 'trial_registry' && (
            <div className="flex flex-wrap gap-4 mt-1">
              <a href="https://clinicaltrials.gov" target="_blank" rel="noopener noreferrer"
                className="text-blue-400 hover:text-blue-300 text-xs underline transition">
                → ClinicalTrials.gov
              </a>
              <a href="https://trialsearch.who.int" target="_blank" rel="noopener noreferrer"
                className="text-blue-400 hover:text-blue-300 text-xs underline transition">
                → WHO ICTRP (trialsearch.who.int)
              </a>
              <a href="https://www.isrctn.com" target="_blank" rel="noopener noreferrer"
                className="text-blue-400 hover:text-blue-300 text-xs underline transition">
                → ISRCTN (isrctn.com)
              </a>
            </div>
          )}
        </div>

        {/* Path explanation banner */}
        {regPath === 'prospero' && (
          <div className="bg-blue-950 border border-blue-800 rounded-xl px-4 py-3">
            <p className="text-blue-300 text-sm font-medium mb-1">PROSPERO registration required</p>
            <p className="text-gray-400 text-xs leading-relaxed">
              Your review type and domain qualify for PROSPERO. Register your protocol at
              crd.york.ac.uk/prospero before running your search, then enter the registration
              number below.
            </p>
          </div>
        )}

        {regPath === 'trial_registry' && (
          <div className="bg-blue-950 border border-blue-800 rounded-xl px-4 py-3">
            <p className="text-blue-300 text-sm font-medium mb-1">Clinical trial registry required — not PROSPERO</p>
            <p className="text-gray-400 text-xs leading-relaxed">
              PROSPERO only accepts evidence syntheses (systematic reviews, meta-analyses).
              An RCT is a primary study — register it on ClinicalTrials.gov, WHO ICTRP, or
              ISRCTN before enrolment begins, then enter the details below.
            </p>
          </div>
        )}

        {regPath === 'alternative' && (
          <div className="bg-yellow-950 border border-yellow-800 rounded-xl px-4 py-3">
            <p className="text-yellow-300 text-sm font-medium mb-1">Alternative registry recommended</p>
            <p className="text-gray-400 text-xs leading-relaxed">
              {skipReason} Register on OSF Registries or INPLASY and enter the details below.
            </p>
          </div>
        )}

        {/* Toggle: registration vs justification */}
        <div className="flex gap-2">
          <button onClick={() => { setUseJustification(false); setError('') }}
            className={`flex-1 py-2.5 rounded-xl text-sm font-medium transition border ${
              !useJustification
                ? 'bg-blue-600 border-blue-600 text-white'
                : 'bg-gray-900 border-gray-700 text-gray-400 hover:text-white'
            }`}>
            I have a registration
          </button>
          <button onClick={() => { setUseJustification(true); setError('') }}
            className={`flex-1 py-2.5 rounded-xl text-sm font-medium transition border ${
              useJustification
                ? 'bg-yellow-700 border-yellow-600 text-white'
                : 'bg-gray-900 border-gray-700 text-gray-400 hover:text-white'
            }`}>
            I need to justify not registering
          </button>
        </div>

        {/* ── PROSPERO form ── */}
        {!useJustification && regPath === 'prospero' && (
          <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4">
            <div>
              <label className="block text-xs text-gray-400 mb-1.5">
                PROSPERO Registration Number <span className="text-red-400">*</span>
              </label>
              <input type="text" value={regNumber}
                onChange={e => { setRegNumber(e.target.value.toUpperCase()); setError('') }}
                placeholder="e.g. CRD42024123456"
                className="w-full bg-gray-800 border border-gray-700 rounded-xl px-4 py-3 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-blue-500 font-mono"
              />
              <p className="text-gray-600 text-xs mt-1">Format: CRD followed by 8–11 digits</p>
              {regNumber && !validateProspero(regNumber) && (
                <p className="text-red-400 text-xs mt-1">Invalid format. Expected: CRD42024XXXXXXX</p>
              )}
            </div>

            <div>
              <label className="block text-xs text-gray-400 mb-1.5">
                Date of Registration <span className="text-gray-600">(recommended)</span>
              </label>
              <input type="date" value={regDate} onChange={e => setRegDate(e.target.value)}
                className="w-full bg-gray-800 border border-gray-700 rounded-xl px-4 py-3 text-sm text-white focus:outline-none focus:border-blue-500"
              />
            </div>

            <div>
              <label className="block text-xs text-gray-400 mb-2">
                Was registration done <span className="text-white">before</span> the search started? <span className="text-red-400">*</span>
              </label>
              <div className="flex gap-3">
                <button onClick={() => setProspective(true)}
                  className={`flex-1 py-2.5 rounded-xl text-sm font-medium transition border ${
                    prospective === true
                      ? 'bg-green-800 border-green-600 text-green-200'
                      : 'bg-gray-800 border-gray-700 text-gray-400 hover:text-white'
                  }`}>
                  ✓ Yes — prospective
                </button>
                <button onClick={() => setProspective(false)}
                  className={`flex-1 py-2.5 rounded-xl text-sm font-medium transition border ${
                    prospective === false
                      ? 'bg-yellow-900 border-yellow-700 text-yellow-200'
                      : 'bg-gray-800 border-gray-700 text-gray-400 hover:text-white'
                  }`}>
                  ⚠ No — retrospective
                </button>
              </div>
              {prospective === false && (
                <div className="mt-3 bg-yellow-950 border border-yellow-800 rounded-xl px-4 py-3 space-y-2">
                  <p className="text-yellow-300 text-xs leading-relaxed">
                    ⚠ Retrospective registration must be disclosed in your Methods section per
                    {' '}{registrationRequirementLabel}. Claude will flag this during the review.
                  </p>
                  <p className="text-gray-400 text-xs leading-relaxed">
                    Haven't registered yet? You can still register now — disclose the
                    retrospective timing in your manuscript.
                  </p>
                  <a href="https://www.crd.york.ac.uk/prospero/" target="_blank" rel="noopener noreferrer"
                    className="inline-block text-blue-400 hover:text-blue-300 text-xs underline transition">
                    → Register on PROSPERO now (crd.york.ac.uk/prospero)
                  </a>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ── Alternative registry form ── */}
        {!useJustification && regPath === 'alternative' && (
          <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4">
            <div>
              <label className="block text-xs text-gray-400 mb-1.5">Registry <span className="text-red-400">*</span></label>
              <div className="flex gap-2">
                {['OSF Registries', 'INPLASY', 'Other'].map(name => (
                  <button key={name} onClick={() => setRegistryName(name)}
                    className={`flex-1 py-2 rounded-xl text-sm font-medium transition border ${
                      registryName === name
                        ? 'bg-blue-700 border-blue-500 text-white'
                        : 'bg-gray-800 border-gray-700 text-gray-400 hover:text-white'
                    }`}>
                    {name}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs text-gray-400 mb-1.5">Registration Number / ID</label>
              <input type="text" value={altRegNumber}
                onChange={e => setAltRegNumber(e.target.value)}
                placeholder="e.g. osf.io/xxxxx or INPLASY2024XXXXX"
                className="w-full bg-gray-800 border border-gray-700 rounded-xl px-4 py-3 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-blue-500 font-mono"
              />
            </div>

            <div>
              <label className="block text-xs text-gray-400 mb-1.5">Registration Link (URL)</label>
              <input type="url" value={altRegLink}
                onChange={e => setAltRegLink(e.target.value)}
                placeholder="https://osf.io/registries/..."
                className="w-full bg-gray-800 border border-gray-700 rounded-xl px-4 py-3 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-blue-500"
              />
            </div>
          </div>
        )}

        {/* ── Trial registry form (RCT) ── */}
        {!useJustification && regPath === 'trial_registry' && (
          <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4">
            <div>
              <label className="block text-xs text-gray-400 mb-1.5">Registry <span className="text-red-400">*</span></label>
              <div className="flex flex-wrap gap-2">
                {['ClinicalTrials.gov', 'WHO ICTRP', 'ISRCTN', 'Other'].map(name => (
                  <button key={name} onClick={() => setRegistryName(name)}
                    className={`flex-1 py-2 rounded-xl text-sm font-medium transition border ${
                      registryName === name
                        ? 'bg-blue-700 border-blue-500 text-white'
                        : 'bg-gray-800 border-gray-700 text-gray-400 hover:text-white'
                    }`}>
                    {name}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs text-gray-400 mb-1.5">
                Registration Number / ID <span className="text-red-400">*</span>
              </label>
              <input type="text" value={altRegNumber}
                onChange={e => setAltRegNumber(e.target.value.toUpperCase())}
                placeholder={registryName === 'ClinicalTrials.gov' ? 'e.g. NCT12345678' : 'e.g. ISRCTN12345678'}
                className="w-full bg-gray-800 border border-gray-700 rounded-xl px-4 py-3 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-blue-500 font-mono"
              />
              {registryName === 'ClinicalTrials.gov' && (
                <>
                  <p className="text-gray-600 text-xs mt-1">Format: NCT followed by 8 digits</p>
                  {altRegNumber && !validateNCT(altRegNumber) && (
                    <p className="text-red-400 text-xs mt-1">Invalid format. Expected: NCT12345678</p>
                  )}
                </>
              )}
            </div>

            <div>
              <label className="block text-xs text-gray-400 mb-1.5">Registration Link (URL)</label>
              <input type="url" value={altRegLink}
                onChange={e => setAltRegLink(e.target.value)}
                placeholder="https://clinicaltrials.gov/study/..."
                className="w-full bg-gray-800 border border-gray-700 rounded-xl px-4 py-3 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-blue-500"
              />
            </div>

            <div>
              <label className="block text-xs text-gray-400 mb-2">
                Was registration done <span className="text-white">before</span> enrolment began? <span className="text-red-400">*</span>
              </label>
              <div className="flex gap-3">
                <button onClick={() => setProspective(true)}
                  className={`flex-1 py-2.5 rounded-xl text-sm font-medium transition border ${
                    prospective === true
                      ? 'bg-green-800 border-green-600 text-green-200'
                      : 'bg-gray-800 border-gray-700 text-gray-400 hover:text-white'
                  }`}>
                  ✓ Yes — prospective
                </button>
                <button onClick={() => setProspective(false)}
                  className={`flex-1 py-2.5 rounded-xl text-sm font-medium transition border ${
                    prospective === false
                      ? 'bg-yellow-900 border-yellow-700 text-yellow-200'
                      : 'bg-gray-800 border-gray-700 text-gray-400 hover:text-white'
                  }`}>
                  ⚠ No — retrospective
                </button>
              </div>
              {prospective === false && (
                <div className="mt-3 bg-yellow-950 border border-yellow-800 rounded-xl px-4 py-3 space-y-2">
                  <p className="text-yellow-300 text-xs leading-relaxed">
                    ⚠ Retrospective registration must be disclosed in your Methods section per{' '}
                    {research?.researchTypeKey === 'RCT_COMPLETED' ? 'CONSORT 2025 (Item 2)' : 'SPIRIT 2025 Item 4'}. Claude will flag this during the review.
                  </p>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ── Justification form ── */}
        {useJustification && (
          <div className="bg-gray-900 border border-yellow-800 rounded-2xl p-6 space-y-4">
            <div className="bg-yellow-950 border border-yellow-800 rounded-xl px-4 py-3">
              <p className="text-yellow-300 text-xs leading-relaxed">
                ⚠ Not registering deviates from {registrationRequirementLabel}. This will be flagged
                during Claude's review and must be disclosed in your manuscript.
                Acceptable reasons: thesis timeline constraints, pilot review, or
                protocol already registered elsewhere.
              </p>
            </div>
            <div>
              <label className="block text-xs text-gray-400 mb-1.5">
                Written Justification <span className="text-red-400">*</span>
              </label>
              <textarea value={justification} onChange={e => setJustification(e.target.value)}
                rows={5}
                placeholder="Explain why protocol registration was not completed. This will appear in your audit trail and must be disclosed in your manuscript..."
                className="w-full bg-gray-800 border border-gray-700 rounded-xl px-4 py-3 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-yellow-500 resize-none"
              />
              <p className={`text-xs mt-1 ${justification.length >= 50 ? 'text-green-400' : 'text-gray-600'}`}>
                {justification.length} / 50 characters minimum
              </p>
            </div>
          </div>
        )}

        {error && (
          <div className="bg-red-950 border border-red-800 rounded-xl px-4 py-3">
            <p className="text-red-400 text-sm">{error}</p>
          </div>
        )}

        {/* Checklist */}
        {isFormValid() && (
          <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4">
            <div>
              <h2 className="text-sm font-medium text-white mb-1">Step 2 — Researcher Checklist</h2>
              <p className="text-gray-500 text-xs">Confirm each item before requesting Claude's review.</p>
            </div>
            <div className="space-y-3">
              {[
                {
                  key: 'understoodPath',
                  label: regPath === 'prospero'
                    ? 'I understand PROSPERO registration is required for my review type and domain'
                    : regPath === 'trial_registry'
                      ? `I understand a clinical trial registry (${registryName}) is required for my RCT, not PROSPERO`
                      : `I understand an alternative registry (${registryName}) is appropriate for my review type`
                },
                {
                  key: 'registeredBefore',
                  label: useJustification
                    ? 'I confirm my justification for not registering is accurate and will be disclosed in my manuscript'
                    : regPath === 'trial_registry'
                      ? 'I confirm the registration was completed before enrolment began'
                      : 'I confirm the registration was completed before starting the literature search'
                },
                {
                  key: 'auditRecorded',
                  label: 'I understand this registration status will be recorded in my audit trail and reported in my manuscript'
                },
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
              <p className="text-sm font-medium text-white">Claude Review — Step 2</p>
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

        {/* Two independent actions (Option C): optional peer review + user's own completion */}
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
            ⚠ Complete the registration details (or justification) and confirm the checklist to continue.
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
