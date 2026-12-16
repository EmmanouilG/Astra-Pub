"""
ASTRA-PUB: CITATION EXPORT MODULE
Generates a single-sheet "Verified Citations" Excel workbook from the
Evidence Gatekeeper audit trail (Objective 2 deliverable).

Columns:
    #, Title, Authors, Journal, Year, DOI, Source Database,
    Domain Match, Stance, Verified, Verification Method, PDF Link

Rows are ordered Matched papers first (grouped by stance: Completed >
Supports > Contrasts > Mentions, the Citation Stance Layer from the thesis
contract's Objective 2), then a clearly labelled "LESS RELEVANT" section
break, then the Other-domain papers — so a researcher sees the papers that
actually matter first, without the less-relevant ones being hidden or
discarded.

The workbook is self-documenting: a small header block records the
research title, generation timestamp, and verification rate so an
examiner can read the file standalone.
"""

import io
from datetime import datetime
from typing import Dict, List, Optional

from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.utils import get_column_letter

from innovation_audit import SOURCE_LABEL_TO_DB_ID


# Column order for the citations table
COLUMNS = [
    "#",
    "Title",
    "Authors",
    "Journal",
    "Year",
    "DOI",
    "Source Database",
    "Domain Match",
    "Stance",
    "Verified",
    "Verification Method",
    "PDF Link",
]

# Sort order within the "matched" group — Completed (an existing study doing
# essentially the same thing) matters most for the innovation score, down to
# Mentions (weakest signal: references the topic without testing it).
_STANCE_ORDER = {"Completed": 0, "Supports": 1, "Contrasts": 2, "Mentions": 3, "": 4}


def _source_list(audit_trail: Dict) -> List[str]:
    """
    Return source databases as a list, positionally aligned with the
    verified papers.

    We map by INDEX, not by title: verify_paper_crossref may replace a
    paper's title with CrossRef's official title, so title matching is
    unreliable. The gatekeeper builds the verified list in the same order
    as _raw_papers, so position N corresponds to the same paper.
    """
    raw_papers = audit_trail.get("_raw_papers", [])
    return [p.get("source", "N/A") for p in raw_papers]


def build_citations_workbook(
    audit_trail: Dict,
    raw_papers: Optional[List[Dict]] = None,
    suggested_databases: Optional[List[str]] = None,
) -> Workbook:
    """
    Build an openpyxl Workbook of verified citations from a gatekeeper
    audit trail.

    Args:
        audit_trail: the dict returned by run_evidence_gatekeeper(...)
        raw_papers : optional original search papers (with `source`),
                     used to attach the source database to each row.
                     If not given, we try audit_trail["_raw_papers"].
        suggested_databases: fallback only. Genuine per-paper relevance
                     (evidence_gatekeeper.py's classify_paper_relevance,
                     judged from each paper's own title/abstract) is used
                     whenever present on the paper. This coarser per-database
                     heuristic — is the paper's source database in the
                     dialogue LLM's pre-search suggested_databases guess? —
                     only applies to gatekeeper results generated before
                     domain_relevant existed. Either way, each row is
                     flagged "Relevant" or "Other domain" so off-topic
                     citations are visible without being removed from the
                     export. When neither is available, "N/A".

    Returns:
        openpyxl Workbook (caller saves it to disk or a buffer)
    """
    research   = audit_trail.get("research", {})
    pv         = audit_trail.get("paper_verification", {})
    papers     = pv.get("papers", [])

    # Build a positional list of source databases (index-aligned with papers).
    # Prefer explicitly passed raw_papers; otherwise read from the audit trail.
    if raw_papers:
        source_by_index      = [p.get("source", "N/A") for p in raw_papers]
        also_found_by_index  = [p.get("also_found_in", []) for p in raw_papers]
        pdf_url_by_index     = [p.get("open_access_pdf_url") for p in raw_papers]
    else:
        source_by_index      = _source_list(audit_trail)
        also_found_by_index  = []
        pdf_url_by_index     = []

    wb = Workbook()
    ws = wb.active
    ws.title = "Verified Citations"

    # ---- Styles ----
    title_font   = Font(bold=True, size=14, color="1F3864")
    meta_font    = Font(size=10, color="595959")
    header_font  = Font(bold=True, color="FFFFFF")
    header_fill  = PatternFill("solid", fgColor="1F3864")
    verified_fill   = PatternFill("solid", fgColor="E2EFDA")  # light green
    unverified_fill = PatternFill("solid", fgColor="FCE4E4")  # light red
    notchecked_fill = PatternFill("solid", fgColor="EDEDED")  # light grey (off-topic, not checked)
    thin = Side(style="thin", color="BFBFBF")
    border = Border(left=thin, right=thin, top=thin, bottom=thin)
    wrap_top = Alignment(vertical="top", wrap_text=True)

    # ---- Header block (rows 1-5) ----
    ws["A1"] = "Astra-Pub — Verified Citations"
    ws["A1"].font = title_font

    ws["A2"] = f"Research: {research.get('title', 'N/A')}"
    ws["A2"].font = meta_font

    generated = audit_trail.get("generated_at") or datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    rate = pv.get("verification_rate", "N/A")
    verified_n = pv.get("verified", 0)
    total_n = pv.get("total_papers", len(papers))
    # QA fix V1: off-topic papers are no longer sent to CrossRef ("Not
    # checked"), so the rate is over CHECKED papers. Older audit trails
    # without these keys fall back to the previous all-papers wording.
    checked_n = pv.get("checked")
    if checked_n is not None:
        ws["A3"] = (f"Generated: {generated}    |    Verified: {verified_n}/{checked_n} checked ({rate})"
                    f"    |    Not checked (off-topic): {pv.get('not_checked', 0)}    |    Total: {total_n}")
    else:
        ws["A3"] = f"Generated: {generated}    |    Verified: {verified_n}/{total_n} ({rate})"
    ws["A3"].font = meta_font

    ws["A4"] = "Citations verified against CrossRef (DOI / title, and the first author's surname where both records give one). Papers classified as off-topic for this research question are listed as 'Not checked' (grey) — they were not sent to CrossRef, which is not the same as being unverified. 'Source Database' is where the record was found — a paper confirmed as the same record via a matching DOI across more than one database lists all of them, comma-separated. 'PDF Link', where present, is a legal open-access PDF resolved by Semantic Scholar (only available for papers found via that database) — never a stored copy, just a link to the paper's own legitimate host."
    ws["A4"].font = meta_font

    ws["A5"] = "'Domain Match' shows whether the AI judged THIS PAPER (its own title/abstract) topically relevant to the research question; 'Other domain' rows are kept for full visibility but excluded from the Innovation Score. 'Stance' (matched papers only) shows how the paper actually references the idea — Completed (an existing study doing essentially the same thing), Supports, Contrasts, or Mentions."
    ws["A5"].font = meta_font

    # ---- Table header (row 7) ----
    header_row = 7
    for col_idx, col_name in enumerate(COLUMNS, start=1):
        cell = ws.cell(row=header_row, column=col_idx, value=col_name)
        cell.font = header_font
        cell.fill = header_fill
        cell.border = border
        cell.alignment = Alignment(vertical="center", horizontal="center", wrap_text=True)

    # ---- Build row info for every paper first, so it can be sorted before
    # rendering: matched (relevant) papers first — grouped by stance — then
    # a "LESS RELEVANT" section break, then the other-domain papers. Nothing
    # is dropped, just reordered for a researcher to see what matters first.
    row_infos = []
    for i, p in enumerate(papers, start=1):
        # i is 1-based; the positional source list is 0-based
        source = source_by_index[i - 1] if (i - 1) < len(source_by_index) else "N/A"
        also_found = also_found_by_index[i - 1] if (i - 1) < len(also_found_by_index) else []
        # Display only — a paper confirmed (by DOI) as the same record found
        # via more than one database shows all of them here; `source` itself
        # stays a single value since domain-relevance lookups below key off it.
        source_display = ", ".join([source] + also_found) if also_found else source
        pdf_url = pdf_url_by_index[i - 1] if (i - 1) < len(pdf_url_by_index) else None

        # Prefer the genuine per-paper relevance judgment (evidence_gatekeeper.py's
        # classify_paper_relevance — based on this paper's own title/abstract).
        # Fall back to the coarser per-database heuristic only for gatekeeper
        # results generated before that field existed.
        domain_relevant = p.get("domain_relevant")
        if domain_relevant is not None:
            domain_match = "Relevant" if domain_relevant else "Other domain"
        elif suggested_databases:
            db_id = SOURCE_LABEL_TO_DB_ID.get(source)
            domain_match = "Relevant" if db_id in suggested_databases else "Other domain"
        else:
            domain_match = "N/A"

        stance = p.get("stance", "") if domain_match == "Relevant" else ""

        row_infos.append({
            "paper": p,
            "source": source,
            "source_display": source_display,
            "pdf_url": pdf_url,
            "domain_match": domain_match,
            "stance": stance,
        })

    # Matched first (relevant sorts before not-relevant/unknown), then by
    # stance priority within the matched group. Python's sort is stable, so
    # papers already tied on both keys keep their original search order.
    row_infos.sort(key=lambda ri: (
        0 if ri["domain_match"] == "Relevant" else 1,
        _STANCE_ORDER.get(ri["stance"], 4),
    ))

    # ---- Data rows ----
    row = header_row + 1
    less_relevant_header_written = False
    for i, ri in enumerate(row_infos, start=1):
        p, source_display, domain_match, stance, pdf_url = ri["paper"], ri["source_display"], ri["domain_match"], ri["stance"], ri["pdf_url"]

        # Section break: the first time we hit a non-"Relevant" row, insert a
        # clearly labelled divider so the less-relevant papers are visibly
        # separated, not silently mixed in.
        if domain_match != "Relevant" and not less_relevant_header_written:
            less_relevant_header_written = True
            ws.cell(row=row, column=1, value="LESS RELEVANT").font = Font(bold=True, color="8C6D00")
            ws.merge_cells(start_row=row, start_column=1, end_row=row, end_column=len(COLUMNS))
            ws.cell(row=row, column=1).fill = PatternFill("solid", fgColor="FFF2CC")
            row += 1

        title    = p.get("title", "N/A")
        authors  = ", ".join(p.get("authors", [])) if p.get("authors") else "N/A"
        journal  = p.get("journal", "N/A")
        year     = p.get("year", "N/A")
        doi      = p.get("doi", "N/A")
        v_state  = p.get("verified")
        verified = "Yes" if v_state is True else ("Not checked" if v_state is None else
                    "No (author mismatch)" if p.get("author_match") is False else "No")
        method   = p.get("method", "N/A")

        values = [i, title, authors, journal, year, doi, source_display, domain_match, stance or "N/A", verified, method, "Open PDF" if pdf_url else "N/A"]
        for col_idx, val in enumerate(values, start=1):
            cell = ws.cell(row=row, column=col_idx, value=val)
            cell.border = border
            cell.alignment = wrap_top

        # PDF Link column: a real clickable hyperlink to a legal
        # open-access copy (Semantic Scholar's own resolved URL), not a
        # stored file -- only set when one actually exists.
        if pdf_url:
            pdf_cell = ws.cell(row=row, column=len(COLUMNS))
            pdf_cell.hyperlink = pdf_url
            pdf_cell.font = Font(color="1155CC", underline="single")

        # Shade the whole row green/red by verification status
        fill = verified_fill if v_state is True else (notchecked_fill if v_state is None else unverified_fill)
        for col_idx in range(1, len(COLUMNS) + 1):
            ws.cell(row=row, column=col_idx).fill = fill

        row += 1

    # ---- Column widths ----
    widths = [5, 50, 28, 28, 8, 26, 18, 14, 12, 10, 18, 12]
    for col_idx, w in enumerate(widths, start=1):
        ws.column_dimensions[get_column_letter(col_idx)].width = w

    # Freeze the header row so the table scrolls under it
    ws.freeze_panes = ws.cell(row=header_row + 1, column=1)

    return wb


def save_citations_excel(
    audit_trail: Dict,
    path: str,
    raw_papers: Optional[List[Dict]] = None,
    suggested_databases: Optional[List[str]] = None,
) -> str:
    """Build the workbook and save it to `path`. Returns the path."""
    wb = build_citations_workbook(audit_trail, raw_papers=raw_papers, suggested_databases=suggested_databases)
    wb.save(path)
    return path


def citations_excel_bytes(
    audit_trail: Dict,
    raw_papers: Optional[List[Dict]] = None,
    suggested_databases: Optional[List[str]] = None,
) -> bytes:
    """Build the workbook and return it as raw bytes (for HTTP download)."""
    wb = build_citations_workbook(audit_trail, raw_papers=raw_papers, suggested_databases=suggested_databases)
    buffer = io.BytesIO()
    wb.save(buffer)
    buffer.seek(0)
    return buffer.read()


# ============================================================
# STANDALONE TEST — run `python citation_export.py`
# ============================================================

if __name__ == "__main__":
    # Minimal fake audit trail to prove the Excel generates correctly,
    # without needing the network.
    fake_audit_trail = {
        "generated_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "research": {"title": "Mediterranean Diet and Cardiovascular Risk (TEST)"},
        "_raw_papers": [
            {"title": "Mediterranean diet and CVD outcomes", "source": "PubMed"},
            {"title": "Olive oil RCT on blood pressure",      "source": "Scopus"},
            {"title": "A made-up unverifiable paper",          "source": "Semantic Scholar",
             "open_access_pdf_url": "https://example.org/fake-paper.pdf"},
        ],
        "paper_verification": {
            "total_papers": 3,
            "verified": 2,
            "unverified": 1,
            "verification_rate": "66.7%",
            "papers": [
                {
                    "verified": True, "method": "DOI",
                    "doi": "10.1000/example1",
                    "title": "Mediterranean diet and CVD outcomes",
                    "authors": ["Smith", "Jones"],
                    "journal": "Journal of Nutrition", "year": "2024",
                    "domain_relevant": True, "stance": "Completed",
                },
                {
                    "verified": True, "method": "Title search",
                    "doi": "10.1000/example2",
                    "title": "Olive oil RCT on blood pressure",
                    "authors": ["Garcia"],
                    "journal": "Hypertension", "year": "2023",
                    "domain_relevant": True, "stance": "Supports",
                },
                {
                    "verified": False, "method": "N/A",
                    "doi": "N/A",
                    "title": "A made-up unverifiable paper",
                    "authors": [],
                    "journal": "N/A", "year": "N/A",
                    "domain_relevant": False, "stance": "",
                },
            ],
        },
    }

    out = save_citations_excel(
        fake_audit_trail, "TEST_verified_citations.xlsx",
        raw_papers=fake_audit_trail["_raw_papers"],
        suggested_databases=["pubmed", "scopus"],
    )
    print(f"OK: wrote {out}")
    print("Open it in Excel to verify formatting and data — 'Semantic Scholar' row should show 'Other domain'.")