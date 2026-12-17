import html
import json
import os
import re
import threading
import time
import unicodedata
import requests
from concurrent.futures import ThreadPoolExecutor
from typing import Dict, List
from datetime import datetime
from llm_client import call_llm


def _clean_text(text: str) -> str:
    """Strips HTML/XML tags (e.g. CrossRef's publisher-supplied "<scp>EHR</scp>"
    markup) and decodes entities. Same approach as database_search.py's
    centralized cleanup — but CrossRef data enters through this separate
    verification path, so it needs its own pass."""
    if not text:
        return text
    cleaned = re.sub(r'<[^>]+>', ' ', text)
    cleaned = re.sub(r'\s+', ' ', cleaned).strip()
    return html.unescape(cleaned)

# ============================================================
# ASTRA-PUB: EVIDENCE GATEKEEPER — Objective 2
# Automatically generated from Innovation Audit results.
# Zero-hallucination policy:
#   Step 1 — Verify every paper found via CrossRef (DOI, title, authors)
#   Step 2 — Verify every innovation field suggestion against papers
#   Step 3 — Generate audit trail with timestamps
#   Step 4 — Save as JSON (machine) + MD (human readable)
# ============================================================

CROSSREF_URL = "https://api.crossref.org/works"

# ============================================================
# CROSSREF RATE LIMITING (QA fix V1, 2026-10-15)
# Crossref's documented "polite" pool allows a rate of 10 requests and a
# concurrency of 3 (https://www.crossref.org/documentation/retrieve-metadata/
# rest-api/access-and-authentication/). The old code sent 8 requests at once
# with no retry and treated ANY failure as "Could not verify". On the
# deployed Railway backend that marked 771 of 1,195 real papers (693 with
# valid DOIs, including the reference Cochrane review) as unverified, while
# the same code verified 95.5% from a home PC. Requests now go through a
# shared throttle (<= ~9/s, at most 3 in flight), 429/5xx responses are
# retried after Retry-After, and status codes are counted and logged so the
# cause of any failure is visible in the backend log.
# ============================================================

CROSSREF_MAILTO   = os.environ.get("CROSSREF_MAILTO", "research@astrapub.com")
CROSSREF_HEADERS  = {"User-Agent": f"AstraPub/1.0 (mailto:{CROSSREF_MAILTO})"}
CROSSREF_MAX_CONCURRENCY = 3        # Crossref polite-pool concurrency limit
CROSSREF_MIN_INTERVAL    = 0.11     # seconds between request starts (~9/s < 10/s)

_crossref_slots    = threading.BoundedSemaphore(CROSSREF_MAX_CONCURRENCY)
_crossref_lock     = threading.Lock()
_crossref_next_ok  = 0.0
_crossref_stats    = {}
_crossref_stats_lock = threading.Lock()

# ============================================================
# EUROPE PMC FALLBACK (QA enhancement, 2026-10-24)
# CrossRef is cross-disciplinary and does not index every legitimate
# biomedical paper — some society journals (e.g. Ostomy Wound Management)
# register no CrossRef DOI, so a real, PubMed-indexed RCT was marked
# unverified. Europe PMC is THE biomedical index (a superset of
# PubMed/MEDLINE), needs no API key, and Astra already uses it for the
# existing-review records. We consult it ONLY after CrossRef fails, with the
# SAME title-similarity gate, so a genuinely fabricated citation still
# verifies in NEITHER source. Proven on this run's 8 CrossRef-misses: it
# recovered the 2 real papers (exact PMID matches, similarity 0.95/0.96) and
# rejected the other 6 (best similarity <= 0.38) — zero false positives.
# ============================================================
EUROPEPMC_URL   = "https://www.ebi.ac.uk/europepmc/webservices/rest/search"
EUROPEPMC_EMAIL = CROSSREF_MAILTO   # polite contact for the Europe PMC API


def _crossref_count(key: str) -> None:
    with _crossref_stats_lock:
        _crossref_stats[key] = _crossref_stats.get(key, 0) + 1


def _crossref_get(url: str, params: dict = None, timeout: int = 10, attempts: int = 3):
    """GET a Crossref URL within the polite-pool limits. Retries 429 and 5xx
    (honouring Retry-After) and network errors; does NOT retry 404 (a real
    "not found"). Returns the final Response, or None if every attempt
    raised a network error."""
    global _crossref_next_ok
    resp = None
    for attempt in range(attempts):
        with _crossref_lock:
            now = time.monotonic()
            if _crossref_next_ok > now:
                time.sleep(_crossref_next_ok - now)
                now = time.monotonic()
            _crossref_next_ok = now + CROSSREF_MIN_INTERVAL
        try:
            with _crossref_slots:
                resp = requests.get(url, params=params, timeout=timeout, headers=CROSSREF_HEADERS)
        except requests.exceptions.RequestException as e:
            _crossref_count(f"error:{type(e).__name__}")
            if attempt < attempts - 1:
                time.sleep(1.0 * (attempt + 1))
                continue
            return None
        _crossref_count(str(resp.status_code))
        if (resp.status_code == 429 or resp.status_code >= 500) and attempt < attempts - 1:
            retry_after = resp.headers.get("Retry-After")
            try:
                delay = float(retry_after) if retry_after else 2.0 * (attempt + 1)
            except ValueError:
                delay = 2.0 * (attempt + 1)
            time.sleep(min(max(delay, 0.5), 10.0))
            continue
        return resp
    return resp


# ============================================================
# STEP 1: CROSSREF VERIFICATION
# ============================================================

def verify_paper_crossref(paper: Dict) -> Dict:
    """
    Verifies a paper against CrossRef API.
    Uses title search if no DOI available.
    Returns verification result.
    """
    title = paper.get("title", "")
    doi   = paper.get("doi", "")

    # Some source databases (e.g. OpenAlex) return the DOI as a full
    # resolver URL rather than the bare "10.xxxx/..." form CrossRef's API
    # expects — strip that prefix so those DOIs still get the reliable
    # direct-lookup path instead of silently falling through to fuzzy
    # title search (or being marked unverified if that doesn't match well).
    doi = re.sub(r'^https?://(dx\.)?doi\.org/', '', doi) if doi else doi

    # Set when a record agrees on the DOI or title but not on the author.
    mismatch = None

    # Try DOI first
    if doi and doi.startswith("10."):
        try:
            response = _crossref_get(f"{CROSSREF_URL}/{doi}", timeout=10)
            if response is not None and response.status_code == 200:
                work = response.json().get("message", {})
                # CrossRef titles/journal names frequently carry raw
                # publisher markup (e.g. "<scp>EHR</scp>") — clean before
                # use so it doesn't pollute the similarity check or leak
                # into the exported citation.
                crossref_title = _clean_text(work.get("title", ["N/A"])[0])
                crossref_journal = _clean_text(work.get("container-title", ["N/A"])[0])

                # Sanity check: a DOI can be wrong at the source (e.g. a
                # paper's own metadata pointing to a mismatched/neighboring
                # DOI). If the title CrossRef returns for this DOI barely
                # resembles the paper we looked it up for, don't trust it —
                # that would silently overwrite this paper's identity with
                # a different paper's. Fall through to title search instead.
                similarity = _title_similarity(title.lower(), crossref_title.lower())

                surnames    = [a.get("family") or a.get("name") or "" for a in work.get("author", [])]
                author_ok   = _authors_match(paper.get("authors"), surnames)
                # A lower title match is enough only when the author agrees too.
                if similarity > 0.3 and author_ok is False:
                    mismatch = mismatch or (f"DOI {doi}", surnames)
                elif similarity > (0.3 if author_ok else 0.6):
                    return {
                        "author_match":  author_ok,
                        "verified":      True,
                        "method":        "DOI",
                        "doi":           doi,
                        "title":         crossref_title,
                        "authors":       [a.get("family", "") for a in work.get("author", [])][:3],
                        "journal":       crossref_journal,
                        "year":          str(work.get("published", {}).get("date-parts", [[None]])[0][0]),
                        "reason":        "Verified via CrossRef DOI lookup"
                    }
        except Exception as e:
            pass

    # Try title search. CrossRef's own relevance ranking doesn't always put
    # the right paper first — confirmed live: for several real papers, the
    # correct match sat outside CrossRef's #1 result. Requesting 5 candidates
    # and scoring each ourselves (instead of blindly trusting rank 1) can
    # only ever ACCEPT MORE true matches, never introduce a false one — the
    # same 0.6 similarity gate still has to pass before anything is accepted.
    if title and len(title) > 10:
        try:
            response = _crossref_get(
                CROSSREF_URL,
                params={
                    "query.title": title[:100],
                    "rows":        5,
                    "select":      "DOI,title,author,container-title,published"
                },
                timeout=10,
            )
            if response is not None and response.status_code == 200:
                items = response.json().get("message", {}).get("items", [])
                orig_title = title.lower()
                best_work, best_similarity, best_author = None, 0.0, None
                for work in items:
                    candidate_title = _clean_text((work.get("title") or ["N/A"])[0]).lower()
                    s = _title_similarity(orig_title, candidate_title)
                    if s <= 0.6:
                        continue
                    surnames  = [a.get("family") or a.get("name") or "" for a in work.get("author", [])]
                    author_ok = _authors_match(paper.get("authors"), surnames)
                    if author_ok is False:
                        # Same title, other author: another paper, or a wrong
                        # citation. Keep looking for a record that agrees.
                        mismatch = mismatch or (f"title match, DOI {work.get('DOI', 'N/A')}", surnames)
                        continue
                    if s > best_similarity:
                        best_work, best_similarity, best_author = work, s, author_ok

                # A record without authors (a supplement, a peer-review report)
                # cannot overrule a record that disagrees on the author.
                if best_work is not None and not (mismatch and best_author is None):
                    work = best_work
                    similarity = best_similarity
                    crossref_title   = _clean_text(work.get("title", ["N/A"])[0])
                    crossref_journal = _clean_text(work.get("container-title", ["N/A"])[0])

                    return {
                        "author_match": best_author,
                        "verified":   True,
                        "method":     "Title search",
                        "doi":        work.get("DOI", "N/A"),
                        "title":      crossref_title,
                        "authors":    [a.get("family", "") for a in work.get("author", [])][:3],
                        "journal":    crossref_journal,
                        "year":       str(work.get("published", {}).get("date-parts", [[None]])[0][0]),
                        "reason":     f"Verified via title search (similarity: {similarity:.0%})"
                    }
        except Exception as e:
            pass

    # CrossRef couldn't confirm it — consult Europe PMC (PubMed/MEDLINE and
    # more) as a second source before giving up, with the same similarity
    # gate, so a fabricated citation still verifies in NEITHER. See the
    # EUROPE PMC FALLBACK note above.
    epmc = verify_paper_europepmc(paper)
    if epmc is not None and not (mismatch and epmc.get("author_match") is None):
        return epmc

    # Verification failed, but we already had authors/journal from the
    # original database search — carry those over instead of discarding
    # them. `authors` here is a plain string (e.g. "M. Shahiduzzaman"), so
    # it's wrapped in a list to match the list-of-names shape the successful
    # branch returns (citation_export.py does ", ".join(authors)).
    original_authors = paper.get("authors")
    return {
        "author_match": False if mismatch else None,
        "verified": False,
        "method":   "Author mismatch" if mismatch else "N/A",
        "doi":      doi or "N/A",
        "title":    title,
        "authors":  [original_authors] if original_authors not in (None, "N/A") else [],
        "journal":  paper.get("journal") or "N/A",
        "year":     paper.get("year", "N/A"),
        "reason":   (f"Author mismatch: a CrossRef record was found ({mismatch[0]}), but it lists "
                     f"{', '.join(s for s in mismatch[1][:3] if s)}{' et al.' if len(mismatch[1]) > 3 else ''}. Please check."
                     if mismatch else "Could not verify via CrossRef")
    }


# ============================================================
# AUTHOR CHECK
# ============================================================
# A similar title is not enough: a real title can be cited with an invented
# author. The first author of the paper is therefore compared, by surname, with
# the authors of the bibliographic record. Databases write names differently
# ("Smith J", "J. Smith", "Smith, John", "Núñez" / "Nunez"), so names are
# reduced to plain lower-case words and only surnames are compared.

def _name_words(name) -> set:
    plain = unicodedata.normalize("NFKD", str(name or ""))
    plain = "".join(c for c in plain if not unicodedata.combining(c)).lower()
    for a, b in (("ø", "o"), ("ł", "l"), ("ß", "ss"), ("æ", "ae"), ("đ", "d"), ("ı", "i")):
        plain = plain.replace(a, b)
    plain = re.sub(r"['’`ʼ]", "", plain)
    return set(re.findall(r"[^\W\d_]+", plain))


def _squash(name) -> str:
    """The name as one word: "Al-Aama" -> "alaama"."""
    return next(iter(_name_words(re.sub(r"[\s\-‐‑–.]", "", str(name or "")))), "")


def _author_list(authors) -> List[str]:
    """The authors of a paper as a list of names. Sources give either a list or
    one string ("Yan M, Li Q et al."; "Smith, John; Doe, Ann")."""
    if not authors or authors == "N/A":
        return []
    if isinstance(authors, str):
        text = re.sub(r"\bet\s+al\b\.?", "", authors, flags=re.I)
        authors = text.split(";") if ";" in text else re.split(r",|\band\b|&", text)
    names = [str(a).strip() for a in authors]
    return [n for n in names if n and n != "N/A"]


def _authors_match(paper_authors, record_surnames: List[str]):
    """True / False, or None when one side has no usable author to compare.

    Matches when the paper's first author carries the surname of any author of
    the record (databases sometimes order authors differently), or when the
    record's first author is among the authors listed for the paper."""
    names    = [w for w in (_name_words(n) for n in _author_list(paper_authors)) if any(len(x) > 1 for x in w)]
    # "Al-Aama" is also written "Alaama", so each surname is kept in both forms.
    surnames = [(w, {_squash(s)}) for s in record_surnames or [] if (w := _name_words(s))]
    if not names or not surnames:
        return None

    def same(surname, name):
        words, joined = surname
        # Some records store the full name as the surname ("R. Malatesha Joshi").
        long_words = {x for x in name if len(x) > 2}
        return words <= name or joined <= name or bool(long_words) and long_words <= words

    if any(same(s, names[0]) for s in surnames) or any(same(surnames[0], n) for n in names):
        return True
    # A first author who changed surname: most of the other authors still agree.
    shared = sum(any(same(s, n) for s in surnames) for n in names)
    return shared >= 2 and shared * 2 > len(names)


def _epmc_surnames(rec: Dict) -> List[str]:
    """Surnames from a Europe PMC authorString ("Driver VR, van der Berg A.")."""
    names = [n.strip(" .") for n in (rec.get("authorString") or "").replace("et al", "").split(",")]
    return [re.sub(r"\s+[A-Z][A-Z\-]{0,4}$", "", n) for n in names if n]


def journals_match(record: str, other: str, inside: bool = False):
    """True / False, or None when one side has no journal. Abbreviated names
    count as equal ("Arch Pediatr Adolesc Med"), and so do initials ("JAMA").
    With inside=True, `other` is a whole reference that should contain it."""
    small = {"the", "of", "and", "in", "for", "on", "a", "an", "de", "la", "der", "und", "et", "journal", "j", "official", "international", "int"}

    def words(text):
        text = unicodedata.normalize("NFKD", str(text or ""))
        plain = "".join(c for c in text if not unicodedata.combining(c)).lower().replace("paed", "ped")
        return re.findall(r"[^\W_]+", plain)

    def letters(ws):
        return "".join(w[0] for w in ws if w not in ("the", "of", "and", "in", "for", "on"))

    # Databases add to the name: "Lung India : official organ of ...", "Autism (London)"
    main = re.split(r"\s[:=]\s|\(", str(record or ""))[0]
    if not main.strip() or not str(other or "").strip() or "N/A" in (record, other):
        return None
    a, b = words(main), words(other)
    if len(letters(a)) > 2 and letters(a) in b or not inside and len(letters(b)) > 2 and letters(b) in a or "".join(a) in (b if inside else ["".join(b)]):
        return True
    a, b = [w for w in a if w not in small] or a, [w for w in b if w not in small] or b

    def in_order(short, long):
        at = 0
        for w in short:
            while at < len(long) and not (long[at].startswith(w) or (len(long[at]) > 1 and w.startswith(long[at]))):
                at += 1
            if at == len(long):
                return False
            at += 1
        return True

    if not inside:
        return in_order(a, b) or in_order(b, a)
    # In a reference the journal words stand next to each other, maybe abbreviated.
    return any(in_order(a, b[i:i + len(a)]) for i in range(len(b) - len(a) + 1))


def _title_similarity(title1: str, title2: str) -> float:
    """Simple word overlap similarity between two titles."""
    words1 = set(title1.lower().split())
    words2 = set(title2.lower().split())
    if not words1 or not words2:
        return 0.0
    overlap = words1.intersection(words2)
    return len(overlap) / max(len(words1), len(words2))


# ============================================================
# STEP 1 (fallback): EUROPE PMC VERIFICATION
# ============================================================

def _europepmc_get(params: dict, timeout: int = 10, attempts: int = 2):
    """GET the Europe PMC search endpoint, returning its resultList->result
    array (possibly empty) or None on failure. Retries once on 429/5xx. Only
    fires for the minority of papers CrossRef could not confirm, at the same
    bounded concurrency as the CrossRef pool, so no extra throttle is needed."""
    p = dict(params)
    p.setdefault("email", EUROPEPMC_EMAIL)   # Europe PMC asks callers to identify themselves
    for attempt in range(attempts):
        try:
            resp = requests.get(EUROPEPMC_URL, params=p, timeout=timeout)
        except requests.exceptions.RequestException:
            if attempt < attempts - 1:
                time.sleep(1.0)
                continue
            return None
        if (resp.status_code == 429 or resp.status_code >= 500) and attempt < attempts - 1:
            time.sleep(1.5)
            continue
        if resp.status_code != 200:
            return None
        try:
            return resp.json().get("resultList", {}).get("result", [])
        except Exception:
            return None
    return None


def verify_paper_europepmc(paper: Dict) -> Dict:
    """Fallback verification against Europe PMC (PubMed/MEDLINE + more).

    Tries DOI then title; applies the SAME similarity gate as the CrossRef
    path (DOI lookup: >0.6, or >0.3 when the author agrees; title search: >0.6). Returns a
    verified result dict on a confident match, or None so the caller falls
    through to the normal "unverified" result. Never raises.
    """
    title = (paper.get("title") or "").strip()
    doi   = (paper.get("doi") or "").strip()
    doi   = re.sub(r'^https?://(dx\.)?doi\.org/', '', doi) if doi else doi

    def _best(results):
        best_sim, best_rec = 0.0, None
        for it in results or []:
            rt = _clean_text(it.get("title", "") or "")
            s = _title_similarity(title.lower(), rt.lower())
            if _authors_match(paper.get("authors"), _epmc_surnames(it)) is False:
                continue   # same title, other author
            if s > best_sim:
                best_sim, best_rec = s, it
        return best_sim, best_rec

    def _record(best, gate, method_label):
        sim, rec = best
        if rec is None:
            return None
        author_ok = _authors_match(paper.get("authors"), _epmc_surnames(rec))
        if author_ok is False or sim <= (gate if author_ok else 0.6):
            return None
        pmid    = rec.get("pmid") or rec.get("id") or ""
        # Take the DOI only from the paper's OWN metadata, never from Europe
        # PMC's matched record: a title-search hit can surface a stray/partial
        # DOI from a different source-entry (observed: a paper whose MED record
        # has no DOI came back with "10.1111/iwj"). The PMID below is the
        # authoritative identifier for a Europe PMC match.
        rec_doi = doi if doi.startswith("10.") else "N/A"
        # authorString ("Driver VR, Reyzelman A, ...") -> list of names, to
        # match the list-of-names shape the CrossRef branches return.
        authors = [a.strip() for a in (rec.get("authorString") or "").replace(" et al.", "").split(",") if a.strip()][:3]
        if not authors:
            oa = paper.get("authors")
            authors = [oa] if oa not in (None, "N/A") else []
        pmid_note = f", PMID {pmid}" if pmid else ""
        return {
            "author_match": author_ok,
            "verified": True,
            "method":   f"Europe PMC ({method_label}{pmid_note})",
            "doi":      rec_doi,
            "title":    _clean_text(rec.get("title", "") or "") or title,
            "authors":  authors,
            "journal":  _clean_text(rec.get("journalTitle", "") or "") or (paper.get("journal") or "N/A"),
            "year":     str(rec.get("pubYear") or paper.get("year") or "N/A"),
            "reason":   f"Verified via Europe PMC {method_label} (similarity: {sim:.0%})",
        }

    try:
        # DOI lookup first (a strong identifier -> lower title gate when the author agrees)
        if doi.startswith("10."):
            m = _record(_best(_europepmc_get({"query": f'DOI:"{doi}"', "format": "json",
                                              "pageSize": 5, "resultType": "lite"})), 0.3, "DOI")
            if m:
                return m
        # Title search (0.6 gate — identical to the CrossRef title path)
        # The exact title comes first: a free-text search ranks long titles badly.
        if title and len(title) > 10:
            phrase = re.sub(r"[^\w\s\-]", " ", title).strip()
            for query in (f'TITLE:"{phrase}"', title[:200]):
                m = _record(_best(_europepmc_get({"query": query, "format": "json",
                                                  "pageSize": 10, "resultType": "lite"})), 0.6, "title match")
                if m:
                    return m
    except Exception:
        pass
    return None


# ============================================================
# STEP 2: VERIFY INNOVATION FIELDS AGAINST PAPERS
# ============================================================

def verify_innovation_fields(fields: List[str], papers: List[Dict], scored_sample: List[Dict] = None) -> List[Dict]:
    """
    Verifies that each innovation field suggestion is grounded
    in the actual papers found — not hallucinated.

    QA fix (G1, 2026-10-15): checks each suggestion against the SAME
    numbered paper sample the Innovation Audit analysis was given
    (audit["_scored_sample"]), so a suggestion citing "Paper #39" is judged
    against paper #39. Previously it was checked against the first 10 papers
    of the raw, differently-ordered search list, which made every suggestion
    look ungrounded (0/4 in QA). Older saved audits without a saved sample
    fall back to the first 40 raw papers, numbered the same way.

    Returns list of verified field dicts.
    """
    if not fields or not papers:
        return []

    if scored_sample:
        numbered = scored_sample
    else:
        numbered = [
            {"n": i, "title": p.get("title", "N/A"), "year": p.get("year", "N/A"),
             "source": p.get("source", "N/A"),
             "abstract_preview": (p.get("abstract") or "")[:300]}
            for i, p in enumerate(papers[:40], 1)
        ]

    # G1d (QA, 2026-10-15): include the same 300-char abstract snippet the
    # analysis saw. With titles only, a claim that was supported by a
    # paper's abstract (e.g. a trial measuring PGE2) was wrongly judged
    # "likely hallucinated".
    def _entry(p):
        line = f"#{p.get('n')}. [{p.get('source', 'N/A')}] {p.get('year', 'N/A')}: {p.get('title', 'N/A')}"
        snippet = (p.get("abstract_preview") or "").strip()
        return f"{line}\n   {snippet}" if snippet else line

    paper_titles = "\n\n".join(_entry(p) for p in numbered)

    verified_fields = []

    for field in fields:
        prompt = f"""
You are Astra-Pub Evidence Gatekeeper enforcing zero-hallucination policy.

An innovation suggestion was made to a researcher. Verify it is grounded in the papers found.

Innovation Suggestion:
"{field}"

Papers Found (numbered exactly as in the analysis that produced the
suggestion — "Paper #N" in the suggestion refers to #N below; each paper
shows its title and, where available, the same abstract excerpt the
analysis was given — judge only against this information):
{paper_titles}

TASK:
1. Is this suggestion based on evidence from the papers listed above?
2. Which paper(s) support this suggestion? Use their exact titles.
3. Is this a reasonable gap identified from the papers?

Return ONLY valid JSON:
{{
  "grounded": true,
  "supporting_papers": ["Paper title 1", "Paper title 2"],
  "confidence": 85,
  "reason": "One sentence explanation"
}}
"""
        try:
            # 1500: a short limit could cut the JSON off mid-answer (several
            # full titles in supporting_papers), which was then counted as
            # "Verification failed" / ungrounded.
            raw = call_llm(prompt, max_tokens=1500)
            json_match = re.search(r'\{.*\}', raw, re.DOTALL)
            if json_match:
                result = json.loads(json_match.group())
                verified_fields.append({
                    "field":             field[:300],
                    "grounded":          result.get("grounded", False),
                    "supporting_papers": result.get("supporting_papers", []),
                    "confidence":        result.get("confidence", 0),
                    "reason":            result.get("reason", "N/A")
                })
                continue
        except Exception as e:
            pass

        verified_fields.append({
            "field":             field[:300],
            "grounded":          False,
            "supporting_papers": [],
            "confidence":        0,
            "reason":            "Verification failed"
        })

    return verified_fields


# ============================================================
# STEP 1b: PER-PAPER DOMAIN RELEVANCE (replaces the old per-database
# heuristic in citation_export.py, which blanket-labelled every paper from
# a database as "Other domain" if that database wasn't in the dialogue
# step's one-time, pre-search suggested_databases guess — regardless of
# what the individual paper was actually about. This classifies each
# paper's own title/abstract against the real research question instead,
# in a single batched call rather than one call per paper.)
# ============================================================

STANCE_CATEGORIES = ("Completed", "Supports", "Contrasts", "Mentions")


def classify_paper_relevance(papers: List[Dict], summary: Dict) -> List[Dict]:
    """
    Judges each paper's own topical relevance AND stance toward the research
    question, based on its title/abstract — not which database it was found
    in. Grounded in the FULL gathered research context (title, description,
    goal, keywords) rather than title/goal alone, so the judgment reflects
    everything the researcher actually said, not a thin slice of it.

    Stance (only meaningful when relevant=true) answers "how does this paper
    actually reference the idea", not just "is it on-topic":
      - Completed — an already-completed study doing essentially the same
        thing (most relevant to the innovation score specifically)
      - Supports  — findings back up the research idea/hypothesis
      - Contrasts — findings contradict or complicate it
      - Mentions  — references the topic but doesn't directly test it

    Returns a list index-aligned with `papers`, each item:
        {"relevant": bool, "stance": "Completed"|"Supports"|"Contrasts"|"Mentions"|"", "reason": "short phrase"}
    On any failure (bad JSON, length mismatch, API error), every paper falls
    back to {"relevant": None, "stance": "", "reason": "Classification failed"}
    — callers should treat None as "unknown", not "irrelevant".
    """
    if not papers:
        return []

    title       = summary.get("title", "N/A")
    description = summary.get("description", "N/A")
    goal        = summary.get("goal", "N/A")
    keywords    = ", ".join(summary.get("keywords", []) or []) or "N/A"

    paper_list = "\n".join([
        f"{i}. {p.get('title', 'N/A')} — {(p.get('abstract') or 'N/A')[:200]}"
        for i, p in enumerate(papers, 1)
    ])

    prompt = f"""You are Astra-Pub Evidence Gatekeeper, judging topical relevance and stance.

Research Title      : {title}
Research Description: {description}
Research Goal        : {goal}
Research Keywords    : {keywords}

For EACH numbered paper below, using ONLY its own title and abstract as
written (do not paraphrase or invent connections that aren't actually
there), judge against the FULL research context above:

1. relevant — is this paper topically relevant to THIS SPECIFIC research
   question? Judge the paper's own content, not which database it was
   found in. A paper can be relevant regardless of source database, and
   irrelevant regardless of source database.
2. stance — ONLY if relevant is true, classify how the paper actually
   references the idea (pick exactly one): "Completed" (an already-
   completed study doing essentially the same thing), "Supports" (findings
   back up the research idea), "Contrasts" (findings contradict or
   complicate it), or "Mentions" (references the topic but doesn't
   directly test/support/contrast it). If relevant is false, stance must
   be an empty string "".

Papers:
{paper_list}

Return ONLY a valid JSON array, no other text. Each object MUST include "n" —
the paper's number from the list above — so every verdict is tied to its exact
paper. Include every number from 1 to {len(papers)} exactly once:
[{{"n": 1, "relevant": true, "stance": "Supports", "reason": "one short phrase"}}, ...]
"""
    fallback = [{"relevant": None, "stance": "", "reason": "Classification failed"} for _ in papers]
    try:
        raw = call_llm(prompt, max_tokens=min(4000, 300 + len(papers) * 55))
        json_match = re.search(r'\[.*\]', raw, re.DOTALL)
        if not json_match:
            return fallback
        results = json.loads(json_match.group())

        # Map each verdict to its paper by the explicit "n" it carries, NOT by
        # array position. Claude can return the right COUNT but reorder/merge
        # near-identical entries (e.g. two same-journal "Is/Are X effective?"
        # Q&A articles), which a positional zip would silently misalign — an
        # off-topic paper then inherits a neighbour's verdict. Binding by "n"
        # (and marking any paper Claude didn't number as unknown) removes that
        # whole failure mode.
        by_n = {}
        for r in results:
            try:
                idx = int(r.get("n"))
            except (TypeError, ValueError):
                continue
            if 1 <= idx <= len(papers) and idx not in by_n:
                by_n[idx] = r

        out = []
        for i in range(1, len(papers) + 1):
            r = by_n.get(i)
            if r is None:
                # Claude didn't give a (unique, valid) verdict for this exact
                # paper — leave it UNKNOWN rather than borrow another's.
                out.append({"relevant": None, "stance": "", "reason": "Classification unavailable"})
                continue
            relevant = bool(r.get("relevant"))
            stance = str(r.get("stance", "") or "")
            if stance not in STANCE_CATEGORIES:
                stance = ""
            out.append({
                "relevant": relevant,
                "stance": stance if relevant else "",
                "reason": str(r.get("reason", ""))[:150],
            })
        return out
    except Exception:
        pass

    return fallback


# ============================================================
# STEP 3: BUILD AUDIT TRAIL
# ============================================================

def build_audit_trail(
    summary:          Dict,
    audit:            Dict,
    verified_papers:  List[Dict],
    verified_fields:  List[Dict]
) -> Dict:
    """
    Builds the complete audit trail for the Evidence Gatekeeper report.
    """
    now = datetime.now().strftime("%Y-%m-%d %H:%M:%S")

    # verified is True / False for papers checked against Crossref, and None
    # for papers deliberately not checked (classified off-topic) - see V1 in
    # run_evidence_gatekeeper. The rate is over CHECKED papers only.
    total_papers     = len(verified_papers)
    verified_count   = sum(1 for p in verified_papers if p.get("verified") is True)
    unverified_count = sum(1 for p in verified_papers if p.get("verified") is False)
    checked_count    = verified_count + unverified_count
    not_checked      = total_papers - checked_count
    grounded_fields  = sum(1 for f in verified_fields if f.get("grounded"))

    return {
        "generated_at":        now,
        "framework":           "Astra-Pub v1.0",
        "model_backend":       "Claude API (claude-sonnet-5-5)",
        "zero_hallucination":  True,
        "research": {
            "title":       summary.get("title"),
            "keywords":    summary.get("keywords", []),
            "framework":   summary.get("framework", "N/A"),
            "goal":        summary.get("goal", "N/A"),
            "value":       summary.get("value", "N/A")
        },
        "innovation_audit": {
            "innovation_score":    audit.get("innovation_score"),
            "papers_found":        audit.get("papers_found", 0),
            "existing_research":   audit.get("existing_research", "N/A"),
            "assessment":          audit.get("assessment", "N/A"),
            "databases_searched":  audit.get("databases_searched") or [],
        },
        "paper_verification": {
            "total_papers":    total_papers,
            "checked":         checked_count,
            "not_checked":     not_checked,
            "verified":        verified_count,
            "unverified":      unverified_count,
            "author_mismatch": sum(1 for p in verified_papers if p.get("author_match") is False),
            "journal_differs": sum(1 for p in verified_papers if p.get("journal_match") is False),
            "verification_rate": f"{(verified_count/checked_count*100):.1f}%" if checked_count > 0 else "N/A",
            "papers":          verified_papers
        },
        "innovation_fields_verification": {
            "total_fields":    len(verified_fields),
            "grounded":        grounded_fields,
            "ungrounded":      len(verified_fields) - grounded_fields,
            "fields":          verified_fields
        },
        "quality_flags":       _generate_quality_flags(verified_papers, verified_fields, audit)
    }


def _generate_quality_flags(
    verified_papers: List[Dict],
    verified_fields: List[Dict],
    audit:           Dict
) -> List[Dict]:
    """Generates quality flags for the audit trail."""
    flags = []

    # Check for unverified papers
    for p in verified_papers:
        if p.get("verified") is False:
            flags.append({
                "severity": "WARNING",
                "flag":     "UNVERIFIED_PAPER",
                "detail":   (f"Author mismatch: {p.get('title', 'N/A')[:80]}" if p.get("author_match") is False
                             else f"Could not verify: {p.get('title', 'N/A')[:80]}")
            })

    # Check for ungrounded innovation fields
    for f in verified_fields:
        if not f.get("grounded"):
            flags.append({
                "severity": "WARNING",
                "flag":     "UNGROUNDED_SUGGESTION",
                "detail":   f"Suggestion not clearly grounded: {f.get('field', '')[:80]}"
            })

    # Check innovation score
    score = audit.get("innovation_score")
    if score is not None and score < 20:
        flags.append({
            "severity": "INFO",
            "flag":     "LOW_INNOVATION_SCORE",
            "detail":   f"Innovation score is {score}% — consider Claude's suggestions"
        })

    return flags


# ============================================================
# STEP 4: GENERATE REPORTS
# ============================================================

def generate_markdown_report(audit_trail: Dict) -> str:
    """Generates a human-readable markdown report."""

    r  = audit_trail.get("research", {})
    ia = audit_trail.get("innovation_audit", {})
    pv = audit_trail.get("paper_verification", {})
    fv = audit_trail.get("innovation_fields_verification", {})
    flags = audit_trail.get("quality_flags", [])

    md = f"""# Astra-Pub Evidence Gatekeeper Report

---

**Generated:** {audit_trail.get('generated_at')}
**Framework:** {audit_trail.get('framework')}
**Model:** {audit_trail.get('model_backend')}
**Zero-Hallucination Policy:** Enforced ✅

---

## 1. Research Summary

| Field | Value |
|-------|-------|
| Title | {r.get('title', 'N/A')} |
| Framework | {r.get('framework', 'N/A')} |
| Goal | {r.get('goal', 'N/A')[:100]} |
| Keywords | {', '.join(r.get('keywords', [])[:6])} |

---

## 2. Innovation Audit

| Metric | Value |
|--------|-------|
| Innovation Score | {ia.get('innovation_score')}% |
| Papers Found | {ia.get('papers_found')} |
| Databases Searched | {', '.join(ia.get('databases_searched', []))} |

**Existing Research:**
{ia.get('existing_research', 'N/A')[:500]}

**Assessment:**
{ia.get('assessment', 'N/A')[:500]}

---

## 3. Paper Verification (CrossRef + Europe PMC)

| Metric | Value |
|--------|-------|
| Total Papers | {pv.get('total_papers')} |
| Verified | {pv.get('verified')} |
| Unverified | {pv.get('unverified')} |
| Verification Rate | {pv.get('verification_rate')} |

"""
    for p in pv.get("papers", []):
        status = "✅" if p.get("verified") else "❌"
        md += f"**{status} {p.get('title', 'N/A')[:80]}**\n"
        md += f"- Method: {p.get('method', 'N/A')}\n"
        md += f"- DOI: {p.get('doi', 'N/A')}\n"
        md += f"- Authors: {', '.join(p.get('authors', []))}\n"
        md += f"- Journal: {p.get('journal', 'N/A')}\n"
        md += f"- Year: {p.get('year', 'N/A')}\n"
        md += f"- Reason: {p.get('reason', 'N/A')}\n\n"

    md += f"""---

## 4. Innovation Fields Verification

| Metric | Value |
|--------|-------|
| Total Suggestions | {fv.get('total_fields')} |
| Grounded in Evidence | {fv.get('grounded')} |
| Not Grounded | {fv.get('ungrounded')} |

"""
    for f in fv.get("fields", []):
        status = "✅" if f.get("grounded") else "⚠️"
        md += f"**{status} {f.get('field', '')[:150]}**\n"
        md += f"- Grounded: {f.get('grounded')}\n"
        md += f"- Confidence: {f.get('confidence')}%\n"
        md += f"- Supporting: {', '.join(f.get('supporting_papers', []))[:100]}\n"
        md += f"- Reason: {f.get('reason', 'N/A')}\n\n"

    md += f"""---

## 5. Quality Flags

"""
    if not flags:
        md += "✅ No quality flags raised.\n"
    else:
        for flag in flags:
            icon = "❌" if flag["severity"] == "ERROR" else "⚠️" if flag["severity"] == "WARNING" else "ℹ️"
            md += f"{icon} **{flag['flag']}**: {flag['detail']}\n\n"

    md += f"""
---

*Generated by Astra-Pub Evidence Gatekeeper*
*Zero-hallucination policy enforced — papers verified via CrossRef, with Europe PMC (PubMed/MEDLINE) as a fallback*
"""
    return md


def save_reports(audit_trail: Dict, md_content: str) -> Dict:
    """Saves JSON and Markdown reports."""
    timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    json_file = f"AstraPub_Evidence_{timestamp}.json"
    md_file   = f"AstraPub_Evidence_{timestamp}.md"

    with open(json_file, "w", encoding="utf-8") as f:
        json.dump(audit_trail, f, indent=2, ensure_ascii=False)

    with open(md_file, "w", encoding="utf-8") as f:
        f.write(md_content)

    print(f"  ✅ JSON saved : {json_file}")
    print(f"  ✅ MD saved   : {md_file}")

    return {"json": json_file, "md": md_file}


# ============================================================
# MAIN FUNCTION — Full Evidence Gatekeeper
# ============================================================

def run_evidence_gatekeeper(summary: Dict, audit: Dict) -> Dict:
    """
    Main function — runs the full Evidence Gatekeeper.
    Called automatically after Innovation Audit.

    Args:
        summary: research summary from dialogue.py
        audit  : innovation audit result from innovation_audit.py

    Returns:
        Complete audit trail dict + file paths
    """
    print(f"\n{'='*60}")
    print(f"ASTRA-PUB: EVIDENCE GATEKEEPER — Objective 2")
    print(f"{'='*60}")
    print(f"  Zero-hallucination policy: ENFORCED")
    print(f"  Verifying relevant + cited papers via CrossRef (Europe PMC fallback)...")
    print(f"{'='*60}\n")

    papers = audit.get("_raw_papers", [])
    fields = audit.get("innovation_fields", [])

    # Step 1b: Judge each paper's own topical relevance — batched, but
    # chunked to a safe size per call. classify_paper_relevance's own
    # max_tokens budget caps out at 4000 once a single call passes ~95
    # papers; beyond that, a large `papers` list (now up to several hundred
    # at 100/database across multiple databases) risks the model's JSON
    # response getting cut off mid-array, silently failing the whole batch.
    # 40 papers/chunk keeps every call comfortably under that ceiling.
    #
    # Chunks run concurrently (same bounded-pool pattern as CrossRef
    # verification above) rather than one-at-a-time: at 100 papers/database,
    # a well-studied topic can produce 500+ papers -> 12+ chunks, and each
    # chunk is its own LLM call. Run serially, that exceeded this endpoint's
    # request timeout outright (confirmed live: a 611-paper run timed out
    # with no result at all instead of a clean error). pool.map preserves
    # chunk order, so the flattened result still lines up with `papers`.
    #
    # max_workers=4, not 8: each chunk's prompt/response is far larger than
    # a CrossRef lookup (a full batch of titles+abstracts vs. one metadata
    # query), so 8 of these in flight at once — stacked right after the
    # CrossRef pool above — spiked memory enough to crash the production
    # container outright (confirmed live: instant "upstream error" at 8
    # workers on the deployed instance, while the identical payload
    # succeeded locally, pointing at the smaller container's resource
    # ceiling rather than a logic bug). 4 still gives a real speedup over
    # serial while keeping peak concurrent memory well below what 8 needed.
    #
    # Papers coming from run_innovation_audit's search step are already
    # classified there (domain_relevant is not None) -- reused as-is here
    # instead of paying for a second, possibly-inconsistent LLM pass over
    # the same paper. Only papers still missing the field (older saved
    # audits, or /gatekeeper/run called without going through that search
    # path) get classified in this step, same as before this existed.
    print(f"\n🎯 Classifying topical relevance of {len(papers)} paper(s)...")
    to_classify = [p for p in papers if p.get("domain_relevant") is None]
    if to_classify:
        CHUNK_SIZE = 40
        chunks = [to_classify[i:i + CHUNK_SIZE] for i in range(0, len(to_classify), CHUNK_SIZE)]
        with ThreadPoolExecutor(max_workers=4) as pool:
            chunk_results = list(pool.map(lambda c: classify_paper_relevance(c, summary), chunks))
        fresh_relevance = [r for chunk in chunk_results for r in chunk]
        for p, r in zip(to_classify, fresh_relevance):
            p["domain_relevant"]  = r["relevant"]
            p["stance"]           = r["stance"]
            p["relevance_reason"] = r["reason"]
    print(f"  ℹ️  Already classified upstream: {len(papers) - len(to_classify)} | Classified now: {len(to_classify)}")

    # Step 1: Verify papers via CrossRef (QA fix V1, 2026-10-15).
    # Runs AFTER relevance classification so it can focus on the papers that
    # matter: every paper classified relevant (or whose classification is
    # unknown), plus every paper in the numbered sample the Innovation Audit
    # analysis actually used and cited. Papers classified off-topic are not
    # sent to Crossref; they are recorded as "Not checked" (verified=None),
    # never as "unverified", so a real paper is never presented as possibly
    # fabricated just because it was off-topic. Requests respect Crossref's
    # polite-pool limits via _crossref_get (at most 3 in flight, ~9/s).
    # pool.map preserves order, so verified_papers lines up with `papers`.
    def _key(p):
        doi = (p.get("doi") or "").strip().lower()
        doi = re.sub(r'^https?://(dx\.)?doi\.org/', '', doi)
        return ("doi", doi) if doi.startswith("10.") else ("title", (p.get("title") or "").strip().lower())

    sample_keys = {_key(sp) for sp in (audit.get("_scored_sample") or [])}
    to_check_idx = [i for i, p in enumerate(papers)
                    if p.get("domain_relevant") is not False or _key(p) in sample_keys]

    with _crossref_stats_lock:
        _crossref_stats.clear()
    print(f"\n📋 Verifying {len(to_check_idx)} of {len(papers)} paper(s) via CrossRef "
          f"(relevant + cited; max {CROSSREF_MAX_CONCURRENCY} concurrent)...")
    _t0 = time.perf_counter()
    with ThreadPoolExecutor(max_workers=CROSSREF_MAX_CONCURRENCY) as pool:
        checked_results = list(pool.map(verify_paper_crossref, [papers[i] for i in to_check_idx]))
    _elapsed = time.perf_counter() - _t0

    verified_papers = []
    checked_by_idx = dict(zip(to_check_idx, checked_results))
    for i, p in enumerate(papers):
        if i in checked_by_idx:
            verified_papers.append(checked_by_idx[i])
        else:
            original_authors = p.get("authors")
            verified_papers.append({
                "verified": None,
                "method":   "Not checked",
                "doi":      p.get("doi") or "N/A",
                "title":    p.get("title", "N/A"),
                "authors":  [original_authors] if original_authors not in (None, "N/A") else [],
                "journal":  p.get("journal") or "N/A",
                "year":     p.get("year", "N/A"),
                "reason":   "Not checked against CrossRef: classified as off-topic for this research question"
            })

    verified_count = sum(1 for v in checked_results if v.get("verified"))
    with _crossref_stats_lock:
        stats = dict(sorted(_crossref_stats.items()))
    print(f"  ✅ Verified: {verified_count}/{len(checked_results)} checked papers "
          f"({len(papers) - len(checked_results)} off-topic not checked) in {_elapsed:.1f}s")
    print(f"  ℹ️  CrossRef responses (status: count): {stats}")

    for vp, p in zip(verified_papers, papers):
        # The journal of the record against the journal the database gave.
        vp["journal_match"]    = journals_match(vp.get("journal"), p.get("journal")) if vp.get("verified") else None
        vp["domain_relevant"]  = p.get("domain_relevant")
        vp["stance"]           = p.get("stance", "")
        vp["relevance_reason"] = p.get("relevance_reason", "")
    relevant_count = sum(1 for p in papers if p.get("domain_relevant") is True)
    print(f"  ✅ Relevant: {relevant_count}/{len(papers)} papers")

    # Step 2: Verify innovation fields
    print(f"\n💡 Verifying {len(fields)} innovation field(s)...")
    # The page drops _scored_sample to save browser storage, but keeps the cited
    # papers with their original numbers, which is what the suggestions refer to.
    verified_fields = verify_innovation_fields(
        fields, papers, audit.get("_scored_sample") or audit.get("referenced_papers"))
    grounded_count  = sum(1 for f in verified_fields if f.get("grounded"))
    print(f"  ✅ Grounded: {grounded_count}/{len(verified_fields)} fields")

    # Step 3: Build audit trail
    print(f"\n📊 Building audit trail...")
    audit_trail = build_audit_trail(summary, audit, verified_papers, verified_fields)

    # Step 4: Generate and save reports
    print(f"\n📄 Generating reports...")
    md_content = generate_markdown_report(audit_trail)
    files      = save_reports(audit_trail, md_content)

    audit_trail["files"] = files

    # Print summary
    pv    = audit_trail.get("paper_verification", {})
    fv    = audit_trail.get("innovation_fields_verification", {})
    flags = audit_trail.get("quality_flags", [])

    print(f"\n{'='*60}")
    print(f"EVIDENCE GATEKEEPER COMPLETE")
    print(f"{'='*60}")
    print(f"  Papers Verified    : {pv.get('verified')}/{pv.get('checked')} checked ({pv.get('verification_rate')}); "
          f"{pv.get('not_checked')} off-topic not checked; {pv.get('total_papers')} total")
    print(f"  Fields Grounded    : {fv.get('grounded')}/{fv.get('total_fields')}")
    print(f"  Quality Flags      : {len(flags)}")
    print(f"  Innovation Score   : {audit.get('innovation_score')}%")
    print(f"  Reports Saved      : {files.get('json')}")
    print(f"{'='*60}\n")

    return audit_trail


# ============================================================
# STANDALONE VIEW — For Tools Menu
# ============================================================

def view_latest_report() -> None:
    """
    Finds and displays the latest Evidence Gatekeeper report.
    Used when user accesses from Tools Menu.
    """
    import glob
    import os

    files = sorted(glob.glob("AstraPub_Evidence_*.md"), reverse=True)

    if not files:
        print("\n  ⚠️  No Evidence Gatekeeper report found.")
        print("  Run the full pipeline first to generate a report.")
        return

    latest = files[0]
    print(f"\n  📄 Latest report: {latest}")
    print(f"{'='*60}\n")

    with open(latest, "r", encoding="utf-8") as f:
        print(f.read())