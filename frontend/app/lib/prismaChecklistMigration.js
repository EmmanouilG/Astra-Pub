// ============================================================
// Astra-Pub: carry PRISMA checklist ticks from the old numbering to PRISMA 2020
// (see PRISMA_CHECKLIST_ITEMS in reporting/page.js). Pure, no side effects.
// ============================================================

// Ticks saved before 2026-12-15 used the old PRISMA-2009-style numbering. Carry
// each over ONLY where the old item clearly means the same thing as the
// official 2020 item; a 2020 item that merges several old items is ticked only
// if ALL of them were ticked. 2020 items with no old equivalent (12 effect
// measures, 14 reporting-bias methods, 21 reporting-bias results, 22 certainty
// results) start unticked, so nothing is overstated.
export const PRISMA_2020_CHECKLIST_VERSION = 'prisma2020-official'
export const PRISMA_2009_TO_2020 = { // key = 2020 item, value = old item(s) that must ALL have been ticked
  1: [1], 2: [2], 3: [3], 4: [4], 5: [6], 6: [7], 8: [9], 9: [10], 10: [11], 11: [12],
  13: [13], 15: [14], 17: [16], 18: [17], 19: [18], 20: [19, 20, 21], 23: [22, 23, 24],
  24: [5], 25: [25], 26: [26], 27: [27],
  // NOT carried: 7 (old 8 asked for ONE database; 2020 item 7 needs ALL) and
  // 16 (old 15 = flow diagram only; 2020 item 16b also needs excluded studies
  // with reasons).
}
export function migratePrismaChecks(saved) {
  const out = {}
  for (const [newItem, olds] of Object.entries(PRISMA_2009_TO_2020)) {
    if (olds.every(o => saved?.[o])) out[newItem] = true
  }
  // MOOSE items (28+) never changed number — keep them as they were.
  for (const [k, v] of Object.entries(saved || {})) if (Number(k) >= 28) out[k] = v
  return out
}
