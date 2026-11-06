"""Auto-draft the data-extraction table from each included study's own text.

This is a DRAFT-AND-VERIFY aid, not an oracle: Astra-Pub proposes each cell
from the paper's abstract/full text, the researcher edits/approves, and the
(fixed) Step-8 review checks the drafted values against the source.

Grounding rule (the whole point): extract ONLY what the source text states.
Anything the text does not state is returned as _NOT_REPORTED, never invented.
Risk of bias reports only the design-level facts the text gives and says a full
appraisal needs the full text — you cannot judge RoB from an abstract.
"""
from typing import Dict, List

from llm_client import call_llm
from zotero_pico import _paper_text  # abstract (+ full text), budget-trimmed

_NOT_REPORTED = "Not reported in abstract — requires full text"
_SOURCE_BUDGET = 3000   # chars of each paper's text given to the extractor (no-RAG blind prefix)
_RAG_SOURCE_BUDGET = 16000  # chars when the source is RAG-retrieved passages: we can
                            # afford more because it is RELEVANT content (retrieved for
                            # the fields), not a blind prefix — this is how RAG reads
                            # past the 3000-char cutoff that hides deep facts today.


def _cite(paper: Dict) -> str:
    """Short in-text label ("Lead et al., 2024") — used only in the drafting
    prompt head to identify the source, not as the stored reference."""
    au = paper.get("authors", []) or []
    lead = (au[0] if au else "Unknown")
    suffix = " et al." if len(au) > 1 else ""
    yr = paper.get("year", "") or "n.d."
    return f"{lead}{suffix}, {yr}"


def _full_citation(paper: Dict) -> str:
    """Build a Vancouver-style reference from the fields the paper record
    actually carries (from the researcher's own Zotero item). Every piece is
    included ONLY if present — no field is invented, and anything the record
    lacks (e.g. volume/pages for a record that never had them) is simply
    omitted. Falls back to the short "Lead et al., year" label when only the
    author/year are known, so the reference is never emptier than before."""
    au = [a for a in (paper.get("authors") or []) if str(a).strip()]
    if len(au) > 6:
        authors = ", ".join(au[:6]) + ", et al."
    elif au:
        authors = ", ".join(au)
    else:
        authors = "Unknown"
    year = str(paper.get("year", "") or "").strip() or "n.d."
    title = str(paper.get("title", "") or "").strip().rstrip(".")
    journal = str(paper.get("journal", "") or "").strip().rstrip(".")
    volume = str(paper.get("volume", "") or "").strip()
    issue = str(paper.get("issue", "") or "").strip()
    pages = str(paper.get("pages", "") or "").strip()
    doi = str(paper.get("doi", "") or "").strip()

    # Nothing beyond author/year? keep the existing short label.
    if not (title or journal or volume or pages or doi):
        return _cite(paper)

    parts = [authors.rstrip(".") + "."]
    if title:
        parts.append(f"{title}.")
    if journal:
        parts.append(f"{journal}.")
    # year;volume(issue):pages. — each segment only when present
    loc = year
    if volume:
        loc += f";{volume}"
        if issue:
            loc += f"({issue})"
        if pages:
            loc += f":{pages}"
    elif pages:
        loc += f":{pages}"
    parts.append(loc + ".")
    cite = " ".join(parts)
    if doi:
        cite += f" doi:{doi}"
    return cite


def _draft_one(paper: Dict, fields: List[str], research_type: str = "",
               source_text: str = None) -> Dict[str, str]:
    # source_text is supplied by the RAG path (relevant passages retrieved across
    # the paper's FULL text). When absent, fall back to the budget-trimmed prefix
    # (today's behaviour), so nothing regresses when no index exists.
    text = (source_text if source_text is not None
            else _paper_text(paper, _SOURCE_BUDGET)) or "(no abstract or full text available)"
    head = f"{_cite(paper)}. {paper.get('title','')}. DOI: {paper.get('doi','') or 'n/a'}"
    field_lines = "\n".join(f"- {f}" for f in fields)
    # Scoping reviews CHART evidence and conduct NO risk-of-bias / critical
    # appraisal (PRISMA-ScR 2018): they have no RoB field, so the generic
    # "add that a full risk-of-bias appraisal requires the full text" instruction
    # would leak appraisal language into the charting cells (Study design). Give
    # scoping a charting task with an explicit no-appraisal rule; every other type
    # keeps the original RoB-aware extraction wording.
    is_scoping = (research_type or "").upper() == "SCOPING_REVIEW"
    if is_scoping:
        task_line = "You are charting data from ONE source into a scoping-review charting table (PRISMA-ScR 2018)."
        design_line = ("- Record the study design descriptively (e.g. randomised controlled trial, quasi-experimental) ONLY when the text states it; "
                       "do NOT add any risk-of-bias or quality-appraisal commentary — scoping reviews do not appraise studies.")
    else:
        task_line = "You are extracting data from ONE study into a systematic-review extraction table."
        design_line = ("- For a risk-of-bias field, report only the design-level facts the text gives (e.g. randomised, double-blind or single-blind, withdrawals) "
                       "and then add that a full risk-of-bias appraisal requires the full text.")
    prompt = f"""{task_line}
Extract ONLY what the SOURCE TEXT below states. Do NOT use outside knowledge and do NOT invent values.
- For any field the SOURCE TEXT does not state, output exactly: "{_NOT_REPORTED}".
{design_line}
- Keep each value concise (one or two sentences); quote numbers verbatim from the text.

STUDY: {head}
SOURCE TEXT:
{text}

Output exactly one line per field, formatted as:
FIELD || value
using these field names verbatim, in this order:
{field_lines}"""
    raw = call_llm(prompt, max_tokens=1200)
    values = {f: "" for f in fields}
    lower_map = {f.lower(): f for f in fields}
    for line in raw.splitlines():
        if "||" not in line:
            continue
        k, _, v = line.partition("||")
        key = k.strip().lstrip("-").strip().lower()
        if key in lower_map:
            values[lower_map[key]] = v.strip()
    return values


def draft_from_local(zdir: str, collection_id: int, fields: List[str], research_type: str = "") -> List[Dict]:
    """Read a local Zotero collection and draft its extraction rows."""
    from zotero_reader import read_collection
    return draft_extraction(read_collection(zdir, collection_id), fields, research_type)


def draft_from_web(api_key: str, collection_key: str, fields: List[str], research_type: str = "") -> List[Dict]:
    """Read a web Zotero collection and draft its extraction rows. If a RAG index
    exists for this collection (built at Zotero-connect), extraction retrieves the
    relevant passages across each paper's FULL text instead of a blind 3000-char
    prefix — so facts buried deep in a paper are no longer missed."""
    from zotero_web import read_collection as read_web_collection
    project_id = None
    try:
        import rag_index
        project_id = rag_index.project_key(api_key, collection_key)
    except Exception:
        project_id = None  # RAG unavailable -> current behaviour, no regression
    return draft_extraction(read_web_collection(api_key, collection_key), fields,
                            research_type, project_id=project_id)


def _rag_source(paper: Dict, fields: List[str], project_id: str) -> str:
    """Assemble the extractor's source text from RAG: the abstract, plus the
    passages retrieved (across the paper's full text) for each field being
    extracted. Returns "" when the paper has no chunks in the index (e.g. no
    synced full text) so the caller falls back to today's behaviour."""
    import rag_index
    pid = rag_index.paper_id(paper)
    parts, seen = [], set()
    if paper.get("abstract"):
        parts.append("Abstract: " + paper["abstract"])
    got_passage = False
    for f in fields:
        for h in rag_index.retrieve(f, project_id, top_k=2, restrict_paper_id=pid):
            if h["text"] not in seen:
                seen.add(h["text"])
                parts.append(h["text"])
                got_passage = True
    if not got_passage:
        return ""  # nothing retrieved for this paper -> let caller fall back
    return " ".join(parts).strip()[:_RAG_SOURCE_BUDGET]


def _enrich_biblio(paper: Dict) -> Dict:
    """Fill ONLY the blank bibliographic fields of one paper from its DOI
    (authoritative publisher deposit via OpenAlex/Crossref), so the reference
    can carry volume/issue/pages that the researcher's Zotero record lacked —
    common for RIS/DOI imports. Never overwrites a value the record already has,
    and fails open (returns the paper unchanged) on any error, so nothing is
    ever invented. Skips the network entirely when no DOI is present or the
    record already has both volume and pages."""
    doi = str(paper.get("doi", "") or "").strip()
    if not doi or doi == "N/A":
        return paper
    has_vol = str(paper.get("volume", "") or "").strip()
    has_pages = str(paper.get("pages", "") or "").strip()
    if has_vol and has_pages:
        return paper  # already complete — no lookup needed
    try:
        from database_search import fetch_citation_meta_by_doi
        meta = fetch_citation_meta_by_doi(doi) or {}
    except Exception:
        return paper
    for k in ("journal", "year", "volume", "issue", "pages"):
        if meta.get(k) and not str(paper.get(k, "") or "").strip():
            paper[k] = meta[k]
    return paper


def draft_extraction(papers: List[Dict], fields: List[str], research_type: str = "",
                     project_id: str = None) -> List[Dict]:
    """Draft one extraction row per paper. Each row = {citation, doi, values, source}.

    `source` records what the draft was based on so the researcher (and the Step-8
    review) can see that abstract-only rows still need full-text confirmation.
    When `project_id` names an existing RAG index, each paper's source text is the
    relevant passages retrieved across its FULL text (no 3000-char cutoff); falls
    back per-paper to the trimmed prefix when the paper isn't in the index.
    """
    fields = [f for f in (fields or []) if str(f).strip()]
    use_rag = False
    if project_id:
        try:
            import rag_index
            use_rag = rag_index.index_exists(project_id)
        except Exception:
            use_rag = False
    out: List[Dict] = []
    for p in papers or []:
        if not p.get("title"):
            continue
        has_ft = bool((p.get("fulltext") or "").strip())
        has_abs = bool((p.get("abstract") or "").strip())
        rag_source = ""
        if use_rag:
            try:
                rag_source = _rag_source(p, fields, project_id)
            except Exception:
                rag_source = ""
        # Source label keeps the full-text-vs-abstract signal the Step-8 review
        # relies on, even on the RAG path: RAG retrieved from whatever was indexed,
        # so an abstract-only paper is "abstract (RAG)", NOT "full text (RAG)" —
        # its row still needs full-text confirmation.
        if rag_source:
            src_label = "full text (RAG)" if has_ft else "abstract (RAG)"
        else:
            src_label = "full text" if has_ft else "abstract" if has_abs else "title only"
        out.append({
            "citation": _full_citation(_enrich_biblio(p)),
            "doi": p.get("doi", ""),
            "values": _draft_one(p, fields, research_type,
                                 source_text=rag_source or None),
            "source": src_label,
        })
    return out
