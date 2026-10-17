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
_SOURCE_BUDGET = 3000  # chars of each paper's text given to the extractor


def _cite(paper: Dict) -> str:
    au = paper.get("authors", []) or []
    lead = (au[0] if au else "Unknown")
    suffix = " et al." if len(au) > 1 else ""
    yr = paper.get("year", "") or "n.d."
    return f"{lead}{suffix}, {yr}"


def _draft_one(paper: Dict, fields: List[str]) -> Dict[str, str]:
    text = _paper_text(paper, _SOURCE_BUDGET) or "(no abstract or full text available)"
    head = f"{_cite(paper)}. {paper.get('title','')}. DOI: {paper.get('doi','') or 'n/a'}"
    field_lines = "\n".join(f"- {f}" for f in fields)
    prompt = f"""You are extracting data from ONE study into a systematic-review extraction table.
Extract ONLY what the SOURCE TEXT below states. Do NOT use outside knowledge and do NOT invent values.
- For any field the SOURCE TEXT does not state, output exactly: "{_NOT_REPORTED}".
- For a risk-of-bias field, report only the design-level facts the text gives (e.g. randomised, double-blind or single-blind, withdrawals) and then add that a full risk-of-bias appraisal requires the full text.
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


def draft_from_local(zdir: str, collection_id: int, fields: List[str]) -> List[Dict]:
    """Read a local Zotero collection and draft its extraction rows."""
    from zotero_reader import read_collection
    return draft_extraction(read_collection(zdir, collection_id), fields)


def draft_from_web(api_key: str, collection_key: str, fields: List[str]) -> List[Dict]:
    """Read a web Zotero collection and draft its extraction rows."""
    from zotero_web import read_collection as read_web_collection
    return draft_extraction(read_web_collection(api_key, collection_key), fields)


def draft_extraction(papers: List[Dict], fields: List[str]) -> List[Dict]:
    """Draft one extraction row per paper. Each row = {citation, doi, values, source}.

    `source` records what the draft was based on so the researcher (and the Step-8
    review) can see that abstract-only rows still need full-text confirmation.
    """
    fields = [f for f in (fields or []) if str(f).strip()]
    out: List[Dict] = []
    for p in papers or []:
        if not p.get("title"):
            continue
        has_ft = bool((p.get("fulltext") or "").strip())
        has_abs = bool((p.get("abstract") or "").strip())
        out.append({
            "citation": _cite(p),
            "doi": p.get("doi", ""),
            "values": _draft_one(p, fields),
            "source": "full text" if has_ft else ("abstract" if has_abs else "title only"),
        })
    return out
