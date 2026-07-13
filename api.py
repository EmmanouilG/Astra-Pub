from fastapi import FastAPI, HTTPException
from fastapi.responses import Response
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from typing import Optional, List
import uvicorn
import asyncio
from concurrent.futures import ThreadPoolExecutor

from dialogue import start_dialogue, continue_dialogue, get_last_message, refine_direction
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
from database_search import search_databases
from paper_export import papers_excel_bytes, ris_bytes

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

class RefineDirectionRequest(BaseModel):
    summary: dict
    direction: str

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

class ReviewRequest(BaseModel):
    prompt: str

class SearchGenerateRequest(BaseModel):
    pico: dict
    review_type: Optional[str] = None
    domain: Optional[str] = None
    keywords: Optional[List[str]] = None

class PaperPreviewRequest(BaseModel):
    keywords: List[str]
    databases: List[str]

class PaperExportRequest(BaseModel):
    papers: List[dict]
    research_title: Optional[str] = ""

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


@app.post("/dialogue/refine_direction")
async def dialogue_refine_direction(req: RefineDirectionRequest):
    loop = asyncio.get_event_loop()
    try:
        result = await asyncio.wait_for(
            loop.run_in_executor(executor, refine_direction, req.summary, req.direction),
            timeout=60.0
        )
        return result
    except asyncio.TimeoutError:
        raise HTTPException(status_code=504, detail="Direction refinement timed out")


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
        return result
    except asyncio.TimeoutError:
        raise HTTPException(status_code=504, detail="Audit timed out")


@app.post("/gatekeeper/run")
async def gatekeeper_run(req: GatekeeperRequest):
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
    # Use the already-verified gatekeeper result stored in audit (_gatekeeper_result)
    # to avoid re-running the full verification just for the Excel download.
    audit_trail = req.audit.get("_gatekeeper_result")
    if not audit_trail:
        # Fallback: re-run if result not cached (should not normally happen)
        loop = asyncio.get_event_loop()
        try:
            audit_trail = await asyncio.wait_for(
                loop.run_in_executor(executor, run_evidence_gatekeeper, req.summary, req.audit),
                timeout=180.0
            )
        except asyncio.TimeoutError:
            raise HTTPException(status_code=504, detail="Evidence Gatekeeper timed out")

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
# ROUTE — Live paper preview + selection (database-selector page)
# Separate from /audit/run: this is the researcher-driven browse/select
# flow, not the automatic full-search used for the Innovation Score.
# ============================================================

@app.post("/search/preview")
async def search_preview(req: PaperPreviewRequest):
    loop = asyncio.get_event_loop()
    try:
        papers, failed_databases = await asyncio.wait_for(
            loop.run_in_executor(executor, search_databases, req.keywords, req.databases, 15),
            timeout=60.0
        )
        return {"papers": papers, "failed_databases": failed_databases}
    except asyncio.TimeoutError:
        raise HTTPException(status_code=504, detail="Database search timed out")


@app.post("/search/export.xlsx")
def search_export_excel(req: PaperExportRequest):
    xlsx_bytes = papers_excel_bytes(req.papers, research_title=req.research_title or "")
    headers = {"Content-Disposition": 'attachment; filename="selected_papers.xlsx"'}
    return Response(
        content=xlsx_bytes,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers=headers,
    )


@app.post("/search/export.ris")
def search_export_ris(req: PaperExportRequest):
    body = ris_bytes(req.papers)
    headers = {"Content-Disposition": 'attachment; filename="selected_papers.ris"'}
    return Response(content=body, media_type="application/x-research-info-systems", headers=headers)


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
    loop = asyncio.get_event_loop()
    try:
        result = await asyncio.wait_for(
            loop.run_in_executor(executor, run_screening, req.summary, req.playbook),
            timeout=60.0
        )
        return result
    except asyncio.TimeoutError:
        raise HTTPException(status_code=504, detail="Screening setup timed out")


@app.post("/extraction/vfinal.xlsx")
def extraction_vfinal_excel(req: VFinalRequest):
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
    loop = asyncio.get_event_loop()
    try:
        result = await asyncio.wait_for(
            loop.run_in_executor(executor, run_statistical_synthesizer, req.summary, req.playbook, req.framework_elements),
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
    loop = asyncio.get_event_loop()
    def _run():
        return run_quality_engine(req.summary, req.audit, req.playbook, req.screening, req.synthesizer)
    try:
        result = await asyncio.wait_for(loop.run_in_executor(executor, _run), timeout=60.0)
        return result
    except asyncio.TimeoutError:
        raise HTTPException(status_code=504, detail="Quality engine timed out")


# ============================================================
# ROUTES — Objective 7: Publication Packager
# ============================================================

@app.post("/packager/run")
async def packager_run(req: PackagerRequest):
    loop = asyncio.get_event_loop()
    def _run():
        return run_publication_packager(req.summary, req.audit, req.playbook, req.screening, req.synthesizer, req.quality)
    try:
        result = await asyncio.wait_for(loop.run_in_executor(executor, _run), timeout=120.0)
        return result
    except asyncio.TimeoutError:
        raise HTTPException(status_code=504, detail="Packager timed out")


@app.post("/packager/manuscript")
async def packager_manuscript(req: PackagerRequest):
    loop = asyncio.get_event_loop()
    def _run():
        return run_publication_packager(req.summary, req.audit, req.playbook, req.screening, req.synthesizer, req.quality)
    try:
        result = await asyncio.wait_for(loop.run_in_executor(executor, _run), timeout=120.0)
    except asyncio.TimeoutError:
        raise HTTPException(status_code=504, detail="Packager timed out")
    manuscript_md = result.get("files", {}).get("manuscript", "")
    docx_bytes = docx_bytes_from_markdown(manuscript_md, title="Manuscript")
    headers = {"Content-Disposition": 'attachment; filename="Manuscript.docx"'}
    return Response(content=docx_bytes, media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document", headers=headers)


@app.post("/packager/cover_letter")
async def packager_cover_letter(req: PackagerRequest):
    loop = asyncio.get_event_loop()
    def _run():
        return run_publication_packager(req.summary, req.audit, req.playbook, req.screening, req.synthesizer, req.quality)
    try:
        result = await asyncio.wait_for(loop.run_in_executor(executor, _run), timeout=120.0)
    except asyncio.TimeoutError:
        raise HTTPException(status_code=504, detail="Packager timed out")
    cover_md = result.get("files", {}).get("cover_letter", "")
    docx_bytes = docx_bytes_from_markdown(cover_md, title="Cover Letter")
    headers = {"Content-Disposition": 'attachment; filename="Cover_Letter.docx"'}
    return Response(content=docx_bytes, media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document", headers=headers)


@app.post("/packager/checklist")
async def packager_checklist(req: PackagerRequest):
    loop = asyncio.get_event_loop()
    def _run():
        return run_publication_packager(req.summary, req.audit, req.playbook, req.screening, req.synthesizer, req.quality)
    try:
        result = await asyncio.wait_for(loop.run_in_executor(executor, _run), timeout=120.0)
    except asyncio.TimeoutError:
        raise HTTPException(status_code=504, detail="Packager timed out")
    checklist_md = result.get("files", {}).get("author_checklist", "")
    pdf_bytes = checklist_pdf_bytes(checklist_md, title="Author Checklist")
    headers = {"Content-Disposition": 'attachment; filename="PRISMA_Checklist.pdf"'}
    return Response(content=pdf_bytes, media_type="application/pdf", headers=headers)


@app.post("/packager/flow_diagram")
async def packager_flow_diagram(req: PackagerRequest):
    loop = asyncio.get_event_loop()
    def _run():
        return run_publication_packager(req.summary, req.audit, req.playbook, req.screening, req.synthesizer, req.quality)
    try:
        result = await asyncio.wait_for(loop.run_in_executor(executor, _run), timeout=120.0)
    except asyncio.TimeoutError:
        raise HTTPException(status_code=504, detail="Packager timed out")
    flow = result.get("files", {}).get("flow_diagram", {})
    png_bytes = flow_diagram_png_bytes(flow)
    headers = {"Content-Disposition": 'attachment; filename="PRISMA_Flow_Diagram.png"'}
    return Response(content=png_bytes, media_type="image/png", headers=headers)


# ============================================================
# ROUTE — Search Strategy Generator
# ============================================================

@app.post("/search/generate")
def search_generate(req: SearchGenerateRequest):
    import anthropic
    import re
    client = anthropic.Anthropic()

    pico = req.pico
    keywords = req.keywords or []

    prompt = f"""You are a systematic review search strategy expert.
Generate database-specific Boolean search strings for a systematic review.

PICO:
P (Population): {pico.get('P') or pico.get('population', 'Not specified')}
I (Intervention): {pico.get('I') or pico.get('intervention', 'Not specified')}
C (Comparison): {pico.get('C') or pico.get('comparison', 'Not specified')}
O (Outcome): {pico.get('O') or pico.get('outcome', 'Not specified')}
Research Question: {pico.get('question') or pico.get('researchQuestion', 'Not specified')}

Review type: {req.review_type or 'Systematic Review'}
Keywords provided: {', '.join(keywords) if keywords else 'None'}

Generate search strings for these databases. Each string must:
1. Use MeSH terms (for PubMed) or subject headings where applicable
2. Combine controlled vocabulary AND free-text synonyms with OR
3. Use AND between PICO concept blocks
4. Use correct field tags for each database
5. Be structured as: [Population block] AND [Intervention block] AND [Outcome block]

Respond in this EXACT format (keep each label on its own line):

PUBMED:
(MeSH and free-text string with [MeSH Terms] and [Title/Abstract] field tags)

SCOPUS:
(String using TITLE-ABS-KEY() field tags)

WEB_OF_SCIENCE:
(String using TS= field tags)

FILTERS:
Date range: [suggest appropriate range e.g. 2010-2024]
Language: English
Study types: [suggest based on review type]"""

    message = client.messages.create(
        model="claude-sonnet-4-6",
        max_tokens=2000,
        messages=[{"role": "user", "content": prompt}]
    )

    text = message.content[0].text if message.content else ""

    def extract_block(label, text):
        pattern = rf"{label}:\s*([\s\S]*?)(?=\n(?:PUBMED|SCOPUS|WEB_OF_SCIENCE|EMBASE|FILTERS):|$)"
        m = re.search(pattern, text, re.IGNORECASE)
        return m.group(1).strip() if m else ""

    def extract_filter(label, text):
        m = re.search(rf"{label}:\s*(.+)", text, re.IGNORECASE)
        return m.group(1).strip() if m else ""

    filters_idx = text.upper().find("FILTERS:")
    filters_block = text[filters_idx:] if filters_idx >= 0 else ""

    return {
        "pubmed":         extract_block("PUBMED", text),
        "scopus":         extract_block("SCOPUS", text),
        "web_of_science": extract_block("WEB_OF_SCIENCE", text),
        "filters": {
            "dateRange":  extract_filter("Date range", filters_block),
            "language":   extract_filter("Language", filters_block),
            "studyTypes": extract_filter("Study types", filters_block),
        }
    }


# ============================================================
# ROUTE — Claude Step Review (proxy to avoid CORS)
# ============================================================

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