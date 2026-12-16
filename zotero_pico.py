"""
Zotero -> PICO induction (Phase 2 + 3).

Given a Zotero collection the researcher curated, induce a PICO framework that
those papers collectively address -- grounded ONLY in the papers, with every
element traceable to specific papers (#N). The researcher then verifies/edits.

Every paper is read in full when the collection fits in one request; see
paper_reading.py for the rule and for the labels that say what was read.
"""
import re
from typing import Dict, List, Optional

import paper_reading
from llm_client import call_llm
from zotero_reader import read_collection

# Kept with the project in the browser, whose storage is about 5 MB. It is for
# display only: the draft and its review read the papers on the server.
_EXCERPT_CHARS = 4000

_PICO_QUERY = ("population or participants, intervention exposure or concept, "
               "comparison, outcomes or context, study design, and the overall "
               "research question")


def _norm_doi(d: str) -> str:
    d = (d or "").strip().lower()
    for pre in ("https://doi.org/", "http://doi.org/", "https://dx.doi.org/", "doi.org/", "doi:"):
        if d.startswith(pre):
            d = d[len(pre):]
    return d.strip()


def _norm_title(t: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", (t or "").lower()).strip()


def _dedupe(papers: List[Dict]) -> List[Dict]:
    """Drop duplicate papers so the PICO isn't skewed by the same work counted
    twice — e.g. a paper the researcher downloaded AND already had in Zotero.
    Matches on normalised DOI first, then normalised title. The copy that has a
    full text is the one kept."""
    seen_doi, seen_title, out = set(), set(), []
    papers = sorted(papers, key=lambda p: not (p.get("fulltext") or "").strip())
    for p in papers:
        doi, title = _norm_doi(p.get("doi")), _norm_title(p.get("title"))
        if (doi and doi in seen_doi) or (title and title in seen_title):
            continue
        if doi:
            seen_doi.add(doi)
        if title:
            seen_title.add(title)
        out.append(p)
    return out


def _parse_labeled(text: str) -> Dict[str, str]:
    """Pull P/I/C/O/QUESTION/VALUE lines from the model response."""
    labels = ["P", "I", "C", "O", "QUESTION", "VALUE"]
    out = {}
    pattern = re.compile(r"^\s*(" + "|".join(labels) + r")\s*:\s*(.*)$", re.I)
    current = None
    for line in (text or "").splitlines():
        m = pattern.match(line)
        if m:
            current = m.group(1).upper()
            out[current] = m.group(2).strip()
        elif current and line.strip():
            out[current] += " " + line.strip()
    return out


def _prepare(papers: List[Dict]):
    """Dedupe, cap and fill in the full text. Shared by every step that reads the
    collection, so all of them work from the same papers."""
    titled = [paper_reading.with_fulltext(p) for p in papers if p.get("title")]
    deduped = _dedupe(titled)
    kept = deduped[:paper_reading.MAX_PAPERS]
    return kept, len(titled) - len(deduped), len(deduped) - len(kept)


def _provenance(papers: List[Dict], sources: List[str], labels: List[str]) -> List[Dict]:
    """Per-paper record kept with the project: what was read, and an id so that
    the review can load the same paper again."""
    import rag_index
    return [{
        "n": i, "id": rag_index.paper_id(p),
        "title": p.get("title", ""), "authors": p.get("authors", []),
        "year": p.get("year", ""), "doi": p.get("doi", ""),
        "has_text": bool(source),
        "excerpt": source[:_EXCERPT_CHARS],
        "chars_read": len(source),
        **paper_reading.describe(p, label),
    } for i, (p, source, label) in enumerate(zip(papers, sources, labels), 1)]


def _read(papers: List[Dict], project_id: Optional[str]):
    """(papers, sources, result) where result holds the fields that every answer
    to the page shares: the papers, what was read of each, and the counts."""
    papers, duplicates_removed, skipped = _prepare(papers)
    sources, labels = paper_reading.read_papers(papers, _PICO_QUERY, project_id)
    return papers, sources, {
        "provenance": _provenance(papers, sources, labels),
        "papers_with_text": sum(1 for s in sources if s),
        "duplicates_removed": duplicates_removed,
        "reading": paper_reading.report(papers, labels, skipped),
    }


def induce_pico_from_papers(papers: List[Dict], research_type: str = "", project_id: str = None,
                            accept_partial: bool = True) -> Dict:
    """Induce a grounded framework from a list of papers (reader items).

    The framework shape follows the research type: scoping reviews induce a PCC
    (Population, Concept, Context) mapping framework — never a comparator or a
    measurable outcome; umbrella reviews induce a review-level PICO whose units
    of inclusion are existing reviews; everything else (SR, meta-analysis)
    induces a standard PICO. This mirrors the dialogue-draft path so both
    sources of a framework are type-correct.

    With accept_partial=False nothing is drafted when Zotero failed to give a
    full text: the page shows which papers and lets the researcher decide.
    """
    papers, sources, result = _read(papers, project_id)
    n_text = result["papers_with_text"]
    if result["reading"]["failed"] and not accept_partial:
        return {"needs_confirmation": True, **result}
    if not papers:
        return {"error": "No usable papers in the collection.", "pico": {}, "provenance": []}

    blocks = []
    for i, p in enumerate(papers, 1):
        au = ", ".join(p.get("authors", [])[:3]) + (" et al." if len(p.get("authors", [])) > 3 else "")
        head = f"[#{i}] {au} ({p.get('year','')}). {p.get('title','')}. DOI: {p.get('doi','') or 'n/a'}"
        blocks.append(head + "\n" + (sources[i - 1] or "(no abstract or full text available)"))
    papers_text = "\n\n".join(blocks)

    header = f"""THE RESEARCHER'S CURATED PAPERS ({len(papers)} papers; {n_text} with abstract/full text):
{papers_text}"""

    # Shared zero-hallucination grounding rules — every element must come ONLY
    # from the papers above, regardless of the framework shape.
    rules = """RULES:
- Base every element ONLY on the papers above. Do not use prior knowledge or invent elements the papers do not support.
- State only what the papers LITERALLY say. Do NOT infer, add, or generalise an unstated clinical fact, baseline condition, or study-design attribute — for example, do not assert that patients "had no delirium at baseline", and do not label a trial as "prevention" vs "treatment", unless a paper states it explicitly. When such a detail is not stated, write "not stated in the papers" instead of asserting it.
- Cite the supporting papers inline by number (e.g. "adults with Bell's palsy (#1, #3)") so each element is traceable.
- If the papers diverge on an element, synthesise the common core and note the divergence briefly — but synthesising a common core does NOT permit adding an attribute that no paper states.
- Papers with no abstract/full text contribute only their title; weight them accordingly."""

    if research_type == "SCOPING_REVIEW":
        role = ("You are a scoping review methodology expert following PRISMA-ScR 2018 and JBI scoping "
                "review guidance. A researcher has curated the following papers. Based ONLY on these "
                "papers, induce the PCC (Population, Concept, Context) framework that this body of work "
                "collectively maps. This is critical: scoping reviews use PCC, not PICO. Do NOT draft a "
                "comparator or a measurable outcome, and do NOT frame the question as testing an effect — "
                "the purpose is to map the extent, range, and nature of the literature, not to test a "
                "hypothesis.")
        fmt = """Respond in this EXACT format (each label on its own line):
P: [Population the papers study — who or what is the focus, described broadly enough to capture the range of literature, with #N citations]
I: [Concept — the core concept(s) these papers explore (an intervention, phenomenon, technology, or issue), described broadly rather than as a single testable exposure. Label this element "Concept" in your writing even though the key is I. Cite #N.]
C: [Context — the settings, locations, healthcare contexts, or circumstances the papers cover. Label this element "Context" in your writing even though the key is C. Cite #N.]
QUESTION: [One broad, exploratory question these papers collectively address — phrased for mapping, e.g. "What is known about X among Y in Z context?", NOT as testing an intervention against a comparator]
VALUE: [2-3 sentences, grounded ONLY in the papers above, on the mapping gap this scoping review fills (the extent/range/nature of the literature and where gaps lie) and who benefits (e.g. researchers designing future primary studies or systematic reviews). Do NOT assert an effect or that an intervention works, and do NOT state a fixed number of studies, because a full search — not this seed set — will establish the evidence base.]
Do NOT output an O: (outcome) line and do NOT specify a comparator anywhere — those belong to PICO reviews, not PCC-based scoping reviews."""
    elif research_type == "UMBRELLA_REVIEW":
        role = ("You are an umbrella review methodology expert following PRIOR 2022. A researcher has "
                "curated the following papers. Based ONLY on these papers, induce a review-level PICO "
                "framework for an UMBRELLA REVIEW (a review of existing systematic reviews and/or "
                "meta-analyses). Every element must describe eligibility for INCLUDING REVIEWS, not "
                "primary studies or trial participants.")
        fmt = """Respond in this EXACT format (each label on its own line):
P: [MUST begin with the literal phrase "Systematic reviews and/or meta-analyses of" followed by the population those reviews cover, with #N citations — NEVER write bare participant eligibility; that is WRONG for an umbrella review]
I: [Intervention/Exposure the eligible reviews examine. Cite #N.]
C: [Comparison the eligible reviews use, if applicable. Cite #N, or write "not stated in the papers".]
O: [Outcomes the eligible reviews report. Cite #N.]
QUESTION: [One research question explicitly framed as synthesising existing reviews, not primary studies — e.g. "What is the synthesised evidence, across existing systematic reviews and meta-analyses, for..."]
VALUE: [2-3 sentences, grounded ONLY in the papers above, on the gap this umbrella review fills relative to the reviews it synthesises, and who benefits. State it NEUTRALLY; do not pre-empt the findings.]
The P element is checked automatically for the phrase "systematic review" or "meta-analys" — a response without it will be rejected as incorrect, so do not omit it."""
    else:
        role = ("You are a systematic review methodology expert. A researcher has curated the following "
                "papers in their reference library. Based ONLY on these papers, induce the PICO framework "
                "that this body of work collectively addresses -- the shared research question these "
                "papers point to.")
        fmt = """Respond in this EXACT format (each label on its own line):
P: [Population the papers study, with #N citations]
I: [Intervention/exposure the papers test]
C: [Comparison used across the papers]
O: [Outcomes the papers measure. Distinguish the PRIMARY (efficacy) outcome from secondary outcomes, and — because an intervention review must weigh harms as well as benefits (Cochrane MECIR) — include a safety / harms (adverse-events) outcome where the papers report any such data; if none of the papers report harms, say so explicitly rather than omitting it. Cite #N.]
QUESTION: [one research question these papers collectively address]
VALUE: [2-3 sentences, grounded ONLY in the papers above, stating the clinical gap or uncertainty this review addresses and its contribution. State it NEUTRALLY — do NOT assert that the intervention works, and do NOT pre-empt the review's findings. Describe the clinical uncertainty in GENERAL terms (e.g. variation in agents, doses, settings, assessment methods); do NOT frame the gap around these specific curated papers or state a fixed number of trials, because a full systematic search — not this seed set — will establish the evidence base.]"""

    prompt = f"""{role}

{header}

{rules}

{fmt}"""

    raw = call_llm(prompt, max_tokens=1500)
    parsed = _parse_labeled(raw)
    return {
        "pico": {
            "P": parsed.get("P", ""), "I": parsed.get("I", ""),
            "C": parsed.get("C", ""), "O": parsed.get("O", ""),
            "question": parsed.get("QUESTION", ""), "value": parsed.get("VALUE", ""),
        },
        **result,
        "raw": raw,
    }


# --- The researcher's collection -------------------------------------------
def load_collection(source: str, collection, api_key: str = "", zdir: str = "", fulltext: bool = True):
    """(papers, project_id) of a web or a local Zotero collection."""
    if source == "web":
        from zotero_web import read_collection as read_web_collection, resolve_key
        user_id = resolve_key(api_key)["user_id"]
        return (read_web_collection(api_key, collection, user_id=user_id, want_fulltext=fulltext),
                f"{user_id}__{collection}")
    return read_collection(zdir, int(collection)), f"local__{collection}"


def induce_pico_from_collection(zdir: str, collection_id: int, research_type: str = "",
                                accept_partial: bool = True) -> Dict:
    papers, project_id = load_collection("local", collection_id, zdir=zdir)
    return induce_pico_from_papers(papers, research_type, project_id, accept_partial)


def induce_pico_from_web(api_key: str, collection_key: str, research_type: str = "",
                         accept_partial: bool = True) -> Dict:
    """Induce a framework from a collection in the user's *web* Zotero library."""
    papers, project_id = load_collection("web", collection_key, api_key=api_key)
    return induce_pico_from_papers(papers, research_type, project_id, accept_partial)


# --- Fetch-only (grounding) path -------------------------------------------
# Primary-study types (RCT, cohort) do NOT induce their PICO from a paper
# corpus — a trial/observational study's PICO is the researcher's a-priori
# design, not a synthesis of existing papers (that is what distinguishes it
# from a review). But the researcher's curated library is still valuable as
# BACKGROUND: so we read those papers and return their provenance WITHOUT
# inducing anything, and the type-specific drafter grounds its background /
# fact-checks its claims against them (source_texts below).
def papers_provenance(papers: List[Dict], project_id: str = None) -> Dict:
    return _read(papers, project_id)[2]


def list_papers(papers: List[Dict]) -> Dict:
    """The papers of a collection without reading them, for a page that only
    needs to list them."""
    papers, duplicates_removed, skipped = _prepare(papers)
    return {"provenance": [{"n": i, "title": p.get("title", ""), "authors": p.get("authors", []),
                            "year": p.get("year", ""), "doi": p.get("doi", "")}
                           for i, p in enumerate(papers, 1)],
            "duplicates_removed": duplicates_removed, "skipped": skipped}


def source_texts(papers: List[Dict], project_id: Optional[str], cited: List[Dict]) -> str:
    """The same text that the framework was drafted from, for its review or for a
    grounded draft. `cited` is the saved provenance: each paper is found again by
    its id and keeps its number, so "#3" is the same paper here."""
    papers, sources, result = _read(papers, project_id)
    by_id = {row["id"]: (row, source) for row, source in zip(result["provenance"], sources)}
    blocks = []
    for ref in cited:
        row, source = by_id.get(ref.get("id"), (None, ""))
        if row is None:
            blocks.append(f"[Paper #{ref.get('n')}] {ref.get('title', '')}\n"
                          "    READ: this paper is no longer in the Zotero collection, so its text is not available.")
            continue
        authors = ", ".join(row["authors"][:3]) + (" et al." if len(row["authors"]) > 3 else "")
        note = f" ({row['read_note']})" if row["read_note"] else ""
        blocks.append(f"[Paper #{ref.get('n')}] {authors or 'Unknown'} ({row['year'] or 'n.d.'}). {row['title']}. "
                      f"DOI: {row['doi'] or 'n/a'}.\n    READ: {row['read']}{note}\n"
                      f"    SOURCE TEXT: {source or '(none)'}")
    return "\n\n".join(blocks)
