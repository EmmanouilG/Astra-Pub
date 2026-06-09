'use client'
import { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import {
  getResearch,
  saveStepData,
  markStepComplete,
  requiresProspero,
} from '../lib/researchStore'

export default function Prospero() {
  const [research, setResearch]             = useState(null)
  const [isApplicable, setIsApplicable]     = useState(true)
  const [skipReason, setSkipReason]         = useState('')

  // Form state
  const [regNumber, setRegNumber]           = useState('')
  const [regDate, setRegDate]               = useState('')
  const [prospectiveReg, setProspectiveReg] = useState(null)  // true/false
  const [justification, setJustification]   = useState('')
  const [useJustification, setUseJustification] = useState(false)

  // UI state
  const [saving, setSaving]                 = useState(false)
  const [error, setError]                   = useState('')
  const [saved, setSaved]                   = useState(false)

  const router = useRouter()

  useEffect(() => {
    const id = sessionStorage.getItem('active_research_id')
    if (!id) { router.push('/'); return }

    const r = getResearch(id)
    if (!r) { router.push('/'); return }
    setResearch(r)

    // Check if PROSPERO applies to this research type
    const applicable = requiresProspero(r.researchTypeKey)
    setIsApplicable(applicable)

    if (!applicable) {
      const reasons = {
        SCOPING_REVIEW: 'Scoping reviews are not currently accepted for registration in PROSPERO.',
        RCT:            'RCT Protocols are registered in clinical trial registries (e.g. ClinicalTrials.gov), not PROSPERO.',
        COHORT_STUDY:   'Observational cohort studies do not require PROSPERO registration.',
        GRANT:          'Grant applications do not require PROSPERO registration.',
        BSC:            'Undergraduate projects do not require PROSPERO registration.',
        MSC:            'Master thesis projects do not require PROSPERO registration unless conducting a health-related systematic review.',
        PHD:            'PhD projects require PROSPERO only if conducting a health-related systematic review.',
      }
      setSkipReason(reasons[r.researchTypeKey] || 'PROSPERO registration is not required for this research type.')
    }

    // Restore saved data if exists
    if (r.data.prospero) {
      const d = r.data.prospero
      setRegNumber(d.registrationNumber || '')
      setRegDate(d.registrationDate || '')
      setProspectiveReg(d.prospective ?? null)
      setJustification(d.justification || '')
      setUseJustification(!!d.justification && !d.registrationNumber)
    }
  }, [])

  // ── Validate PROSPERO number format ──────────────────────────
  const validateRegNumber = (num) => {
    // Format: CRD followed by 11 digits e.g. CRD42024123456
    return /^CRD\d{8,11}$/.test(num.trim())
  }

  // ── Save and mark complete ────────────────────────────────────
  const handleSave = () => {
    setError('')

    // If not applicable — auto complete
    if (!isApplicable) {
      const data = {
        skipped:    true,
        skipReason,
        registrationNumber: null,
        justification:      null,
      }
      saveStepData(research.id, 'prospero', data)
      markStepComplete(research.id, 2)
      setSaved(true)
      setTimeout(() => router.push('/dashboard'), 1500)
      return
    }

    // Validate
    if (!useJustification) {
      if (!regNumber.trim()) {
        setError('Please enter your PROSPERO registration number.')
        return
      }
      if (!validateRegNumber(regNumber)) {
        setError('PROSPERO registration numbers follow the format CRD42024XXXXXXX. Please check your number.')
        return
      }
      if (prospectiveReg === null) {
        setError('Please confirm whether registration was done before or after the search started.')
        return
      }
    } else {
      if (!justification.trim() || justification.trim().length < 50) {
        setError('Please provide a written justification of at least 50 characters explaining why PROSPERO registration was not done.')
        return
      }
    }

    setSaving(true)

    const data = {
      skipped:            false,
      registrationNumber: useJustification ? null : regNumber.trim(),
      registrationDate:   useJustification ? null : regDate,
      prospective:        useJustification ? null : prospectiveReg,
      justification:      useJustification ? justification.trim() : null,
    }

    saveStepData(research.id, 'prospero', data)
    markStepComplete(research.id, 2)
    setSaving(false)
    setSaved(true)
    setTimeout(() => router.push('/dashboard'), 1500)
  }

  if (!research) return (
    <main className="min-h-screen bg-gray-950 text-white flex items-center justify-center">
      <p className="text-gray-400 text-sm">Loading...</p>
    </main>
  )

  return (
    <main className="min-h-screen bg-gray-950 text-white px-4 py-10">
      <div className="max-w-2xl mx-auto space-y-6">

        {/* Header */}
        <div>
          <p className="text-blue-400 text-xs font-medium uppercase tracking-widest mb-1">Step 2</p>
          <h1 className="text-2xl font-bold">PROSPERO Registration</h1>
          <p className="text-gray-400 text-sm mt-1">{research.title}</p>
        </div>

        {/* What is PROSPERO info box */}
        <div className="bg-gray-900 border border-gray-800 rounded-2xl p-5 space-y-3">
          <h2 className="text-sm font-medium text-white">What is PROSPERO?</h2>
          <p className="text-gray-400 text-sm leading-relaxed">
            PROSPERO is the international prospective register of systematic reviews, hosted by the University of York. Registering your protocol <span className="text-white font-medium">before starting your search</span> is a PRISMA 2020 requirement (Item 2). It prevents duplication and increases transparency.
          </p>
          <a
            href="https://www.crd.york.ac.uk/prospero/"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-block text-blue-400 hover:text-blue-300 text-xs underline transition"
          >
            → Register on PROSPERO (crd.york.ac.uk)
          </a>
        </div>

        {/* Not applicable */}
        {!isApplicable ? (
          <div className="space-y-4">
            <div className="bg-gray-800 border border-gray-700 rounded-2xl p-5 space-y-3">
              <p className="text-yellow-400 font-medium text-sm">— Not Applicable for this Research Type</p>
              <p className="text-gray-300 text-sm leading-relaxed">{skipReason}</p>
              <p className="text-gray-500 text-xs">
                This step will be marked as skipped in your audit trail with this explanation for full transparency.
              </p>
            </div>

            {saved ? (
              <div className="bg-green-950 border border-green-700 rounded-2xl p-4 text-center">
                <p className="text-green-400 font-medium text-sm">✓ Step recorded — returning to dashboard...</p>
              </div>
            ) : (
              <button
                onClick={handleSave}
                className="w-full bg-blue-600 hover:bg-blue-500 text-white font-medium py-3 rounded-xl text-sm transition"
              >
                Acknowledge & Continue →
              </button>
            )}
          </div>

        ) : (
          /* Applicable — show form */
          <div className="space-y-5">

            {/* Toggle: registration number vs justification */}
            <div className="flex gap-2">
              <button
                onClick={() => { setUseJustification(false); setError('') }}
                className={`flex-1 py-2.5 rounded-xl text-sm font-medium transition border ${
                  !useJustification
                    ? 'bg-blue-600 border-blue-600 text-white'
                    : 'bg-gray-900 border-gray-700 text-gray-400 hover:text-white'
                }`}
              >
                I have a PROSPERO number
              </button>
              <button
                onClick={() => { setUseJustification(true); setError('') }}
                className={`flex-1 py-2.5 rounded-xl text-sm font-medium transition border ${
                  useJustification
                    ? 'bg-yellow-700 border-yellow-600 text-white'
                    : 'bg-gray-900 border-gray-700 text-gray-400 hover:text-white'
                }`}
              >
                I need to justify not registering
              </button>
            </div>

            {/* Registration number form */}
            {!useJustification && (
              <div className="bg-gray-900 border border-gray-800 rounded-2xl p-5 space-y-4">

                <div>
                  <label className="block text-sm font-medium text-gray-300 mb-1.5">
                    PROSPERO Registration Number <span className="text-red-400">*</span>
                  </label>
                  <input
                    type="text"
                    value={regNumber}
                    onChange={e => { setRegNumber(e.target.value.toUpperCase()); setError('') }}
                    placeholder="e.g. CRD42024123456"
                    className="w-full bg-gray-800 border border-gray-700 rounded-xl px-4 py-3 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-blue-500 font-mono"
                  />
                  <p className="text-gray-600 text-xs mt-1">Format: CRD followed by 8–11 digits</p>
                </div>

                <div>
                  <label className="block text-sm font-medium text-gray-300 mb-1.5">
                    Date of Registration <span className="text-gray-500 font-normal">(optional but recommended)</span>
                  </label>
                  <input
                    type="date"
                    value={regDate}
                    onChange={e => setRegDate(e.target.value)}
                    className="w-full bg-gray-800 border border-gray-700 rounded-xl px-4 py-3 text-sm text-white focus:outline-none focus:border-blue-500"
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-gray-300 mb-2">
                    Was registration done <span className="text-white">before</span> the search started? <span className="text-red-400">*</span>
                  </label>
                  <p className="text-gray-500 text-xs mb-3">
                    PRISMA 2020 requires prospective registration. Retrospective registration must be disclosed.
                  </p>
                  <div className="flex gap-3">
                    <button
                      onClick={() => setProspectiveReg(true)}
                      className={`flex-1 py-2.5 rounded-xl text-sm font-medium transition border ${
                        prospectiveReg === true
                          ? 'bg-green-800 border-green-600 text-green-200'
                          : 'bg-gray-800 border-gray-700 text-gray-400 hover:text-white'
                      }`}
                    >
                      ✓ Yes — prospective
                    </button>
                    <button
                      onClick={() => setProspectiveReg(false)}
                      className={`flex-1 py-2.5 rounded-xl text-sm font-medium transition border ${
                        prospectiveReg === false
                          ? 'bg-yellow-900 border-yellow-700 text-yellow-200'
                          : 'bg-gray-800 border-gray-700 text-gray-400 hover:text-white'
                      }`}
                    >
                      ⚠ No — retrospective
                    </button>
                  </div>
                  {prospectiveReg === false && (
                    <div className="mt-3 bg-yellow-950 border border-yellow-800 rounded-xl px-4 py-3">
                      <p className="text-yellow-300 text-xs leading-relaxed">
                        ⚠ Retrospective registration must be disclosed in your manuscript under the Methods section per PRISMA 2020 Item 2. Claude will flag this during the step review.
                      </p>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Justification form */}
            {useJustification && (
              <div className="bg-gray-900 border border-yellow-800 rounded-2xl p-5 space-y-4">
                <div className="bg-yellow-950 border border-yellow-800 rounded-xl px-4 py-3">
                  <p className="text-yellow-300 text-xs leading-relaxed">
                    ⚠ Not registering on PROSPERO is a deviation from PRISMA 2020 (Item 2). This will be flagged during the Claude review and must be disclosed in your manuscript. Acceptable justifications include: thesis timeline constraints, pilot review, or protocol registered elsewhere.
                  </p>
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-300 mb-1.5">
                    Written Justification <span className="text-red-400">*</span>
                  </label>
                  <textarea
                    value={justification}
                    onChange={e => { setJustification(e.target.value); setError('') }}
                    rows={5}
                    placeholder="Explain why PROSPERO registration was not completed. This text will appear in your audit trail and should be disclosed in your manuscript..."
                    className="w-full bg-gray-800 border border-gray-700 rounded-xl px-4 py-3 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-yellow-500 resize-none"
                  />
                  <p className="text-gray-600 text-xs mt-1">
                    {justification.length} characters (minimum 50)
                  </p>
                </div>
              </div>
            )}

            {/* Error */}
            {error && (
              <div className="bg-red-950 border border-red-800 rounded-xl px-4 py-3">
                <p className="text-red-400 text-sm">{error}</p>
              </div>
            )}

            {/* Save */}
            {saved ? (
              <div className="bg-green-950 border border-green-700 rounded-2xl p-4 text-center">
                <p className="text-green-400 font-medium text-sm">✓ Saved — returning to dashboard...</p>
              </div>
            ) : (
              <button
                onClick={handleSave}
                disabled={saving}
                className="w-full bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white font-medium py-3 rounded-xl text-sm transition"
              >
                {saving ? 'Saving...' : 'Save & Mark Complete →'}
              </button>
            )}
          </div>
        )}

        {/* Back */}
        <button
          onClick={() => router.push('/dashboard')}
          className="w-full bg-gray-900 border border-gray-800 hover:border-gray-600 text-gray-400 hover:text-white text-sm font-medium py-3 rounded-2xl transition"
        >
          ← Back to Dashboard
        </button>

      </div>
    </main>
  )
}