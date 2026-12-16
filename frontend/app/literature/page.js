'use client'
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
import { getStepsForType, getTypeMeta } from '../lib/stepRegistry'
import { STEP_LABELS } from '../lib/stepDependencies'
import { API_BASE } from '../lib/apiBase'

function CountField({ label, value, onChange, hint }) {
  return (
    <div className="space-y-1">
      <label className="block text-xs font-medium text-gray-400">{label}</label>
      <input
        type="text"
        inputMode="numeric"
        value={value ? String(value) : ''}
        onChange={e => { const d = e.target.value.replace(/[^0-9]/g, ''); onChange(d === '' ? 0 : parseInt(d, 10)) }}
        placeholder="0"
        className="w-full bg-gray-800 border border-gray-700 rounded-xl px-3 py-2.5 text-sm text-white focus:outline-none focus:border-blue-500"
      />
      {hint && <p className="text-gray-600 text-xs">{hint}</p>}
    </div>
  )
}

function DatabaseRow({ label, count, onChange }) {
  return (
    <div className="flex items-center gap-3 py-2 border-b border-gray-800 last:border-0">
      <span className="text-gray-300 text-sm flex-1">{label}</span>
      <input
        type="text"
        inputMode="numeric"
        value={count ? String(count) : ''}
        onChange={e => { const d = e.target.value.replace(/[^0-9]/g, ''); onChange(d === '' ? 0 : parseInt(d, 10)) }}
        placeholder="0"
        className="w-24 bg-gray-800 border border-gray-700 rounded-lg px-3 py-1.5 text-sm text-white focus:outline-none focus:border-blue-500 text-right"
      />
    </div>
  )
}

const DEDUP_METHODS = [
  { id: 'app',       label: 'App (auto-dedup)',              desc: 'App removed duplicates from the records it holds' },
  { id: 'manual',    label: 'Manual (Excel / Zotero)',       desc: 'Manually identified and removed duplicates' },
  { id: 'rayyan',    label: 'Rayyan',                        desc: 'AI-assisted systematic review tool' },
  { id: 'covidence', label: 'Covidence',                     desc: 'Systematic review management platform' },
  { id: 'endnote',   label: 'EndNote',                       desc: 'Reference management with dedup feature' },
  { id: 'zotero',    label: 'Zotero',                        desc: 'Open-source reference manager' },
  { id: 'other',     label: 'Other',                         desc: 'Specify in notes below' },
]

// PRISMA-family flow diagrams record REGISTERS separately from bibliographic
// DATABASES. The relevant registers depend on the review type: an umbrella
// review includes existing REVIEWS, so it searches review registries
// (PROSPERO / INPLASY), not the trial registries used for primary-study reviews.
const TRIAL_REGISTERS = [
  { id: 'clinicaltrials', label: 'ClinicalTrials.gov' },
  { id: 'ictrp',          label: 'WHO ICTRP' },
  { id: 'isrctn',         label: 'ISRCTN' },
  { id: 'euctr',          label: 'EU Clinical Trials Register' },
]
const REVIEW_REGISTERS = [
  { id: 'prospero', label: 'PROSPERO' },
  { id: 'inplasy',  label: 'INPLASY' },
]
const registerSourcesFor = (typeKey) =>
  typeKey === 'UMBRELLA_REVIEW' ? REVIEW_REGISTERS : TRIAL_REGISTERS

export default function LiteraturePage() {
  const [research, setResearch]         = useState(null)
  const [dbCounts, setDbCounts]         = useState({})   // per-database record counts
  const [registerCounts, setRegisterCounts] = useState({})  // per-register record counts (PRISMA 2020)
  const [totalIdentified, setTotalIdentified] = useState(0)
  const [duplicatesRemoved, setDuplicatesRemoved] = useState(0)
  const [automationRemoved, setAutomationRemoved] = useState(0)   // PRISMA 2020: records marked ineligible by automation tools
  const [otherRemoved, setOtherRemoved] = useState(0)             // PRISMA 2020: records removed for other reasons
  const [otherRemovedReason, setOtherRemovedReason] = useState('')
  const [dedupMethod, setDedupMethod]   = useState('')
  const [dedupNotes, setDedupNotes]     = useState('')
  const [searchDates, setSearchDates]   = useState({ from: '', to: '' })
  const [additionalSources, setAdditionalSources] = useState('')
  // PRISMA 2020 "other methods" identification arm (citation searching, websites,
  // grey literature) — a SECOND stream parallel to databases/registers, with its
  // own identified + included counts. Was free-text only, so the flow could not be
  // numerically reconciled; now captured as counts.
  const [otherMethodsIdentified, setOtherMethodsIdentified] = useState(0)
  const [otherMethodsIncluded, setOtherMethodsIncluded]     = useState(0)
  // Per-database / per-round search dates (the from/to above is the overall window;
  // this records exact dates per database or per search round for reproducibility).
  const [perSourceDates, setPerSourceDates] = useState('')
  const [notes, setNotes]               = useState('')

  const [checks, setChecks] = useState({
    searchExecuted:  false,
    countsRecorded:  false,
    dedupDone:       false,
    datesRecorded:   false,
  })

  const [reviewing, setReviewing]       = useState(false)
  const [reviewResult, setReviewResult] = useState(null)
  const [totalSteps, setTotalSteps]     = useState(13)
  const [staleWarning, setStaleWarning] = useState(null)

  const router  = useRouter()
  const hasRun  = useRef(false)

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
    if (r.staleSteps?.literature) setStaleWarning(r.staleSteps.literature)

    // The search step (Step 3) is the single source of truth for WHICH
    // databases are searched. Reconcile the per-database counts against the
    // current search selection on every load: keep the count for a database
    // still selected, add a newly-selected database at 0, and drop one that
    // was deselected — so "all N databases" can never go stale (e.g. still
    // claiming 3 after one was removed, when only 2 remain).
    const search = r.data?.search
    const selectedDbs = search?.databases || []
    const reconcileDbCounts = (saved = {}) =>
      selectedDbs.length
        ? Object.fromEntries(selectedDbs.map(dbId => [dbId, saved[dbId] || 0]))
        : (saved || {})

    // Restore saved data
    if (r.data?.literature) {
      const d = r.data.literature
      setDbCounts(reconcileDbCounts(d.dbCounts))
      setRegisterCounts(d.registerCounts || {})
      setTotalIdentified(d.totalIdentified || 0)
      setDuplicatesRemoved(d.duplicatesRemoved || 0)
      setAutomationRemoved(d.automationRemoved || 0)
      setOtherRemoved(d.otherRemoved || 0)
      setOtherRemovedReason(d.otherRemovedReason || '')
      setDedupMethod(d.dedupMethod || '')
      setDedupNotes(d.dedupNotes || '')
      setSearchDates(d.searchDates || { from: '', to: '' })
      setAdditionalSources(d.additionalSources || '')
      setOtherMethodsIdentified(d.otherMethodsIdentified || 0)
      setOtherMethodsIncluded(d.otherMethodsIncluded || 0)
      setPerSourceDates(d.perSourceDates || '')
      setNotes(d.notes || '')
      if (d.checks) setChecks(d.checks)
      if (r.reviews?.[4]) setReviewResult(r.reviews[4])
      return
    }

    // First visit — seed the database list from the search step.
    if (selectedDbs.length) setDbCounts(reconcileDbCounts())
  }, [])

  // Auto-calculate total from per-db + per-register counts (PRISMA 2020:
  // databases and registers are identified separately but combine into the
  // total records identified that is then deduplicated and screened).
  const databasesTotal = Object.values(dbCounts).reduce((a, b) => a + (b || 0), 0)
  const registersTotal = Object.values(registerCounts).reduce((a, b) => a + (b || 0), 0)
  useEffect(() => {
    setTotalIdentified(databasesTotal + registersTotal)
  }, [databasesTotal, registersTotal])

  const updateDbCount = (dbId, value) => {
    setDbCounts(prev => ({ ...prev, [dbId]: value }))
    setReviewResult(null)
  }
  const updateRegisterCount = (regId, value) => {
    setRegisterCounts(prev => ({ ...prev, [regId]: value }))
    setReviewResult(null)
  }

  // ── Computed values ───────────────────────────────────────────
  // PRISMA 2020 "records removed before screening" = duplicate records +
  // records marked ineligible by automation tools + records removed for other
  // reasons. What remains is "records screened".
  const removedBeforeScreening = duplicatesRemoved + automationRemoved + otherRemoved
  const afterDedup     = totalIdentified - removedBeforeScreening
  // PRISMA 2020 two-arm totals: databases/registers arm + the other-methods arm.
  const totalAllSources = totalIdentified + (otherMethodsIdentified || 0)
  const otherMethodsConsistent = (otherMethodsIncluded || 0) <= (otherMethodsIdentified || 0)
  const isConsistent   = afterDedup >= 0 && otherMethodsConsistent
  // PRISMA 2020 requires the reason to be stated when records are removed for
  // "other reasons" — block completion until it is documented.
  const otherReasonNeeded = otherRemoved > 0 && !otherRemovedReason.trim()
  const hasMinData     = totalIdentified > 0 && duplicatesRemoved >= 0 && dedupMethod

  const getDatabaseLabel = (dbId) => {
    const labels = {
      pubmed: 'PubMed', scopus: 'Scopus', web_of_science: 'Web of Science',
      ieee: 'IEEE Xplore', acm: 'ACM Digital Library', embase: 'Embase',
      cochrane: 'Cochrane Library', psycinfo: 'PsycINFO', eric: 'ERIC',
      cinahl: 'CINAHL', business_source: 'Business Source',
    }
    return labels[dbId] || dbId
  }

  // ── Save ──────────────────────────────────────────────────────
  const saveData = () => {
    const id = sessionStorage.getItem('active_research_id')
    if (!id) return
    const data = {
      dbCounts,
      registerCounts,
      databasesTotal,
      registersTotal,
      totalIdentified,
      duplicatesRemoved,
      automationRemoved,
      otherRemoved,
      otherRemovedReason,
      removedBeforeScreening,
      afterDedup,
      dedupMethod,
      dedupNotes,
      searchDates,
      additionalSources,
      otherMethodsIdentified,
      otherMethodsIncluded,
      perSourceDates,
      totalAllSources,
      notes,
      checks,
    }
    saveStepData(id, 'literature', data)
    markDependentsStale(id, 'literature')
    sessionStorage.setItem('literature', JSON.stringify(data))
  }

  const dismissStaleWarning = () => {
    const id = sessionStorage.getItem('active_research_id')
    if (id) clearStale(id, 'literature')
    setStaleWarning(null)
  }

  const toggleCheck = (key) => {
    setChecks(prev => ({ ...prev, [key]: !prev[key] }))
    setReviewResult(null)
  }

  const allChecked = Object.values(checks).every(Boolean)
  const canReview  = allChecked && hasMinData && isConsistent && !otherReasonNeeded

  // ── Optional Claude peer review ───────────────────────────────
  const requestReview = async () => {
    setReviewing(true)
    saveData()
    const id = sessionStorage.getItem('active_research_id')
    const r  = id ? getResearch(id) : null

    const dbSummary = Object.entries(dbCounts)
      .map(([db, count]) => `  ${getDatabaseLabel(db)}: ${count} records`)
      .join('\n')
    const regSummary = registerSourcesFor(r?.researchTypeKey)
      .filter(reg => (registerCounts[reg.id] || 0) > 0)
      .map(reg => `  ${reg.label}: ${registerCounts[reg.id]} records`)
      .join('\n')

    const checklistName = getTypeMeta(r?.researchTypeKey)?.checklist || 'PRISMA 2020'
    // Persona matches the review type so an umbrella isn't reviewed as a plain SR.
    const reviewPersona =
      r?.researchTypeKey === 'UMBRELLA_REVIEW' ? 'umbrella review (overview of reviews)'
      : r?.researchTypeKey === 'SCOPING_REVIEW' ? 'scoping review'
      : r?.researchTypeKey === 'META_ANALYSIS'  ? 'meta-analysis'
      : 'systematic review'
    const prompt = `You are a strict ${reviewPersona} methodology expert following ${checklistName}.
Reviewing Step 4 (Literature Search & Deduplication).

Research Title : ${r?.title || 'Unknown'}
Review Type    : ${getTypeMeta(r?.researchTypeKey)?.label || 'Unknown'}

Records identified from DATABASES (subtotal ${databasesTotal}):
${dbSummary}

Records identified from REGISTERS (subtotal ${registersTotal}) — ${checklistName} reports registers (${r?.researchTypeKey === 'UMBRELLA_REVIEW' ? 'review registries, e.g. PROSPERO/INPLASY' : 'e.g. ClinicalTrials.gov, WHO ICTRP'}) separately from databases:
${regSummary || '  (none searched)'}

Total records identified (databases + registers): ${totalIdentified}
Records removed before screening (${checklistName}):
  Duplicate records removed: ${duplicatesRemoved}
  Records marked ineligible by automation tools: ${automationRemoved}
  Records removed for other reasons: ${otherRemoved}${otherRemoved > 0 && otherRemovedReason ? ` — reason: ${otherRemovedReason}` : ''}
Records screened (after removals): ${afterDedup}
Deduplication method     : ${DEDUP_METHODS.find(m => m.id === dedupMethod)?.label || dedupMethod}
${dedupNotes ? `Deduplication notes: ${dedupNotes}` : ''}

Search dates (overall window): ${searchDates.from || 'not recorded'} to ${searchDates.to || 'not recorded'}
Per-database / per-round search dates: ${perSourceDates || 'single overall window applies to all databases'}

Records identified via OTHER METHODS (${checklistName}'s SECOND identification arm — citation searching, websites, grey literature; screened in parallel and merged at inclusion, NOT deduplicated with or added into the database/register counts above):
  Records identified via other methods: ${otherMethodsIdentified}
  Studies included from other methods: ${otherMethodsIncluded}
  Description: ${additionalSources || 'None'}
Total records identified (ALL sources = databases + registers + other methods): ${totalAllSources}

Check per ${checklistName}:
1. Are records identified per database AND per register recorded separately? (${checklistName} reports Databases and Registers as distinct identification sources in the flow diagram.)
2. Is the total count mathematically consistent (sum of per-database + per-register counts)?
3. Is the deduplication method clearly described and appropriate?
4. Are the search execution dates recorded? (required for reproducibility — the overall window is given; per-database / per-round dates are in the field above when they differ.)
5. Are the numbers plausible for a ${getTypeMeta(r?.researchTypeKey)?.label}?
6. OTHER-METHODS ARM: the second identification arm is now reported with its OWN counts above (identified: ${otherMethodsIdentified}, included: ${otherMethodsIncluded}). Per ${checklistName}, this arm is screened in parallel and merges at inclusion — it is correctly NOT folded into the database/register dedup or the "records screened (${afterDedup})" figure, and its full screened/excluded detail belongs in the flow diagram. Confirm it is reported and reconciled; do NOT ask for these records to be added into the ${afterDedup} count.
7. If records were removed for "other reasons", is the reason stated? (${checklistName} requires it, e.g. for records from a source whose full records could not be retrieved.)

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
        stepNumber: 4,
        stepLabel:  'Literature Search & Deduplication',
        verdict:    data.verdict,
        feedback:   data.feedback,
        timestamp:  Date.now(),
      }
      setReviewResult(result)
      if (id) saveStepReview(id, 4, result)
    } catch {
      setReviewResult({ verdict: 'ERROR', feedback: 'Could not connect to API.', timestamp: Date.now() })
    }
    setReviewing(false)
  }

  const confirmComplete = () => {
    saveData()
    const id = sessionStorage.getItem('active_research_id')
    if (id) markStepComplete(id, 4)
    router.push('/playbook')
  }

  return (
    <main className="min-h-screen bg-gray-950 text-white px-4 py-10">
      <div className="max-w-2xl mx-auto space-y-6">

        <div>
          <p className="text-blue-400 text-xs font-medium uppercase tracking-widest mb-1">Step 4 of {totalSteps}</p>
          <h1 className="text-2xl font-bold mb-1">Search &amp; Deduplicate Results</h1>
          <p className="text-gray-400 text-sm">
            Record the results from each database and remove duplicate records. The app owns this data
            as part of your single source of truth; external tools (Zotero, Rayyan) are optional.
            {getTypeMeta(research?.researchTypeKey)?.checklist || 'PRISMA 2020'} requires counts per database to be reported separately.
          </p>
        </div>

        {staleWarning && (
          <div className="bg-yellow-950/40 border border-yellow-700 rounded-2xl px-5 py-4 flex items-start justify-between gap-4">
            <p className="text-yellow-300 text-xs leading-relaxed">
              ⚠ {STEP_LABELS[staleWarning.source] || staleWarning.source} was edited after this step was completed — review this step to confirm it's still consistent.
            </p>
            <button onClick={dismissStaleWarning} className="text-yellow-500 hover:text-yellow-300 text-xs font-medium shrink-0">Dismiss</button>
          </div>
        )}

        {/* Search execution dates */}
        <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4">
          <h2 className="text-sm font-medium text-white">Search Execution Dates</h2>
          <p className="text-gray-500 text-xs">Record when you ran the searches — required for reproducibility.</p>
          <div className="flex flex-col sm:flex-row gap-3">
            <div className="flex-1">
              <label className="block text-xs text-gray-400 mb-1">From</label>
              <input type="date" value={searchDates.from}
                onChange={e => setSearchDates(prev => ({ ...prev, from: e.target.value }))}
                className="w-full bg-gray-800 border border-gray-700 rounded-xl px-3 py-2.5 text-sm text-white focus:outline-none focus:border-blue-500"
              />
            </div>
            <div className="flex-1">
              <label className="block text-xs text-gray-400 mb-1">To</label>
              <input type="date" value={searchDates.to}
                onChange={e => setSearchDates(prev => ({ ...prev, to: e.target.value }))}
                className="w-full bg-gray-800 border border-gray-700 rounded-xl px-3 py-2.5 text-sm text-white focus:outline-none focus:border-blue-500"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs text-gray-400 mb-1">Per-database / per-round search dates (optional, for reproducibility)</label>
            <textarea
              value={perSourceDates}
              onChange={e => { setPerSourceDates(e.target.value); setReviewResult(null) }}
              rows={2}
              placeholder="e.g. PubMed / Embase / Epistemonikos searched 21 Apr 2025 (original) and 15 Aug 2026 (update). State per-database dates if they differ."
              className="w-full bg-gray-800 border border-gray-700 rounded-xl px-3 py-2 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-blue-500 resize-none"
            />
          </div>
        </div>

        {/* Records per database */}
        <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4">
          <div>
            <h2 className="text-sm font-medium text-white mb-1">Records Identified per Database</h2>
            <p className="text-gray-500 text-xs">Enter the number of records returned by each database before any filtering.</p>
          </div>
          <div>
            {Object.keys(dbCounts).length > 0 ? (
              Object.keys(dbCounts).map(dbId => (
                <DatabaseRow
                  key={dbId}
                  label={getDatabaseLabel(dbId)}
                  count={dbCounts[dbId]}
                  onChange={v => updateDbCount(dbId, v)}
                />
              ))
            ) : (
              <p className="text-gray-600 text-xs italic">No databases found from the search step. Go back and complete your search strategy.</p>
            )}
          </div>
          <div className="pt-2 border-t border-gray-700 flex items-center justify-between">
            <span className="text-sm font-medium text-white">Databases subtotal</span>
            <span className="text-lg font-bold text-blue-300">{databasesTotal}</span>
          </div>
        </div>

        {/* Records per register (PRISMA 2020 — reported separately from databases) */}
        <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4">
          <div>
            <h2 className="text-sm font-medium text-white mb-1">Records Identified from Registers</h2>
            <p className="text-gray-500 text-xs">{research?.researchTypeKey === 'UMBRELLA_REVIEW' ? 'Review registries (e.g. PROSPERO, INPLASY) searched for registered or ongoing reviews' : 'Trial/study registers (e.g. ClinicalTrials.gov, WHO ICTRP)'}. {getTypeMeta(research?.researchTypeKey)?.checklist || 'PRISMA 2020'} reports these separately from databases — leave 0 for any register you did not search.</p>
          </div>
          <div>
            {registerSourcesFor(research?.researchTypeKey).map(reg => (
              <DatabaseRow
                key={reg.id}
                label={reg.label}
                count={registerCounts[reg.id] || 0}
                onChange={v => updateRegisterCount(reg.id, v)}
              />
            ))}
          </div>
          <div className="pt-2 border-t border-gray-700 flex items-center justify-between">
            <span className="text-sm font-medium text-white">Registers subtotal</span>
            <span className="text-lg font-bold text-blue-300">{registersTotal}</span>
          </div>
          <div className="pt-2 border-t border-gray-700 flex items-center justify-between">
            <span className="text-sm font-medium text-white">Total identified (databases + registers)</span>
            <span className="text-xl font-bold text-blue-400">{totalIdentified}</span>
          </div>
        </div>

        {/* Records identified via other methods — PRISMA 2020's SECOND identification arm */}
        <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4">
          <div>
            <h2 className="text-sm font-medium text-white mb-1">Records Identified via Other Methods</h2>
            <p className="text-gray-500 text-xs">
              {getTypeMeta(research?.researchTypeKey)?.checklist || 'PRISMA 2020'} records a SECOND identification arm — citation searching, reference-list checking, websites, grey literature, expert contacts — separately from databases/registers, with its own counts. This arm is screened in parallel and merges at study inclusion. Leave 0 if you used none.
            </p>
          </div>
          <CountField
            label="Records identified via other methods"
            value={otherMethodsIdentified}
            onChange={v => { setOtherMethodsIdentified(v); setReviewResult(null) }}
            hint="e.g. records found by citation chasing / Google Scholar, not via the database searches above."
          />
          <CountField
            label="Studies included from other methods"
            value={otherMethodsIncluded}
            onChange={v => { setOtherMethodsIncluded(v); setReviewResult(null) }}
            hint="How many of the other-methods records reach the final included set. 0 if none."
          />
          {!otherMethodsConsistent && (
            <div className="bg-red-950 border border-red-800 rounded-xl px-4 py-2">
              <p className="text-red-400 text-xs">⚠ Studies included from other methods cannot exceed records identified via other methods.</p>
            </div>
          )}
          <div>
            <label className="block text-xs text-gray-400 mb-1">Other-methods description</label>
            <textarea
              value={additionalSources}
              onChange={e => { setAdditionalSources(e.target.value); setReviewResult(null) }}
              rows={2}
              placeholder="e.g. Google Scholar (first 100 hits screened); Research Rabbit seeded from included reviews; backward citation chasing of included reviews..."
              className="w-full bg-gray-800 border border-gray-700 rounded-xl px-3 py-2 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-blue-500 resize-none"
            />
          </div>
          {(totalIdentified > 0 || otherMethodsIdentified > 0) && (
            <div className="pt-2 border-t border-gray-700 flex items-center justify-between">
              <span className="text-sm text-gray-300">Total records identified (all sources)</span>
              <span className="text-lg font-bold text-blue-400">{totalAllSources}</span>
            </div>
          )}
        </div>

        {/* Records removed before screening (PRISMA 2020) */}
        <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4">
          <div>
            <h2 className="text-sm font-medium text-white mb-1">Records Removed Before Screening</h2>
            <p className="text-gray-500 text-xs">
              {getTypeMeta(research?.researchTypeKey)?.checklist || 'PRISMA 2020'} records three removal
              categories before screening: duplicate records, records marked ineligible by automation tools,
              and records removed for other reasons. Leave a category at 0 if it does not apply.
            </p>
          </div>

          <CountField
            label="Duplicate records removed"
            value={duplicatesRemoved}
            onChange={v => { setDuplicatesRemoved(v); setReviewResult(null) }}
            hint="Records appearing in more than one database/register."
          />

          <CountField
            label="Records marked ineligible by automation tools"
            value={automationRemoved}
            onChange={v => { setAutomationRemoved(v); setReviewResult(null) }}
            hint="E.g. auto-exclusions applied by Rayyan/Covidence filters. 0 if none."
          />

          <CountField
            label="Records removed for other reasons"
            value={otherRemoved}
            onChange={v => { setOtherRemoved(v); if (!v) setOtherRemovedReason(''); setReviewResult(null) }}
            hint="E.g. records from a source whose full records could not be retrieved (paywalled export). 0 if none."
          />

          {otherRemoved > 0 && (
            <div>
              <label className="block text-xs text-gray-400 mb-1">
                Reason for &quot;other&quot; removals <span className="text-red-400">*</span>
              </label>
              <textarea
                value={otherRemovedReason}
                onChange={e => { setOtherRemovedReason(e.target.value); setReviewResult(null) }}
                rows={2}
                placeholder="e.g. 403 records identified in Cochrane CENTRAL, but the export was access-restricted so they could not be retrieved for screening."
                className="w-full bg-gray-800 border border-gray-700 rounded-xl px-3 py-2 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-blue-500 resize-none"
              />
              {otherReasonNeeded && (
                <p className="text-yellow-400 text-xs mt-1">⚠ {getTypeMeta(research?.researchTypeKey)?.checklist || 'PRISMA 2020'} requires the reason for &quot;other&quot; removals to be stated.</p>
              )}
            </div>
          )}

          {!isConsistent && (
            <div className="bg-red-950 border border-red-800 rounded-xl px-4 py-3">
              <p className="text-red-400 text-xs">⚠ Records removed before screening cannot exceed total records identified.</p>
            </div>
          )}

          {isConsistent && totalIdentified > 0 && (
            <div className="bg-gray-800 rounded-xl px-4 py-3 flex items-center justify-between">
              <span className="text-gray-400 text-sm">Records screened (after removals)</span>
              <span className="text-white font-bold text-lg">{afterDedup}</span>
            </div>
          )}

          <div>
            <p className="text-xs text-gray-400 mb-2">Deduplication method <span className="text-red-400">*</span></p>
            <div className="grid grid-cols-2 gap-2">
              {DEDUP_METHODS.map(m => (
                <button key={m.id} onClick={() => { setDedupMethod(m.id); setReviewResult(null) }}
                  className={`px-3 py-2.5 rounded-xl border text-left transition ${
                    dedupMethod === m.id
                      ? 'border-blue-500 bg-blue-950/60'
                      : 'border-gray-700 bg-gray-800 hover:border-gray-500'
                  }`}>
                  <p className="text-sm text-white font-medium">{m.label}</p>
                  <p className="text-xs text-gray-500 mt-0.5">{m.desc}</p>
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs text-gray-400 mb-1">Deduplication Notes</label>
            <textarea
              value={dedupNotes}
              onChange={e => setDedupNotes(e.target.value)}
              rows={2}
              placeholder="Any additional notes about the deduplication process..."
              className="w-full bg-gray-800 border border-gray-700 rounded-xl px-3 py-2 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-blue-500 resize-none"
            />
          </div>
        </div>

        {/* General notes */}
        <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-3">
          <h2 className="text-sm font-medium text-white">Researcher Notes</h2>
          <textarea
            value={notes}
            onChange={e => setNotes(e.target.value)}
            rows={3}
            placeholder="Any observations, issues, or decisions made during the search process..."
            className="w-full bg-gray-800 border border-gray-700 rounded-xl px-3 py-2 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-blue-500 resize-none"
          />
        </div>

        {/* Checklist */}
        {hasMinData && isConsistent && (
          <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4">
            <div>
              <h2 className="text-sm font-medium text-white mb-1">Step 4 — Researcher Checklist</h2>
              <p className="text-gray-500 text-xs">Confirm each item before completing the step.</p>
            </div>
            <div className="space-y-3">
              {[
                { key: 'searchExecuted',  label: `I have executed the searches in all ${Object.keys(dbCounts).length} databases using the strings from the previous step` },
                { key: 'countsRecorded',  label: `I have recorded the exact number of records from each database (total: ${totalIdentified})` },
                { key: 'dedupDone',       label: `I have removed ${duplicatesRemoved} duplicate records using ${DEDUP_METHODS.find(m => m.id === dedupMethod)?.label || dedupMethod}` },
                { key: 'datesRecorded',   label: `Search dates are recorded (${searchDates.from || '?'} to ${searchDates.to || '?'}) for reproducibility` },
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
              <p className="text-sm font-medium text-white">Claude Review — Step 4</p>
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

        {(!(hasMinData && isConsistent) || otherReasonNeeded) && (
          <p className="text-yellow-400 text-xs">
            ⚠ Record per-database counts, a deduplication method, the reason for any &quot;other&quot; removals, and confirm the checklist to continue.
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