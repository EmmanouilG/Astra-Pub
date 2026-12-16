"""Auto-draft the data-extraction table from each included study's own text.

This is a DRAFT-AND-VERIFY aid, not an oracle: Astra-Pub proposes each cell
from the paper's abstract/full text, the researcher edits/approves, and the
(fixed) Step-8 review checks the drafted values against the source.

Grounding rule (the whole point): extract ONLY what the source text states.
Anything the text does not state is returned as _NOT_REPORTED, never invented.
Risk of bias reports only the design-level facts the text gives and says a full
appraisal needs the full text — you cannot judge RoB from an abstract.
"""
from concurrent.futures import ThreadPoolExecutor
from typing import Dict, List

from llm_client import call_llm
import paper_reading

_WORKERS = 4   # papers drafted at the same time
# What an empty cell says depends on what was really read.
_NOT_REPORTED = {
    paper_reading.FULL: "Not reported in the full text",
    paper_reading.PARTIAL: "Not found in the part of the full text that Zotero holds",
    paper_reading.ABSTRACT: "Not reported in abstract — requires full text",
    paper_reading.TITLE: "Not available — only the title was read",
}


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


def _draft_one(paper: Dict, fields: List[str], research_type: str = "") -> Dict[str, str]:
    # The whole paper: one paper always fits in a request, so nothing is cut.
    text = paper_reading.full_source(paper) or "(no abstract or full text available)"
    label = paper_reading.read_label(paper)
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
                       + ("and then add that the risk-of-bias judgement is made by the researcher in the appraisal step."
                          if label in (paper_reading.FULL, paper_reading.PARTIAL) else
                          "and then add that a full risk-of-bias appraisal requires the full text."))
    prompt = f"""{task_line}
Extract ONLY what the SOURCE TEXT below states. Do NOT use outside knowledge and do NOT invent values.
- For any field the SOURCE TEXT does not state, output exactly: "{_NOT_REPORTED[label]}".
{design_line}
- Keep each value concise (one or two sentences); quote numbers verbatim from the text.
- The text was taken from a PDF, which can damage symbols (for example "−2.46" may appear as "22.46", or "0·39" as "0?39"). If you had to repair a minus sign or a decimal point to read a value, give the repaired value and add "[check in the PDF]" after it.

STUDY: {head}
SOURCE TEXT:
{text}

Output exactly one line per field, formatted as:
FIELD || value
using these field names verbatim, in this order:
{field_lines}"""
    raw = call_llm(prompt, max_tokens=4000)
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


def draft_from_collection(source: str, collection, fields: List[str], research_type: str = "",
                          api_key: str = "", zdir: str = "") -> List[Dict]:
    """Read a web or local Zotero collection and draft its extraction rows."""
    from zotero_pico import load_collection
    papers, _ = load_collection(source, collection, api_key=api_key, zdir=zdir)
    return draft_extraction(papers, fields, research_type)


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


def draft_extraction(papers: List[Dict], fields: List[str], research_type: str = "") -> List[Dict]:
    """Draft one extraction row per paper. Each row = {citation, doi, values, source}.

    Each paper is read whole, in a request of its own. `source` records what the
    draft was based on, so the researcher (and the step review) can see which rows
    still need the full text, and `source_note` says why."""
    fields = [f for f in (fields or []) if str(f).strip()]

    def draft_row(paper: Dict) -> Dict:
        label = paper_reading.read_label(paper)
        return {
            "citation": _full_citation(_enrich_biblio(paper)),
            "doi": paper.get("doi", ""),
            "values": _draft_one(paper, fields, research_type),
            "source": label,
            "source_note": paper_reading.describe(paper, label)["read_note"],
        }

    # A paper saved twice in Zotero is one study, not two.
    from zotero_pico import _dedupe
    titled = _dedupe([paper_reading.with_fulltext(p) for p in papers or [] if p.get("title")])
    with ThreadPoolExecutor(max_workers=_WORKERS) as pool:
        return list(pool.map(draft_row, titled))
