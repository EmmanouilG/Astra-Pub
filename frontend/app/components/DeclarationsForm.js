'use client'
import { useState } from 'react'
import { getResearch, saveCoverLetter, saveDeclarations } from '../lib/researchStore'
import { AI_USE_DRAFT, declarationFields, emptyAuthor, getDeclarations } from '../lib/declarations'

const INPUT = 'w-full bg-gray-800 border border-gray-700 rounded-xl px-3 py-2 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-blue-500'

// Puts a paragraph before the sign-off ("Yours sincerely, ..."), or at the end.
function insertBeforeSignOff(letter, paragraph) {
  const signOff = letter.search(/^[ \t]*(yours (sincerely|faithfully|truly)|sincerely|(kind|best|with kind) regards)\b/im)
  if (signOff < 0) return `${letter.trimEnd()}\n\n${paragraph}\n`
  return `${letter.slice(0, signOff).trimEnd()}\n\n${paragraph}\n\n${letter.slice(signOff)}`
}

// Author details and declarations. Saved as soon as a field loses focus, so
// nothing is lost when the researcher switches tab or page.
export default function DeclarationsForm({ researchId, coverLetter, onCoverLetterChange, onChange }) {
  const [research, setResearch] = useState(() => getResearch(researchId))
  const decl = getDeclarations(research)
  const [authors, setAuthors] = useState(decl.manuscriptAuthors.length ? decl.manuscriptAuthors : [emptyAuthor()])
  const [drafts, setDrafts]   = useState({})
  const [saveError, setSaveError] = useState('')
  if (!research) return null

  const store = (write, done) => {
    try {
      const updated = write()
      setSaveError('')
      if (updated) { setResearch(updated); done(updated) }
    } catch (e) {
      setSaveError(e?.code === 'STORAGE_FULL'
        ? 'Not saved: the browser storage is full. Delete or export an old project, then edit this field again.'
        : 'Not saved. Please try again.')
    }
  }

  const save = (patch) => store(() => saveDeclarations(researchId, patch), r => onChange?.(r.data.declarations))
  const addToCoverLetter = (statement) => {
    const letter = insertBeforeSignOff(coverLetter, statement)
    store(() => saveCoverLetter(researchId, letter), () => onCoverLetterChange(letter))
  }

  const changeAuthor = (i, patch) => {
    const next = authors.map((a, n) => n === i ? { ...a, ...patch }
      : patch.corresponding ? { ...a, corresponding: false } : a)
    setAuthors(next)
    return next
  }
  const valueOf = (key) => drafts[key] ?? decl[key] ?? ''
  const commit = (key, value) => {
    setDrafts(prev => { const next = { ...prev }; delete next[key]; return next })
    if (value !== (decl[key] ?? '')) save({ [key]: value })
  }
  const oldValue = { funding: research.data?.reporting?.fundingStatement, conflicts: research.data?.extraction?.conflictStatement }

  return (
    <div className="space-y-4">
      <div className="bg-gray-800 border border-gray-700 rounded-xl px-4 py-3">
        <p className="text-gray-400 text-xs leading-relaxed">
          These go into the manuscript: authors under the title, statements in a Declarations section.
          Nothing is filled in for you, because only the authors can declare these things. Anything required
          and left empty is exported as &ldquo;[To be completed by the authors]&rdquo;. What you enter under
          Authors, Author contributions and Acknowledgements is saved in this browser, goes to the Astra-Pub server
          only to build your Word file, and is left out of what the AI reviewer sees.
        </p>
      </div>
      {saveError && <p role="alert" className="text-red-400 text-xs">{saveError}</p>}

      <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-4">
        <h2 className="text-sm font-medium text-white">Authors <span className="text-red-400">*</span></h2>
        {authors.map((a, i) => (
          <fieldset key={i} className="border border-gray-800 rounded-xl p-4 space-y-2">
            <legend className="text-xs text-gray-400 px-1">Author {i + 1}</legend>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {[['name', 'Full name'], ['degrees', 'Degrees (e.g. MSc)'], ['affiliation', 'Department and institution'],
                ['orcid', 'ORCID'], ['contact', 'Email (and phone if the journal asks)']].map(([key, label]) => (
                <input key={key} type="text" value={a[key] || ''} placeholder={label} aria-label={`Author ${i + 1}: ${label}`}
                  onChange={e => changeAuthor(i, { [key]: e.target.value })}
                  onBlur={() => save({ manuscriptAuthors: authors })}
                  className={INPUT} />
              ))}
            </div>
            <div className="flex items-center justify-between">
              <label className="flex items-center gap-2 text-xs text-gray-300">
                <input type="radio" name="corresponding-author" checked={!!a.corresponding}
                  onChange={() => save({ manuscriptAuthors: changeAuthor(i, { corresponding: true }) })} />
                Corresponding author
              </label>
              {authors.length > 1 && (
                <button onClick={() => { const next = authors.filter((_, n) => n !== i); setAuthors(next); save({ manuscriptAuthors: next }) }}
                  className="text-red-500 hover:text-red-300 text-xs">Remove author</button>
              )}
            </div>
          </fieldset>
        ))}
        <button onClick={() => setAuthors(prev => [...prev, emptyAuthor()])}
          className="text-xs text-blue-500 hover:text-blue-300 transition">+ Add author</button>
      </div>

      <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6 space-y-5">
        {declarationFields(research.researchTypeKey).map(f => {
          const value = valueOf(f.key)
          const unconfirmed = f.legacy && !value.trim() && (oldValue[f.key] || '').trim() === f.legacy
          return (
            <div key={f.key} className="space-y-1">
              <label htmlFor={`decl-${f.key}`} className="block text-xs font-medium text-gray-400">
                {f.label} {f.required && <span className="text-red-400">*</span>}
              </label>
              <p className="text-gray-500 text-xs leading-relaxed">{f.hint}</p>
              <textarea id={`decl-${f.key}`} value={value} rows={3}
                onChange={e => setDrafts(prev => ({ ...prev, [f.key]: e.target.value }))}
                onBlur={e => commit(f.key, e.target.value)}
                className={`${INPUT} resize-y`} />
              {unconfirmed && (
                <div className="text-yellow-400 text-xs leading-relaxed">
                  <p>⚠ Astra-Pub filled this in automatically before: &ldquo;{f.legacy}&rdquo; It is not used until you confirm it is true.</p>
                  <button onClick={() => commit(f.key, f.legacy)} className="text-blue-500 hover:text-blue-300">It is true, use this statement</button>
                </div>
              )}
              {f.key === 'aiUse' && !value.trim() && (
                <button onClick={() => commit('aiUse', AI_USE_DRAFT)} className="text-xs text-blue-500 hover:text-blue-300">Insert a draft to complete</button>
              )}
              {f.key === 'aiUse' && value.trim() && coverLetter.trim() && !coverLetter.includes(value.trim()) && (
                <button onClick={() => addToCoverLetter(value.trim())}
                  className="text-xs text-blue-500 hover:text-blue-300">Add this statement to the cover letter</button>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
