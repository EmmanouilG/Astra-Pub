# ============================================================
# ASTRA-PUB: REFERENCE CHECKER — Objective 2
# ------------------------------------------------------------
# Checks the reference list of the manuscript, as the researcher typed or
# drafted it. Every reference is looked up in CrossRef (by DOI, or by its text)
# and in Europe PMC (by PMID or title), and the title, authors, year and journal
# of the record are compared with the reference. No AI model is used.
#
# Result of each reference:
#   verified     a record was found and the details agree
#   check        a record was found, but something differs (the notes say what)
#   not_found    no record matches (normal for websites, books and reports)
#   not_checked  the databases did not answer, so nothing is known
# ============================================================

import re
from concurrent.futures import ThreadPoolExecutor
from typing import Dict, List, Optional

from evidence_gatekeeper import (
    CROSSREF_MAX_CONCURRENCY, CROSSREF_URL, _author_list, _authors_match, _clean_text,
    _crossref_get, _epmc_surnames, _europepmc_get, _name_words, _squash, journals_match,
)

MAX_REFERENCES = 150

_NUMBERED   = re.compile(r"^\s*(?:\[\d{1,3}\]|\(\d{1,3}\)|\d{1,3}[.)])\s+")
_DOI        = re.compile(r"10\.\d{4,9}/[^\s\"<>]+", re.I)
_PMID       = re.compile(r"PMID:?\s*(\d{4,9})", re.I)
_STOP_WORDS = {"a", "an", "the", "of", "in", "on", "and", "or", "for", "to", "with", "by", "from", "at", "as", "is"}


def split_references(text: str) -> List[str]:
    """The reference list as separate references: numbered, separated by empty
    lines, or one per line."""
    lines = [l.rstrip() for l in str(text or "").replace("\r\n", "\n").split("\n")]
    lines = [l for l in lines if not re.fullmatch(r"\W*(references|bibliography|reference list)\W*", l.strip(), re.I)]
    if sum(bool(_NUMBERED.match(l)) for l in lines) >= 2:
        parts, current = [], []
        for l in lines:
            if _NUMBERED.match(l) and current:
                parts.append(" ".join(current)); current = []
            if l.strip():
                current.append(l.strip())
        parts.append(" ".join(current))
    elif any(not l.strip() for l in "\n".join(lines).strip().split("\n")):
        parts = [" ".join(p.split()) for p in re.split(r"\n\s*\n", "\n".join(lines))]
    else:
        parts = lines
    parts = [re.sub(r"^\s*[-•*]\s+", "", _NUMBERED.sub("", p)).strip() for p in parts]
    return [p for p in parts if len(p) > 10]


def _find_doi(text: str) -> str:
    m = _DOI.search(text)
    if not m:
        return ""
    doi = m.group(0).rstrip(".,;:")
    while doi.endswith(")") and doi.count("(") < doi.count(")"):
        doi = doi[:-1].rstrip(".,;:")
    return doi


def _words(text) -> List[str]:
    plain = _clean_text(str(text or "")).lower()
    return [w for w in re.findall(r"[^\W_]+", plain) if w not in _STOP_WORDS]


def _title_share(title: str, reference: str) -> float:
    """Share of the record's title that stands in the reference (1.0 = all of
    it, as one phrase). Very short titles count only as a phrase."""
    t, r = _words(title), _words(reference)
    if not t:
        return 0.0
    if f" {' '.join(t)} " in f" {' '.join(r)} ":
        return 1.0
    return 0.0 if len(t) < 4 else min(0.99, len(set(t) & set(r)) / len(set(t)))


def _author_part(reference: str, title: str) -> str:
    """The part of the reference before its title."""
    first = " ".join(str(title or "").split()[:3]).lower()
    at = reference.lower().find(first) if first else -1
    part = reference[:at] if at > 0 else re.split(r"\(?(?:19|20)\d{2}\)?|\.\s", reference)[0]
    return re.sub(r"\(?\b(?:19|20)\d{2}[a-z]?\)?\.?", "", part).strip(" .,:;")


def _unknown_authors(authors: str, surnames: List[str]) -> List[str]:
    """Authors named in the reference that the record does not have."""
    known, unknown = [(_name_words(s), _squash(s)) for s in surnames if s], []
    for name in _author_list(authors):
        words = {w for w in _name_words(name) if len(w) > 2}
        if words and not any(words & k or j in words or j == _squash(name) for k, j in known):
            unknown.append(name)
    return unknown


def _from_crossref(work: Dict) -> Dict:
    years = set()
    for field in ("published", "issued", "published-print", "published-online"):
        year = ((work.get(field) or {}).get("date-parts") or [[None]])[0][0]
        if year:
            years.add(str(year))
    title = _clean_text((work.get("title") or [""])[0])
    sub   = _clean_text((work.get("subtitle") or [""])[0]) if work.get("subtitle") else ""
    return {"title": title, "full_title": f"{title}: {sub}" if sub else title, "doi": work.get("DOI") or "", "pmid": "",
            "surnames": [a.get("family") or a.get("name") or "" for a in work.get("author", [])],
            "years": years, "source": "CrossRef",
            "journals": [_clean_text(j) for j in (work.get("container-title") or []) + (work.get("short-container-title") or [])]}


def _from_epmc(rec: Dict) -> Dict:
    return {"title": _clean_text(rec.get("title") or "").rstrip("."), "full_title": _clean_text(rec.get("title") or "").rstrip("."),
            "doi": rec.get("doi") or "", "pmid": rec.get("pmid") or "", "surnames": _epmc_surnames(rec),
            "years": {str(rec["pubYear"])} if rec.get("pubYear") else set(), "source": "Europe PMC",
            "journals": [j for j in [rec.get("journalTitle")] if j]}


def _compare(reference: str, rec: Dict) -> Dict:
    """How well a record agrees with the reference."""
    authors   = _author_part(reference, rec["title"])
    author_ok = _authors_match(authors, rec["surnames"])
    text      = _DOI.sub(" ", reference)
    years     = set(re.findall(r"\b(?:19|20)\d{2}\b", text))
    notes = []
    if author_ok is False:
        notes.append(f"Other authors in the record: {', '.join(s for s in rec['surnames'][:3] if s)}"
                     f"{' and others' if len(rec['surnames']) > 3 else ''}.")
    elif author_ok and len(rec["surnames"]) >= len(_author_list(authors)):   # some records list only the first author
        unknown = _unknown_authors(authors, rec["surnames"])
        if unknown:
            notes.append(f"Not an author in the record: {', '.join(unknown[:3])}.")
    if rec["years"] and not years & rec["years"]:
        notes.append(f"Year in the record: {' or '.join(sorted(rec['years']))}.")
    if rec["journals"] and not any(journals_match(j, text, inside=True) for j in rec["journals"]):
        notes.append(f"Journal in the record: {rec['journals'][0]}.")
    return {"share": max(_title_share(rec["title"], reference), _title_share(rec["full_title"], reference)),
            "author_ok": author_ok, "year_ok": bool(years & rec["years"]), "notes": notes}


def check_reference(reference: str) -> Dict:
    doi, pmid = _find_doi(reference), _PMID.search(reference)
    answered, unanswered, candidates, lead = False, False, [], []
    silent = set()   # databases that did not answer

    def result(status: str, notes: List[str], rec: Optional[Dict] = None) -> Dict:
        return {"reference": reference, "status": status, "notes": notes,
                "record": {"title": rec["title"], "doi": rec["doi"], "pmid": rec["pmid"], "source": rec["source"]} if rec else None}

    def consider(rec: Dict, gate: float, searched: bool = True) -> bool:
        c = _compare(reference, rec)
        if c["share"] < gate:
            return False
        if searched and c["author_ok"] is False and not c["year_ok"]:
            return False   # a similar title by other authors in another year is another work
        candidates.append((rec, c))
        return not c["notes"] and c["author_ok"] is not False

    # 1. The DOI of the reference
    if doi:
        resp = _crossref_get(f"{CROSSREF_URL}/{doi}")
        if resp is not None and resp.status_code == 200:
            answered = True
            rec = _from_crossref(resp.json().get("message", {}))
            if consider(rec, 0.7, searched=False):
                return result("verified", [], rec)
            if not candidates:
                lead.append(f"The DOI {doi} belongs to another paper: “{rec['title'][:140]}”.")
        elif resp is not None and resp.status_code == 404:
            answered = True
            handle = _crossref_get(f"https://doi.org/api/handles/{doi}")
            if handle is not None and handle.status_code == 200:
                lead.append(f"The DOI {doi} exists but is not in CrossRef, so its details could not be compared.")
            elif handle is not None and handle.status_code == 404:
                lead.append(f"The DOI {doi} does not exist.")
        elif resp is None or resp.status_code >= 429:
            unanswered = True

    # 2. The PMID, then the text of the reference
    if not candidates:
        if pmid:
            found = _europepmc_get({"query": f"EXT_ID:{pmid.group(1)} AND SRC:MED", "format": "json", "pageSize": 1, "resultType": "lite"})
            answered = answered or found is not None
            if found is None:
                silent.add("Europe PMC")
            for r in found or []:
                if not consider(_from_epmc(r), 0.7) and not candidates:
                    lead.append(f"PMID {pmid.group(1)} belongs to another paper: “{_clean_text(r.get('title') or '')[:140]}”.")
        resp = _crossref_get(CROSSREF_URL, params={
            "query.bibliographic": _PMID.sub("", _DOI.sub("", reference))[:400], "rows": 5,
            "select": "DOI,title,subtitle,author,container-title,short-container-title,published,issued,published-print,published-online"})
        if resp is not None and resp.status_code == 200:
            answered = True
            for work in resp.json().get("message", {}).get("items", []):
                consider(_from_crossref(work), 0.8)
        else:
            silent.add("CrossRef")
        # Europe PMC by title, when no record agrees fully yet
        if not any(not c["notes"] for _, c in candidates):
            sentences = [p.strip() for p in re.split(r"\.\s+|\(\d{4}\)\.?|[“”\"]", reference) if len(p.split()) >= 4]
            if sentences:
                phrase = re.sub(r"[^\w\s\-]", " ", max(sentences[:3], key=len)).strip()
                found = _europepmc_get({"query": f'TITLE:"{phrase}"', "format": "json", "pageSize": 5, "resultType": "lite"})
                answered = answered or found is not None
                if found is None:
                    silent.add("Europe PMC")
                for r in found or []:
                    consider(_from_epmc(r), 0.8)

    if not candidates:
        if not answered:
            return result("not_checked", ["CrossRef and Europe PMC did not answer. Please run the check again."])
        if silent:   # one database is not enough to say that a reference does not exist
            return result("not_checked", lead + [f"Not found so far, but {' and '.join(sorted(silent))} did not answer. Please run the check again."])
        return result("not_found", lead + ["No record with this title was found in CrossRef or Europe PMC. Websites, books and reports "
                                           "are often not there: check this reference by hand."])

    # The best record: agreeing author and year first, then fewest differences.
    rec, c = min(candidates, key=lambda x: (x[1]["author_ok"] is False, not x[1]["year_ok"], len(x[1]["notes"]), -x[1]["share"]))
    if lead and rec["doi"] and rec["doi"].lower() != doi.lower():
        lead.append(f"DOI of the matching record: {rec['doi']}.")
    if unanswered and rec["doi"].lower() != doi.lower():
        lead.append(f"CrossRef did not answer for the DOI {doi}. Please run the check again.")
    notes = lead + c["notes"]
    if c["author_ok"] is None and not doi:
        notes.append("The authors could not be compared.")
    return result("check" if notes else "verified", notes, rec)


def check_reference_list(text: str) -> Dict:
    """Checks every reference of a reference list."""
    refs = split_references(text)

    def safe(ref: str) -> Dict:
        try:
            return check_reference(ref)
        except Exception as e:   # one odd record must not stop the whole check
            print(f"  ⚠️  Reference check failed: {type(e).__name__}: {e}")
            return {"reference": ref, "status": "not_checked", "notes": ["This reference could not be checked."], "record": None}

    with ThreadPoolExecutor(max_workers=CROSSREF_MAX_CONCURRENCY) as pool:
        results = list(pool.map(safe, refs[:MAX_REFERENCES]))
    results += [{"reference": r, "status": "not_checked", "record": None,
                 "notes": [f"Only the first {MAX_REFERENCES} references are checked."]} for r in refs[MAX_REFERENCES:]]

    # The same record twice in the list
    seen = {}
    for i, r in enumerate(results, 1):
        r["n"] = i
        key = ((r["record"] or {}).get("doi") or "").lower()
        if key and key in seen:
            r["notes"].append(f"Same paper as reference {seen[key]}.")
            r["status"] = "check"
        elif key:
            seen[key] = i

    counts = {"total": len(results)}
    for status in ("verified", "check", "not_found", "not_checked"):
        counts[status] = sum(1 for r in results if r["status"] == status)
    print(f"Reference check: {counts}")
    return {"counts": counts, "results": results}
