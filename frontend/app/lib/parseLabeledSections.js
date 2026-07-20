// LLM responses don't reliably stick to a single "LABEL: content" format
// even when explicitly asked to — longer, more thorough answers often
// switch to Markdown headings ("## LABEL") or bold ("**LABEL**") instead.
// A parser that only matches the plain form silently drops that content
// (returns '' for every field) with no visible error, which is worse than
// getting a slightly-differently-formatted answer.
//
// This parser recognises a label in any of these forms, on its own line:
//   LABEL: content follows on the same line
//   ## LABEL         (content starts on the following line(s))
//   **LABEL**        (content starts on the following line(s))
//   ## **LABEL**:    (combinations of the above)
//
// Returns { LABEL: content, ... } for every label in `labels`, using ''
// for any label not found in the text. Labels are matched case-insensitively
// but returned in the exact casing passed in.

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

// Markdown often backslash-escapes underscores inside bold/heading text to
// stop them being read as italics (e.g. "**SEQUENCE\_GENERATION:**"), so an
// underscore in the label must optionally match a literal backslash first.
// The model also sometimes swaps the underscore for a plain space (e.g.
// "PRIMARY STUDIES:" instead of "PRIMARY_STUDIES:") — tolerate that too.
function flexibleLabel(label) {
  return escapeRegExp(label).replace(/_/g, '(?:\\\\?_| )')
}

// A model's own document title (e.g. "# Sample Size and Power Calculation"
// atop its response to a step literally called "Sample Size & Power
// Calculation") can accidentally satisfy a label pattern before the real
// labelled section appears — "Sample Size" alone matches the SAMPLE_SIZE
// label, and since only the first match was ever used, the title won every
// time, leaving the real section's content silently merged into whichever
// field preceded it. Guard against this: a match is only accepted if it is
// immediately followed by a colon (content follows inline) or by the end of
// that line (a bare heading/bold label, content starts on the next line) —
// a title line like "Sample Size and Power Calculation", which continues
// with more prose after the label on the same line with no colon, satisfies
// neither and is skipped in favour of a later, well-formed match.
function findLabelMatch(text, label) {
  const esc = flexibleLabel(label)
  const pattern = `^[ \\t]*#{0,4}[ \\t]*\\*{0,2}${esc}[*:]{0,4}[ \\t]*`
  const re = new RegExp(pattern, 'img')
  let m
  let fallback = null
  while ((m = re.exec(text)) !== null) {
    const end = m.index + m[0].length
    const candidate = { label, start: m.index, end }
    if (!fallback) fallback = candidate
    const consumedColon = m[0].includes(':')
    const restOfLine = text.slice(end).split('\n', 1)[0]
    if (consumedColon || restOfLine.trim() === '') return candidate
    if (m[0].length === 0) re.lastIndex += 1 // avoid an infinite loop on a zero-width match
  }
  return fallback
}

export function parseLabeledSections(text, labels) {
  const result = Object.fromEntries(labels.map(l => [l, '']))
  if (!text) return result

  const positions = labels
    .map(label => findLabelMatch(text, label))
    .filter(Boolean)
    .sort((a, b) => a.start - b.start)

  positions.forEach((entry, i) => {
    const contentEnd = i + 1 < positions.length ? positions[i + 1].start : text.length
    // Strip a leading/trailing Markdown horizontal rule (---, ___, ***) left
    // over from the LLM using it as a visual section divider — it isn't content.
    result[entry.label] = text.slice(entry.end, contentEnd)
      .trim()
      .replace(/^(?:-{3,}|_{3,}|\*{3,})[ \t]*\n+/, '')
      .replace(/\n+[ \t]*(?:-{3,}|_{3,}|\*{3,})[ \t]*$/, '')
      .trim()
  })

  return result
}
