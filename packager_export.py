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
from typing import List
from datetime import datetime

from docx import Document
from docx.shared import Pt, RGBColor
from docx.enum.text import WD_ALIGN_PARAGRAPH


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

    # Pagination settings (A4-ish portrait in inches)
    page_w, page_h = 8.27, 11.69
    top, bottom, left = 0.94, 0.06, 0.08
    line_h = 0.030  # fraction of page height per line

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

        for kind, text in lines:
            text = _strip_md_inline(text)
            if y < bottom:
                new_page()

            if kind == "space":
                y -= line_h * 0.6
            elif kind == "h1":
                fig.text(left, y, text, fontsize=16, fontweight="bold", color="#1F3864")
                y -= line_h * 1.6
            elif kind == "h2":
                y -= line_h * 0.4
                fig.text(left, y, text, fontsize=12, fontweight="bold", color="#2E5496")
                y -= line_h * 1.3
            elif kind in ("check", "checked"):
                box = "☑" if kind == "checked" else "☐"
                fig.text(left, y, f"{box}  {text}", fontsize=10, color="#222222")
                y -= line_h
            elif kind == "bullet":
                fig.text(left + 0.02, y, f"•  {text}", fontsize=10, color="#222222")
                y -= line_h
            else:
                fig.text(left, y, text, fontsize=10, color="#444444")
                y -= line_h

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
    if standard:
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
    fig.savefig(buffer, format="png", dpi=150, bbox_inches="tight")
    plt.close(fig)
    buffer.seek(0)
    return buffer.read()


def save_flow_diagram_png(flow: dict, path: str) -> str:
    data = flow_diagram_png_bytes(flow)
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