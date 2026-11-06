"""
Zotero -> PICO induction (Phase 2 + 3).

Given a Zotero collection the researcher curated, induce a PICO framework that
those papers collectively address -- grounded ONLY in the papers, with every
element traceable to specific papers (#N). The researcher then verifies/edits.

Full text: Zotero writes an extracted-text cache next to each stored PDF
(storage/<key>/.zotero-ft-cache); we use it when present, else the abstract.
"""
import os
import re
from typing import Dict, List

from llm_client import call_llm
from zotero_reader import read_collection

_FT_CACHE = ".zotero-ft-cache"
# "Read ALL the papers": instead of a hard per-paper cap, spread a fixed total
# text budget across however many papers there are, so every paper contributes
# (trimmed) rather than the first 40 only.
_MAX_PAPERS = 200             # safety ceiling (very large collections)
_TOTAL_TEXT_BUDGET = 120_000  # chars of paper text fed to the model, total
_MIN_PER_PAPER = 400          # floor so each paper still says something
_MAX_PER_PAPER = 4000         # cap so a few huge papers don't crowd out the rest.
                              # 4000 fits a full structured/Cochrane abstract
                              # (measured up to ~3400 chars); plain RCT abstracts
                              # (~1000-1500) are unaffected. PICO lives in the
                              # abstract, so reading the WHOLE abstract is what
                              # matters for an accurate draft — not more of the
                              # body. The step review fact-checks against the
                              # SAME per_paper text the induction drafted from
                              # (reviewer parity), so both see the full abstract.


def _fulltext_for(pdf_paths: List[str]) -> str:
    """Zotero's cached extracted text for a paper's first stored PDF, or ''."""
    for p in pdf_paths or []:
        cache = os.path.join(os.path.dirname(p), _FT_CACHE)
        if os.path.exists(cache):
            try:
                with open(cache, encoding="utf-8", errors="ignore") as fh:
                    return re.sub(r"\s+", " ", fh.read()).strip()
            except Exception:
                pass
    return ""


def _paper_text(paper: Dict, limit: int = _MAX_PER_PAPER) -> str:
    """Best available text for a paper: abstract, extended by full text.

    Full text comes from the web reader's 'fulltext' field (Zotero Web API) when
    present, else from Zotero's local .zotero-ft-cache (local reader). Trimmed to
    `limit` chars so a shared total budget can be spread across all papers."""
    parts = []
    if paper.get("abstract"):
        parts.append("Abstract: " + paper["abstract"])
    ft = (paper.get("fulltext") or "").strip() or _fulltext_for(paper.get("pdf_paths", []))
    if ft and ft[:200] not in (paper.get("abstract") or ""):
        parts.append("Full text (excerpt): " + ft)
    text = " ".join(parts).strip()
    return text[:limit]


_PICO_RETRIEVAL_QUERY = ("population or participants, intervention exposure or concept, "
                         "comparison, outcomes or context, study design, and the overall "
                         "research question")


def _rag_paper_text(paper: Dict, limit: int, project_id: str) -> str:
    """RAG per-paper source for induction/provenance: the abstract plus the
    passages most relevant to PICO/PCC retrieved across THIS paper's full text,
    capped to `limit` so the single induction prompt's TOTAL budget is unchanged
    (PICO induction is one prompt over every paper — unlike per-study extraction,
    it can't feed each paper's whole text). The win: within the same budget, the
    post-abstract slice is the PICO-relevant passage, not a blind prefix. Returns
    "" when the paper has no chunks in the index, so the caller falls back."""
    import rag_index
    pid = rag_index.paper_id(paper)
    hits = rag_index.retrieve(_PICO_RETRIEVAL_QUERY, project_id, top_k=3, restrict_paper_id=pid)
    if not hits:
        return ""  # paper not in index -> fall back to _paper_text
    parts, seen = [], set()
    ab = (paper.get("abstract") or "").strip()
    if ab:
        parts.append("Abstract: " + ab)
    for h in hits:
        if h["text"] not in seen:
            seen.add(h["text"])
            parts.append(h["text"])
    return " ".join(parts).strip()[:limit]


def _paper_source(paper: Dict, limit: int, project_id: str = None) -> str:
    """Per-paper text for induction/provenance. Uses RAG passages when a project
    index exists (deterministic, so induction and its Step review see IDENTICAL
    text — reviewer parity), else the budget-trimmed abstract/full-text prefix
    (today's behaviour). Any RAG failure falls back, so nothing regresses."""
    if project_id:
        try:
            rag = _rag_paper_text(paper, limit, project_id)
            if rag:
                return rag
        except Exception:
            pass
    return _paper_text(paper, limit)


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
    Matches on normalised DOI first, then normalised title."""
    seen_doi, seen_title, out = set(), set(), []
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
    """Dedupe, cap, and size the per-paper text budget. Shared by induction and
    the fetch-only (grounding) path so both read the collection identically —
    one source of truth for the dedupe, the paper ceiling, and the per-paper
    text budget."""
    titled = [p for p in papers if p.get("title")]
    deduped = _dedupe(titled)
    duplicates_removed = len(titled) - len(deduped)
    papers = deduped[:_MAX_PAPERS]
    # Spread the total text budget across all papers so each one contributes.
    per_paper = (max(_MIN_PER_PAPER, min(_MAX_PER_PAPER, _TOTAL_TEXT_BUDGET // max(1, len(papers))))
                 if papers else _MAX_PER_PAPER)
    n_text = sum(1 for p in papers if _paper_text(p))
    return papers, per_paper, n_text, duplicates_removed


def _provenance(papers: List[Dict], per_paper: int, sources: List[str] = None) -> List[Dict]:
    """Per-paper record the step review fact-checks against — built from the SAME
    text the draft/induction read, so reviewer and drafter have parity. When
    `sources` is given (RAG path), the excerpt IS that retrieved text, so the
    reviewer checks against exactly what the drafter saw."""
    out = []
    for i, p in enumerate(papers, 1):
        excerpt = sources[i - 1] if sources is not None else _paper_text(p, per_paper)
        out.append({
            "n": i, "title": p.get("title", ""), "authors": p.get("authors", []),
            "year": p.get("year", ""), "doi": p.get("doi", ""),
            "has_text": bool(excerpt or _paper_text(p)),
            "excerpt": excerpt,
            # Honest signal: did this paper's abstract exceed the budget and get
            # cut? If so, details past the cutoff were unavailable to BOTH the
            # drafter and the reviewer — surfaced to each, never hidden.
            "truncated": len("Abstract: " + (p.get("abstract") or "")) > per_paper,
        })
    return out


def induce_pico_from_papers(papers: List[Dict], research_type: str = "", project_id: str = None) -> Dict:
    """Induce a grounded framework from a list of papers (reader items).

    The framework shape follows the research type: scoping reviews induce a PCC
    (Population, Concept, Context) mapping framework — never a comparator or a
    measurable outcome; umbrella reviews induce a review-level PICO whose units
    of inclusion are existing reviews; everything else (SR, meta-analysis)
    induces a standard PICO. This mirrors the dialogue-draft path so both
    sources of a framework are type-correct.
    """
    papers, per_paper, n_text, duplicates_removed = _prepare(papers)
    if not papers:
        return {"error": "No usable papers in the collection.", "pico": {}, "provenance": []}

    # Per-paper source text, computed ONCE (RAG passages when an index exists,
    # else the budget-trimmed prefix) and reused for both the induction prompt
    # and the provenance the Step review checks against — so they stay in parity.
    sources = [_paper_source(p, per_paper, project_id) for p in papers]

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
- State only what the abstracts LITERALLY say. Do NOT infer, add, or generalise an unstated clinical fact, baseline condition, or study-design attribute — for example, do not assert that patients "had no delirium at baseline", and do not label a trial as "prevention" vs "treatment", unless a paper states it explicitly. When such a detail is not stated, write "not stated in the abstract(s)" instead of asserting it.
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
C: [Comparison the eligible reviews use, if applicable. Cite #N, or write "not stated in the abstract(s)".]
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
        "provenance": _provenance(papers, per_paper, sources=sources),
        "papers_with_text": n_text,
        "duplicates_removed": duplicates_removed,
        "raw": raw,
    }


def induce_pico_from_collection(zdir: str, collection_id: int, research_type: str = "") -> Dict:
    return induce_pico_from_papers(read_collection(zdir, collection_id), research_type)


def induce_pico_from_web(api_key: str, collection_key: str, research_type: str = "") -> Dict:
    """Induce a framework from a collection in the user's *web* Zotero library.
    When a RAG index exists for this collection, each paper's induction text is
    the PICO-relevant passages retrieved across its full text (else today's
    abstract/prefix)."""
    from zotero_web import read_collection as read_web_collection
    project_id = None
    try:
        import rag_index
        project_id = rag_index.project_key(api_key, collection_key)
    except Exception:
        project_id = None
    return induce_pico_from_papers(read_web_collection(api_key, collection_key),
                                   research_type, project_id=project_id)


# --- Fetch-only (grounding) path -------------------------------------------
# Primary-study types (RCT, cohort) do NOT induce their PICO from a paper
# corpus — a trial/observational study's PICO is the researcher's a-priori
# design, not a synthesis of existing papers (that is what distinguishes it
# from a review). But the researcher's curated library is still valuable as
# BACKGROUND: so we read those papers and return their provenance WITHOUT
# inducing anything, and the type-specific drafter grounds its background /
# fact-checks its claims against them. Same reader, same provenance shape as
# induction — only the LLM induction step is skipped.
def papers_provenance(papers: List[Dict], project_id: str = None) -> Dict:
    papers, per_paper, n_text, duplicates_removed = _prepare(papers)
    sources = [_paper_source(p, per_paper, project_id) for p in papers]
    return {
        "provenance": _provenance(papers, per_paper, sources=sources),
        "papers_with_text": n_text,
        "duplicates_removed": duplicates_removed,
    }


def papers_from_collection(zdir: str, collection_id: int) -> Dict:
    return papers_provenance(read_collection(zdir, collection_id))


def papers_from_web(api_key: str, collection_key: str) -> Dict:
    from zotero_web import read_collection as read_web_collection
    project_id = None
    try:
        import rag_index
        project_id = rag_index.project_key(api_key, collection_key)
    except Exception:
        project_id = None
    return papers_provenance(read_web_collection(api_key, collection_key), project_id=project_id)
