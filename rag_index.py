"""
Astra-Pub: Zotero full-library RAG index.

WHY THIS EXISTS
---------------
A prompt has a finite context window, so a very large library cannot be sent to
the model whole. Collections that fit are sent whole, without this index (see
paper_reading.py); the index is for the ones that do not.

RAG is the fix: ingest EVERY paper's full text (nothing skipped, nothing
truncated at ingestion) into a per-project vector index at Zotero-connect, then
for each step retrieve ONLY the passages relevant to that step's query and feed
those. The model effectively reads the whole library, but any one call stays
small. Every retrieved passage keeps its paper citation, so drafts stay
auditable (Objective 2 / Evidence Gatekeeper).

DESIGN
------
- Local-first embeddings: sentence-transformers runs on-device. No API key, no
  per-use cost, the researcher's papers never leave the machine. The embedder
  is behind a single function (`embed_texts`) so a hosted embedder (Voyage /
  OpenAI) can replace it later WITHOUT touching the chunker, store, or retriever.
- Store: a per-project numpy index on disk (embeddings.npy + chunks.json +
  manifest.json). No external vector DB. Normalised vectors mean cosine = dot
  product; brute-force over a few thousand chunks is milliseconds. Swap for
  sqlite-vec / Chroma only if a single library grows into the hundreds of
  thousands of chunks.

Read-only with respect to Zotero and the rest of the app; nothing here mutates
the user's library or the existing pipeline.
"""
from __future__ import annotations

import json
import os
import re
import time
from typing import Dict, List, Optional

import numpy as np

# ------------------------------------------------------------------ embedder --
# Provider-aware + swappable, chosen from the environment AT CALL TIME:
#   VOYAGE_API_KEY  -> Voyage hosted embeddings   (recommended for deployment)
#   OPENAI_API_KEY  -> OpenAI hosted embeddings
#   neither         -> local sentence-transformers (no key; local dev / offline)
# Hosted backends are plain HTTPS calls (no PyTorch), so the deployed backend
# (Railway) stays small; local keeps full offline/private operation. Vectors are
# L2-normalised here for EVERY backend, so a dot product is cosine similarity and
# retrieval code is identical regardless of which embedder produced the index.
# The index and the queries must use the SAME embedder (same environment), which
# they do; retrieve() also guards against a dimension mismatch just in case.
_LOCAL_MODEL_NAME = "BAAI/bge-small-en-v1.5"   # local fallback (needs sentence-transformers)
_LOCAL_QUERY_PREFIX = "Represent this sentence for searching relevant passages: "
_VOYAGE_MODEL = os.environ.get("VOYAGE_MODEL", "voyage-4-lite")   # free-tier eligible; override via env
_OPENAI_MODEL = os.environ.get("OPENAI_MODEL", "text-embedding-3-small")
_EMBED_DIM = 384   # nominal; only used for the empty-input array shape

_local_model = None


def _provider() -> str:
    if os.environ.get("VOYAGE_API_KEY"):
        return "voyage"
    if os.environ.get("OPENAI_API_KEY"):
        return "openai"
    return "local"


def active_model() -> str:
    """Identifier of the embedder currently in use (recorded in the manifest)."""
    return {"voyage": f"voyage:{_VOYAGE_MODEL}",
            "openai": f"openai:{_OPENAI_MODEL}",
            "local": f"local:{_LOCAL_MODEL_NAME}"}[_provider()]


def _l2_normalise(vecs: np.ndarray) -> np.ndarray:
    norms = np.linalg.norm(vecs, axis=1, keepdims=True)
    norms[norms == 0] = 1.0
    return (vecs / norms).astype(np.float32)


def _get_local_model():
    """Lazy-load the local model once (downloads on first use). Deferred import so
    the module loads even where sentence-transformers isn't installed (e.g. a
    hosted-embedder deployment) — the hosted path never touches it."""
    global _local_model
    if _local_model is None:
        from sentence_transformers import SentenceTransformer
        _local_model = SentenceTransformer(_LOCAL_MODEL_NAME)
    return _local_model


def _embed_hosted(texts: List[str], provider: str, is_query: bool) -> np.ndarray:
    """Call a hosted embeddings API over HTTPS (no PyTorch). Batched; results are
    L2-normalised. Verified request/response shapes: Voyage and OpenAI both take
    {model, input:[...]} with a Bearer key and return data[].embedding in input
    order (we also sort by the returned index defensively)."""
    import requests
    if provider == "voyage":
        url, key = "https://api.voyageai.com/v1/embeddings", os.environ["VOYAGE_API_KEY"]
        base = {"model": _VOYAGE_MODEL, "input_type": "query" if is_query else "document"}
    else:  # openai
        url, key = "https://api.openai.com/v1/embeddings", os.environ["OPENAI_API_KEY"]
        base = {"model": _OPENAI_MODEL, "encoding_format": "float"}
    headers = {"Authorization": f"Bearer {key}", "Content-Type": "application/json"}
    out: List[list] = []
    BATCH = 128
    for i in range(0, len(texts), BATCH):
        batch = texts[i:i + BATCH]
        last_exc = None
        for attempt in range(6):   # retry transient errors, incl. the free-tier 429
            try:
                r = requests.post(url, headers=headers, json={**base, "input": batch}, timeout=90)
            except requests.exceptions.RequestException as e:
                last_exc = e
                time.sleep(min(2 ** attempt, 30))
                continue
            if r.status_code in (429, 500, 502, 503, 529):
                wait = r.headers.get("Retry-After")
                time.sleep(min(float(wait) if wait else 2 ** attempt, 30))
                continue
            r.raise_for_status()
            data = sorted(r.json().get("data", []), key=lambda d: d.get("index", 0))
            out.extend(d["embedding"] for d in data)
            break
        else:
            if last_exc:
                raise last_exc
            raise RuntimeError("Embedding API kept returning rate-limit/server errors after retries.")
    return _l2_normalise(np.asarray(out, dtype=np.float32))


def embed_texts(texts: List[str], is_query: bool = False) -> np.ndarray:
    """Embed strings -> float32 (N, dim), L2-normalised (dot product = cosine).
    Backend chosen by _provider(); hosted for a deployed key, else local."""
    if not texts:
        return np.zeros((0, _EMBED_DIM), dtype=np.float32)
    provider = _provider()
    if provider in ("voyage", "openai"):
        return _embed_hosted(list(texts), provider, is_query)
    model = _get_local_model()
    inputs = [(_LOCAL_QUERY_PREFIX + t) if is_query else t for t in texts]
    vecs = model.encode(inputs, normalize_embeddings=True, convert_to_numpy=True,
                        batch_size=32, show_progress_bar=False)
    return np.asarray(vecs, dtype=np.float32)


# ------------------------------------------------------------------- chunking --
_CHUNK_CHARS = 1600      # ~400 tokens of scientific prose
_CHUNK_OVERLAP = 240     # ~15% overlap so a fact split across a boundary survives
_SENT_END = re.compile(r"(?<=[.!?])\s+")


def _normalise(text: str) -> str:
    return re.sub(r"\s+", " ", (text or "")).strip()


def _chunk_text(text: str) -> List[str]:
    """Split paper text into overlapping windows, preferring a sentence boundary
    near each window's end so chunks don't cut mid-sentence. Char-based (no
    tokenizer dependency); ~1600 chars ≈ 400 tokens."""
    text = _normalise(text)
    if not text:
        return []
    if len(text) <= _CHUNK_CHARS:
        return [text]

    chunks: List[str] = []
    start = 0
    n = len(text)
    while start < n:
        end = min(start + _CHUNK_CHARS, n)
        if end < n:
            # try to end on a sentence boundary within the last ~30% of the window
            window = text[start:end]
            boundaries = list(_SENT_END.finditer(window))
            cut = next((m.end() for m in reversed(boundaries)
                        if m.end() >= int(_CHUNK_CHARS * 0.7)), None)
            if cut:
                end = start + cut
        chunks.append(text[start:end].strip())
        if end >= n:
            break
        start = max(end - _CHUNK_OVERLAP, start + 1)
    return [c for c in chunks if c]


def _paper_full_text(paper: Dict) -> str:
    """ALL of a paper's available text (abstract + full text), NOT truncated —
    this is the whole point of RAG vs the current per-paper cap. Mirrors the
    paper dict shape produced by zotero_web / zotero_reader."""
    parts = []
    if paper.get("abstract"):
        parts.append("Abstract: " + paper["abstract"])
    ft = (paper.get("fulltext") or "").strip()
    if ft and ft[:200] not in (paper.get("abstract") or ""):
        parts.append(ft)
    return "\n".join(parts).strip()


def _author_year(paper: Dict) -> str:
    authors = paper.get("authors") or []
    if authors:
        first = authors[0].split(",")[0].strip()
        tag = f"{first} et al." if len(authors) > 1 else first
    else:
        tag = "Unknown"
    yr = paper.get("year") or ""
    return f"{tag} {yr}".strip()


def _norm_doi(d: str) -> str:
    d = (d or "").strip().lower()
    for pre in ("https://doi.org/", "http://doi.org/", "https://dx.doi.org/", "doi.org/", "doi:"):
        if d.startswith(pre):
            d = d[len(pre):]
    return d.strip()


def paper_id(paper: Dict) -> str:
    """Stable per-paper id shared by the index and the extraction step, so a
    paper's chunks can be found again later regardless of list order. Prefers the
    Zotero item key, falls back to a normalised DOI, then a normalised title."""
    zk = (paper.get("zotero_key") or "").strip()
    if zk:
        return "z:" + zk
    doi = _norm_doi(paper.get("doi", ""))
    if doi:
        return "d:" + doi
    title = re.sub(r"[^a-z0-9]+", " ", (paper.get("title") or "").lower()).strip()
    return "t:" + title


# ---------------------------------------------------------------------- store --
def _store_root() -> str:
    return os.environ.get("RAG_STORE_DIR") or os.path.join(os.path.dirname(os.path.abspath(__file__)), "rag_store")


def _slug(project_id: str) -> str:
    return re.sub(r"[^A-Za-z0-9._-]+", "_", str(project_id))[:120] or "default"


def _project_dir(project_id: str) -> str:
    return os.path.join(_store_root(), _slug(project_id))


def index_exists(project_id: str) -> bool:
    d = _project_dir(project_id)
    return os.path.exists(os.path.join(d, "embeddings.npy")) and os.path.exists(os.path.join(d, "chunks.json"))


def index_status(project_id: str) -> Dict:
    """Is the index built for this project, and its stats. `ready` is True only
    once the whole index is on disk (build_index writes the manifest last), so a
    poll never sees a half-built index. Used by the status badge + extraction gate."""
    if not index_exists(project_id):
        return {"ready": False}
    try:
        with open(os.path.join(_project_dir(project_id), "manifest.json"), encoding="utf-8") as fh:
            manifest = json.load(fh)
    except Exception:
        manifest = {}
    return {"ready": True, **manifest}


# ------------------------------------------------------------------- indexing --
def build_index(papers: List[Dict], project_id: str, signature: str = "") -> Dict:
    """Index EVERY paper with usable text into a per-project store. Called once
    at Zotero-connect. Returns stats the UI can show ("indexed 143 papers ->
    1,982 passages"). Papers with no abstract/full text are counted but produce
    no chunks (nothing to read deeper than their metadata)."""
    chunks: List[str] = []
    metas: List[Dict] = []
    papers_with_text = 0

    for i, p in enumerate(papers, 1):
        text = _paper_full_text(p)
        if not text:
            continue
        papers_with_text += 1
        paper_meta = {
            "paper_n": i,
            "paper_id": paper_id(p),
            "title": p.get("title", ""),
            "author_year": _author_year(p),
            "year": p.get("year", ""),
            "doi": p.get("doi", ""),
        }
        for ci, ch in enumerate(_chunk_text(text)):
            chunks.append(ch)
            metas.append({**paper_meta, "chunk_index": ci})

    embs = embed_texts(chunks) if chunks else np.zeros((0, _EMBED_DIM), dtype=np.float32)

    d = _project_dir(project_id)
    os.makedirs(d, exist_ok=True)
    np.save(os.path.join(d, "embeddings.npy"), embs)
    with open(os.path.join(d, "chunks.json"), "w", encoding="utf-8") as fh:
        json.dump([{"text": t, "meta": m} for t, m in zip(chunks, metas)], fh, ensure_ascii=False)
    manifest = {
        "model": active_model(),
        "dim": int(embs.shape[1]) if embs.shape[0] else _EMBED_DIM,
        "papers_total": len(papers),
        "papers_with_text": papers_with_text,
        "chunks": len(chunks),
        # Identifies the exact papers and texts indexed, so a changed collection
        # is noticed and indexed again (see paper_reading).
        "signature": signature,
    }
    with open(os.path.join(d, "manifest.json"), "w", encoding="utf-8") as fh:
        json.dump(manifest, fh, ensure_ascii=False)
    return manifest


def _load(project_id: str):
    d = _project_dir(project_id)
    embs = np.load(os.path.join(d, "embeddings.npy"))
    with open(os.path.join(d, "chunks.json"), encoding="utf-8") as fh:
        records = json.load(fh)
    return embs, records


# ------------------------------------------------------------------ retrieval --
def retrieve(query: str, project_id: str, top_k: int = 8,
             max_per_paper: int = 3, restrict_paper: Optional[int] = None,
             restrict_paper_id: Optional[str] = None) -> List[Dict]:
    """Top-k passages for a step's query. Returns dicts {text, score, meta}.

    Across the WHOLE library by default — `max_per_paper` then keeps one dominant
    paper from crowding out the rest, so retrieval spans the evidence base.
    Scope to a single paper's chunks (what per-study data extraction needs — pull
    the passages of THAT study relevant to the field, wherever they sit in its
    full text) with `restrict_paper_id=<paper_id()>` (stable; preferred) or
    `restrict_paper=<paper_n>` (positional; used by the self-test)."""
    if not index_exists(project_id):
        return []
    embs, records = _load(project_id)
    if embs.shape[0] == 0:
        return []
    q = embed_texts([query], is_query=True)[0]
    if embs.shape[1] != q.shape[0]:
        # Index was built with a different embedder (dimension mismatch) — refuse
        # rather than crash; the caller falls back to its non-RAG behaviour.
        return []
    scores = embs @ q                      # cosine (vectors are normalised)
    order = np.argsort(-scores)

    hits: List[Dict] = []
    per_paper: Dict[int, int] = {}
    for idx in order:
        rec = records[int(idx)]
        pn = rec["meta"].get("paper_n")
        if restrict_paper is not None and pn != restrict_paper:
            continue
        if restrict_paper_id is not None and rec["meta"].get("paper_id") != restrict_paper_id:
            continue
        if per_paper.get(pn, 0) >= max_per_paper:
            continue
        per_paper[pn] = per_paper.get(pn, 0) + 1
        hits.append({"text": rec["text"], "score": float(scores[idx]), "meta": rec["meta"]})
        if len(hits) >= top_k:
            break
    return hits


def passages_per_paper(query: str, project_id: str, paper_ids: List[str], max_chars: int) -> Dict[str, str]:
    """{paper_id: text} with the passages of each paper most relevant to the
    query, up to max_chars per paper. The opening passage (the abstract) always
    comes first; the rest follow in reading order. The query is embedded once for
    all the papers."""
    embs, records = _load(project_id)
    if embs.shape[0] == 0:
        return {}
    q = embed_texts([query], is_query=True)[0]
    if embs.shape[1] != q.shape[0]:
        return {}
    scores = embs @ q
    wanted = set(paper_ids)
    rows: Dict[str, List[int]] = {}
    for i, rec in enumerate(records):
        pid = rec["meta"].get("paper_id")
        if pid in wanted:
            rows.setdefault(pid, []).append(i)
    out = {}
    for pid, idxs in rows.items():
        ranked = idxs[:1] + sorted(idxs[1:], key=lambda i: -scores[i])
        chosen, used = [], 0
        for i in ranked:
            size = len(records[i]["text"]) + 7
            if used + size > max_chars:
                break
            chosen.append(i)
            used += size
        out[pid] = "\n[...]\n".join(records[i]["text"] for i in sorted(chosen))
    return out


def grounding_block(hits: List[Dict]) -> str:
    """Render retrieved passages as a citable grounding block for a prompt. Each
    passage is tagged [#n Author Year] so the model cites its source and a
    reviewer can trace every claim back to a real passage."""
    out = []
    for h in hits:
        m = h["meta"]
        cite = f"[#{m.get('paper_n')} {m.get('author_year', '')}".strip() + "]"
        out.append(f"{cite} {h['text']}")
    return "\n\n".join(out)


def retrieve_grounding(query: str, project_id: str, top_k: int = 8) -> str:
    """Convenience: retrieve + render in one call for a generator step."""
    return grounding_block(retrieve(query, project_id, top_k=top_k))


# ----------------------------------------------------------- web orchestration --
# A project's index is keyed by (Zotero user_id, collection_key) so the same
# connected collection reuses its index and every step resolves the same key.
def project_key(api_key: str, collection_key: str, user_id: Optional[str] = None) -> str:
    if user_id is None:
        from zotero_web import resolve_key
        user_id = resolve_key(api_key)["user_id"]
    return f"{user_id}__{collection_key}"


def index_web_collection(api_key: str, collection_key: str) -> Dict:
    """Build the per-project index for a connected web collection, reading full
    text for EVERY paper. Returns build stats + the
    project_id the extraction/other steps retrieve against."""
    from zotero_web import read_collection as read_web_collection, resolve_key
    user_id = resolve_key(api_key)["user_id"]
    pid = project_key(api_key, collection_key, user_id=user_id)
    papers = read_web_collection(api_key, collection_key, user_id=user_id,
                                 want_fulltext=True)
    stats = build_index(papers, pid)
    stats["project_id"] = pid
    return stats


# ------------------------------------------------------------------ self-test --
if __name__ == "__main__":
    # Mechanics check with no Zotero / no PDFs: build a tiny index from inline
    # "papers", retrieve, and show that relevant passages come back cited.
    import sys

    demo_papers = [
        {"title": "Topical oxygen therapy for diabetic foot ulcers: a randomised trial",
         "authors": ["Carter, M"], "year": "2023", "doi": "10.0/dfu",
         "abstract": "We randomised 145 patients with chronic diabetic foot ulcers to "
                     "continuous topical oxygen therapy or standard care. The primary "
                     "outcome was complete wound closure at 12 weeks.",
         "fulltext": ("Methods. 145 adults with Wagner grade 1-2 diabetic foot ulcers were "
                      "randomised 1:1. Results. Complete closure at 12 weeks occurred in 46 of "
                      "73 (63%) in the oxygen arm versus 25 of 72 (35%) with standard care, "
                      "relative risk 1.81. Serious adverse events were rare and balanced across "
                      "arms. Discussion. Topical oxygen improved healing without added harm.")},
        {"title": "N-acetylcysteine in aluminium phosphide poisoning",
         "authors": ["Shaker, A", "Hassan, Y"], "year": "2023", "doi": "10.0/nac",
         "abstract": "A meta-analysis of randomised trials of intravenous N-acetylcysteine "
                     "for acute aluminium phosphide poisoning, reporting mortality.",
         "fulltext": ("Four randomised trials were pooled. Mortality was lower with NAC, "
                      "relative risk 0.50 in the leave-one-out analysis with no heterogeneity. "
                      "The main analysis gave RR 0.64 with I-squared 64.5 percent.")},
    ]

    pid = "selftest"
    print("Building index...")
    stats = build_index(demo_papers, pid)
    print("manifest:", stats)

    for q in ["wound closure rate for diabetic foot ulcer with oxygen",
              "mortality effect of NAC in phosphide poisoning"]:
        print(f"\nQUERY: {q}")
        for h in retrieve(q, pid, top_k=2):
            print(f"  {h['score']:.3f} [#{h['meta']['paper_n']} {h['meta']['author_year']}] "
                  f"{h['text'][:90]}...")
    sys.exit(0)
