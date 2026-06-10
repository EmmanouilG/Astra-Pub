from fastapi import FastAPI, HTTPException
from fastapi.responses import Response
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from typing import Optional, List
import uvicorn
import asyncio
from concurrent.futures import ThreadPoolExecutor

from dialogue import start_dialogue, continue_dialogue, get_last_message
from router import load_playbook, FRAMEWORKS, RESEARCH_TYPES
from innovation_audit import run_innovation_audit
from evidence_gatekeeper import run_evidence_gatekeeper
from screening import run_screening
from statistical_synthesizer import run_statistical_synthesizer
from quality_engine import run_quality_engine
from publication_packager import run_publication_packager
from citation_export import citations_excel_bytes
from vfinal_export import vfinal_excel_bytes
from packager_export import docx_bytes_from_markdown, checklist_pdf_bytes, flow_diagram_png_bytes

# ============================================================
# ASTRA-PUB: FastAPI wrapper — v2.0
# All 7 objectives connected.
# ============================================================

app = FastAPI(title="Astra-Pub API", version="2.0")
executor = ThreadPoolExecutor(max_workers=4)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

# ============================================================
# MODELS
# ============================================================

class StartDialogueRequest(BaseModel):
    user_input: str

class ContinueDialogueRequest(BaseModel):
    messages: list
    user_reply: str

class LoadPlaybookRequest(BaseModel):
    framework_key: str
    research_type_key: str

class AuditRequest(BaseModel):
    summary: dict
    databases: Optional[List[str]] = None

class GatekeeperRequest(BaseModel):
    summary: dict
    audit: dict

class ScreeningRequest(BaseModel):
    summary: dict
    playbook: dict

class SynthesizerRequest(BaseModel):
    summary: dict
    playbook: dict
    framework_elements: dict

class QualityRequest(BaseModel):
    summary: dict
    audit: dict
    playbook: dict
    screening: dict
    synthesizer: dict

class PackagerRequest(BaseModel):
    summary: dict
    audit: dict
    playbook: dict
    screening: dict
    synthesizer: dict
    quality: dict

class VFinalRequest(BaseModel):
    research:   Optional[dict] = None
    screening:  Optional[List[dict]] = None
    access:     Optional[List[dict]] = None
    extraction: Optional[dict] = None

# ============================================================
# ROUTES — Phase 1: Dialogue
# ============================================================

@app.get("/")
def root():
    return {"status": "Astra-Pub API v2.0 running", "objectives": 7}


@app.post("/dialogue/start")
def dialogue_start(req: StartDialogueRequest):
    state = start_dialogue(req.user_input)
    return {
        "messages":     state["messages"],
        "summary":      state["summary"],
        "ready":        state["ready"],
        "last_message": get_last_message(state)
    }


@app.post("/dialogue/continue")
def dialogue_continue(req: ContinueDialogueRequest):
    state = {
        "messages": req.messages,
        "summary":  None,
        "ready":    False
    }
    state = continue_dialogue(state, req.user_reply)
    return {
        "messages":     state["messages"],
        "summary":      state["summary"],
        "ready":        state["ready"],
        "last_message": get_last_message(state)
    }


# ============================================================
# ROUTES — Phase 2: Innovation Audit + Evidence Gatekeeper
# ============================================================

@app.get("/frameworks")
def get_frameworks():
    return FRAMEWORKS


@app.get("/research-types")
def get_research_types():
    return {
        k: {
            "id":        v["id"],
            "label":     v["label"],
            "checklist": v["checklist"]
        }
        for k, v in RESEARCH_TYPES.items()
    }


@app.post("/audit/run")
async def audit_run(req: AuditRequest):
    loop = asyncio.get_event_loop()
    try:
        result = await asyncio.wait_for(
            loop.run_in_executor(executor, run_innovation_audit, req.summary, req.databases),
            timeout=120.0
        )
        # NOTE: _raw_papers is intentionally KEPT in the response so the
        # frontend can pass the exact same papers to the Evidence Gatekeeper
        # (/gatekeeper/run) without re-running the database search.
        return result
    except asyncio.TimeoutError:
        raise HTTPException(status_code=504, detail="Audit timed out")


@app.post("/gatekeeper/run")
async def gatekeeper_run(req: GatekeeperRequest):
    """
    Objective 2 — Evidence Gatekeeper.
    Verifies every paper from the audit against CrossRef (DOI / title),
    checks that innovation-field suggestions are grounded in the found
    papers, and returns a full audit trail.

    Expects the audit object to still contain `_raw_papers` (the audit
    route no longer strips them).
    """
    loop = asyncio.get_event_loop()
    try:
        result = await asyncio.wait_for(
            loop.run_in_executor(executor, run_evidence_gatekeeper, req.summary, req.audit),
            timeout=180.0
        )
        return result
    except asyncio.TimeoutError:
        raise HTTPException(status_code=504, detail="Evidence Gatekeeper timed out")


@app.post("/gatekeeper/citations.xlsx")
async def gatekeeper_citations_excel(req: GatekeeperRequest):
    """
    Objective 2 deliverable — downloadable Excel.
    Runs the Evidence Gatekeeper on the audit papers, builds a single-sheet
    "Verified Citations" workbook, and returns it as an .xlsx download.
    """
    loop = asyncio.get_event_loop()
    try:
        audit_trail = await asyncio.wait_for(
            loop.run_in_executor(executor, run_evidence_gatekeeper, req.summary, req.audit),
            timeout=180.0
        )
    except asyncio.TimeoutError:
        raise HTTPException(status_code=504, detail="Evidence Gatekeeper timed out")

    # Pass the original papers so the Source Database column maps correctly.
    raw_papers = req.audit.get("_raw_papers", [])
    xlsx_bytes = citations_excel_bytes(audit_trail, raw_papers=raw_papers)

    headers = {
        "Content-Disposition": 'attachment; filename="verified_citations.xlsx"'
    }
    return Response(
        content=xlsx_bytes,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers=headers,
    )


# ============================================================
# ROUTES — Phase 3: Router + Playbook
# ============================================================

@app.post("/playbook/load")
def playbook_load(req: LoadPlaybookRequest):
    result = load_playbook(req.framework_key, req.research_type_key)
    return result


# ============================================================
# ROUTES — Objective 4: Systematic Screening
# ============================================================

@app.post("/screening/run")
async def screening_run(req: ScreeningRequest):
    """
    Runs the systematic screening setup.
    Generates PICO/PCC, criteria, search strings,
    vFINAL Excel schema, and screening SOP.
    """
    loop = asyncio.get_event_loop()
    try:
        result = await asyncio.wait_for(
            loop.run_in_executor(
                executor,
                run_screening,
                req.summary,
                req.playbook
            ),
            timeout=60.0
        )
        return result
    except asyncio.TimeoutError:
        raise HTTPException(status_code=504, detail="Screening setup timed out")


# ============================================================
# ROUTE — Objective 4 deliverable: vFINAL Excel (single source of truth)
# ============================================================

@app.post("/extraction/vfinal.xlsx")
def extraction_vfinal_excel(req: VFinalRequest):
    """
    Objective 4 deliverable — the vFINAL Excel.
    Builds the multi-sheet "single source of truth" workbook
    (Screening / Access / Extraction) and returns it as an .xlsx download.
    """
    payload = {
        "research":   req.research or {},
        "screening":  req.screening or [],
        "access":     req.access or [],
        "extraction": req.extraction or {},
    }
    xlsx_bytes = vfinal_excel_bytes(payload)

    headers = {
        "Content-Disposition": 'attachment; filename="AstraPub_vFINAL.xlsx"'
    }
    return Response(
        content=xlsx_bytes,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers=headers,
    )


# ============================================================
# ROUTES — Objective 5: Statistical Synthesizer
# ============================================================

@app.post("/synthesizer/run")
async def synthesizer_run(req: SynthesizerRequest):
    """
    Runs the statistical synthesizer.
    Selects analysis method, generates R code template,
    and builds reporting checklist.
    """
    loop = asyncio.get_event_loop()
    try:
        result = await asyncio.wait_for(
            loop.run_in_executor(
                executor,
                run_statistical_synthesizer,
                req.summary,
                req.playbook,
                req.framework_elements
            ),
            timeout=60.0
        )
        return result
    except asyncio.TimeoutError:
        raise HTTPException(status_code=504, detail="Synthesizer timed out")


# ============================================================
# ROUTES — Objective 6: Quality Engine
# ============================================================

@app.post("/quality/run")
async def quality_run(req: QualityRequest):
    """
    Runs the quality engine.
    Generates audit trail, rationale log, ethics checklist,
    reproducibility score, risk flags, and OSF metadata.
    """
    loop = asyncio.get_event_loop()

    def _run():
        return run_quality_engine(
            req.summary,
            req.audit,
            req.playbook,
            req.screening,
            req.synthesizer
        )

    try:
        result = await asyncio.wait_for(
            loop.run_in_executor(executor, _run),
            timeout=60.0
        )
        return result
    except asyncio.TimeoutError:
        raise HTTPException(status_code=504, detail="Quality engine timed out")


# ============================================================
# ROUTES — Objective 7: Publication Packager
# ============================================================

@app.post("/packager/run")
async def packager_run(req: PackagerRequest):
    """
    Runs the publication packager.
    Generates full manuscript, flow diagram data,
    cover letter, author checklist, OSF metadata, and manifest.
    """
    loop = asyncio.get_event_loop()

    def _run():
        return run_publication_packager(
            req.summary,
            req.audit,
            req.playbook,
            req.screening,
            req.synthesizer,
            req.quality
        )

    try:
        result = await asyncio.wait_for(
            loop.run_in_executor(executor, _run),
            timeout=120.0
        )
        return result
    except asyncio.TimeoutError:
        raise HTTPException(status_code=504, detail="Packager timed out")


# ============================================================
# ROUTE — Objective 7 deliverable: Manuscript as .docx
# ============================================================

@app.post("/packager/manuscript")
async def packager_manuscript(req: PackagerRequest):
    """
    Objective 7 deliverable — manuscript as .docx.
    Runs the publication packager, converts the manuscript Markdown to a
    Word document, and returns it as a download.
    """
    loop = asyncio.get_event_loop()

    def _run():
        return run_publication_packager(
            req.summary, req.audit, req.playbook,
            req.screening, req.synthesizer, req.quality
        )

    try:
        result = await asyncio.wait_for(
            loop.run_in_executor(executor, _run),
            timeout=120.0
        )
    except asyncio.TimeoutError:
        raise HTTPException(status_code=504, detail="Packager timed out")

    manuscript_md = result.get("files", {}).get("manuscript", "")
    docx_bytes = docx_bytes_from_markdown(manuscript_md, title="Manuscript")

    headers = {
        "Content-Disposition": 'attachment; filename="Manuscript.docx"'
    }
    return Response(
        content=docx_bytes,
        media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        headers=headers,
    )


# ============================================================
# ROUTE — Objective 7 deliverable: Cover letter as .docx
# ============================================================

@app.post("/packager/cover_letter")
async def packager_cover_letter(req: PackagerRequest):
    """
    Objective 7 deliverable — cover letter as .docx.
    Runs the publication packager, converts the cover-letter Markdown to a
    Word document, and returns it as a download.
    """
    loop = asyncio.get_event_loop()

    def _run():
        return run_publication_packager(
            req.summary, req.audit, req.playbook,
            req.screening, req.synthesizer, req.quality
        )

    try:
        result = await asyncio.wait_for(
            loop.run_in_executor(executor, _run),
            timeout=120.0
        )
    except asyncio.TimeoutError:
        raise HTTPException(status_code=504, detail="Packager timed out")

    cover_md = result.get("files", {}).get("cover_letter", "")
    docx_bytes = docx_bytes_from_markdown(cover_md, title="Cover Letter")

    headers = {
        "Content-Disposition": 'attachment; filename="Cover_Letter.docx"'
    }
    return Response(
        content=docx_bytes,
        media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        headers=headers,
    )


# ============================================================
# ROUTE — Objective 7 deliverable: Author checklist as .pdf
# ============================================================

@app.post("/packager/checklist")
async def packager_checklist(req: PackagerRequest):
    """
    Objective 7 deliverable — author checklist as .pdf.
    Runs the publication packager, renders the author-checklist Markdown
    to a PDF, and returns it as a download.
    """
    loop = asyncio.get_event_loop()

    def _run():
        return run_publication_packager(
            req.summary, req.audit, req.playbook,
            req.screening, req.synthesizer, req.quality
        )

    try:
        result = await asyncio.wait_for(
            loop.run_in_executor(executor, _run),
            timeout=120.0
        )
    except asyncio.TimeoutError:
        raise HTTPException(status_code=504, detail="Packager timed out")

    checklist_md = result.get("files", {}).get("author_checklist", "")
    pdf_bytes = checklist_pdf_bytes(checklist_md, title="Author Checklist")

    headers = {
        "Content-Disposition": 'attachment; filename="PRISMA_Checklist.pdf"'
    }
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers=headers,
    )


# ============================================================
# ROUTE — Objective 7 deliverable: PRISMA/CONSORT flow diagram as .png
# ============================================================

@app.post("/packager/flow_diagram")
async def packager_flow_diagram(req: PackagerRequest):
    """
    Objective 7 deliverable — flow diagram as .png.
    Runs the publication packager, renders the PRISMA/CONSORT flow-diagram
    data to a PNG image, and returns it as a download.
    """
    loop = asyncio.get_event_loop()

    def _run():
        return run_publication_packager(
            req.summary, req.audit, req.playbook,
            req.screening, req.synthesizer, req.quality
        )

    try:
        result = await asyncio.wait_for(
            loop.run_in_executor(executor, _run),
            timeout=120.0
        )
    except asyncio.TimeoutError:
        raise HTTPException(status_code=504, detail="Packager timed out")

    flow = result.get("files", {}).get("flow_diagram", {})
    png_bytes = flow_diagram_png_bytes(flow)

    headers = {
        "Content-Disposition": 'attachment; filename="PRISMA_Flow_Diagram.png"'
    }
    return Response(
        content=png_bytes,
        media_type="image/png",
        headers=headers,
    )


# ============================================================
# ROUTE — Claude Step Review (proxy to avoid CORS)
# ============================================================

class ReviewRequest(BaseModel):
    prompt: str

@app.post("/review/step")
def review_step(req: ReviewRequest):
    import anthropic
    client = anthropic.Anthropic()
    message = client.messages.create(
        model="claude-sonnet-4-6",
        max_tokens=1500,
        messages=[{"role": "user", "content": req.prompt}]
    )
    feedback = message.content[0].text if message.content else "No response received."
    is_approved = "VERDICT: APPROVED" in feedback.upper()
    return {
        "feedback": feedback,
        "verdict": "APPROVED" if is_approved else "NEEDS WORK"
    }


# ============================================================
# RUN
# ============================================================

if __name__ == "__main__":
    uvicorn.run("api:app", host="0.0.0.0", port=8000, reload=True)