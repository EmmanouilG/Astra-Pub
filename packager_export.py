"""
ASTRA-PUB: PUBLICATION PACKAGER EXPORT MODULE — Objective 7
Converts the content produced by publication_packager.run_publication_packager()
into downloadable files.

run_publication_packager() returns result["files"] with:
    manuscript       -> Markdown string  -> .docx
    cover_letter     -> Markdown string  -> .docx
    author_checklist -> Markdown string  -> .pdf   (added later)
    flow_diagram     -> dict             -> .png   (added later)

This module starts with the Markdown -> .docx converter (manuscript + cover letter).
It deliberately mirrors the shape of vfinal_export.py / citation_export.py:
    build_docx_from_markdown(md, title)  -> docx Document
    save_docx(md, path, title)           -> path    (local testing)
    docx_bytes_from_markdown(md, title)  -> bytes    (HTTP download)
plus a __main__ standalone test (run `python packager_export.py`).

The markdown handled is what publication_packager.py emits:
  # / ## / ### headings, **bold**, "- " bullets, ``` code fences,
  | pipe | tables |, --- horizontal rules, and plain paragraphs.
"""

import io
import re
import textwrap
from typing import List
from datetime import datetime

from docx import Document
from docx.shared import Pt, RGBColor
from docx.enum.text import WD_ALIGN_PARAGRAPH


# Resolution of the exported figures. Journals commonly ask for at least 300 dpi
# (PLOS ONE: 300-600).
FIGURE_DPI = 300


# ============================================================
# INLINE FORMATTING (**bold**)
# ============================================================

_BOLD_RE = re.compile(r"\*\*(.+?)\*\*")


def _add_runs_with_bold(paragraph, text: str):
    """Add `text` to a paragraph, rendering **bold** spans as bold runs."""
    pos = 0
    for m in _BOLD_RE.finditer(text):
        if m.start() > pos:
            paragraph.add_run(text[pos:m.start()])
        run = paragraph.add_run(m.group(1))
        run.bold = True
        pos = m.end()
    if pos < len(text):
        paragraph.add_run(text[pos:])


# ============================================================
# MARKDOWN -> DOCX
# ============================================================

def build_docx_from_markdown(markdown: str, title: str = "Astra-Pub Document") -> Document:
    """
    Convert a Markdown string into a python-docx Document.
    Handles headings, bold, bullets, code fences, pipe tables, and rules.
    """
    doc = Document()

    # Set a sensible default body font
    style = doc.styles["Normal"]
    style.font.name = "Calibri"
    style.font.size = Pt(11)

    lines = (markdown or "").split("\n")
    i = 0
    n = len(lines)

    while i < n:
        line = lines[i]
        stripped = line.strip()

        # Blank line -> skip (paragraph spacing handles separation)
        if stripped == "":
            i += 1
            continue

        # Horizontal rule (---) -> a thin spacer paragraph
        if stripped == "---":
            doc.add_paragraph()
            i += 1
            continue

        # Code fence ``` ... ```
        if stripped.startswith("```"):
            code_lines: List[str] = []
            i += 1
            while i < n and not lines[i].strip().startswith("```"):
                code_lines.append(lines[i])
                i += 1
            i += 1  # skip closing fence
            p = doc.add_paragraph()
            run = p.add_run("\n".join(code_lines))
            run.font.name = "Consolas"
            run.font.size = Pt(9)
            continue

        # Pipe table — a block of consecutive lines starting with '|'
        if stripped.startswith("|"):
            table_lines = []
            while i < n and lines[i].strip().startswith("|"):
                table_lines.append(lines[i].strip())
                i += 1
            _add_markdown_table(doc, table_lines)
            continue

        # Headings
        if stripped.startswith("### "):
            h = doc.add_heading(level=3)
            _add_runs_with_bold(h, stripped[4:])
            i += 1
            continue
        if stripped.startswith("## "):
            h = doc.add_heading(level=2)
            _add_runs_with_bold(h, stripped[3:])
            i += 1
            continue
        if stripped.startswith("# "):
            h = doc.add_heading(level=1)
            _add_runs_with_bold(h, stripped[2:])
            i += 1
            continue

        # Bullet ("- ")
        if stripped.startswith("- "):
            p = doc.add_paragraph(style="List Bullet")
            _add_runs_with_bold(p, stripped[2:])
            i += 1
            continue

        # Plain paragraph
        p = doc.add_paragraph()
        _add_runs_with_bold(p, stripped)
        i += 1

    return doc


def _add_markdown_table(doc: Document, table_lines: List[str]):
    """
    Render a block of markdown pipe-table lines into a docx table.
    Skips the separator row (|---|---|).
    """
    # Parse each row into cells
    rows = []
    for ln in table_lines:
        # Strip leading/trailing pipe then split
        inner = ln.strip().strip("|")
        cells = [c.strip() for c in inner.split("|")]
        # Skip separator rows like |---|---|
        if all(set(c) <= set("-: ") and c != "" for c in cells):
            continue
        if all(c == "" for c in cells):
            continue
        rows.append(cells)

    if not rows:
        return

    ncols = max(len(r) for r in rows)
    table = doc.add_table(rows=0, cols=ncols)
    table.style = "Light Grid Accent 1"

    for r_idx, cells in enumerate(rows):
        row_cells = table.add_row().cells
        for c_idx in range(ncols):
            text = cells[c_idx] if c_idx < len(cells) else ""
            para = row_cells[c_idx].paragraphs[0]
            _add_runs_with_bold(para, text)
            # Bold the header row
            if r_idx == 0:
                for run in para.runs:
                    run.bold = True


# ============================================================
# PUBLIC API (mirrors vfinal_export.py shape)
# ============================================================

def save_docx(markdown: str, path: str, title: str = "Astra-Pub Document") -> str:
    """Build the .docx and save it to `path`. Returns the path."""
    doc = build_docx_from_markdown(markdown, title)
    doc.save(path)
    return path


def docx_bytes_from_markdown(markdown: str, title: str = "Astra-Pub Document") -> bytes:
    """Build the .docx and return it as raw bytes (for HTTP download)."""
    doc = build_docx_from_markdown(markdown, title)
    buffer = io.BytesIO()
    doc.save(buffer)
    buffer.seek(0)
    return buffer.read()


# ============================================================
# RESEARCHER-WRITTEN CONTENT -> MARKDOWN
# Converts what the researcher actually wrote/checked in the reporting step
# (Step 11-12) into the same markdown/dict shapes the functions above
# expect, so downloads reflect their real content instead of a fresh,
# independent AI draft that never saw their edits.
# ============================================================

MANUSCRIPT_SECTION_ORDER = [
    ("title", None),  # used as the doc title, not a heading
    ("abstract", "Abstract"),
    ("introduction", "Introduction"),
    ("methods", "Methods"),
    ("results", "Results"),
    ("discussion", "Discussion"),
    ("conclusion", "Conclusion"),
    ("references", "References"),
    ("appendices", "Appendices / Supplementary"),
]


def _to_complete(what: str) -> str:
    return f"[To be completed by the authors: {what}]"


def _author_block(authors: list) -> str:
    """Title-page details under the manuscript title (ICMJE: authors, degrees,
    affiliations, corresponding author with contact details)."""
    lines = []
    for a in authors:
        name = ", ".join(x for x in ((a.get("name") or "").strip(), (a.get("degrees") or "").strip()) if x)
        details = [(a.get("affiliation") or "").strip() or _to_complete("affiliation")]
        if (a.get("orcid") or "").strip():
            details.append("ORCID " + a["orcid"].strip())
        lines.append(f"**{name}** – " + "; ".join(details))
    if not lines:
        lines.append(_to_complete("author names, degrees and affiliations"))
    corresponding = next((a for a in authors if a.get("corresponding")), None)
    contact = ((corresponding or {}).get("contact") or "").strip()
    lines.append("**Corresponding author:** " + (
        f"{(corresponding.get('name') or '').strip()}, {contact}" if contact
        else _to_complete("corresponding author and contact details")))
    return "\n\n".join(lines)


def markdown_from_declarations(statements: list) -> str:
    """The Declarations section. A required statement the researcher has not
    written stays visible as a marker; it is never filled in for them."""
    parts = ["## Declarations"]
    for s in statements:
        heading = (s.get("heading") or "").strip()
        text = (s.get("text") or "").strip() or _to_complete(heading.lower() if heading != "Use of AI tools" else "use of AI tools")
        parts.append(f"### {heading}\n\n{text}")
    return "\n\n".join(parts)


def markdown_from_manuscript_sections(sections: dict, declarations: dict = None) -> str:
    """Builds a single markdown document from the researcher's section texts,
    in standard manuscript order. Missing/empty sections are skipped.
    `declarations` ({"authors": [...], "statements": [{"heading","text"}]})
    adds the author details under the title and a Declarations section before
    the references; without it the output is the sections alone."""
    sections = sections or {}
    parts = []
    title = (sections.get("title") or "").strip()
    if title:
        parts.append(f"# {title}")
    statements = (declarations or {}).get("statements") or []
    if declarations is not None:
        parts.append(_author_block((declarations or {}).get("authors") or []))
    for key, heading in MANUSCRIPT_SECTION_ORDER:
        if key == "title":
            continue
        if key == "references" and statements:
            parts.append(markdown_from_declarations(statements))
        text = (sections.get(key) or "").strip()
        if text:
            parts.append(f"## {heading}\n\n{text}")
    return "\n\n".join(parts)


def markdown_from_checklist(items: list, is_rct: bool = False, checklist_name: str = None) -> str:
    """Builds checklist markdown ("- [x] item") from the researcher's
    actually-confirmed checklist items. checklist_name (e.g. "PRISMA 2020 +
    MOOSE", "PRISMA-ScR 2018") takes precedence when given — it's the
    research type's actual declared standard, from RESEARCH_TYPES in
    router.py. Falls back to the is_rct binary (PRISMA 2020 / SPIRIT 2025)
    only when no checklist_name is supplied, preserving old call sites."""
    items = items or []
    title = f"{checklist_name} Author Checklist" if checklist_name else (
        "SPIRIT 2025 Author Checklist" if is_rct else "PRISMA 2020 Author Checklist"
    )
    lines = [f"# {title}", ""]
    for item in items:
        lines.append(f"- [x] {item}")
    return "\n".join(lines)


def markdown_from_full_checklist(items: list, checklist_name: str = None) -> str:
    """Render the FULL checklist with each item's status (addressed or not), not
    only the ticked items, so an editor sees every item. `items` is a list of
    {"item": N, "label": str, "checked": bool}. markdown_from_checklist
    (ticked-only) stays for older payloads without per-item status."""
    items = items or []
    title = f"{checklist_name} Author Checklist" if checklist_name else "PRISMA 2020 Author Checklist"
    # Items flagged optional (e.g. PRISMA-ScR 12 & 16 — critical appraisal — for a
    # scoping review, which performs no appraisal) are conditional "if done"
    # items: when not addressed they are Not Applicable, NOT missing. Count and
    # render them separately so the PDF never frames a complete review as short.
    # Payloads without the `optional` key (every non-scoping type, and older
    # scoping payloads) behave exactly as before.
    optional_items = [it for it in items if it.get("optional")]
    applicable = [it for it in items if not it.get("optional")]
    if optional_items:
        done = sum(1 for it in applicable if it.get("checked"))
        na_nums = ", ".join(str(it.get("item")) for it in optional_items if it.get("item") not in (None, ""))
        count_line = (
            f"{done} of {len(applicable)} applicable items addressed "
            f"({len(optional_items)} optional, N/A for this review type"
            + (f": items {na_nums}" if na_nums else "") + ")."
        )
    else:
        done = sum(1 for it in items if it.get("checked"))
        count_line = f"{done} of {len(items)} items addressed."
    lines = [f"# {title}", "", count_line, ""]
    for it in items:
        num = it.get("item")
        prefix = f"{num}. " if num not in (None, "") else ""
        if it.get("optional") and not it.get("checked"):
            box = "[N/A]"
            suffix = " (optional — not required for this review type)"
        else:
            box = "[x]" if it.get("checked") else "[ ]"
            suffix = ""
        lines.append(f"- {box} {prefix}{it.get('label', '')}{suffix}")
    return "\n".join(lines)


def flow_dict_from_numbers(flow: dict, is_rct: bool = False, is_cohort: bool = False, checklist_name: str = "PRISMA 2020", completed: bool = False) -> dict:
    """Builds the {type, standard, stages: [...]} shape flow_diagram_png_bytes
    expects. The shared 3-phase identification/screening/included (PRISMA 2020)
    flow (same box structure) is used by SR, Meta-Analysis, Scoping Review,
    and Umbrella Review alike — only the reporting-standard label differs
    (PRISMA 2020 / PRISMA 2020 + MOOSE / PRISMA-ScR 2018 / PRIOR 2022), so the
    caller passes the correct name in via checklist_name rather than this
    function hardcoding "PRISMA 2020" for all four. The RCT's planned
    enrollment/randomisation/allocation/follow-up/analysis participant flow
    (a *planned/target* flow, since the trial hasn't been conducted yet), or
    STROBE 2007's eligibility/enrolment/follow-up/analysis flow for Cohort
    Studies (split into exposed/unexposed groups throughout) are unaffected."""
    flow = flow or {}

    def n(*keys):
        # Accept several key spellings and return the first present value. The
        # reporting UI sends camelCase (duplicatesRemoved, excludedAbstract,
        # fullTextAssessed, excludedFullText); older/snake_case keys are kept as
        # fallbacks. Without this, those boxes rendered "[N]" in the flow diagram.
        for key in keys:
            v = flow.get(key)
            if v not in (None, ""):
                return v
        return "[N]"

    def num(*keys):
        # Numeric reader (0 when absent) for the two-arm identification maths.
        for key in keys:
            v = flow.get(key)
            if isinstance(v, bool):
                continue
            if isinstance(v, (int, float)):
                return int(v)
            if isinstance(v, str) and v.strip().lstrip("-").isdigit():
                return int(v.strip())
        return 0

    if is_cohort:
        return {
            "type": "STROBE 2007",
            "standard": "Participant Flow",
            "stages": [
                {"label": "Eligibility", "boxes": [
                    {"label": "Assessed for eligibility", "count": n("assessedEligibility")},
                    {"label": "Excluded — did not meet eligibility criteria", "count": n("excludedIneligible")},
                ]},
                {"label": "Enrolment", "boxes": [
                    {"label": "Enrolled — exposed group", "count": n("enrolledExposed")},
                    {"label": "Enrolled — unexposed group", "count": n("enrolledUnexposed")},
                ]},
                {"label": "Follow-Up", "boxes": [
                    {"label": "Lost to follow-up — exposed group", "count": n("lostFollowUpExposed")},
                    {"label": "Lost to follow-up — unexposed group", "count": n("lostFollowUpUnexposed")},
                ]},
                {"label": "Analysis", "boxes": [
                    {"label": "Analysed — exposed group", "count": n("analysedExposed")},
                    {"label": "Analysed — unexposed group", "count": n("analysedUnexposed")},
                ]},
            ],
        }

    if is_rct:
        # A protocol (SPIRIT) reports a PLANNED/target flow; a COMPLETED trial
        # (CONSORT, completed=True) reports the ACTUAL participant flow.
        return {
            "type": "Participant",
            "standard": "CONSORT 2025 — completed trial" if completed else "SPIRIT 2025 protocol — planned/target flow",
            "stages": [
                {"label": "Enrollment", "boxes": [
                    {"label": ("Assessed for eligibility" if completed else "Planned to be assessed for eligibility"), "count": n("assessedEligibility")},
                    {"label": ("Excluded before randomisation" if completed else "Planned exclusions before randomisation"), "count": n("excludedPreRandomisation")},
                ]},
                {"label": "Randomisation", "boxes": [
                    {"label": ("Randomised" if completed else "Planned to be randomised"), "count": n("randomised")},
                ]},
                {"label": "Allocation", "boxes": [
                    {"label": "Allocated — intervention arm", "count": n("allocatedIntervention")},
                    {"label": "Allocated — comparator arm", "count": n("allocatedComparator")},
                ]},
                {"label": "Follow-Up", "boxes": [
                    # A completed trial (CONSORT Item 22) must show exclusions AFTER
                    # randomisation per arm with reasons; a protocol has none yet.
                    *([
                        {"label": "Excluded after randomisation — intervention arm", "count": n("excludedPostRandomisationIntervention")},
                        {"label": "Excluded after randomisation — comparator arm", "count": n("excludedPostRandomisationComparator")},
                    ] if completed else []),
                    {"label": ("Lost to follow-up — intervention arm" if completed else "Anticipated loss — intervention arm"), "count": n("lostFollowUpIntervention")},
                    {"label": ("Lost to follow-up — comparator arm" if completed else "Anticipated loss — comparator arm"), "count": n("lostFollowUpComparator")},
                ]},
                {"label": "Analysis", "boxes": [
                    {"label": ("Analysed — intervention arm" if completed else "Planned to be analysed — intervention arm"), "count": n("analysedIntervention")},
                    {"label": ("Analysed — comparator arm" if completed else "Planned to be analysed — comparator arm"), "count": n("analysedComparator")},
                ]},
            ],
        }

    # An umbrella review's unit of inclusion is the included REVIEWS (PRIOR 2022),
    # not primary studies; checklist_name is "PRIOR 2022" only for umbrella reviews.
    unit         = "Reviews" if "PRIOR" in (checklist_name or "") else "Studies"
    registers    = num("identifiedRegisters", "identified_registers")
    total_ident  = num("identified")
    other_ident  = num("otherMethodsIdentified", "identified_other")
    db_included  = num("included")
    other_incl   = num("otherMethodsIncluded", "included_other")

    # Layout follows the PRISMA 2020 flow-diagram template (Page et al. 2021,
    # Fig 1; box text as listed in Haddaway et al. 2022, PMC8958186, Table 1):
    # phases Identification / Screening / Included — there is NO "Eligibility"
    # phase in the 2020 template; retrieval and eligibility sit in Screening.
    # Identification: databases (+ registers when searched), then the records
    # removed before screening (duplicates; marked ineligible by automation
    # tools; removed for other reasons — the last two only when > 0).
    ident_boxes = [{"label": "Records identified from databases", "count": max(0, total_ident - registers)}]
    if registers > 0:
        ident_boxes.append({"label": "Records identified from registers", "count": registers})
    if other_ident > 0:
        ident_boxes.append({"label": "Records identified via other methods", "count": other_ident,
                            "note": "Websites / organisations / citation searching"})
    ident_boxes.append({"label": "Duplicate records removed",
                        "count": n("duplicatesRemoved", "duplicates_removed")})
    automation = num("removedAutomation", "removed_automation")
    removed_other = num("removedOther", "removed_other")
    if automation > 0:
        ident_boxes.append({"label": "Records marked as ineligible by automation tools", "count": automation})
    if removed_other > 0:
        ident_boxes.append({"label": "Records removed for other reasons", "count": removed_other})

    # Included: one box normally; when the other-methods arm fed in, show the
    # two arms merging into a total (the arithmetic the flow diagram must reconcile).
    if other_incl > 0:
        included_boxes = [
            {"label": f"{unit} included from databases/registers", "count": db_included},
            {"label": f"{unit} included from other methods", "count": other_incl},
            {"label": f"Total {unit.lower()} included in review", "count": db_included + other_incl},
        ]
    else:
        included_boxes = [
            {"label": ("Reviews included" if unit == "Reviews" else "Studies included in review"),
             "count": n("included")},
        ]

    # Screening: records screened -> excluded; reports sought for retrieval ->
    # not retrieved; reports assessed for eligibility -> excluded WITH REASONS.
    # Sought and not-retrieved are always shown (as in the template), even at 0.
    reasons = flow.get("exclusion_reasons") or flow.get("exclusionReasons") or []
    if isinstance(reasons, str):
        reasons = [reasons]
    # The template box lists "Reason (n = ...)": keep each reason's label and
    # count (the text before any ": study list") so it fits inside the box.
    reasons = [str(r).split(":")[0].strip() for r in reasons if str(r).strip()]
    reason_note = ("Reasons: " + "; ".join(reasons)) if reasons else "Reasons not recorded"
    if len(reason_note) > 85:
        reason_note = reason_note[:82].rstrip() + "..."
    sought = num("screened") - num("excludedAbstract", "excluded_title")
    screening_boxes = [
        {"label": "Records screened", "count": n("screened")},
        {"label": "Records excluded", "count": n("excludedAbstract", "excluded_title")},
        {"label": "Reports sought for retrieval", "count": sought},
        {"label": "Reports not retrieved", "count": num("reportsNotRetrieved", "reports_not_retrieved")},
        {"label": "Reports assessed for eligibility", "count": n("fullTextAssessed", "full_text")},
        {"label": "Reports excluded", "count": n("excludedFullText", "excluded_fulltext"), "note": reason_note},
    ]

    return {
        "type": checklist_name,
        "standard": checklist_name,
        "stages": [
            {"label": "Identification", "boxes": ident_boxes},
            {"label": "Screening", "boxes": screening_boxes},
            {"label": "Included", "boxes": included_boxes},
        ],
    }


# ============================================================
# CHECKLIST — Markdown -> PDF (via matplotlib, no extra deps)
# ============================================================
# The author checklist is simple markdown: a "# title", "## section"
# headings, and "- [ ]" / "- " bullet lines. We render it as a clean
# text PDF using matplotlib's PdfPages (matplotlib is also used for the
# flow diagram, so we avoid adding a separate PDF library).

def _checklist_lines(markdown: str):
    """Parse the checklist markdown into (kind, text) tuples for rendering."""
    out = []
    for raw in (markdown or "").split("\n"):
        s = raw.strip()
        if s == "" or s == "---":
            out.append(("space", ""))
        elif s.startswith("## "):
            out.append(("h2", s[3:]))
        elif s.startswith("# "):
            out.append(("h1", s[2:]))
        elif s.startswith("- [ ] "):
            out.append(("check", s[6:]))
        elif s.startswith("- [x] ") or s.startswith("- [X] "):
            out.append(("checked", s[6:]))
        elif s.startswith("- [N/A] "):
            # Optional/conditional item not applicable to this review type —
            # render as a plain bullet (no empty checkbox, so it never reads as
            # "missing"); keep the "N/A" marker in the text.
            out.append(("bullet", "N/A — " + s[8:]))
        elif s.startswith("- "):
            out.append(("bullet", s[2:]))
        else:
            out.append(("text", s))
    return out


def _strip_md_inline(text: str) -> str:
    """Remove **bold** markers for plain-text PDF rendering."""
    return _BOLD_RE.sub(r"\1", text)


def checklist_pdf_bytes(markdown: str, title: str = "Author Checklist") -> bytes:
    """Render the checklist markdown to a simple multi-page PDF, return bytes."""
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    from matplotlib.backends.backend_pdf import PdfPages

    lines = _checklist_lines(markdown)

    # Pagination settings (A4-ish portrait in inches). left/right/top/bottom/y
    # and line_h are all figure-fraction coordinates (0-1), matching fig.text()'s
    # default transform — NOT inches, despite page_w/page_h being inches.
    page_w, page_h = 8.27, 11.69
    top, bottom, left, right = 0.94, 0.06, 0.08, 0.06
    line_h = 0.030  # fraction of page height per line

    # Wrap long lines to the available width instead of letting them run off
    # the page edge. Width is estimated from average glyph width for the
    # default sans-serif font — approximate, but leaves a safety margin.
    content_width_in = (1.0 - left - right) * page_w

    def wrap_width(fontsize, prefix_len=0):
        avg_char_in = fontsize * 0.5 / 72
        return max(int(content_width_in / avg_char_in) - prefix_len, 20)

    buffer = io.BytesIO()
    with PdfPages(buffer) as pdf:
        y = top
        fig = plt.figure(figsize=(page_w, page_h))

        def new_page():
            nonlocal fig, y
            pdf.savefig(fig)
            plt.close(fig)
            fig = plt.figure(figsize=(page_w, page_h))
            y = top

        def draw_wrapped(x, text, fontsize, color, prefix="", continuation_indent=0.03, **kwargs):
            nonlocal y
            wrapped = textwrap.wrap(text, width=wrap_width(fontsize, len(prefix))) or [""]
            for i, wline in enumerate(wrapped):
                if y < bottom:
                    new_page()
                line_x = x + (continuation_indent if i > 0 else 0)
                line_text = f"{prefix}{wline}" if i == 0 else wline
                fig.text(line_x, y, line_text, fontsize=fontsize, color=color, **kwargs)
                y -= line_h

        for kind, text in lines:
            text = _strip_md_inline(text)
            if y < bottom:
                new_page()

            if kind == "space":
                y -= line_h * 0.6
            elif kind == "h1":
                draw_wrapped(left, text, 16, "#1F3864", fontweight="bold")
                y -= line_h * 0.6
            elif kind == "h2":
                y -= line_h * 0.4
                draw_wrapped(left, text, 12, "#2E5496", fontweight="bold")
                y -= line_h * 0.3
            elif kind in ("check", "checked"):
                box = "☑" if kind == "checked" else "☐"
                draw_wrapped(left, text, 10, "#222222", prefix=f"{box}  ")
            elif kind == "bullet":
                draw_wrapped(left + 0.02, text, 10, "#222222", prefix="•  ")
            else:
                draw_wrapped(left, text, 10, "#444444")

        pdf.savefig(fig)
        plt.close(fig)

    buffer.seek(0)
    return buffer.read()


def save_checklist_pdf(markdown: str, path: str, title: str = "Author Checklist") -> str:
    data = checklist_pdf_bytes(markdown, title)
    with open(path, "wb") as f:
        f.write(data)
    return path


# ============================================================
# FLOW DIAGRAM — dict -> PNG (PRISMA/CONSORT boxes via matplotlib)
# ============================================================
# Input is the dict from publication_packager.generate_flow_diagram_data():
#   {"type": "PRISMA"|"CONSORT"|..., "standard": "...",
#    "stages": [{"id","label","boxes":[{"id","label","count","note"}]}]}

def flow_diagram_png_bytes(flow: dict) -> bytes:
    """Render the flow-diagram dict to a vertical stacked-box PNG, return bytes."""
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    from matplotlib.patches import FancyBboxPatch

    flow = flow or {}
    stages = flow.get("stages", []) or []
    diagram_type = flow.get("type", "FLOW")
    standard = flow.get("standard", "")

    # Flatten all boxes; we draw one row per box, grouped by stage label.
    rows = []  # (stage_label_or_None, box)
    for stage in stages:
        label = stage.get("label", "")
        boxes = stage.get("boxes", []) or []
        for j, b in enumerate(boxes):
            rows.append((label if j == 0 else None, b))

    n = max(len(rows), 1)
    fig_h = 1.4 + n * 1.0
    fig, ax = plt.subplots(figsize=(8.5, fig_h))
    ax.set_xlim(0, 10)
    ax.set_ylim(0, n + 1)
    ax.axis("off")

    title = f"{diagram_type} Flow Diagram"
    # Only append the standard when it differs from the type; flow_dict_from_numbers
    # sets both to the checklist name, which would otherwise duplicate the label
    # (e.g. "PRISMA-ScR 2018 Flow Diagram  (PRISMA-ScR 2018)").
    if standard and standard != diagram_type:
        title += f"  ({standard})"
    ax.text(5, n + 0.6, title, ha="center", va="center", fontsize=13, fontweight="bold", color="#1F3864")

    box_w, box_h = 6.6, 0.74
    x_center = 5.0
    for i, (stage_label, b) in enumerate(rows):
        y = n - i
        # Stage label on the left
        if stage_label:
            ax.text(0.2, y, stage_label, ha="left", va="center", fontsize=9,
                    fontweight="bold", color="#2E5496", rotation=0)
        # The box
        rect = FancyBboxPatch(
            (x_center - box_w / 2, y - box_h / 2), box_w, box_h,
            boxstyle="round,pad=0.02,rounding_size=0.08",
            linewidth=1.2, edgecolor="#1F3864", facecolor="#EAF0FA",
        )
        ax.add_patch(rect)
        label = b.get("label", "")
        count = b.get("count", "")
        note = b.get("note", "")
        main = f"{label}" + (f"  (n = {count})" if count not in (None, "", "[N]") else f"  (n = [N])")
        ax.text(x_center, y + 0.08, main, ha="center", va="center", fontsize=9, color="#111111")
        if note:
            ax.text(x_center, y - 0.20, note, ha="center", va="center", fontsize=7, color="#666666", style="italic")
        # Arrow to next box
        if i < len(rows) - 1:
            ax.annotate("", xy=(x_center, y - box_h / 2 - 0.18), xytext=(x_center, y - box_h / 2 + 0.02),
                        arrowprops=dict(arrowstyle="-|>", color="#888888", lw=1.1))

    buffer = io.BytesIO()
    fig.savefig(buffer, format="png", dpi=FIGURE_DPI, bbox_inches="tight")
    plt.close(fig)
    buffer.seek(0)
    return buffer.read()


def save_flow_diagram_png(flow: dict, path: str) -> str:
    data = flow_diagram_png_bytes(flow)
    with open(path, "wb") as f:
        f.write(data)
    return path


# ============================================================
# SEARCH STRATEGY — per-database Boolean strings -> DOCX
# ============================================================
# Input is the researcher's Step 3 `data.search` dict:
#   {"keywords": [...], "databases": [...], "searchStrings": {db_id: "..."},
#    "filters": {"dateRange": "...", "language": "...", "studyTypes": "..."}}
# This is a required supplementary file for most journal submissions —
# reviewers need the exact, reproducible search string per database.

_DATABASE_LABELS = {
    "pubmed": "PubMed", "scopus": "Scopus", "web_of_science": "Web of Science",
    "ieee": "IEEE Xplore", "acm": "ACM Digital Library", "embase": "Embase",
    "cochrane": "Cochrane Library", "psycinfo": "PsycINFO", "eric": "ERIC",
    "cinahl": "CINAHL", "business_source": "Business Source",
}


def markdown_from_search_strategy(search: dict) -> str:
    """Builds markdown listing each database's full Boolean search string
    plus the keywords and filters used, from the researcher's Step 3 data."""
    search = search or {}
    keywords = search.get("keywords", []) or []
    databases = search.get("databases", []) or []
    strings = search.get("searchStrings", {}) or {}
    filters = search.get("filters", {}) or {}

    parts = ["# Search Strategy"]
    if keywords:
        parts.append("**Keywords:** " + ", ".join(keywords))
    if filters.get("dateRange"):
        parts.append(f"**Date range:** {filters['dateRange']}")
    if filters.get("language"):
        parts.append(f"**Language:** {filters['language']}")
    if filters.get("studyTypes"):
        parts.append(f"**Study types:** {filters['studyTypes']}")

    for db_id in databases:
        label = _DATABASE_LABELS.get(db_id, db_id)
        string = (strings.get(db_id) or "").strip()
        parts.append(f"## {label}")
        parts.append(f"```\n{string}\n```" if string else "*No search string recorded for this database.*")

    return "\n\n".join(parts)


def search_strategy_docx_bytes(search: dict) -> bytes:
    """Build the search-strategy .docx and return it as raw bytes (for HTTP download)."""
    return docx_bytes_from_markdown(markdown_from_search_strategy(search), title="Search Strategy")


def save_search_strategy_docx(search: dict, path: str) -> str:
    return save_docx(markdown_from_search_strategy(search), path, title="Search Strategy")


# ============================================================
# OSF PROJECT DETAILS -> MARKDOWN -> DOCX
# ============================================================

def osf_details_docx_bytes(osf: dict) -> bytes:
    """The project's details, laid out to copy into the OSF web form. OSF takes
    this information through its website, so this is a document to copy from,
    not a file to upload, and it does not register anything by itself."""
    osf = osf or {}
    blank = "[not entered in Astra-Pub]"
    parts = [
        "# OSF Project Details",
        "Copy these details into the form on osf.io when you create your project or registration. "
        "This file does not register your study.",
        f"## Title\n\n{(osf.get('title') or '').strip() or blank}",
        f"## Type of research\n\n{(osf.get('research_type') or '').strip() or blank}",
        f"## Reporting standard\n\n{(osf.get('standard') or '').strip() or blank}",
        f"## Research question\n\n{(osf.get('question') or '').strip() or blank}",
    ]
    if (osf.get("description") or "").strip():
        parts.append(f"## Description\n\n{osf['description'].strip()}")
    framework = [f for f in (osf.get("framework") or []) if (f.get("value") or "").strip()]
    if framework:
        parts.append("## Question framework")
        parts += [f"**{f.get('label', '')}:** {f['value'].strip()}" for f in framework]
    if osf.get("tags"):
        parts.append("## Tags\n\n" + ", ".join(str(t) for t in osf["tags"]))
    registration = (osf.get("registration") or "").strip()
    reason = (osf.get("not_registered_reason") or "").strip()
    parts.append("## Existing registration\n\n" + (
        registration or ("No registration number recorded. " + (reason or "")).strip()))
    parts.append("## Licence\n\n[Choose a licence on OSF]")
    if osf.get("files"):
        parts.append("## Files you can add to the project")
        parts.append("\n".join(f"- {f}" for f in osf["files"]))
    return docx_bytes_from_markdown("\n\n".join(parts), title="OSF Project Details")


# ============================================================
# RISK OF BIAS — traffic-light summary table -> PNG (matplotlib)
# ============================================================
# Input is the researcher's Step 9 `data.quality` dict:
#   {"tool": "...", "toolLabel": "...", "studies": [
#       {"citation": "...", "domains": {domain_name: judgement}, "overallJudgement": "..."}
#   ]}
# Per-domain judgements: "Low risk" | "Some concerns" | "High risk"
# Per-study overall judgements: "Overall low risk" | "Overall moderate risk" |
#                                "Overall high risk" | "Critically high risk"
# Different studies can use different tools with different domain sets, so
# columns are the UNION of domain names seen across all studies (ragged —
# a study missing a given domain just gets a blank cell).

_ROB_DOMAIN_COLORS = {"Low risk": "#2E7D32", "Some concerns": "#F9A825", "High risk": "#C62828"}
_ROB_OVERALL_COLORS = {
    "Overall low risk": "#2E7D32", "Overall moderate risk": "#F9A825",
    # RoB-2's own overall middle category is literally "Some concerns" (what
    # quality/page.js rob2 overallJudgements saves — commit 82a624a), not
    # "moderate"; without this it fell through to the grey default.
    "Some concerns": "#F9A825", "Overall some concerns": "#F9A825",
    "Overall high risk": "#C62828", "Critically high risk": "#6A1B9A",
}
_ROB_SYMBOLS = {
    "Low risk": "+", "Some concerns": "?", "High risk": "−",
    "Overall low risk": "+", "Overall moderate risk": "?",
    "Overall high risk": "−", "Critically high risk": "!",
}

# AMSTAR-2 (used for the umbrella-review quality-of-included-reviews step)
# rates each domain Yes/Partial Yes/No and its overall rating is a confidence
# grade — not risk language, and "High confidence" is the GOOD outcome. See
# quality/page.js's QUALITY_TOOLS['amstar2'] for the same distinction on the
# input side; reusing the RoB palette above left every AMSTAR-2 cell
# unmatched, rendering as uncoloured gray circles with no judgement visible.
# A study's tool is chosen per-study (study.tool), since real reviews mix
# designs, so the palette is resolved per study rather than once globally.
_AMSTAR2_DOMAIN_COLORS = {"Yes": "#2E7D32", "Partial Yes": "#F9A825", "No": "#C62828"}
_AMSTAR2_OVERALL_COLORS = {
    "High confidence": "#2E7D32", "Moderate confidence": "#F9A825",
    "Low confidence": "#C62828", "Critically low confidence": "#6A1B9A",
}
_AMSTAR2_SYMBOLS = {
    "Yes": "+", "Partial Yes": "?", "No": "−",
    "High confidence": "+", "Moderate confidence": "?",
    "Low confidence": "−", "Critically low confidence": "!",
}


def rob_summary_png_bytes(quality: dict) -> bytes:
    """Render a traffic-light risk-of-bias summary grid (studies x domains
    + an Overall column) to PNG, return bytes."""
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    from matplotlib.patches import Circle

    quality = quality or {}
    studies = quality.get("studies", []) or []
    tool_label = quality.get("toolLabel") or quality.get("tool") or "Risk of Bias"

    domain_names: List[str] = []
    for s in studies:
        for d in (s.get("domains") or {}).keys():
            if d not in domain_names:
                domain_names.append(d)
    columns = domain_names + ["Overall"]

    n_rows = max(len(studies), 1)
    n_cols = max(len(columns), 1)

    # The legend row (4 fixed labels) needs its own width, independent of
    # how many columns/domains this tool has — with few columns (e.g. a
    # 3-domain tool) the legend is wider than the grid and would otherwise
    # get clipped off the right edge of a xlim sized only to the grid.
    has_amstar2 = any(s.get("tool") == "amstar2" for s in studies)
    legend_labels = [("Yes / High confidence", "#2E7D32"), ("Partial Yes / Moderate", "#F9A825"),
                      ("No / Low confidence", "#C62828"), ("Critically low confidence", "#6A1B9A")] \
        if has_amstar2 else \
        [("Low risk", "#2E7D32"), ("Some concerns", "#F9A825"),
         ("High risk", "#C62828"), ("Critically high", "#6A1B9A")]
    legend_width = 1.0 + sum(len(label) * 0.09 + 1.1 for label, _ in legend_labels)
    plot_w = max(n_cols + 1, legend_width)

    fig, ax = plt.subplots(figsize=(2.6 + plot_w * 1.1, 2.4 + n_rows * 0.7))
    ax.set_xlim(0, plot_w)
    ax.set_ylim(0, n_rows + 2.6)
    ax.axis("off")

    headers = [ax.text(c + 1.5, n_rows + 0.55, col, ha="left", va="bottom", fontsize=8,
                       fontweight="bold", color="#2E5496", rotation=30)
               for c, col in enumerate(columns)]

    # The title sits above the tallest rotated column label, measured rather
    # than guessed: domain names differ in length between tools.
    renderer = fig.canvas.get_renderer()
    top = max(ax.transData.inverted().transform((0, h.get_window_extent(renderer).y1))[1] for h in headers)
    ax.text(plot_w / 2, top + 0.2, f"Risk of Bias Summary ({tool_label})",
            ha="center", va="bottom", fontsize=13, fontweight="bold", color="#1F3864")

    if not studies:
        ax.text(plot_w / 2, n_rows / 2 + 1, "No studies assessed yet.",
                ha="center", va="center", fontsize=11, color="#888888")

    for r, study in enumerate(studies):
        y = n_rows - r
        citation = study.get("citation") or f"Study {r + 1}"
        ax.text(0.9, y, citation, ha="right", va="center", fontsize=9, color="#111111")
        domains = study.get("domains") or {}
        study_is_amstar2 = study.get("tool") == "amstar2"
        domain_colors  = _AMSTAR2_DOMAIN_COLORS  if study_is_amstar2 else _ROB_DOMAIN_COLORS
        overall_colors = _AMSTAR2_OVERALL_COLORS if study_is_amstar2 else _ROB_OVERALL_COLORS
        symbols        = _AMSTAR2_SYMBOLS        if study_is_amstar2 else _ROB_SYMBOLS
        for c, col in enumerate(columns):
            judgement = study.get("overallJudgement", "") if col == "Overall" else domains.get(col, "")
            palette = overall_colors if col == "Overall" else domain_colors
            color = palette.get(judgement, "#CCCCCC")
            circle = Circle((c + 1.5, y), 0.28, facecolor=color, edgecolor="#333333", linewidth=0.8)
            ax.add_patch(circle)
            symbol = symbols.get(judgement, "")
            if symbol:
                ax.text(c + 1.5, y, symbol, ha="center", va="center", fontsize=10, color="white", fontweight="bold")

    legend_y = 0.4
    lx = 1.0
    for label, color in legend_labels:
        ax.add_patch(Circle((lx, legend_y), 0.16, facecolor=color, edgecolor="#333333", linewidth=0.8))
        ax.text(lx + 0.32, legend_y, label, ha="left", va="center", fontsize=8, color="#333333")
        lx += len(label) * 0.09 + 1.1

    buffer = io.BytesIO()
    fig.savefig(buffer, format="png", dpi=FIGURE_DPI, bbox_inches="tight")
    plt.close(fig)
    buffer.seek(0)
    return buffer.read()


def save_rob_summary_png(quality: dict, path: str) -> str:
    data = rob_summary_png_bytes(quality)
    with open(path, "wb") as f:
        f.write(data)
    return path


# ============================================================
# STANDALONE TEST — run `python packager_export.py`
# ============================================================

if __name__ == "__main__":
    sample_md = """# The Effect of Mediterranean Diet on Cardiovascular Disease Risk (TEST)

**Framework:** Publication
**Research Type:** Systematic Review
**Reporting Standard:** PRISMA 2020

---

## Abstract

**Background:** Cardiovascular disease remains a leading cause of mortality.
**Objectives:** To assess whether Mediterranean diet reduces CVD risk markers.
**Conclusions:** [PLACEHOLDER]

**Keywords:** Mediterranean diet, cardiovascular disease, LDL

---

## Methods

This study is reported following the **PRISMA 2020** reporting guidelines.

### PICO Framework

| Component | Description |
|-----------|-------------|
| **Population (P)** | Adults 40-70 with CVD risk |
| **Intervention (I)** | Mediterranean diet |
| **Comparison (C)** | Standard diet |
| **Outcome (O)** | LDL, blood pressure, BMI |

### Eligibility Criteria

**Inclusion Criteria:**

- Adults 18+
- RCTs or cohort studies
- Published 2000-2024

**Search Strategy**

PubMed:
```
("Mediterranean diet"[MeSH]) AND ("cardiovascular disease"[MeSH])
```

---

## Conclusions

*[To be written after results are available.]*
"""

    out = save_docx(sample_md, "TEST_Manuscript.docx", title="Test Manuscript")
    print(f"OK: wrote {out}")
    print("Open it in Word — confirm headings, bold, the PICO table, bullets, and the code block render.")

    # Checklist PDF test
    sample_checklist = """# Pre-Submission Author Checklist

**Reporting Standard:** PRISMA 2020

## Manuscript Checklist

- [ ] Manuscript follows **PRISMA 2020** reporting guidelines
- [ ] All PRISMA 2020 checklist items completed
- [ ] Flow diagram (PRISMA/CONSORT) generated and inserted
- [ ] All references verified via CrossRef
- [ ] Conflict of interest statement included

## High Priority Reminders

- **PROSPERO_REGISTRATION_REQUIRED**: Register on PROSPERO before screening.
"""
    out_pdf = save_checklist_pdf(sample_checklist, "TEST_Checklist.pdf")
    print(f"OK: wrote {out_pdf}")

    # Flow diagram PNG test
    sample_flow = {
        "type": "PRISMA", "standard": "PRISMA 2020",
        "stages": [
            {"id": "identification", "label": "Identification", "boxes": [
                {"id": "db", "label": "Records identified via databases", "count": "[N]", "note": "PubMed, Scopus"},
            ]},
            {"id": "screening", "label": "Screening", "boxes": [
                {"id": "dedup", "label": "Records after duplicate removal", "count": "[N]", "note": ""},
                {"id": "excl", "label": "Records excluded", "count": "[N]", "note": "With reasons"},
            ]},
            {"id": "included", "label": "Included", "boxes": [
                {"id": "inc", "label": "Studies included in review", "count": "[N]", "note": ""},
            ]},
        ],
    }
    out_png = save_flow_diagram_png(sample_flow, "TEST_Flow.png")
    print(f"OK: wrote {out_png}")
    print("Open TEST_Checklist.pdf and TEST_Flow.png to confirm they render.")

    # Search strategy docx test
    sample_search = {
        "keywords": ["Mediterranean diet", "cardiovascular disease", "LDL"],
        "databases": ["pubmed", "scopus"],
        "searchStrings": {
            "pubmed": '("Mediterranean diet"[MeSH]) AND ("cardiovascular disease"[MeSH])',
            "scopus": 'TITLE-ABS-KEY("Mediterranean diet") AND TITLE-ABS-KEY("cardiovascular disease")',
        },
        "filters": {"dateRange": "2000-2024", "language": "English", "studyTypes": "RCTs, cohort studies"},
    }
    out_search = save_search_strategy_docx(sample_search, "TEST_Search_Strategy.docx")
    print(f"OK: wrote {out_search}")

    # Risk-of-bias summary PNG test
    sample_quality = {
        "tool": "rob2", "toolLabel": "ROB-2",
        "studies": [
            {"citation": "Smith et al., 2022", "overallJudgement": "Overall low risk", "domains": {
                "Randomisation process": "Low risk", "Deviations from intervention": "Low risk",
                "Missing outcome data": "Some concerns", "Measurement of the outcome": "Low risk",
                "Selection of reported results": "Low risk",
            }},
            {"citation": "Jones et al., 2021", "overallJudgement": "Overall high risk", "domains": {
                "Randomisation process": "High risk", "Deviations from intervention": "Some concerns",
                "Missing outcome data": "Low risk", "Measurement of the outcome": "Some concerns",
                "Selection of reported results": "High risk",
            }},
        ],
    }
    out_rob = save_rob_summary_png(sample_quality, "TEST_RoB_Summary.png")
    print(f"OK: wrote {out_rob}")
    print("Open TEST_Search_Strategy.docx and TEST_RoB_Summary.png to confirm they render.")