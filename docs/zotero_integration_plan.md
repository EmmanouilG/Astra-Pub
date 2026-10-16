# Zotero → PICO integration — implementation plan

**Goal (Dr Panayiotou, 2026-10-16):** induce the PICO (and downstream steps) from the *actual papers the researcher curated in Zotero*, grounded in their corpus — not a generic draft. Elicit-style: the tool does the work, the user verifies/edits.

**Design decision:** read Zotero's **local data directory** (no login/API key). The cloud Web API can't reach linked local PDFs; local reading can. Scope strictly to a **Zotero collection** the user picks (solves the "many unrelated papers" problem). Full PDFs where available, abstracts otherwise.

## What's on disk (confirmed: `C:\Users\rodri\Zotero\`)
- `zotero.sqlite` — items, metadata, abstracts, creators, **collections**, `collectionItems`, `itemAttachments` (PDF paths for stored *and* linked files), `dateModified`.
- `storage/<key>/…pdf` — stored attachment files.
- `fulltext.sqlite` — Zotero's own extracted full-text of PDFs (can skip re-parsing PDFs).

## Phases

### Phase 1 — Zotero reader (backend, standalone & testable) ← build first
`zotero_reader.py`:
- `find_zotero_dir()` — default `~/Zotero`, overridable path.
- `list_collections(dir)` — `[{key, name, parent, item_count}]` from `collections`/`collectionItems`.
- `read_collection(dir, collection_key)` — for each item: `{title, authors, year, doi, abstract, item_type, pdf_paths[], has_fulltext}`. Resolve `itemAttachments.path` (`storage:` → `storage/<key>/`, else linked path). Read the DB **read-only** on a temp copy (Zotero may hold a lock).
- Deliverable: a CLI that prints the user's collections and a chosen collection's papers. **Testable against the real library immediately.**

### Phase 2 — full-text access
- Pull text from `fulltext.sqlite` first (already extracted); fall back to parsing `storage/` PDFs (pdfminer/pypdf). Cap length per paper; keep a per-paper source map for traceability.

### Phase 3 — PICO induction endpoint (backend)
- `POST /zotero/induce_pico` {dir, collection_key}: read the collection → for each paper extract its P/I/C/O from abstract+full-text → **synthesise a common PICO** across the set, every element traceable to specific papers (paper #N ↔ Zotero item). Reuse the existing CrossRef **Evidence Gatekeeper** to verify each Zotero paper is real. Obeys the same anti-confabulation / grounding rules as the current draft.

### Phase 4 — frontend UX
- Entry point at the start of the flow (feeds the PICO step): "Import from Zotero" → point to/confirm folder → pick a **collection** → induce PICO → user reviews/edits (reuse the existing PICO review).
- Show provenance: which papers drove each PICO element.

### Phase 5 — live refresh (polling, no webhooks)
- Store the collection's last-seen max `dateModified` / item set. Poll on an interval; on change: "N new papers in this collection — refresh PICO?" → re-induce on confirm.

### Phase 6 (separate feature) — WRITE back
- "Log to Zotero" button on the **Databases** tab → push selected search results into a Zotero collection (local DB insert or the Web API). Build after the READ flow.

## Open questions for Dr Panayiotou
1. First version = READ flow (collection → PICO)? (assumed yes)
2. Age/scope of PICO when the collection's papers disagree — synthesise the common core, or report per-paper and let the user choose?
3. Is reading `zotero.sqlite` acceptable (unofficial but stable), or prefer a user-exported CSL-JSON as the portable fallback?

## Methodological note
A strict PRISMA SR fixes the PICO *before* searching. Inducing it from a curated set is Elicit-style/exploratory; position this as the researcher using *known key references* to calibrate the PICO, with the normal protocol→search→screen steps still following.
