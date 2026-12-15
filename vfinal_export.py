"""
ASTRA-PUB: vFINAL EXCEL EXPORT MODULE — Objective 4
Generates the "single source of truth" workbook for a systematic review.

Per the thesis (Objective 4), the vFINAL Excel unifies THREE things in one file:
    1. Screening  — every record + title/abstract & full-text decisions + reasons
    2. Access     — full-text access status for each record
    3. Extraction — the data extracted from each INCLUDED study (studies x fields)

The workbook is self-documenting: a header block on each sheet records the
research title, generation timestamp, and counts so an examiner can read the
file standalone. Structure and styling deliberately mirror citation_export.py
so the two deliverables look consistent.

Three exposed functions (same shape as citation_export.py):
    build_vfinal_workbook(payload)            -> openpyxl Workbook
    save_vfinal_excel(payload, path)          -> path        (for local testing)
    vfinal_excel_bytes(payload)               -> bytes       (for HTTP download)

`payload` is a plain dict (JSON-serialisable) with this shape — every part
optional so the file still generates from partial data:

    {
      "research":   {"title": "...", "review_type": "..."},
      "screening":  [                       # one dict per record
          {"id": 1, "citation": "...", "source": "PubMed",
           "ta_decision": "Include"|"Exclude"|"",
           "ft_decision": "Include"|"Exclude"|"",
           "exclusion_reason": "..."},
          ...
      ],
      "access":     [                       # one dict per record (usually included ones)
          {"id": 1, "citation": "...",
           "access_status": "Open access"|"Via library"|"Requested"|"Unavailable"|"",
           "source_url": "...", "date_obtained": "..."},
          ...
      ],
      "extraction": {                        # the studies x fields table
          "fields": ["Study design", "Sample size", ...],   # column names (after the fixed ones)
          "studies": [
              {"id": 1, "citation": "...", "values": {"Study design": "RCT", ...}},
              ...
          ]
      }
    }
"""

import io
from datetime import datetime
from typing import Dict, List, Optional

from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.utils import get_column_letter


# ============================================================
# SHARED STYLE HELPERS (kept identical in spirit to citation_export.py)
# ============================================================

TITLE_FONT   = Font(bold=True, size=14, color="1F3864")
META_FONT    = Font(size=10, color="595959")
HEADER_FONT  = Font(bold=True, color="FFFFFF")
HEADER_FILL  = PatternFill("solid", fgColor="1F3864")
INCLUDE_FILL = PatternFill("solid", fgColor="E2EFDA")  # light green
EXCLUDE_FILL = PatternFill("solid", fgColor="FCE4E4")  # light red
_THIN        = Side(style="thin", color="BFBFBF")
BORDER       = Border(left=_THIN, right=_THIN, top=_THIN, bottom=_THIN)
WRAP_TOP     = Alignment(vertical="top", wrap_text=True)
HEADER_ALIGN = Alignment(vertical="center", horizontal="center", wrap_text=True)


def _write_header_block(ws, title_text: str, research_title: str, meta_line: str, note_line: str):
    """Write the self-documenting 4-row header block (rows 1-4) on a sheet."""
    ws["A1"] = title_text
    ws["A1"].font = TITLE_FONT

    ws["A2"] = f"Research: {research_title}"
    ws["A2"].font = META_FONT

    ws["A3"] = meta_line
    ws["A3"].font = META_FONT

    ws["A4"] = note_line
    ws["A4"].font = META_FONT


def _write_table_header(ws, columns: List[str], header_row: int):
    """Write a styled table-header row."""
    for col_idx, col_name in enumerate(columns, start=1):
        cell = ws.cell(row=header_row, column=col_idx, value=col_name)
        cell.font = HEADER_FONT
        cell.fill = HEADER_FILL
        cell.border = BORDER
        cell.alignment = HEADER_ALIGN


def _set_widths(ws, widths: List[int]):
    for col_idx, w in enumerate(widths, start=1):
        ws.column_dimensions[get_column_letter(col_idx)].width = w


def _decision_fill(decision: str) -> Optional[PatternFill]:
    """Green for include, red for exclude, None otherwise."""
    d = (decision or "").strip().lower()
    if d.startswith("include"):
        return INCLUDE_FILL
    if d.startswith("exclude"):
        return EXCLUDE_FILL
    return None


# ============================================================
# SHEET 1 — SCREENING
# ============================================================

SCREENING_COLUMNS = [
    "#",
    "Citation",
    "Source Database",
    "Title/Abstract Decision",
    "Full-Text Decision",
    "Exclusion Reason",
]


def _build_screening_sheet(ws, research_title: str, screening: List[Dict], generated: str,
                           standard: str = "PRISMA 2020", counts: Optional[Dict] = None):
    n = len(screening)
    included = sum(
        1 for r in screening
        if (r.get("ft_decision") or "").strip().lower().startswith("include")
    )
    _write_header_block(
        ws,
        "Astra-Pub — vFINAL: Screening Log",
        research_title,
        f"Generated: {generated}    |    Records: {n}    |    Included after full-text: {included}",
        f"Title/abstract then full-text screening decisions per {standard}. Rows shaded by full-text decision.",
    )
    # Say what this log does not contain, so it is never read as complete.
    if counts:
        total, listed = counts.get("excluded_full_text", 0), counts.get("listed_full_text", 0)
        ws["A5"] = (
            f"Full-text exclusions listed: {listed} of {total}"
            + (" (INCOMPLETE: add the rest on the screening step)" if listed < total else "")
            + f". Records excluded at title/abstract ({counts.get('excluded_title_abstract', 0)}) are counted, not listed."
        )
        ws["A5"].font = META_FONT

    header_row = 6
    _write_table_header(ws, SCREENING_COLUMNS, header_row)

    row = header_row + 1
    for i, rec in enumerate(screening, start=1):
        values = [
            rec.get("id", i),
            rec.get("citation", "N/A"),
            rec.get("source", "N/A"),
            rec.get("ta_decision", ""),
            rec.get("ft_decision", ""),
            rec.get("exclusion_reason", ""),
        ]
        for col_idx, val in enumerate(values, start=1):
            cell = ws.cell(row=row, column=col_idx, value=val)
            cell.border = BORDER
            cell.alignment = WRAP_TOP

        # Shade row by the most advanced decision available (full-text wins, else title/abstract)
        fill = _decision_fill(rec.get("ft_decision")) or _decision_fill(rec.get("ta_decision"))
        if fill:
            for col_idx in range(1, len(SCREENING_COLUMNS) + 1):
                ws.cell(row=row, column=col_idx).fill = fill
        row += 1

    _set_widths(ws, [5, 50, 18, 22, 20, 36])
    ws.freeze_panes = ws.cell(row=header_row + 1, column=1)


# ============================================================
# SHEET 2 — ACCESS
# ============================================================

ACCESS_COLUMNS = [
    "#",
    "Citation",
    "Access Status",
    "Source / URL",
    "Date Obtained",
]


def _build_access_sheet(ws, research_title: str, access: List[Dict], generated: str):
    n = len(access)
    obtained = sum(
        1 for r in access
        if (r.get("access_status") or "").strip().lower() in ("open access", "via library", "obtained")
    )
    _write_header_block(
        ws,
        "Astra-Pub — vFINAL: Full-Text Access",
        research_title,
        f"Generated: {generated}    |    Records tracked: {n}    |    Full text obtained: {obtained}",
        "Full-text access status for each record. Part of the vFINAL single source of truth (access data).",
    )

    header_row = 6
    _write_table_header(ws, ACCESS_COLUMNS, header_row)

    row = header_row + 1
    for i, rec in enumerate(access, start=1):
        values = [
            rec.get("id", i),
            rec.get("citation", "N/A"),
            rec.get("access_status", ""),
            rec.get("source_url", ""),
            rec.get("date_obtained", ""),
        ]
        for col_idx, val in enumerate(values, start=1):
            cell = ws.cell(row=row, column=col_idx, value=val)
            cell.border = BORDER
            cell.alignment = WRAP_TOP

        status = (rec.get("access_status") or "").strip().lower()
        if status in ("open access", "via library", "obtained"):
            fill = INCLUDE_FILL
        elif status == "unavailable":
            fill = EXCLUDE_FILL
        else:
            fill = None
        if fill:
            for col_idx in range(1, len(ACCESS_COLUMNS) + 1):
                ws.cell(row=row, column=col_idx).fill = fill
        row += 1

    _set_widths(ws, [5, 50, 18, 40, 16])
    ws.freeze_panes = ws.cell(row=header_row + 1, column=1)


# ============================================================
# SHEET 3 — EXTRACTION (studies x fields)
# ============================================================

EXTRACTION_FIXED = ["#", "Citation"]


def _build_extraction_sheet(ws, research_title: str, extraction: Dict, generated: str,
                            is_scoping: bool = False,
                            is_umbrella: bool = False):
    fields  = extraction.get("fields", []) or []
    studies = extraction.get("studies", []) or []

    columns = EXTRACTION_FIXED + list(fields)

    # Scoping reviews chart characteristics rather than extract data for
    # synthesis, so the data sheet is labelled "Charting" for them (the sheet
    # NAME stays "Extraction" so existing references/templates are unaffected).
    noun = "Charting" if is_scoping else "Data Extraction"
    field_label = "Charting fields" if is_scoping else "Extraction fields"
    # Unit of inclusion by review type: a scoping review charts "sources", an
    # umbrella review's unit is the included "reviews", everything else extracts
    # from "studies".
    unit_plural   = "sources" if is_scoping else "reviews" if is_umbrella else "studies"
    unit_singular = "review"  if is_umbrella else "study"
    subtitle = ("Key characteristics charted from each included source (sources x fields). The core charting table."
                if is_scoping else
                f"Data extracted from each included {unit_singular} ({unit_plural} x fields). The core extraction table.")
    _write_header_block(
        ws,
        f"Astra-Pub — vFINAL: {noun}",
        research_title,
        f"Generated: {generated}    |    Included {unit_plural}: {len(studies)}    |    {field_label}: {len(fields)}",
        subtitle,
    )

    header_row = 6
    _write_table_header(ws, columns, header_row)

    row = header_row + 1
    for i, study in enumerate(studies, start=1):
        vals = study.get("values", {}) or {}
        row_values = [study.get("id", i), study.get("citation", "N/A")]
        for f in fields:
            row_values.append(vals.get(f, ""))
        for col_idx, val in enumerate(row_values, start=1):
            cell = ws.cell(row=row, column=col_idx, value=val)
            cell.border = BORDER
            cell.alignment = WRAP_TOP
        row += 1

    # Fixed columns get fixed widths; each dynamic field column a sensible default
    widths = [5, 44] + [26] * len(fields)
    _set_widths(ws, widths)
    ws.freeze_panes = ws.cell(row=header_row + 1, column=3)  # freeze # + Citation


# ============================================================
# WORKBOOK BUILDER
# ============================================================

def build_vfinal_workbook(payload: Dict) -> Workbook:
    """
    Build the multi-sheet vFINAL workbook from a payload dict.
    All sections optional — missing sections produce an empty (header-only) sheet.
    """
    research = payload.get("research", {}) or {}
    research_title = research.get("title", "N/A")
    generated = payload.get("generated_at") or datetime.now().strftime("%Y-%m-%d %H:%M:%S")

    # Reporting standard + review-type wording. The standard is supplied by the
    # frontend (typeMeta.checklist, e.g. "PRISMA-ScR 2018"); the default keeps the
    # historical "PRISMA 2020" so partial payloads still generate. Scoping reviews
    # chart rather than extract, so the data sheet is labelled "Charting".
    standard = research.get("standard") or "PRISMA 2020"
    _rt = (research.get("review_type") or "").lower()
    is_scoping  = "scoping" in _rt
    is_umbrella = "umbrella" in _rt

    screening  = payload.get("screening", []) or []
    access     = payload.get("access", []) or []
    extraction = payload.get("extraction", {}) or {}

    wb = Workbook()

    # First sheet (reuse the default active sheet) = Screening
    ws_screen = wb.active
    ws_screen.title = "Screening"
    _build_screening_sheet(ws_screen, research_title, screening, generated, standard, research.get("screening_counts"))

    # Second sheet = Access
    ws_access = wb.create_sheet(title="Access")
    _build_access_sheet(ws_access, research_title, access, generated)

    # Third sheet = Extraction
    ws_extract = wb.create_sheet(title="Extraction")
    _build_extraction_sheet(ws_extract, research_title, extraction, generated, is_scoping, is_umbrella)

    return wb


def save_vfinal_excel(payload: Dict, path: str) -> str:
    """Build the workbook and save it to `path`. Returns the path."""
    wb = build_vfinal_workbook(payload)
    wb.save(path)
    return path


def vfinal_excel_bytes(payload: Dict) -> bytes:
    """Build the workbook and return it as raw bytes (for HTTP download)."""
    wb = build_vfinal_workbook(payload)
    buffer = io.BytesIO()
    wb.save(buffer)
    buffer.seek(0)
    return buffer.read()


# ============================================================
# STANDALONE TEST — run `python vfinal_export.py`
# ============================================================

if __name__ == "__main__":
    fake_payload = {
        "generated_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "research": {
            "title": "The Effect of Mediterranean Diet on Cardiovascular Disease Risk in Adults (TEST)",
            "review_type": "Systematic Review",
        },
        "screening": [
            {"id": 1, "citation": "Smith et al., 2022", "source": "PubMed",
             "ta_decision": "Include", "ft_decision": "Include", "exclusion_reason": ""},
            {"id": 2, "citation": "Garcia et al., 2021", "source": "Scopus",
             "ta_decision": "Include", "ft_decision": "Exclude", "exclusion_reason": "No control group"},
            {"id": 3, "citation": "Jones et al., 2020", "source": "Semantic Scholar",
             "ta_decision": "Exclude", "ft_decision": "", "exclusion_reason": "Animal study"},
            {"id": 4, "citation": "Rossi et al., 2023", "source": "PubMed",
             "ta_decision": "Include", "ft_decision": "Include", "exclusion_reason": ""},
        ],
        "access": [
            {"id": 1, "citation": "Smith et al., 2022", "access_status": "Open access",
             "source_url": "https://doi.org/10.1000/ex1", "date_obtained": "2026-01-15"},
            {"id": 2, "citation": "Garcia et al., 2021", "access_status": "Via library",
             "source_url": "EUC library", "date_obtained": "2026-01-16"},
            {"id": 4, "citation": "Rossi et al., 2023", "access_status": "Requested",
             "source_url": "Interlibrary loan", "date_obtained": ""},
        ],
        "extraction": {
            "fields": ["Study design", "Sample size", "Population", "Intervention",
                       "Comparator", "Primary outcome", "Key findings"],
            "studies": [
                {"id": 1, "citation": "Smith et al., 2022", "values": {
                    "Study design": "RCT", "Sample size": "240",
                    "Population": "Adults 40-70 with CVD risk",
                    "Intervention": "Mediterranean diet",
                    "Comparator": "Standard low-fat diet",
                    "Primary outcome": "LDL cholesterol",
                    "Key findings": "LDL reduced by 12% at 12 months"}},
                {"id": 4, "citation": "Rossi et al., 2023", "values": {
                    "Study design": "Prospective cohort", "Sample size": "1,150",
                    "Population": "Adults 45-65",
                    "Intervention": "High Mediterranean diet adherence",
                    "Comparator": "Low adherence",
                    "Primary outcome": "Systolic blood pressure",
                    "Key findings": "5 mmHg lower SBP in high-adherence group"}},
            ],
        },
    }

    out = save_vfinal_excel(fake_payload, "TEST_AstraPub_vFINAL.xlsx")
    print(f"OK: wrote {out}")
    print("Open it in Excel — confirm 3 sheets: Screening, Access, Extraction.")