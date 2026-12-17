# Trust the OS certificate store for TLS (see llm_client.py) before anything
# opens an HTTPS connection, so the backend's LLM + database calls work behind
# an antivirus/proxy that re-signs certificates.
import truststore
truststore.inject_into_ssl()

from fastapi import FastAPI, HTTPException
from fastapi.responses import Response
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from typing import Optional, List
import uvicorn
import asyncio
import io
import os
import zipfile
from datetime import date
from concurrent.futures import ThreadPoolExecutor

from llm_client import extract_text, NO_THINKING
from dialogue import start_dialogue, continue_dialogue, get_last_message, refine_direction
from router import load_playbook, FRAMEWORKS, RESEARCH_TYPES
from innovation_audit import run_innovation_audit
from evidence_gatekeeper import run_evidence_gatekeeper
from reference_checker import check_reference_list
from screening import run_screening
from statistical_synthesizer import run_statistical_synthesizer
from quality_engine import run_quality_engine
from publication_packager import run_publication_packager
from citation_export import citations_excel_bytes
from vfinal_export import vfinal_excel_bytes
from packager_export import (
    docx_bytes_from_markdown, checklist_pdf_bytes, flow_diagram_png_bytes,
    markdown_from_manuscript_sections, markdown_from_checklist, markdown_from_full_checklist, flow_dict_from_numbers,
    search_strategy_docx_bytes, rob_summary_png_bytes, osf_details_docx_bytes,
)
from database_search import search_databases, enrich_abstracts
from paper_export import papers_excel_bytes, ris_bytes

# RESEARCH_TYPES (router.py) is keyed by numeric selector "1"-"6", not by the
# type id string ("META_ANALYSIS" etc.) that PackagerRequest.research_type
# actually carries — re-index by id for lookups like "what's this type's
# declared checklist standard".
CHECKLIST_NAME_BY_TYPE = {v["id"]: v["checklist"] for v in RESEARCH_TYPES.values()}

# Short standard label per research type — drives download filenames so a
# SPIRIT/STROBE/PRISMA-ScR package doesn't ship files literally named "PRISMA".
# Meta-Analysis keeps "PRISMA" because its flow diagram is a PRISMA flow (the
# combined PRISMA 2020 + MOOSE reporting checklist is titled inside the file).
SHORT_LABEL_BY_TYPE = {
    "SYSTEMATIC_REVIEW": "PRISMA",
    "META_ANALYSIS":     "PRISMA",
    "SCOPING_REVIEW":    "PRISMA-ScR",
    "UMBRELLA_REVIEW":   "PRIOR",
    "RCT":               "SPIRIT",
    "RCT_COMPLETED":     "CONSORT",
    "COHORT_STUDY":      "STROBE",
}

def _short_label(research_type: str) -> str:
    return SHORT_LABEL_BY_TYPE.get(research_type, "PRISMA")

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

class ReferencesRequest(BaseModel):
    references: str

class ScreeningRequest(BaseModel):
    summary: dict
    playbook: dict

class SynthesizerRequest(BaseModel):
    summary: dict
    playbook: dict
    framework_elements: dict
    # "binary", "continuous", "time_to_event" or "rate", chosen by the researcher
    outcome_type: Optional[str] = ""

class QualityRequest(BaseModel):
    summary: dict
    audit: dict
    playbook: dict
    screening: dict
    synthesizer: dict
    # The saved project (without paper lists) and the ethics items ticked so far.
    project: Optional[dict] = None
    ethics_checks: Optional[dict] = None

class PackagerRequest(BaseModel):
    # Optional (default {}): only required by the AI-drafting fallback, not
    # by the download routes when the researcher's real content (below) is
    # present. The Downloads tab's request never included these (it only
    # ever had the packager's *output* in scope, never these *inputs*), so
    # requiring them unconditionally would 422 every real download.
    summary:     Optional[dict] = {}
    audit:       Optional[dict] = {}
    playbook:    Optional[dict] = {}
    screening:   Optional[dict] = {}
    synthesizer: Optional[dict] = {}
    quality:     Optional[dict] = {}
    # The researcher's actual edited content from Step 11-12 (reporting).
    # When present, downloads are built directly from this — the AI-drafted
    # fallback above is only used if the researcher hasn't written these yet.
    manuscript_sections: Optional[dict] = None
    cover_letter:        Optional[str]  = None
    target_journal:      Optional[str]  = None
    flow_diagram:        Optional[dict] = None
    author_checklist:    Optional[list] = None
    # Full checklist with per-item status [{item,label,checked}] so the exported
    # PDF lists every item (addressed and not); author_checklist stays the
    # ticked-only list used for counts.
    author_checklist_full: Optional[list] = None
    # Step 3's search data ({keywords, databases, searchStrings, filters}) and
    # Step 9's risk-of-bias data ({tool, toolLabel, studies}) — used only by
    # the search-strategy and RoB-summary submission-package downloads below,
    # which have no AI-drafting fallback (they're straight renders of what the
    # researcher already entered).
    search:      Optional[dict] = None
    rob_data:    Optional[dict] = None
    # Which reporting standard applies — 'RCT' selects SPIRIT 2025 (the trial
    # PROTOCOL standard) for the checklist/flow-diagram downloads below; anything
    # else (or omitted) keeps the original PRISMA 2020 rendering.
    research_type: Optional[str] = None
    # Author details and declarations ({authors, statements}) for the manuscript,
    # and the project details for the OSF document. Both come from what the
    # researcher entered (frontend lib/declarations.js and lib/exportPayloads.js).
    declarations: Optional[dict] = None
    osf:          Optional[dict] = None

class VFinalRequest(BaseModel):
    research:   Optional[dict] = None
    screening:  Optional[List[dict]] = None
    access:     Optional[List[dict]] = None
    extraction: Optional[dict] = None

class ZoteroSource(BaseModel):
    source: str = "web"                 # "web" | "local"
    api_key: str = ""
    collection: str = ""
    papers: List[dict] = []             # the saved provenance: n, id, title

class ReviewRequest(BaseModel):
    prompt: str
    # When set, the server reads these papers again and puts their full text in
    # the place of SOURCE_TEXTS_MARK, so the browser never has to hold it.
    zotero: Optional[ZoteroSource] = None

SOURCE_TEXTS_MARK = "{{ZOTERO_SOURCE_TEXTS}}"

class SearchGenerateRequest(BaseModel):
    pico: dict
    review_type: Optional[str] = None
    domain: Optional[str] = None
    keywords: Optional[List[str]] = None
    databases: Optional[List[str]] = None

class VerifyHeadingsRequest(BaseModel):
    # {dbId: searchString}. PubMed/Cochrane strings carry [MeSH] tags to verify;
    # Scopus/ERIC strings carry none and simply contribute nothing.
    strings: dict = {}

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
    from database_search import accessible_databases
    # Audit across every accessible database (free + any with a working key), plus
    # the domain-specific ones (ERIC/arXiv) only when the dialogue suggested them
    # for this topic — so a medical run isn't flooded with education/physics
    # results. Key-gated databases without a key are simply absent.
    databases = accessible_databases(req.summary.get("suggested_databases"))
    loop = asyncio.get_event_loop()
    try:
        result = await asyncio.wait_for(
            # 120s -> 180s: the search now runs several Claude-expanded
            # keyword angles (parallelized) plus a relevance-classification
            # pass over every result, not one raw query -- confirmed live,
            # a 5-database run already used 93s of the old 120s budget
            # before that work existed.
            # 180s -> 240s (QA 2026-10-15): a measured 5-database run took
            # 163s of the old 180s budget.
            # 240s -> 285s: Railway closes a request that sends no data for
            # 5 minutes (docs.railway.com, public networking specs & limits),
            # and this endpoint sends nothing until the audit is done. 285s,
            # as for reading Zotero papers, uses that time while the
            # researcher still gets "Audit timed out" instead of a dropped
            # connection.
            loop.run_in_executor(executor, run_innovation_audit, req.summary, databases),
            timeout=285.0
        )
        return result
    except asyncio.TimeoutError:
        raise HTTPException(status_code=504, detail="Audit timed out")


# ============================================================
# ROUTES — Zotero -> PICO (induce the PICO from the researcher's own library)
# ============================================================
# Reading whole papers takes longer than a prompt with excerpts. Railway closes a
# request that sends no data for 5 minutes, so this stays below it.
_READING_TIMEOUT = 285.0
_READING_TIMED_OUT = ("Reading the full papers took too long. The server may still be preparing this "
                      "collection: try again in a few minutes, or choose a smaller collection.")


class ZoteroCollectionsRequest(BaseModel):
    dir: Optional[str] = None


class ZoteroInducePicoRequest(BaseModel):
    dir: Optional[str] = None
    collection_id: int
    research_type: Optional[str] = ""
    # False: ask the researcher before drafting when Zotero failed to give a full text.
    accept_partial: bool = True


@app.post("/zotero/collections")
async def zotero_collections(req: ZoteroCollectionsRequest):
    from zotero_reader import find_zotero_dir, list_collections
    zdir = find_zotero_dir(req.dir)
    if not zdir:
        raise HTTPException(status_code=404, detail="No Zotero library found (looked for ~/Zotero/zotero.sqlite).")
    return {"dir": zdir, "collections": list_collections(zdir)}


@app.post("/zotero/induce_pico")
async def zotero_induce_pico(req: ZoteroInducePicoRequest):
    from zotero_reader import find_zotero_dir
    from zotero_pico import induce_pico_from_collection
    zdir = find_zotero_dir(req.dir)
    if not zdir:
        raise HTTPException(status_code=404, detail="No Zotero library found.")
    loop = asyncio.get_event_loop()
    try:
        result = await asyncio.wait_for(
            loop.run_in_executor(executor, induce_pico_from_collection, zdir, req.collection_id, req.research_type or "", req.accept_partial),
            timeout=_READING_TIMEOUT,
        )
        return result
    except asyncio.TimeoutError:
        raise HTTPException(status_code=504, detail=_READING_TIMED_OUT)


# ---- Zotero WEB API (hosted: reads the user's synced library via api.zotero.org)
class ZoteroWebCollectionsRequest(BaseModel):
    api_key: str


class ZoteroWebInducePicoRequest(BaseModel):
    api_key: str
    collection_key: str
    research_type: Optional[str] = ""
    accept_partial: bool = True


@app.post("/zotero/web/collections")
async def zotero_web_collections(req: ZoteroWebCollectionsRequest):
    from zotero_web import resolve_key, list_collections, library_count, ZoteroAuthError
    loop = asyncio.get_event_loop()
    try:
        me = await loop.run_in_executor(executor, resolve_key, req.api_key)
        cols = await loop.run_in_executor(executor, list_collections, req.api_key, me["user_id"])
        lib_n = await loop.run_in_executor(executor, library_count, req.api_key, me["user_id"])
    except ZoteroAuthError as e:
        raise HTTPException(status_code=401, detail=str(e))
    return {"user": me.get("username", ""), "collections": cols, "library_count": lib_n}


@app.post("/zotero/web/induce_pico")
async def zotero_web_induce_pico(req: ZoteroWebInducePicoRequest):
    from zotero_pico import induce_pico_from_web
    from zotero_web import ZoteroAuthError
    loop = asyncio.get_event_loop()
    try:
        result = await asyncio.wait_for(
            loop.run_in_executor(executor, induce_pico_from_web, req.api_key, req.collection_key, req.research_type or "", req.accept_partial),
            timeout=_READING_TIMEOUT,
        )
        return result
    except ZoteroAuthError as e:
        raise HTTPException(status_code=401, detail=str(e))
    except asyncio.TimeoutError:
        raise HTTPException(status_code=504, detail=_READING_TIMED_OUT)


# ---- Zotero papers (fetch-only): read a collection's papers and return their
# provenance WITHOUT inducing a PICO. Used by primary-study types (RCT, cohort)
# to GROUND a type-specific draft in the researcher's library — the design stays
# the researcher's own; only the background/claims are grounded in these papers.
class ZoteroPapersRequest(BaseModel):
    dir: Optional[str] = None
    collection_id: int
    list_only: bool = False   # titles only, for a page that does not need the text


@app.post("/zotero/papers")
async def zotero_papers(req: ZoteroPapersRequest):
    from zotero_reader import find_zotero_dir
    zdir = find_zotero_dir(req.dir)
    if not zdir:
        raise HTTPException(status_code=404, detail="No Zotero library found.")
    loop = asyncio.get_event_loop()
    try:
        return await asyncio.wait_for(
            loop.run_in_executor(executor, _collection_papers, "local", req.collection_id, "", zdir, req.list_only),
            timeout=_READING_TIMEOUT,
        )
    except asyncio.TimeoutError:
        raise HTTPException(status_code=504, detail=_READING_TIMED_OUT)


class ZoteroWebPapersRequest(BaseModel):
    api_key: str
    collection_key: str
    list_only: bool = False


def _collection_papers(source, collection, api_key="", zdir="", list_only=False):
    from zotero_pico import load_collection, list_papers, papers_provenance
    papers, project_id = load_collection(source, collection, api_key=api_key, zdir=zdir, fulltext=not list_only)
    return list_papers(papers) if list_only else papers_provenance(papers, project_id)


@app.post("/zotero/web/papers")
async def zotero_web_papers(req: ZoteroWebPapersRequest):
    from zotero_web import ZoteroAuthError
    loop = asyncio.get_event_loop()
    try:
        return await asyncio.wait_for(
            loop.run_in_executor(executor, _collection_papers, "web", req.collection_key, req.api_key, "", req.list_only),
            timeout=_READING_TIMEOUT,
        )
    except ZoteroAuthError as e:
        raise HTTPException(status_code=401, detail=str(e))
    except asyncio.TimeoutError:
        raise HTTPException(status_code=504, detail=_READING_TIMED_OUT)


# ---- RAG index: the full-text index of a Zotero collection. It is built by the
# step itself when a collection is too large to send whole (see paper_reading.py);
# these routes build it or report on it directly.
class RagIndexRequest(BaseModel):
    api_key: str
    collection_key: str


class RagStatusRequest(BaseModel):
    project_id: str = ""          # preferred (from a prior /rag/index response) — no Zotero call
    api_key: str = ""             # else resolve the project id from these
    collection_key: str = ""


@app.post("/rag/status")
async def rag_index_status(req: RagStatusRequest):
    """Is the full-library index ready for this project? Drives the indexing badge
    and the extraction-page ready gate. Prefers `project_id` (no Zotero call);
    otherwise resolves it from api_key+collection_key. Returns {ready, ..stats, project_id}."""
    import rag_index
    from zotero_web import ZoteroAuthError
    pid = (req.project_id or "").strip()
    if not pid:
        if not (req.api_key and req.collection_key):
            raise HTTPException(status_code=400, detail="Need project_id or api_key+collection_key.")
        loop = asyncio.get_event_loop()
        try:
            pid = await loop.run_in_executor(executor, rag_index.project_key, req.api_key, req.collection_key)
        except ZoteroAuthError as e:
            raise HTTPException(status_code=401, detail=str(e))
    return {**rag_index.index_status(pid), "project_id": pid}


@app.post("/rag/index")
async def rag_index_build(req: RagIndexRequest):
    from zotero_web import ZoteroAuthError
    import rag_index
    if not req.api_key or not req.collection_key:
        raise HTTPException(status_code=400, detail="Indexing needs api_key and collection_key.")
    loop = asyncio.get_event_loop()
    try:
        return await asyncio.wait_for(
            loop.run_in_executor(executor, rag_index.index_web_collection, req.api_key, req.collection_key),
            timeout=600.0,
        )
    except ZoteroAuthError as e:
        raise HTTPException(status_code=401, detail=str(e))
    except asyncio.TimeoutError:
        raise HTTPException(status_code=504, detail="Indexing the Zotero library timed out")


# ---- Data-extraction auto-draft (Step 8): draft each cell from the paper's own
# text, grounded. The researcher edits/approves; the Step-8 review checks it.
class ExtractionAutofillRequest(BaseModel):
    fields: List[str]
    research_type: Optional[str] = ""   # e.g. SCOPING_REVIEW — scoping charts (no risk-of-bias framing)
    # Zotero source — same shape the PICO step uses (local dir+id OR web key+key).
    source: str = "local"            # "local" | "web"
    dir: str = ""                    # local library path (optional; auto-found)
    collection_id: Optional[int] = None
    api_key: str = ""                # web
    collection_key: str = ""         # web


@app.post("/extraction/autofill")
async def extraction_autofill(req: ExtractionAutofillRequest):
    from extraction_autofill import draft_from_collection
    if not req.fields:
        raise HTTPException(status_code=400, detail="No extraction fields given.")
    loop = asyncio.get_event_loop()
    try:
        if req.source == "web":
            if not req.api_key or not req.collection_key:
                raise HTTPException(status_code=400, detail="Web source needs api_key and collection_key.")
            studies = await asyncio.wait_for(
                loop.run_in_executor(executor, draft_from_collection, "web", req.collection_key, req.fields, req.research_type, req.api_key),
                timeout=_READING_TIMEOUT,
            )
        else:
            from zotero_reader import find_zotero_dir
            zdir = find_zotero_dir(req.dir)
            if not zdir:
                raise HTTPException(status_code=404, detail="No Zotero library found.")
            if req.collection_id is None:
                raise HTTPException(status_code=400, detail="Local source needs a collection_id.")
            studies = await asyncio.wait_for(
                loop.run_in_executor(executor, draft_from_collection, "local", req.collection_id, req.fields, req.research_type, "", zdir),
                timeout=_READING_TIMEOUT,
            )
        return {"studies": studies}
    except asyncio.TimeoutError:
        raise HTTPException(status_code=504, detail=_READING_TIMED_OUT)


@app.post("/gatekeeper/run")
async def gatekeeper_run(req: GatekeeperRequest):
    loop = asyncio.get_event_loop()
    try:
        result = await asyncio.wait_for(
            loop.run_in_executor(executor, run_evidence_gatekeeper, req.summary, req.audit),
            timeout=300.0
        )
        return result
    except asyncio.TimeoutError:
        raise HTTPException(status_code=504, detail="Evidence Gatekeeper timed out")


@app.post("/references/check")
async def references_check(req: ReferencesRequest):
    """Checks the reference list of the manuscript against CrossRef and Europe PMC."""
    loop = asyncio.get_event_loop()
    try:
        return await asyncio.wait_for(
            loop.run_in_executor(executor, check_reference_list, req.references[:200000]), timeout=280.0)
    except asyncio.TimeoutError:
        raise HTTPException(status_code=504, detail="The reference check took too long")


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
                timeout=300.0
            )
        except asyncio.TimeoutError:
            raise HTTPException(status_code=504, detail="Evidence Gatekeeper timed out")

    raw_papers = req.audit.get("_raw_papers", [])
    suggested_databases = req.summary.get("suggested_databases")
    xlsx_bytes = citations_excel_bytes(audit_trail, raw_papers=raw_papers, suggested_databases=suggested_databases)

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
            loop.run_in_executor(executor, search_databases, req.keywords, req.databases, 100),
            timeout=60.0
        )
        return {"papers": papers, "failed_databases": failed_databases}
    except asyncio.TimeoutError:
        raise HTTPException(status_code=504, detail="Database search timed out")


@app.post("/search/export.xlsx")
def search_export_excel(req: PaperExportRequest):
    # Backfill/upgrade abstracts (missing or truncated, e.g. Crossref records)
    # from Europe PMC so the export is usable for downstream grounding.
    papers = enrich_abstracts(req.papers)
    xlsx_bytes = papers_excel_bytes(papers, research_title=req.research_title or "")
    headers = {"Content-Disposition": 'attachment; filename="selected_papers.xlsx"'}
    return Response(
        content=xlsx_bytes,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers=headers,
    )


@app.post("/search/export.ris")
def search_export_ris(req: PaperExportRequest):
    # Backfill/upgrade abstracts (missing or truncated) from Europe PMC so the
    # RIS carries the fullest real abstract for the downstream Zotero -> PICO step.
    papers = enrich_abstracts(req.papers)
    body = ris_bytes(papers)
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
            loop.run_in_executor(executor, run_statistical_synthesizer, req.summary, req.playbook, req.framework_elements, req.outcome_type or ""),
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
        return run_quality_engine(req.summary, req.audit, req.playbook, req.screening, req.synthesizer, req.project, req.ethics_checks)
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


def _run_packager_fallback(req: PackagerRequest):
    """AI-drafted fallback — only used when the researcher hasn't written
    real content yet (e.g. jumping straight to Downloads before Step 11-12)."""
    return run_publication_packager(req.summary, req.audit, req.playbook, req.screening, req.synthesizer, req.quality)


# Each helper returns raw file bytes and contains the "use the researcher's
# real content, else fall back to an AI draft" logic — shared by the single-
# file download endpoints below AND the multi-select ZIP endpoint, so both
# paths build identical output instead of duplicating the fallback branching.

async def _manuscript_docx_bytes(req: PackagerRequest) -> bytes:
    if req.manuscript_sections and any((v or "").strip() for v in req.manuscript_sections.values()):
        manuscript_md = markdown_from_manuscript_sections(req.manuscript_sections, req.declarations)
    else:
        loop = asyncio.get_event_loop()
        try:
            result = await asyncio.wait_for(loop.run_in_executor(executor, _run_packager_fallback, req), timeout=120.0)
        except asyncio.TimeoutError:
            raise HTTPException(status_code=504, detail="Packager timed out")
        manuscript_md = result.get("files", {}).get("manuscript", "")
    return docx_bytes_from_markdown(manuscript_md, title="Manuscript")


async def _cover_letter_docx_bytes(req: PackagerRequest) -> bytes:
    if req.cover_letter and req.cover_letter.strip():
        cover_md = req.cover_letter
    else:
        loop = asyncio.get_event_loop()
        try:
            result = await asyncio.wait_for(loop.run_in_executor(executor, _run_packager_fallback, req), timeout=120.0)
        except asyncio.TimeoutError:
            raise HTTPException(status_code=504, detail="Packager timed out")
        cover_md = result.get("files", {}).get("cover_letter", "")
    # Fill the [Journal Name] placeholder with the chosen target journal so the
    # exported letter names the journal instead of a template token. Covers both
    # a user-supplied letter and the generated fallback; the italicised form
    # *[Journal Name]* is handled by the same substring replace.
    if req.target_journal and req.target_journal.strip():
        cover_md = cover_md.replace("[Journal Name]", req.target_journal.strip())
    return docx_bytes_from_markdown(cover_md, title="Cover Letter")


async def _checklist_pdf_bytes(req: PackagerRequest) -> bytes:
    is_rct = req.research_type == 'RCT'
    checklist_name = CHECKLIST_NAME_BY_TYPE.get(req.research_type)
    if req.author_checklist_full:
        checklist_md = markdown_from_full_checklist(req.author_checklist_full, checklist_name=checklist_name)
    elif req.author_checklist:
        checklist_md = markdown_from_checklist(req.author_checklist, is_rct=is_rct, checklist_name=checklist_name)
    else:
        loop = asyncio.get_event_loop()
        try:
            result = await asyncio.wait_for(loop.run_in_executor(executor, _run_packager_fallback, req), timeout=120.0)
        except asyncio.TimeoutError:
            raise HTTPException(status_code=504, detail="Packager timed out")
        checklist_md = result.get("files", {}).get("author_checklist", "")
    return checklist_pdf_bytes(checklist_md, title="Author Checklist")


async def _flow_diagram_png_bytes(req: PackagerRequest) -> bytes:
    if req.flow_diagram and any(v not in (None, "") for v in req.flow_diagram.values()):
        flow = flow_dict_from_numbers(
            req.flow_diagram,
            is_rct=(req.research_type in ('RCT', 'RCT_COMPLETED')),
            is_cohort=(req.research_type == 'COHORT_STUDY'),
            checklist_name=CHECKLIST_NAME_BY_TYPE.get(req.research_type, "PRISMA 2020"),
            completed=(req.research_type == 'RCT_COMPLETED'),
        )
    else:
        loop = asyncio.get_event_loop()
        try:
            result = await asyncio.wait_for(loop.run_in_executor(executor, _run_packager_fallback, req), timeout=120.0)
        except asyncio.TimeoutError:
            raise HTTPException(status_code=504, detail="Packager timed out")
        flow = result.get("files", {}).get("flow_diagram", {})
    return flow_diagram_png_bytes(flow)


@app.post("/packager/manuscript")
async def packager_manuscript(req: PackagerRequest):
    docx_bytes = await _manuscript_docx_bytes(req)
    headers = {"Content-Disposition": 'attachment; filename="Manuscript.docx"'}
    return Response(content=docx_bytes, media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document", headers=headers)


@app.post("/packager/cover_letter")
async def packager_cover_letter(req: PackagerRequest):
    docx_bytes = await _cover_letter_docx_bytes(req)
    headers = {"Content-Disposition": 'attachment; filename="Cover_Letter.docx"'}
    return Response(content=docx_bytes, media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document", headers=headers)


@app.post("/packager/checklist")
async def packager_checklist(req: PackagerRequest):
    pdf_bytes = await _checklist_pdf_bytes(req)
    headers = {"Content-Disposition": f'attachment; filename="{_short_label(req.research_type)}_Checklist.pdf"'}
    return Response(content=pdf_bytes, media_type="application/pdf", headers=headers)


@app.post("/packager/flow_diagram")
async def packager_flow_diagram(req: PackagerRequest):
    png_bytes = await _flow_diagram_png_bytes(req)
    headers = {"Content-Disposition": f'attachment; filename="{_short_label(req.research_type)}_Flow_Diagram.png"'}
    return Response(content=png_bytes, media_type="image/png", headers=headers)


@app.post("/packager/search_strategy")
async def packager_search_strategy(req: PackagerRequest):
    if not req.search:
        raise HTTPException(status_code=422, detail="No search strategy data provided (complete Step 3 first).")
    docx_bytes = search_strategy_docx_bytes(req.search)
    headers = {"Content-Disposition": 'attachment; filename="Search_Strategy.docx"'}
    return Response(content=docx_bytes, media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document", headers=headers)


@app.post("/packager/rob_summary")
async def packager_rob_summary(req: PackagerRequest):
    if not req.rob_data or not req.rob_data.get("studies"):
        raise HTTPException(status_code=422, detail="No risk-of-bias data provided (complete Step 9 first).")
    png_bytes = rob_summary_png_bytes(req.rob_data)
    headers = {"Content-Disposition": 'attachment; filename="Risk_of_Bias_Summary.png"'}
    return Response(content=png_bytes, media_type="image/png", headers=headers)


@app.post("/packager/osf_details")
async def packager_osf_details(req: PackagerRequest):
    if not req.osf:
        raise HTTPException(status_code=422, detail="No project details provided.")
    headers = {"Content-Disposition": 'attachment; filename="OSF_Project_Details.docx"'}
    return Response(content=osf_details_docx_bytes(req.osf), media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document", headers=headers)


class SubmissionZipRequest(PackagerRequest):
    # Which files to include, by key: "manuscript", "cover_letter",
    # "checklist", "flow_diagram", "search_strategy", "rob_summary", "vfinal", "osf".
    files:  List[str]      = []
    vfinal: Optional[dict] = None  # {research, screening, access, extraction} — only needed if "vfinal" is selected


@app.post("/packager/submission_zip")
async def packager_submission_zip(req: SubmissionZipRequest):
    """Bundles the researcher's selected submission files into one ZIP —
    used by the multi-select 'Download Selected' action on the Final Review
    page. A single ZIP avoids the browser popup-blocker issues that come
    with triggering several separate downloads from one click."""
    if not req.files:
        raise HTTPException(status_code=422, detail="No files selected.")

    buffer = io.BytesIO()
    included = 0
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as zf:
        if "manuscript" in req.files:
            zf.writestr("Manuscript.docx", await _manuscript_docx_bytes(req))
            included += 1
        if "cover_letter" in req.files:
            zf.writestr("Cover_Letter.docx", await _cover_letter_docx_bytes(req))
            included += 1
        if "checklist" in req.files:
            zf.writestr(f"{_short_label(req.research_type)}_Checklist.pdf", await _checklist_pdf_bytes(req))
            included += 1
        if "flow_diagram" in req.files:
            zf.writestr(f"{_short_label(req.research_type)}_Flow_Diagram.png", await _flow_diagram_png_bytes(req))
            included += 1
        if "search_strategy" in req.files and req.search:
            zf.writestr("Search_Strategy.docx", search_strategy_docx_bytes(req.search))
            included += 1
        if "rob_summary" in req.files and req.rob_data and req.rob_data.get("studies"):
            zf.writestr("Risk_of_Bias_Summary.png", rob_summary_png_bytes(req.rob_data))
            included += 1
        if "vfinal" in req.files and req.vfinal:
            zf.writestr("vFINAL_Extraction.xlsx", vfinal_excel_bytes(req.vfinal))
            included += 1
        if "osf" in req.files and req.osf:
            zf.writestr("OSF_Project_Details.docx", osf_details_docx_bytes(req.osf))
            included += 1

    if included == 0:
        raise HTTPException(status_code=422, detail="None of the selected files have data available yet.")

    buffer.seek(0)
    headers = {"Content-Disposition": 'attachment; filename="Submission_Package.zip"'}
    return Response(content=buffer.read(), media_type="application/zip", headers=headers)


# ============================================================
# ROUTE — Search Strategy Generator
# ============================================================

# Per-database syntax guidance for the search-string generator. Every
# database a researcher can select on the Search Strategy step (see
# ALL_DATABASES in frontend/app/search/page.js) must appear here — a
# database missing from this map falls back to a generic keyword string
# with no controlled vocabulary or field tags, which fails PRISMA 2020's
# requirement for reproducible, database-appropriate search strings.
SEARCH_DB_SYNTAX_GUIDE = {
    "PUBMED": '(MeSH terms in the form "Term"[MeSH Terms] combined with free-text synonyms in the form "term"[Title/Abstract])',
    "SCOPUS": "(field-tagged string using TITLE-ABS-KEY(), concept blocks combined with AND, synonyms within a block combined with OR)",
    "WEB_OF_SCIENCE": "(field-tagged string using TS= (Topic), concept blocks combined with AND, synonyms within a block combined with OR)",
    "COCHRANE": '(Cochrane Library / CENTRAL syntax: MeSH descriptor terms in the form [mh "Term"] or [mh "Term" explode all trees], combined with free text using the ti,ab,kw field tag e.g. ("term"):ti,ab,kw — concept blocks combined with AND, synonyms within a block combined with OR. CRITICAL Cochrane truncation rule: a wildcard (*) is NOT allowed inside a quoted phrase; for a MULTI-WORD term that needs truncation use the NEXT adjacency operator, e.g. (foot NEXT ulcer*):ti,ab,kw NOT ("foot ulcer*"):ti,ab,kw. A wildcard on a SINGLE unquoted word is fine, e.g. (ulcer*):ti,ab,kw. Do NOT place hyphens inside quoted phrases — use the space form or NEXT, e.g. ("hard to heal"):ti,ab,kw or (hard NEXT to NEXT heal):ti,ab,kw, never ("hard-to-heal"):ti,ab,kw. Keep Boolean operators AND/OR/NEXT uppercase.)',
    "EMBASE": '(Ovid Embase syntax: Emtree subject headings using exp "Term"/, combined with free text using the .ti,ab. field tag e.g. term.ti,ab. — concept blocks combined with AND, synonyms within a block combined with OR)',
    "EPISTEMONIKOS": '(Epistemonikos search syntax: plain Boolean using AND / OR / NOT (uppercase) and quoted "phrases", searched across title/abstract — Epistemonikos has NO controlled-vocabulary thesaurus and NO field tags, so prioritize comprehensive free-text synonym coverage. Epistemonikos indexes ONLY systematic reviews and broad syntheses, so do NOT add a review-type/study-design filter to the string; the researcher applies the "Systematic review" publication-type filter in the interface.)',
    "PSYCINFO": '(EBSCO/Ovid PsycINFO syntax: APA Thesaurus subject headings using DE "Term" (EBSCO) or exp "Term"/ (Ovid), combined with free text using TI/AB field tags — concept blocks combined with AND, synonyms within a block combined with OR)',
    "CINAHL": '(EBSCO CINAHL syntax: CINAHL Headings using MH "Term+", combined with free text using TI/AB field tags — concept blocks combined with AND, synonyms within a block combined with OR)',
    "ERIC": '(EBSCO/ProQuest ERIC syntax: ERIC Descriptors using DE "Term", combined with free text using TI/AB field tags — concept blocks combined with AND, synonyms within a block combined with OR)',
    "BUSINESS_SOURCE": '(EBSCO Business Source syntax: subject terms using SU "Term", combined with free text using TI/AB field tags — concept blocks combined with AND, synonyms within a block combined with OR)',
    "IEEE": '(IEEE Xplore command search syntax using ("Full Text & Metadata":"term") or ("Document Title":"term") field tags, concept blocks combined with AND, synonyms within a block combined with OR — IEEE Xplore has no controlled-vocabulary thesaurus, so prioritize comprehensive free-text synonym coverage)',
    "ACM": '(ACM Digital Library syntax using [Title: term] OR [Abstract: term] OR [Keywords: term] field tags, concept blocks combined with AND — ACM has no controlled-vocabulary thesaurus, so prioritize comprehensive free-text synonym coverage)',
}

# Default set for callers that don't pass a `databases` list (backward compat).
_DEFAULT_SEARCH_DBS = ["pubmed", "scopus", "web_of_science"]

# Deterministic concept-coverage guard for the search generator (2026-10-24).
# The generator is LLM-based and can intermittently drop the intervention
# concept, yielding a condition-only search. These helpers detect a whole-
# concept omission so the endpoint can retry once. Generic SR/PICO scaffolding
# words are excluded so only DISTINCTIVE intervention terms (e.g. "oxygen")
# drive the check.
_SEARCH_STOPWORDS = {
    "with", "without", "that", "this", "than", "then", "from", "into", "over",
    "under", "using", "used", "any", "all", "per", "the", "and", "for",
    "adult", "adults", "patient", "patients", "people", "person", "persons",
    "study", "studies", "trial", "trials", "standard", "care", "usual",
    "versus", "compared", "comparison", "control", "placebo", "sham", "group",
    "groups", "review", "systematic", "therapy", "therapies", "treatment",
    "treatments", "intervention", "interventions", "effect", "effects",
    "outcome", "outcomes", "disease", "diseases", "condition", "conditions",
    "clinical", "management", "delivery", "mode", "modes", "adjunctive",
}

def _distinctive_tokens(text):
    """Content words (>=4 letters, not generic SR/PICO scaffolding) from a PICO
    element — for a lenient 'is this concept represented at all' check."""
    import re as _re
    return {w for w in _re.findall(r"[a-z]{4,}", (text or "").lower())
            if w not in _SEARCH_STOPWORDS}

def _intervention_covered(result, tokens):
    """True if every non-empty database string contains at least one of the
    intervention's distinctive tokens. Lenient by design: it flags only a
    string that contains NONE of them (a whole-concept omission), never a
    merely differently-phrased one. Unknown (no tokens) -> treated as covered,
    so the guard never blocks when it cannot judge."""
    if not tokens:
        return True
    for db_id, s in result.items():
        if db_id == "filters" or not s:
            continue
        low = s.lower()
        if not any(t in low for t in tokens):
            return False
    return True


# Static fallbacks for the filter SUGGESTIONS. The model is asked to echo these
# back and the response is parsed; when it omits the FILTERS block entirely,
# these keep the suggestion fields from coming back blank. Mirror the FILTERS
# lines in the /search/generate prompt below.
_FILTER_DEFAULTS = {
    "dateRange":  "Suggested: no date limit unless you can justify one (Cochrane/PRISMA default)",
    "language":   "Suggested: English — note that an English-only limit introduces language bias and should be justified",
    "studyTypes": "Suggested: the study designs your review type and PICO imply (confirm against the eligibility criteria)",
}


@app.post("/search/verify_headings")
async def search_verify_headings(req: VerifyHeadingsRequest):
    """Verify every tagged MeSH heading in the search strings against NCBI
    (db=mesh) so the Step-3 review can be handed real validity results instead
    of guessing. Returns {heading: true/false/null} and the invalid list.
    Fails open: on timeout/error, headings come back as null (unverified)."""
    from database_search import verify_mesh_headings
    # Union all strings; the regex only matches [MeSH]-style tags, so Scopus /
    # ERIC syntax contributes nothing and PubMed / Cochrane are covered.
    combined = "\n".join(str(v) for v in (req.strings or {}).values())
    loop = asyncio.get_event_loop()
    try:
        result = await asyncio.wait_for(
            loop.run_in_executor(executor, verify_mesh_headings, combined),
            timeout=60.0,
        )
    except asyncio.TimeoutError:
        result = {}
    invalid = [h for h, v in result.items() if v is False]
    return {"headings": result, "invalid": invalid}


@app.post("/search/generate")
def search_generate(req: SearchGenerateRequest):
    import anthropic
    import re
    client = anthropic.Anthropic()

    pico = req.pico
    keywords = req.keywords or []

    requested_dbs = req.databases or _DEFAULT_SEARCH_DBS
    # Preserve order, drop unknown/unsupported ids, de-dupe.
    db_ids = list(dict.fromkeys(
        db_id for db_id in requested_dbs if db_id.upper() in SEARCH_DB_SYNTAX_GUIDE
    ))
    if not db_ids:
        db_ids = _DEFAULT_SEARCH_DBS

    db_labels = [db_id.upper() for db_id in db_ids]
    database_instructions = "\n\n".join(
        f"{label}:\n{SEARCH_DB_SYNTAX_GUIDE[label]}" for label in db_labels
    )

    # Umbrella reviews / overviews of reviews search FOR existing systematic
    # reviews and meta-analyses, not primary studies. Without a review-type
    # (study-design) filter, a PubMed/Embase/etc. string retrieves primary
    # trials — wrong unit of inclusion. Inject that instruction for this type
    # only; Epistemonikos is exempt because it indexes reviews natively.
    _rt = (req.review_type or "").lower()
    umbrella_note = ""
    if "umbrella" in _rt or "overview of review" in _rt:
        umbrella_note = (
            "\n\nUMBRELLA / OVERVIEW-OF-REVIEWS SEARCH (critical — the unit of inclusion is REVIEWS, not primary studies):\n"
            "6. EVERY database string MUST include a review-type (study-design) filter block, combined with AND, so the search returns existing systematic reviews and meta-analyses rather than primary trials. Use each database's own mechanism:\n"
            "   - PubMed: add a block such as (\"systematic review\"[Publication Type] OR \"meta-analysis\"[Publication Type] OR systematic[sb] OR \"systematic review\"[Title/Abstract] OR \"meta-analysis\"[Title/Abstract] OR \"umbrella review\"[Title/Abstract] OR \"overview of reviews\"[Title/Abstract]).\n"
            "   - Embase / Scopus / Web of Science / CINAHL / Cochrane: add the equivalent review-type block (\"systematic review\" OR \"meta-analysis\" OR \"umbrella review\" OR \"overview of reviews\") using that database's field tags, plus any review publication-type / Emtree term it provides.\n"
            "   - EPISTEMONIKOS: do NOT add a review-type filter (it indexes only reviews/syntheses); keep its string to the Intervention AND Population blocks and rely on the interface's 'Systematic review' filter.\n"
            "This review-design filter is the ONE study-type block to include. It is NOT an Outcome or Comparator block and does NOT conflict with the recall guidance in point 5."
        )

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

Generate a search string for EACH of the following databases. Each string must:
1. Use that database's controlled vocabulary/thesaurus (MeSH, Emtree, CINAHL Headings, etc.) where the database has one — see the per-database syntax notes below
2. Combine controlled vocabulary AND free-text synonyms with OR
3. Use AND between concept blocks, keeping the number of blocks MINIMAL for sensitivity (recall)
4. Use the correct field tags for that specific database (they differ — do not reuse PubMed syntax for other databases)
5. Be structured for SENSITIVITY, as recommended for systematic-review searches: combine the Intervention block AND the Population block, plus AT MOST ONE core Condition block when the condition is central and distinct from the intervention (e.g. honey AND cough AND children). Do NOT add a separate Outcome block or a Comparator block — including outcome or comparator terms measurably reduces recall (a PIC search retrieves about 85% of relevant studies versus about 69% for a full PICO search) and risks missing eligible trials; outcomes and comparators are screened for later, not searched for. Prefer recall over precision at this stage.{umbrella_note}

Databases and their required syntax:

{database_instructions}

Respond in this EXACT format (keep each label on its own line, one block per database listed above, in the same order):

{chr(10).join(f'{label}:{chr(10)}(the search string for {label})' for label in db_labels)}

FILTERS — these are SUGGESTIONS for the researcher to review and change, NOT values the researcher supplied; begin each value with "Suggested:" and do NOT invent a specific date range the researcher has not chosen:
Date range: Suggested: no date limit unless you can justify one (Cochrane/PRISMA default)
Language: Suggested: English — note that an English-only limit introduces language bias and should be justified
Study types: Suggested: the study designs your review type and PICO imply (confirm against the eligibility criteria)"""

    all_labels = db_labels + ["FILTERS"]

    def extract_block(label, text):
        other_labels = "|".join(re.escape(l) for l in all_labels if l != label)
        pattern = rf"{re.escape(label)}:\s*([\s\S]*?)(?=\n(?:{other_labels}):|$)"
        m = re.search(pattern, text, re.IGNORECASE)
        return m.group(1).strip() if m else ""

    def extract_filter(label, text):
        m = re.search(rf"{label}:\s*(.+)", text, re.IGNORECASE)
        return m.group(1).strip() if m else ""

    def _run(p):
        message = client.messages.create(
            model="claude-sonnet-5-5",
            # Enough headroom for several long, comprehensive Boolean strings in
            # one response — at 4000 the LAST database's string could truncate
            # mid-term (e.g. Epistemonikos cut off at "neonat"), which breaks the
            # reproducibility criterion PRIOR/PRISMA require. Raised 8000 -> 16000
            # for the longest multi-section generations.
            max_tokens=16000,
            thinking=NO_THINKING,
            messages=[{"role": "user", "content": p}]
        )
        text = extract_text(message)
        # The model sometimes writes the FILTERS header WITHOUT a colon
        # ("FILTERS" not "FILTERS:"); the block parser keys on "FILTERS:", so
        # without this the filter text lands inside the last DB string AND the
        # filter fields come back blank. Normalise the header so both work.
        text = re.sub(r"(?m)^FILTERS\b:?", "FILTERS:", text)
        filters_idx = text.upper().find("FILTERS:")
        filters_block = text[filters_idx:] if filters_idx >= 0 else ""
        res = {db_id: extract_block(db_id.upper(), text) for db_id in db_ids}
        res["filters"] = {
            "dateRange":  extract_filter("Date range", filters_block) or _FILTER_DEFAULTS["dateRange"],
            "language":   extract_filter("Language", filters_block)   or _FILTER_DEFAULTS["language"],
            "studyTypes": extract_filter("Study types", filters_block) or _FILTER_DEFAULTS["studyTypes"],
        }
        return res

    result = _run(prompt)

    # Deterministic concept guard: if the generator dropped the intervention
    # concept from any string (a condition-only search), retry ONCE with an
    # explicit instruction and keep the retry only if it restores coverage.
    # If coverage can't be judged, or the retry doesn't help, the original
    # result is returned unchanged (the Step-3 review remains the backstop).
    itv_text = pico.get("I") or pico.get("intervention") or ""
    itv_tokens = _distinctive_tokens(itv_text)
    if itv_tokens and not _intervention_covered(result, itv_tokens):
        retry_prompt = prompt + (
            "\n\nIMPORTANT: a previous attempt OMITTED the intervention concept "
            "from at least one database string. EVERY database string MUST "
            "contain the Intervention block AND the Population/condition block, "
            "combined with AND. Regenerate ALL strings with BOTH concept blocks present."
        )
        retry = _run(retry_prompt)
        if _intervention_covered(retry, itv_tokens):
            result = retry

    return result


# ============================================================
# ROUTE — Claude Step Review (proxy to avoid CORS)
# ============================================================

# ============================================================
# QA fix R1 (2026-10-15): grounded PRISMA 2020 item numbers in reviews.
# In QA, a Step 1 review cited PRISMA 2020 items with the wrong numbers
# ("Item 6 = eligibility criteria" — it is Item 5; "Item 4 = rationale" —
# it is Item 3; "Items 12 and 18 = outcomes" — outcomes are Item 10a).
# Every playbook step's review goes through this endpoint, so when a prompt
# is about PRISMA 2020 the official item list is attached and the reviewer
# is told to cite item numbers only from it.
# Source: Page MJ et al. The PRISMA 2020 statement. BMJ 2021;372:n71,
# Table 1 (PMC8007028). Not attached to PRISMA-ScR prompts, whose checklist
# is numbered differently.
# ============================================================
PRISMA_2020_ITEMS = """PRISMA 2020 checklist — official item numbers (Page et al., BMJ 2021;372:n71, Table 1):
TITLE: 1 Title
ABSTRACT: 2 Abstract
INTRODUCTION: 3 Rationale; 4 Objectives
METHODS: 5 Eligibility criteria; 6 Information sources; 7 Search strategy; 8 Selection process;
  9 Data collection process; 10a Data items (outcomes); 10b Data items (other variables);
  11 Study risk of bias assessment; 12 Effect measures; 13a-13f Synthesis methods;
  14 Reporting bias assessment; 15 Certainty assessment
RESULTS: 16a-16b Study selection; 17 Study characteristics; 18 Risk of bias in studies;
  19 Results of individual studies; 20a-20d Results of syntheses; 21 Reporting biases;
  22 Certainty of evidence
DISCUSSION: 23a-23d Discussion
OTHER INFORMATION: 24a-24c Registration and protocol; 25 Support; 26 Competing interests;
  27 Availability of data, code, and other materials"""


# Anti-confabulation clause applied to EVERY step review (QA Finding #5,
# 2026-10-16): the search-strategy review was caught inventing filter values
# ("Date range: 2000-2024", study types) out of fields the prompt had marked
# "Not specified", then grading them as present and justified. A verification
# step must never fill in values the researcher did not actually supply.
_ANTI_CONFABULATION = (
    "GROUND RULE — assess ONLY what is actually present above. If any field, "
    "value, filter, date, or detail is marked 'Not specified', 'Unknown', "
    "'N/A', 'None', or is blank, treat it as NOT PROVIDED: say so explicitly "
    "and, where the checklist requires that item, flag it as a deficiency to "
    "fix. NEVER invent, assume, or fill in a plausible value the researcher did "
    "not supply (such as a date range, language, study type, or justification), "
    "and never grade an unsupplied value as 'present' or 'justified'.\n"
    "CITATION GROUND RULE — refer to a specific paper, review, author, year, or "
    "DOI ONLY when it appears verbatim in the data above (for example the "
    "innovation audit's verified existing reviews, or the included studies). "
    "NEVER name, cite, or attribute a study, author, or publication from your "
    "own training knowledge, and never construct a plausible-looking reference "
    "(e.g. 'Smith et al. 2021') that is not present above. If a point would need "
    "a reference you cannot find in the data, make the point without naming a "
    "source, or say the supporting reference is not available in the pipeline "
    "data — an invented citation is a hallucination and a critical failure."
)


# The reviewer model has no inherent knowledge of the current date and falls
# back on its training-cutoff sense of "now" (QA Finding, 2026-10-17): the Step 4
# review flagged a correct search date (2026-10-17, actually today) as a "future
# date… cannot be verified", and advised "correcting" it to 2024/2025 — turning a
# right value into a wrong one. Grounding every review in the real system date
# fixes temporal judgements the same way verified records fix citation ones.
_TODAY_GROUNDING = (
    "CURRENT DATE — today is {today} (authoritative, from the system clock). "
    "Use ONLY this as 'now' for every temporal judgement; do NOT rely on your own "
    "sense of the current date. A search, execution, or registration date on or "
    "before {today} is NOT a future date and must not be flagged as one, nor "
    "treated as a typo; never advise 'correcting' a date that is consistent with "
    "today. Only a date strictly after {today} is a future date."
)


def _ground_review_prompt(prompt: str) -> str:
    today = date.today().isoformat()
    grounded = f"{_TODAY_GROUNDING.format(today=today)}\n\n{prompt}\n\n{_ANTI_CONFABULATION}"
    if "PRISMA 2020" in prompt and "PRISMA-ScR" not in prompt:
        grounded += (
            "\n\n"
            "REFERENCE — use ONLY these PRISMA 2020 item numbers if you cite PRISMA items. "
            "Do not cite any PRISMA item number, or any Cochrane Handbook chapter/section "
            "number, that you are not certain of; describe the requirement in words instead.\n"
            f"{PRISMA_2020_ITEMS}"
        )
    return grounded


@app.get("/databases/status")
def databases_status():
    """Real searchability of each supported database, so the UI shows a 'needs
    key' hint only when a key is genuinely missing. Free databases are always
    available; the key-gated ones (scopus / web_of_science / lens) are available
    only when their API key is set in the environment. Read-only, no side effects."""
    from database_search import SEARCH_FUNCTIONS, _KEY_GATED
    status = {}
    for db_id in SEARCH_FUNCTIONS:
        gate = _KEY_GATED.get(db_id)
        status[db_id] = bool(gate()) if gate else True
    return {"available": status}


def _zotero_source_texts(ref: ZoteroSource) -> str:
    from zotero_pico import load_collection, source_texts
    zdir = ""
    if ref.source != "web":
        from zotero_reader import find_zotero_dir
        zdir = find_zotero_dir(None)
    papers, project_id = load_collection(ref.source, ref.collection, api_key=ref.api_key, zdir=zdir)
    return source_texts(papers, project_id, ref.papers)


@app.post("/review/step")
def review_step(req: ReviewRequest):
    import anthropic
    client = anthropic.Anthropic()
    prompt = _ground_review_prompt(req.prompt)
    if req.zotero:
        # Added after the grounding rules, which look at the words of the prompt
        # itself and must not react to the words of a paper.
        try:
            prompt = prompt.replace(SOURCE_TEXTS_MARK, _zotero_source_texts(req.zotero))
        except Exception as e:
            print(f"[review] Zotero papers could not be read: {e}")
            return {"feedback": "The papers could not be read from Zotero, so nothing was generated. "
                                "Check the Zotero connection and try again.", "verdict": "ERROR"}
    try:
        message = client.messages.create(
            model="claude-sonnet-5-5",
            # 16000 (raised from 8000): the longest steps (SAP, manuscript) draft
            # several long sections in one response and were truncated mid-sentence
            # at 8000 (observed: the SAP's last field cut off mid-word).
            max_tokens=16000,
            thinking=NO_THINKING,
            messages=[{"role": "user", "content": prompt}]
        )
    except anthropic.BadRequestError as e:
        # e.g. "prompt is too long" — return a readable JSON error instead of a
        # 500, which the frontend otherwise misreports as "could not connect".
        body = getattr(e, "body", None)
        detail = body.get("error", {}).get("message") if isinstance(body, dict) else str(e)
        return {"feedback": f"The review could not be generated — the request was rejected: {detail}", "verdict": "ERROR"}
    except Exception as e:
        return {"feedback": f"The review service errored: {e}", "verdict": "ERROR"}
    feedback = extract_text(message) or "No response received."
    is_approved = "VERDICT: APPROVED" in feedback.upper()
    return {
        "feedback": feedback,
        "verdict": "APPROVED" if is_approved else "NEEDS WORK"
    }


# ============================================================
# RUN
# ============================================================

if __name__ == "__main__":
    # Railway (and most PaaS hosts) inject PORT and expect the app to bind to
    # it; reload is dev-only and must be off when run as a long-lived service.
    port = int(os.environ.get("PORT", 8000))
    is_local = "PORT" not in os.environ
    uvicorn.run("api:app", host="0.0.0.0", port=port, reload=is_local)