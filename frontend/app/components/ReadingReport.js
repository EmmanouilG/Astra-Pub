'use client'

// What Astra-Pub really read of each Zotero paper, so the researcher never has to
// assume. The labels come from the back end (paper_reading.py).
const NOT_FULL = { 'full text (incomplete in Zotero)': 1, 'selected passages': 1, 'first part only': 1, 'abstract only': 1, 'title only': 1 }

export const readingSummary = (papers) => {
  const counts = {}
  for (const p of papers) counts[p.read] = (counts[p.read] || 0) + 1
  return Object.entries(counts).map(([label, n]) => `${n} ${label}`).join(', ')
}

export default function ReadingReport({ papers, skipped = 0 }) {
  const list = Array.isArray(papers) ? papers.filter(p => p.read) : []
  if (!list.length) return null
  const allFull = skipped === 0 && !list.some(p => NOT_FULL[p.read])
  return (
    <details open={!allFull} className={`rounded-xl border px-3 py-2 text-xs ${
      allFull ? 'border-green-800 bg-green-950/40 text-green-300' : 'border-yellow-700 bg-yellow-950/40 text-yellow-200'}`}>
      <summary className="cursor-pointer">
        What was read — {list.length} paper{list.length !== 1 ? 's' : ''}: {readingSummary(list)}
      </summary>
      {skipped > 0 && <p className="mt-2">{skipped} more paper{skipped !== 1 ? 's were' : ' was'} not read: the collection is above the limit.</p>}
      <ul className="mt-2 space-y-1 max-h-60 overflow-y-auto text-gray-300">
        {list.map(p => (
          <li key={p.n}>
            #{p.n} {p.title} — <span className={NOT_FULL[p.read] ? 'text-yellow-300' : 'text-green-300'}>{p.read}</span>
            {p.read_note ? ` (${p.read_note})` : ''}
          </li>
        ))}
      </ul>
    </details>
  )
}
