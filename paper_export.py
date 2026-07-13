"""
ASTRA-PUB: PAPER EXPORT MODULE
Builds an Excel workbook or a RIS (Zotero-importable) file from a
researcher-selected list of papers on the database-selector screen.

Unlike citation_export.py (which exports Evidence-Gatekeeper-verified
citations with verification status), this module exports whatever raw
papers the researcher picked from the live per-database search preview —
no verification step involved.
"""

import io
from datetime import datetime
from typing import Dict, List

from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.utils import get_column_letter

COLUMNS = ["#", "Title", "Authors", "Journal", "Year", "DOI", "Source Database", "Abstract"]


def build_papers_workbook(papers: List[Dict], research_title: str = "") -> Workbook:
    wb = Workbook()
    ws = wb.active
    ws.title = "Selected Papers"

    title_font  = Font(bold=True, size=14, color="1F3864")
    meta_font   = Font(size=10, color="595959")
    header_font = Font(bold=True, color="FFFFFF")
    header_fill = PatternFill("solid", fgColor="1F3864")
    thin        = Side(style="thin", color="BFBFBF")
    border      = Border(left=thin, right=thin, top=thin, bottom=thin)
    wrap_top    = Alignment(vertical="top", wrap_text=True)

    ws["A1"] = "Astra-Pub — Selected Papers"
    ws["A1"].font = title_font
    ws["A2"] = f"Research: {research_title or 'N/A'}"
    ws["A2"].font = meta_font
    ws["A3"] = f"Generated: {datetime.now().strftime('%Y-%m-%d %H:%M:%S')}    |    Papers selected: {len(papers)}"
    ws["A3"].font = meta_font
    ws["A4"] = "Selected by the researcher from the live database search preview. Not yet verified by the Evidence Gatekeeper."
    ws["A4"].font = meta_font

    header_row = 6
    for col_idx, col_name in enumerate(COLUMNS, start=1):
        cell = ws.cell(row=header_row, column=col_idx, value=col_name)
        cell.font = header_font
        cell.fill = header_fill
        cell.border = border
        cell.alignment = Alignment(vertical="center", horizontal="center", wrap_text=True)

    row = header_row + 1
    for i, p in enumerate(papers, start=1):
        values = [
            i,
            p.get("title", "N/A"),
            p.get("authors", "N/A"),
            p.get("journal", "N/A"),
            p.get("year", "N/A"),
            p.get("doi", "N/A"),
            p.get("source", "N/A"),
            p.get("abstract", "") or "",
        ]
        for col_idx, val in enumerate(values, start=1):
            cell = ws.cell(row=row, column=col_idx, value=val)
            cell.border = border
            cell.alignment = wrap_top
        row += 1

    widths = [5, 55, 30, 28, 8, 26, 18, 60]
    for col_idx, w in enumerate(widths, start=1):
        ws.column_dimensions[get_column_letter(col_idx)].width = w

    ws.freeze_panes = ws.cell(row=header_row + 1, column=1)
    return wb


def papers_excel_bytes(papers: List[Dict], research_title: str = "") -> bytes:
    wb = build_papers_workbook(papers, research_title=research_title)
    buffer = io.BytesIO()
    wb.save(buffer)
    buffer.seek(0)
    return buffer.read()


def _ris_authors(authors_str: str) -> List[str]:
    """Best-effort split of a comma-joined author string into RIS AU lines.

    Sources hand us authors as a single string like "Smith J, Doe A et al.".
    We can't reliably reconstruct "Last, First" for every source's naming
    convention, so each comma-separated segment becomes one AU line as-is —
    good enough for a Zotero import to review/clean up, not a substitute for
    a real per-author structured field.
    """
    if not authors_str or authors_str == "N/A":
        return []
    cleaned = authors_str.replace(" et al.", "").strip()
    return [a.strip() for a in cleaned.split(",") if a.strip()]


def build_ris_text(papers: List[Dict]) -> str:
    lines = []
    for p in papers:
        lines.append("TY  - JOUR")
        title = p.get("title", "").strip()
        if title:
            lines.append(f"TI  - {title}")
        for author in _ris_authors(p.get("authors", "")):
            lines.append(f"AU  - {author}")
        journal = p.get("journal", "")
        if journal and journal != "N/A":
            lines.append(f"JO  - {journal}")
        year = p.get("year", "")
        if year and year != "N/A":
            lines.append(f"PY  - {year}")
        doi = p.get("doi", "")
        if doi and doi != "N/A":
            lines.append(f"DO  - {doi}")
        source = p.get("source", "")
        if source:
            lines.append(f"DB  - {source}")
        abstract = (p.get("abstract", "") or "").strip()
        if abstract:
            # RIS is line-based (one tag per line) — collapse any embedded
            # newlines so the abstract doesn't get split into stray tags.
            lines.append(f"AB  - {' '.join(abstract.split())}")
        lines.append("ER  - ")
        lines.append("")
    return "\n".join(lines)


def ris_bytes(papers: List[Dict]) -> bytes:
    return build_ris_text(papers).encode("utf-8")
