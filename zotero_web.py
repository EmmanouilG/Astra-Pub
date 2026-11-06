"""
Zotero *Web* library reader (hosted counterpart of zotero_reader.py).

Reads a user's Zotero library from the Zotero Web API (api.zotero.org) using
their personal API key, so Astra-Pub can induce a grounded PICO from the papers
they curated even when the backend runs in the cloud (Vercel/Railway) and has no
access to the user's local disk. The user's library must be synced to their
Zotero account (zotero.org login) for anything to be visible here.

Output shape is IDENTICAL to zotero_reader.read_collection(), so the PICO
inducer (zotero_pico.induce_pico_from_papers) consumes either source unchanged.
Read-only: never writes to the user's library.
"""
import truststore  # verify TLS against the OS trust store (same reason as llm_client)
truststore.inject_into_ssl()

import time
from typing import Dict, List, Optional

import httpx

_BASE = "https://api.zotero.org"
_HEADERS_VERSION = "3"
WHOLE_LIBRARY = "__ALL__"   # sentinel collection_key: read every top-level item
_PAGE = 100           # Zotero max page size
_FT_MAX_PAPERS = 60   # cap full-text fetches per collection (1 extra call each)
_TIMEOUT = 30.0
_MAX_RETRIES = 4


def _headers(api_key: str) -> Dict[str, str]:
    return {
        "Zotero-API-Key": api_key,
        "Zotero-API-Version": _HEADERS_VERSION,
        "User-Agent": "Astra-Pub/1.0 (systematic-review assistant)",
    }


class ZoteroAuthError(Exception):
    """Invalid/revoked API key or no access to the library."""


def _get(client: httpx.Client, url: str, api_key: str, params: Optional[Dict] = None) -> httpx.Response:
    """GET with Zotero rate-limit handling (429/503 Retry-After, Backoff)."""
    for attempt in range(_MAX_RETRIES):
        r = client.get(url, headers=_headers(api_key), params=params or {}, timeout=_TIMEOUT)
        if r.status_code in (403,):
            raise ZoteroAuthError("Zotero rejected the API key (403). Check the key and its permissions.")
        if r.status_code in (429, 503):
            wait = float(r.headers.get("Retry-After", 2 ** attempt))
            time.sleep(min(wait, 10.0))
            continue
        r.raise_for_status()
        # A 'Backoff' header asks us to slow down on subsequent requests.
        backoff = r.headers.get("Backoff")
        if backoff:
            try:
                time.sleep(min(float(backoff), 10.0))
            except ValueError:
                pass
        return r
    raise httpx.HTTPError("Zotero API kept rate-limiting the request; try again shortly.")


def resolve_key(api_key: str) -> Dict:
    """Return {'user_id', 'username'} for an API key, or raise ZoteroAuthError."""
    if not api_key or not api_key.strip():
        raise ZoteroAuthError("No Zotero API key provided.")
    with httpx.Client() as client:
        try:
            r = _get(client, f"{_BASE}/keys/current", api_key)
        except httpx.HTTPStatusError as e:
            if e.response.status_code in (401, 403, 404):
                raise ZoteroAuthError("Invalid Zotero API key.")
            raise
        data = r.json()
    uid = data.get("userID")
    if not uid:
        raise ZoteroAuthError("Zotero key has no associated user library.")
    return {"user_id": uid, "username": data.get("username", "")}


def _paginate(client: httpx.Client, url: str, api_key: str, params: Optional[Dict] = None) -> List[Dict]:
    """Collect all pages of a Zotero list endpoint (honours Total-Results)."""
    out: List[Dict] = []
    start = 0
    params = dict(params or {})
    while True:
        params.update({"limit": _PAGE, "start": start})
        r = _get(client, url, api_key, params)
        batch = r.json()
        if not batch:
            break
        out.extend(batch)
        total = int(r.headers.get("Total-Results", len(out)))
        start += _PAGE
        if start >= total or len(batch) < _PAGE:
            break
    return out


def list_collections(api_key: str, user_id: Optional[str] = None) -> List[Dict]:
    """All collections with (approx) item counts, so the user can pick one.
    Shape matches zotero_reader.list_collections: {id, name, parent, item_count}."""
    if user_id is None:
        user_id = resolve_key(api_key)["user_id"]
    with httpx.Client() as client:
        raw = _paginate(client, f"{_BASE}/users/{user_id}/collections", api_key)
    cols = []
    for c in raw:
        d = c.get("data", {})
        cols.append({
            "id": c.get("key"),                     # web uses string keys, not ints
            "name": d.get("name", ""),
            "parent": d.get("parentCollection") or None,
            "item_count": (c.get("meta", {}) or {}).get("numItems", 0),
        })
    cols.sort(key=lambda x: (x["name"] or "").lower())
    return cols


def library_count(api_key: str, user_id: Optional[str] = None) -> int:
    """Number of top-level items in the whole library (for the 'Entire library'
    option when papers live in My Library rather than a collection)."""
    if user_id is None:
        user_id = resolve_key(api_key)["user_id"]
    with httpx.Client() as client:
        r = _get(client, f"{_BASE}/users/{user_id}/items/top", api_key, {"limit": 1})
    try:
        return int(r.headers.get("Total-Results", 0))
    except ValueError:
        return 0


def _creators(data: Dict) -> List[str]:
    out = []
    for cr in data.get("creators", []) or []:
        if cr.get("name"):                          # single-field name
            out.append(cr["name"].strip())
        else:
            last, first = cr.get("lastName", ""), cr.get("firstName", "")
            out.append((f"{last}, {first}" if first else last).strip())
    return [a for a in out if a]


def _subcollection_keys(client: httpx.Client, api_key: str, user_id: str, root_key: str) -> List[str]:
    keys, frontier = [root_key], [root_key]
    while frontier:
        nxt = []
        for k in frontier:
            subs = _paginate(client, f"{_BASE}/users/{user_id}/collections/{k}/collections", api_key)
            for s in subs:
                sk = s.get("key")
                if sk and sk not in keys:
                    keys.append(sk); nxt.append(sk)
        frontier = nxt
    return keys


def read_collection(
    api_key: str,
    collection_key: str,
    user_id: Optional[str] = None,
    include_subcollections: bool = True,
    want_fulltext: bool = True,
    ft_max_papers: Optional[int] = _FT_MAX_PAPERS,
) -> List[Dict]:
    """Papers in a web collection, each with metadata, abstract, and (where the
    user has synced it) full text. Same dict shape as zotero_reader.read_collection,
    plus a 'fulltext' string the PICO inducer prefers over the abstract.

    `ft_max_papers` caps how many papers get their full text fetched (1 extra API
    call each). Default = _FT_MAX_PAPERS (60), which keeps the existing per-prompt
    callers cheap. Pass None to fetch full text for EVERY paper — used when
    building the RAG index, where the whole library must be read, not just 60."""
    if user_id is None:
        user_id = resolve_key(api_key)["user_id"]

    with httpx.Client() as client:
        # Pull every item (incl. attachments) once, deduped by key, so we can map
        # parent papers -> their PDF attachments. Either the whole library, or the
        # chosen collection (+ its subcollections).
        items_by_key: Dict[str, Dict] = {}
        if collection_key == WHOLE_LIBRARY:
            item_urls = [f"{_BASE}/users/{user_id}/items"]
        else:
            col_keys = (_subcollection_keys(client, api_key, user_id, collection_key)
                        if include_subcollections else [collection_key])
            item_urls = [f"{_BASE}/users/{user_id}/collections/{ck}/items" for ck in col_keys]
        for url in item_urls:
            for it in _paginate(client, url, api_key):
                k = it.get("key")
                if k and k not in items_by_key:
                    items_by_key[k] = it

        parents, pdf_attach_by_parent = [], {}
        for it in items_by_key.values():
            d = it.get("data", {})
            itype = d.get("itemType")
            if itype == "note":
                continue
            if itype == "attachment":
                parent = d.get("parentItem")
                ct = (d.get("contentType") or "").lower()
                fn = (d.get("filename") or d.get("title") or "").lower()
                if parent and (ct == "application/pdf" or fn.endswith(".pdf")):
                    pdf_attach_by_parent.setdefault(parent, []).append(it.get("key"))
                continue
            parents.append(it)

        papers: List[Dict] = []
        ft_budget = ((ft_max_papers if ft_max_papers is not None else 10**9)
                     if want_fulltext else 0)
        for it in parents:
            d = it.get("data", {})
            key = it.get("key")
            fulltext = ""
            if ft_budget > 0 and pdf_attach_by_parent.get(key):
                for att_key in pdf_attach_by_parent[key]:
                    try:
                        r = _get(client, f"{_BASE}/users/{user_id}/items/{att_key}/fulltext", api_key)
                        content = (r.json() or {}).get("content", "")
                        if content:
                            fulltext = " ".join(content.split())
                            break
                    except (httpx.HTTPStatusError, httpx.HTTPError, ValueError):
                        continue  # 404 = no synced full-text for this attachment
                if fulltext:
                    ft_budget -= 1
            papers.append({
                "zotero_key": key,                      # stable per-paper id (RAG matching)
                "title": d.get("title", ""),
                "authors": _creators(d),
                "year": (d.get("date", "") or "")[:4],
                "doi": d.get("DOI", "") or "",
                "abstract": d.get("abstractNote", "") or "",
                # Bibliographic fields for a complete reference list, from the
                # item's own Zotero Web API record (no extra calls, nothing
                # invented); absent fields come back "" and are omitted.
                "journal": d.get("publicationTitle", "") or "",
                "volume": d.get("volume", "") or "",
                "issue": d.get("issue", "") or "",
                "pages": d.get("pages", "") or "",
                "item_type": d.get("itemType", ""),
                "pdf_paths": [],                        # web: no local paths
                "pdf_available": bool(pdf_attach_by_parent.get(key)),
                "fulltext": fulltext,                   # consumed by zotero_pico
            })
    return papers


if __name__ == "__main__":
    import sys, json
    if len(sys.argv) < 2:
        print("usage: python zotero_web.py <API_KEY> [collection_key]")
        sys.exit(1)
    key = sys.argv[1]
    me = resolve_key(key)
    print(f"Zotero user {me['user_id']} ({me['username']})")
    if len(sys.argv) == 2:
        for c in list_collections(key, me["user_id"]):
            print(f"  [{c['id']}] {c['name']}  ({c['item_count']} items)")
    else:
        papers = read_collection(key, sys.argv[2], me["user_id"])
        print(f"{len(papers)} papers:")
        for p in papers:
            au = (p["authors"][0] + " et al." if len(p["authors"]) > 1 else (p["authors"][0] if p["authors"] else "?"))
            ft = "full-text" if p.get("fulltext") else ("abstract" if p["abstract"] else "title only")
            print(f"  - {p['year']} | {au} | {p['title'][:60]} [{ft}]")
