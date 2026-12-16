"""
Astra-Pub: read the researcher's Zotero papers in full, and say what was read.

Every step that works from the Zotero papers (the PICO, its review and the data
extraction) takes its text from here, so the drafter and the reviewer always see
the same text. The rule is:

1. If all the papers fit in one request, each one is sent WHOLE (abstract and
   full text), with no cut.
2. If they do not fit, the shorter papers are still sent whole. For the longer
   ones the full-text index (rag_index) is built first, and the passages most
   relevant to the step are sent.
3. Every paper carries a `read` label with what was really used, and the report
   counts them, so the interface never claims more than was read.

A paper can be read in full only if Zotero holds its text (an attached PDF that
Zotero has indexed and synced). Text inside images is not read.
"""
import hashlib
import os
import re
from typing import Dict, List, Optional, Tuple

FULL = "full text"
PARTIAL = "full text (incomplete in Zotero)"
PASSAGES = "selected passages"
FIRST_PART = "first part only"
ABSTRACT = "abstract only"
TITLE = "title only"

# The model accepts 1M tokens. 700k leaves room for the instructions, the answer
# and the error of the estimate below. It is about 35 papers of average length.
_MAX_TOKENS = 700_000
# Below this size even one token per character fits, so no estimate is needed.
_SURELY_FITS_CHARS = 600_000
# Safety ceiling for very large collections; papers above it are reported.
MAX_PAPERS = 200

_FT_CACHE = ".zotero-ft-cache"


# ------------------------------------------------------------------ one paper --
def _local_fulltext(pdf_paths: List[str]) -> str:
    """Zotero's own extracted text, stored next to each PDF of a local library."""
    parts = []
    for p in pdf_paths or []:
        cache = os.path.join(os.path.dirname(p), _FT_CACHE)
        if os.path.exists(cache):
            try:
                with open(cache, encoding="utf-8", errors="ignore") as fh:
                    text = re.sub(r"\s+", " ", fh.read()).strip()
            except OSError:
                continue
            if text and text not in parts:
                parts.append(text)
    return "\n".join(parts)


def with_fulltext(paper: Dict) -> Dict:
    """The same paper with its full text filled in. A web paper already has it."""
    if (paper.get("fulltext") or "").strip() or not paper.get("pdf_paths"):
        return paper
    return {**paper, "fulltext": _local_fulltext(paper["pdf_paths"])}


def full_source(paper: Dict) -> str:
    """Everything Astra-Pub has of a paper: the abstract and the whole full text."""
    abstract = (paper.get("abstract") or "").strip()
    fulltext = (paper.get("fulltext") or "").strip()
    parts = []
    if abstract:
        parts.append("Abstract: " + abstract)
    if fulltext:
        parts.append("Full text: " + fulltext)
    return "\n".join(parts)


def read_label(paper: Dict) -> str:
    if (paper.get("fulltext") or "").strip():
        return PARTIAL if paper.get("fulltext_incomplete") else FULL
    return ABSTRACT if (paper.get("abstract") or "").strip() else TITLE


def _reason(paper: Dict, label: str) -> str:
    """Why a paper was not read in full, in words the researcher can act on."""
    if paper.get("fulltext_error"):
        return "Zotero did not answer for the full text"
    if label == PARTIAL:
        return f"Zotero has indexed only {paper['fulltext_incomplete']}"
    if label == PASSAGES:
        return "the collection is too large to send whole"
    if label == FIRST_PART:
        return "the collection is too large and the index could not be built"
    if label in (ABSTRACT, TITLE):
        return ("a PDF is attached, but Zotero has no text for it"
                if paper.get("pdf_available") else "no PDF in Zotero")
    return ""


# --------------------------------------------------------------- all the papers --
def _chars_that_fit(texts: List[str]) -> int:
    """How many characters of these texts fit in one request. Characters per
    token differ by language, so a sample of the real text is measured."""
    if sum(map(len, texts)) <= _SURELY_FITS_CHARS:
        return _SURELY_FITS_CHARS
    per_text = max(200, 200_000 // len(texts))
    sample = "\n".join(t[len(t) // 3:][:per_text] for t in texts)
    try:
        from llm_client import client
        tokens = client.messages.count_tokens(
            model="claude-sonnet-5-5",
            messages=[{"role": "user", "content": sample}]).input_tokens
        per_token = len(sample) / max(1, tokens)
    except Exception:
        per_token = 1.0   # no measurement: assume the worst case
    return max(_SURELY_FITS_CHARS, int(_MAX_TOKENS * per_token * 0.95))


def _share(lengths: List[int], budget: int) -> int:
    """The largest size S so that cutting every text at S fits the budget: short
    texts stay whole and what they do not use goes to the longer ones."""
    left, n = budget, len(lengths)
    for length in sorted(lengths):
        if length * n > left:
            return left // n
        left -= length
        n -= 1
    return max(lengths, default=0)


def _signature(papers: List[Dict]) -> str:
    import rag_index
    h = hashlib.sha256(rag_index.active_model().encode())
    for p in papers:
        h.update(f"{rag_index.paper_id(p)}|{len(full_source(p))}\n".encode())
    return h.hexdigest()


def _ensure_index(papers: List[Dict], project_id: str) -> None:
    """Build the index if it is missing or the collection has changed. Returns
    only when it is ready, so a step never drafts from a half-built index."""
    import rag_index
    signature = _signature(papers)
    if rag_index.index_status(project_id).get("signature") != signature:
        rag_index.build_index(papers, project_id, signature=signature)


def read_papers(papers: List[Dict], query: str, project_id: Optional[str]) -> Tuple[List[str], List[str]]:
    """(text, label) per paper for a step that needs all the papers at once."""
    texts = [full_source(p) for p in papers]
    labels = [read_label(p) for p in papers]
    budget = _chars_that_fit(texts)
    if sum(map(len, texts)) <= budget:
        return texts, labels

    share = _share([len(t) for t in texts], budget)
    passages = {}
    if project_id:
        try:
            import rag_index
            _ensure_index(papers, project_id)
            long_ids = [rag_index.paper_id(p) for p, t in zip(papers, texts) if len(t) > share]
            passages = rag_index.passages_per_paper(query, project_id, long_ids, share)
        except Exception as e:
            print(f"[paper_reading] index not available, using the first part: {e}")
    for i, (p, t) in enumerate(zip(papers, texts)):
        if len(t) <= share:
            continue
        found = ""
        if passages:
            import rag_index
            found = passages.get(rag_index.paper_id(p), "")
        texts[i] = found or t[:share]
        labels[i] = PASSAGES if found else FIRST_PART
    return texts, labels


def describe(paper: Dict, label: str) -> Dict:
    """The fields that tell the researcher, per paper, what was read and why."""
    return {"read": label, "read_note": _reason(paper, label)}


def report(papers: List[Dict], labels: List[str], skipped: int = 0) -> Dict:
    counts = {label: labels.count(label) for label in
              (FULL, PARTIAL, PASSAGES, FIRST_PART, ABSTRACT, TITLE) if label in labels}
    return {"total": len(papers), "counts": counts, "skipped": skipped,
            "failed": sum(1 for p in papers if p.get("fulltext_error"))}
