"""
Zotero local-library reader (Phase 1 of the Zotero -> PICO integration).

Reads Zotero's on-disk data directory (no login / no API key). Lists the user's
collections and returns the papers in a chosen collection with metadata,
abstract and resolved PDF paths, so a later step can induce a PICO grounded in
exactly the papers the researcher curated.

The Zotero DB may be locked while Zotero is running, so we read a copy opened
read-only. Never writes to the user's library.
"""
import os
import shutil
import sqlite3
import tempfile
from typing import Dict, List, Optional


def find_zotero_dir(path: Optional[str] = None) -> Optional[str]:
    """Return a directory containing zotero.sqlite, or None. Checks an explicit
    path first, then the default ~/Zotero."""
    candidates = []
    if path:
        candidates.append(path)
    candidates.append(os.path.join(os.path.expanduser("~"), "Zotero"))
    for c in candidates:
        if c and os.path.isfile(os.path.join(c, "zotero.sqlite")):
            return c
    return None


def _open_ro(zdir: str):
    """Copy zotero.sqlite (+ WAL/SHM) to a temp dir and open it read-only, so a
    running Zotero can't lock us out and we can't corrupt the real DB."""
    src = os.path.join(zdir, "zotero.sqlite")
    tmp = tempfile.mkdtemp(prefix="astra_zotero_")
    dst = os.path.join(tmp, "zotero.sqlite")
    for suffix in ("", "-wal", "-shm"):
        s = src + suffix
        if os.path.exists(s):
            shutil.copy2(s, dst + suffix)
    con = sqlite3.connect(dst)
    con.row_factory = sqlite3.Row
    return con, tmp


def list_collections(zdir: str) -> List[Dict]:
    """All collections with their (direct) item counts, so the user can pick
    the project collection to scope the PICO to."""
    con, tmp = _open_ro(zdir)
    try:
        rows = con.execute(
            """
            SELECT c.collectionID AS id, c.collectionName AS name,
                   c.parentCollectionID AS parent,
                   (SELECT COUNT(*) FROM collectionItems ci
                     JOIN items i ON i.itemID = ci.itemID
                     JOIN itemTypes it ON it.itemTypeID = i.itemTypeID
                    WHERE ci.collectionID = c.collectionID
                      AND it.typeName NOT IN ('attachment','note')
                      AND i.itemID NOT IN (SELECT itemID FROM deletedItems)
                   ) AS item_count
            FROM collections c
            ORDER BY c.collectionName
            """
        ).fetchall()
        return [dict(r) for r in rows]
    finally:
        con.close()
        shutil.rmtree(tmp, ignore_errors=True)


def _fields(con, iid: int) -> Dict[str, str]:
    rows = con.execute(
        """SELECT f.fieldName AS k, idv.value AS v
           FROM itemData d
           JOIN fields f ON f.fieldID = d.fieldID
           JOIN itemDataValues idv ON idv.valueID = d.valueID
           WHERE d.itemID = ?""",
        (iid,),
    ).fetchall()
    return {r["k"]: r["v"] for r in rows}


def _creators(con, iid: int) -> List[str]:
    rows = con.execute(
        """SELECT c.lastName AS last, c.firstName AS first
           FROM itemCreators ic JOIN creators c ON c.creatorID = ic.creatorID
           WHERE ic.itemID = ? ORDER BY ic.orderIndex""",
        (iid,),
    ).fetchall()
    return [(f"{r['last']}, {r['first']}" if r["first"] else (r["last"] or "")).strip()
            for r in rows]


def _pdf_paths(con, zdir: str, iid: int) -> List[str]:
    rows = con.execute(
        """SELECT ia.path AS path, ia.contentType AS ct, i.key AS key
           FROM itemAttachments ia JOIN items i ON i.itemID = ia.itemID
           WHERE ia.parentItemID = ?""",
        (iid,),
    ).fetchall()
    out = []
    for r in rows:
        p = r["path"] or ""
        if r["ct"] and r["ct"] != "application/pdf" and not p.lower().endswith(".pdf"):
            continue
        if p.startswith("storage:"):
            out.append(os.path.join(zdir, "storage", r["key"], p[len("storage:"):]))
        elif p:
            out.append(p)  # linked file: absolute or base-relative path
    return out


def _read_item(con, zdir: str, iid: int) -> Dict:
    f = _fields(con, iid)
    itype = con.execute(
        "SELECT it.typeName FROM items i JOIN itemTypes it ON it.itemTypeID=i.itemTypeID WHERE i.itemID=?",
        (iid,),
    ).fetchone()[0]
    pdfs = _pdf_paths(con, zdir, iid)
    return {
        "title": f.get("title", ""),
        "authors": _creators(con, iid),
        "year": (f.get("date", "") or "")[:4],
        "doi": f.get("DOI", ""),
        "abstract": f.get("abstractNote", ""),
        # Bibliographic fields for a complete reference list. Surfaced from the
        # item's own Zotero record (no network, nothing invented); any field the
        # record lacks comes back "" and is simply omitted from the citation.
        "journal": f.get("publicationTitle", ""),
        "volume": f.get("volume", ""),
        "issue": f.get("issue", ""),
        "pages": f.get("pages", ""),
        "item_type": itype,
        "pdf_paths": pdfs,
        "pdf_available": any(os.path.exists(p) for p in pdfs),
    }


def read_collection(zdir: str, collection_id: int, include_subcollections: bool = True) -> List[Dict]:
    """Papers (non-attachment, non-note, non-trashed) in a collection, optionally
    including its subcollections, each with metadata + resolved PDF paths."""
    con, tmp = _open_ro(zdir)
    try:
        ids = [collection_id]
        if include_subcollections:
            frontier = [collection_id]
            while frontier:
                ph = ",".join("?" * len(frontier))
                subs = [r[0] for r in con.execute(
                    f"SELECT collectionID FROM collections WHERE parentCollectionID IN ({ph})",
                    frontier).fetchall()]
                ids += subs
                frontier = subs
        ph = ",".join("?" * len(ids))
        item_ids = [r[0] for r in con.execute(
            f"""SELECT DISTINCT ci.itemID
                FROM collectionItems ci
                JOIN items i ON i.itemID = ci.itemID
                JOIN itemTypes it ON it.itemTypeID = i.itemTypeID
                WHERE ci.collectionID IN ({ph})
                  AND it.typeName NOT IN ('attachment','note')
                  AND i.itemID NOT IN (SELECT itemID FROM deletedItems)""",
            ids).fetchall()]
        return [_read_item(con, zdir, iid) for iid in item_ids]
    finally:
        con.close()
        shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    import sys, json
    zdir = find_zotero_dir(sys.argv[2] if len(sys.argv) > 2 and sys.argv[1] == "--dir" else None)
    if not zdir:
        print("No Zotero library found (looked for ~/Zotero/zotero.sqlite).")
        sys.exit(1)
    args = [a for a in sys.argv[1:] if a != "--dir"]
    if not args or args[0] == "list":
        print(f"Zotero dir: {zdir}\nCollections:")
        for c in list_collections(zdir):
            indent = "  " if c["parent"] else ""
            print(f"  {indent}[{c['id']}] {c['name']}  ({c['item_count']} papers)")
    elif args[0] == "read":
        papers = read_collection(zdir, int(args[1]))
        print(f"{len(papers)} papers in collection {args[1]}:")
        for p in papers:
            au = (p["authors"][0] + " et al." if len(p["authors"]) > 1 else (p["authors"][0] if p["authors"] else "?"))
            print(f"  - {p['year']} | {au} | {p['title'][:70]}")
            print(f"      DOI={p['doi'] or '-'} | abstract={'yes' if p['abstract'] else 'NO'} | PDF={'yes' if p['pdf_available'] else 'no'}")
