"""
ASTRA-PUB: DATABASE SEARCH MODULE
Unified search across PubMed, Semantic Scholar, Scopus, and Cochrane
"""

import os
import time
import threading
import re
import html
import requests
import xml.etree.ElementTree as ET
import feedparser
from urllib.parse import quote_plus
from dotenv import load_dotenv

load_dotenv()

ELSEVIER_API_KEY = os.environ.get("ELSEVIER_API_KEY", "")
SEMANTIC_SCHOLAR_API_KEY = os.environ.get("SEMANTIC_SCHOLAR_API_KEY", "")
# Key-gated databases: adapters exist but stay dormant until a key is set in .env.
LENS_API_TOKEN = os.environ.get("LENS_API_TOKEN", "")               # Lens.org scholarly API (approval/subscription)
WEB_OF_SCIENCE_API_KEY = os.environ.get("WEB_OF_SCIENCE_API_KEY", "")  # Clarivate WoS Starter API (paid)
RATE_LIMIT = 1.0  # 1 second between API calls

_last_call_time = 0

def rate_limit():
    global _last_call_time
    now = time.time()
    elapsed = now - _last_call_time
    if elapsed < RATE_LIMIT:
        time.sleep(RATE_LIMIT - elapsed)
    _last_call_time = now


# ============================================================
# PER-API THROTTLING (QA fix, 2026-10-15)
# The Innovation Audit searches 4 keyword angles in parallel, so several
# threads hit the same API at the same moment. Live logs showed PubMed
# "HTTP 429" + "not well-formed" and Semantic Scholar "HTTP 429" on 2 of 4
# angles each. Published limits:
#   - NCBI E-utilities: 3 requests/second without an API key, 10/s with one
#     (https://www.ncbi.nlm.nih.gov/books/NBK25497/)
#   - Semantic Scholar: 1 request/second with an API key
#     (https://www.semanticscholar.org/product/api)
# Each API gets its own thread-safe minimum spacing between requests, and a
# 429 is retried once after the server's Retry-After (or 2 s).
# ============================================================

NCBI_API_KEY = os.environ.get("NCBI_API_KEY", "")


class _Throttle:
    """Thread-safe minimum interval between successive requests to one API.
    Callers queue on the lock, so parallel threads take turns instead of
    bursting past the provider's per-second limit."""

    def __init__(self, min_interval):
        self.min_interval = min_interval
        self._lock = threading.Lock()
        self._next_allowed = 0.0

    def wait(self):
        with self._lock:
            now = time.monotonic()
            if self._next_allowed > now:
                time.sleep(self._next_allowed - now)
                now = time.monotonic()
            self._next_allowed = now + self.min_interval


# PubMed: 0.4 s spacing = 2.5 req/s (< 3/s); 0.12 s = ~8 req/s (< 10/s) with a key.
_PUBMED_THROTTLE = _Throttle(0.12 if NCBI_API_KEY else 0.4)
# Semantic Scholar: 1.1 s spacing (< 1 req/s).
_SEMANTIC_SCHOLAR_THROTTLE = _Throttle(1.1)


def _throttled_get(throttle, url, attempts=2, **kwargs):
    """requests.get() behind a per-API throttle, retrying once on HTTP 429.
    Returns the final Response (callers keep their own status handling)."""
    resp = None
    for attempt in range(attempts):
        throttle.wait()
        resp = requests.get(url, **kwargs)
        if resp.status_code != 429 or attempt == attempts - 1:
            return resp
        retry_after = resp.headers.get("Retry-After")
        try:
            delay = float(retry_after) if retry_after else 2.0
        except ValueError:
            delay = 2.0
        delay = min(max(delay, 0.5), 10.0)
        print(f"  Rate limited (HTTP 429) by {url.split('/')[2]} \u2014 retrying in {delay:.1f}s")
        time.sleep(delay)
    return resp


# ============================================================
# MeSH HEADING VERIFICATION (zero-hallucination for Step 3)
# The search-string generator can emit a [MeSH Terms] heading that does not
# exist (observed 2026-10-29: "Game-Based Learning"[MeSH Terms], which NCBI
# MeSH returns as "not found"). The Step-3 review deliberately will NOT
# challenge a heading's validity unless it is handed a verified result (to
# avoid false-positives against real-but-new descriptors). So we verify each
# tagged MeSH heading against NCBI E-utilities (db=mesh) and feed the result
# to the reviewer. Reuses the same throttle + API key as the live PubMed
# search. Verification fails OPEN: a network/API problem yields "unverified"
# (None), never a false "invalid".
# ============================================================

_ESEARCH_URL = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi"

# A quoted heading immediately before a MeSH-style field tag in a PubMed
# string, e.g. "Education, Pharmacy"[MeSH Terms] or "Gamification"[Mesh].
_MESH_TAG_RE = re.compile(
    r'"([^"]+)"\s*\[\s*(?:mesh(?:\s+terms?)?|mesh\s+major\s+topic|mh|majr)\s*\]',
    re.IGNORECASE,
)


def extract_mesh_headings(pubmed_string):
    """Unique MeSH headings tagged in a PubMed-syntax search string, in order."""
    seen, out = set(), []
    for m in _MESH_TAG_RE.finditer(pubmed_string or ""):
        h = m.group(1).strip()
        key = h.lower()
        if h and key not in seen:
            seen.add(key)
            out.append(h)
    return out


def _mesh_exists(heading):
    """True/False when NCBI confirms/denies the MeSH heading; None if it could
    not be checked. Valid = esearch on db=mesh resolves the heading to >= 1
    descriptor, which also accepts a valid entry term that maps to one."""
    params = {"db": "mesh", "term": f'"{heading}"', "retmode": "json", "retmax": "0"}
    if NCBI_API_KEY:
        params["api_key"] = NCBI_API_KEY
    try:
        resp = _throttled_get(_PUBMED_THROTTLE, _ESEARCH_URL, params=params, timeout=10)
        if resp.status_code != 200:
            return None
        res = resp.json().get("esearchresult", {})
        # An unresolved phrase comes back as a "quotednotfound" warning (and/or
        # count 0); a real descriptor / entry term resolves to >= 1 record.
        warnings = res.get("warninglist", {}) or {}
        notfound = [w.lower() for w in warnings.get("quotednotfound", [])]
        if heading.lower() in notfound:
            return False
        try:
            return int(res.get("count", "0")) > 0
        except (TypeError, ValueError):
            return None
    except Exception:
        return None


def verify_mesh_headings(pubmed_string):
    """Map each tagged MeSH heading in a PubMed string to True / False / None
    (verified-valid / verified-invalid / could-not-verify)."""
    return {h: _mesh_exists(h) for h in extract_mesh_headings(pubmed_string)}


def grouped_and_query(keywords, field_prefix=""):
    """Build "(half1 OR'd) AND (half2 OR'd)" from the FULL keyword list.

    Databases that AND-join a flat prefix of the keyword list (old approach)
    silently never search anything past that prefix — e.g. a 7-keyword list
    truncated to top-3 means keywords 4-7 (which may include the comparator
    or a secondary outcome the researcher deliberately added) are never sent
    to that database at all. Splitting into two OR-groups and ANDing the
    groups keeps every keyword in play on the very first query, without the
    zero-results risk of ANDing every keyword together individually.
    field_prefix: optional per-term prefix, e.g. "all:" for arXiv.
    """
    if not keywords:
        return ""
    mid = (len(keywords) + 1) // 2
    group1, group2 = keywords[:mid], keywords[mid:]
    fmt = lambda group: " OR ".join(f"{field_prefix}{kw}" for kw in group)
    if not group2:
        return f"({fmt(group1)})"
    return f"({fmt(group1)}) AND ({fmt(group2)})"


# Publication types worth keeping for the paper-type filter. Generic ones
# ("Journal Article", "Article", funding notes) say nothing about the design and
# are dropped: the audit stores ~1500 papers in the browser's limited storage.
_DESIGN_TYPE_RE = re.compile(
    r"(systematic|scoping|umbrella)[\s-]?review|^review([\s-]article)?$|meta-?\s?analysis"
    r"|^randomi[sz]ed controlled trial", re.IGNORECASE)


def _design_types(raw):
    """The design-related publication types a database returned, as written there.
    [] when it returned none; the type is never guessed here."""
    if isinstance(raw, str):
        raw = [raw]
    out = []
    for t in raw or []:
        if isinstance(t, str) and _DESIGN_TYPE_RE.search(t.strip()) and t.strip() not in out:
            out.append(t.strip())
    return out


def search_pubmed(keywords, max_results=10):
    """Search PubMed via NCBI E-utilities.

    Tries progressively broader queries: first every keyword, split into two
    OR-groups ANDed together (so all of them are actually searched, not just
    a truncated prefix); then every keyword OR'd together (broader still);
    then just the single top keyword — before concluding there are no
    results. ANDing several long, specific keyword phrases together
    individually can be too restrictive and silently return zero even when
    PubMed genuinely has hundreds of relevant papers (confirmed: a 3-keyword
    AND query returned 0, while the single broadest keyword alone found
    1,964). Never changes, reorders, or substitutes any keyword — only how
    they're combined in one query.
    """
    search_url = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi"
    fetch_url = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi"

    strategies = [
        grouped_and_query(keywords),
        " OR ".join(keywords),
        keywords[0] if keywords else "",
    ]

    ids = []
    try:
        # Search for IDs
        for query in strategies:
            if not query:
                continue
            search_params = {
                "db": "pubmed", "term": query, "retmax": max_results, "retmode": "json"
            }
            if NCBI_API_KEY:
                search_params["api_key"] = NCBI_API_KEY
            search_resp = _throttled_get(_PUBMED_THROTTLE, search_url, params=search_params, timeout=10)

            if search_resp.status_code != 200:
                print(f"  PubMed: HTTP {search_resp.status_code}")
                return None

            ids = search_resp.json().get("esearchresult", {}).get("idlist", [])
            if ids:
                print(f"  PubMed: matched with query '{query[:60]}'")
                break

        if not ids:
            return []

        # Fetch details
        fetch_params = {"db": "pubmed", "id": ",".join(ids), "retmode": "xml"}
        if NCBI_API_KEY:
            fetch_params["api_key"] = NCBI_API_KEY
        fetch_resp = _throttled_get(_PUBMED_THROTTLE, fetch_url, params=fetch_params, timeout=15)
        # Check the status before parsing: a 429/5xx body is not XML, and
        # parsing it was the source of "not well-formed (invalid token)".
        if fetch_resp.status_code != 200:
            print(f"  PubMed efetch: HTTP {fetch_resp.status_code}")
            return None

        papers = []
        root = ET.fromstring(fetch_resp.content)

        for article in root.findall(".//PubmedArticle"):
            # Use itertext() (not .text) so a title with inline markup — e.g. an
            # italicised species name <i>Lactobacillus</i> / <i>Saccharomyces
            # boulardii</i>, extremely common in microbiology titles — is
            # captured in full. .text stops at the first nested tag, which
            # truncated such titles ("Efficacy and Safety of ") or returned N/A
            # when the title opened with the tag; those broken titles then
            # failed CrossRef title-verification and were wrongly flagged
            # unverified. (The abstract parsing below already uses itertext().)
            title_elem = article.find(".//ArticleTitle")
            title = "".join(title_elem.itertext()).strip() if title_elem is not None else ""
            if not title:
                title = "N/A"

            year_elem = article.find(".//PubDate/Year")
            year = year_elem.text if (year_elem is not None and year_elem.text) else "N/A"

            # Use itertext() (not .text) so text after inline tags like
            # <b>Background:</b> isn't silently dropped — ElementTree's
            # .text only captures text before the first nested element.
            # Structured abstracts (BACKGROUND/METHODS/RESULTS/CONCLUSIONS)
            # are split across multiple <AbstractText> elements, so join
            # findall() results rather than taking only the first one.
            abstract_elems = article.findall(".//Abstract/AbstractText")
            abstract_parts = []
            for elem in abstract_elems:
                text = "".join(elem.itertext()).strip()
                if not text:
                    continue
                label = elem.get("Label")
                abstract_parts.append(f"{label}: {text}" if label else text)
            abstract = " ".join(abstract_parts)

            # Authors
            author_elems = article.findall(".//Author")
            names = []
            for a in author_elems[:5]:
                last  = a.findtext("LastName") or ""
                first = a.findtext("ForeName") or a.findtext("Initials") or ""
                name  = f"{last} {first}".strip()
                if name:
                    names.append(name)
            authors = ", ".join(names) + (" et al." if len(author_elems) > 5 else "") if names else "N/A"

            # Journal
            journal_elem = article.find(".//Journal/Title")
            journal = journal_elem.text if (journal_elem is not None and journal_elem.text) else "N/A"

            # DOI
            doi_elem = article.find(".//ArticleId[@IdType='doi']")
            doi = doi_elem.text if (doi_elem is not None and doi_elem.text) else "N/A"

            papers.append({
                "title": title, "abstract": abstract[:500], "year": year,
                "authors": authors, "journal": journal, "doi": doi,
                "source": "PubMed",
                "pub_types": _design_types([e.text for e in article.findall(".//PublicationTypeList/PublicationType")]),
            })

        print(f"  PubMed: Found {len(papers)} papers")
        return papers
    except Exception as e:
        print(f"  PubMed error: {e}")
        return None


def search_semantic_scholar(keywords, max_results=5):
    """Search Semantic Scholar API.

    Uses an API key (x-api-key header) when SEMANTIC_SCHOLAR_API_KEY is set,
    which provides a higher rate limit. Falls back to an unauthenticated
    request when no key is present.
    """
    query = " ".join(keywords)
    url = "https://api.semanticscholar.org/graph/v1/paper/search"

    headers = {}
    if SEMANTIC_SCHOLAR_API_KEY:
        headers["x-api-key"] = SEMANTIC_SCHOLAR_API_KEY

    try:
        resp = _throttled_get(_SEMANTIC_SCHOLAR_THROTTLE, url, params={
            "query": query, "limit": max_results,
            "fields": "title,abstract,year,authors,venue,externalIds,tldr,openAccessPdf,publicationTypes"
        }, headers=headers, timeout=10)

        if resp.status_code != 200:
            print(f"  Semantic Scholar: non-200 response (HTTP {resp.status_code}) — likely rate-limited")
            return None

        papers = []
        for paper in resp.json().get("data", []):
            raw_authors = paper.get("authors") or []
            names = [a.get("name", "") for a in raw_authors[:5] if a.get("name")]
            authors = ", ".join(names) + (" et al." if len(raw_authors) > 5 else "") if names else "N/A"

            ext_ids = paper.get("externalIds") or {}
            doi = ext_ids.get("DOI") or "N/A"
            journal = paper.get("venue") or "N/A"

            # tldr: an AI-generated one-sentence summary, only present for
            # papers Semantic Scholar has processed -- None otherwise, so
            # this stays absent (not an empty string) rather than faking one.
            tldr_obj = paper.get("tldr") or {}
            tldr = tldr_obj.get("text") or None

            # openAccessPdf.url: a legal, freely-downloadable PDF link when
            # one exists in Semantic Scholar's own index -- empty/missing
            # for the majority of papers (most aren't open access), so only
            # set when there's an actual non-empty URL.
            oa_pdf = paper.get("openAccessPdf") or {}
            open_access_pdf_url = oa_pdf.get("url") or None

            papers.append({
                "title": paper.get("title", "N/A"),
                "abstract": (paper.get("abstract") or "")[:500],
                "year": str(paper.get("year") or "N/A"),
                "authors": authors, "journal": journal, "doi": doi,
                "source": "Semantic Scholar",
                "pub_types": _design_types(paper.get("publicationTypes")),
                "tldr": tldr,
                "open_access_pdf_url": open_access_pdf_url,
            })
        print(f"  Semantic Scholar: Found {len(papers)} papers")
        return papers
    except Exception as e:
        print(f"  Semantic Scholar error: {e}")
        return None


def search_scopus(keywords, max_results=10):
    """Search Scopus via Elsevier API"""
    if not ELSEVIER_API_KEY:
        print("  \u26a0\ufe0f Scopus: No API key found. Skipping.")
        return []

    # Scopus parses an unquoted space inside TITLE-ABS-KEY as an implicit AND,
    # so a multi-word keyword (e.g. "antibiotic-associated diarrhoea") silently
    # demands every word co-occur, collapsing the result set (measured: 1 hit vs
    # 12,937 when the phrases are quoted). Quote any multi-word keyword so Scopus
    # searches it as a phrase. Scopus-specific: grouped_and_query stays shared.
    quoted_keywords = [f'"{kw}"' if " " in kw else kw for kw in keywords]
    query = grouped_and_query(quoted_keywords)
    url = "https://api.elsevier.com/content/search/scopus"
    headers = {
        "X-ELS-APIKey": ELSEVIER_API_KEY,
        "Accept": "application/json"
    }
    params = {
        "query": f"TITLE-ABS-KEY({query})",
        "count": min(max_results, 25),
        "sort": "relevance"
    }

    try:
        rate_limit()
        resp = requests.get(url, headers=headers, params=params, timeout=15)

        if resp.status_code != 200:
            print(f"  Scopus error: HTTP {resp.status_code}")
            return None

        papers = []
        entries = resp.json().get("search-results", {}).get("entry", [])

        for entry in entries[:max_results]:
            # A genuine zero-match search comes back as one placeholder
            # entry like {"error": "Result set was empty..."} instead of an
            # empty list — skip it rather than turning it into a fake paper
            # with every field "N/A".
            if "error" in entry or "dc:title" not in entry:
                continue

            title    = entry.get("dc:title", "N/A")
            abstract = (entry.get("dc:description") or "")[:500]
            year     = entry.get("prism:coverDate", "")[:4]
            journal  = entry.get("prism:publicationName") or "N/A"
            doi      = entry.get("prism:doi") or "N/A"
            authors  = entry.get("dc:creator") or "N/A"

            papers.append({
                "title": title, "abstract": abstract,
                "year": year if year else "N/A",
                "authors": authors, "journal": journal, "doi": doi,
                "source": "Scopus",
                "pub_types": _design_types(entry.get("subtypeDescription")),
            })

        print(f"  Scopus: Found {len(papers)} papers")
        return papers
    except Exception as e:
        print(f"  Scopus error: {e}")
        return None


def search_cochrane(keywords, max_results=10):
    """Search Cochrane Reviews (Cochrane Database of Systematic Reviews, CDSR)
    via the Europe PMC REST API, restricted to that journal.

    Replaces the previous Cochrane Library RSS feed
    (cochranelibrary.com/rss/cochrane-reviews.xml?searchTerm=...), which
    failed on every request in QA on 2026-10-15 ("mismatched tag" XML parse
    error — the response was not a readable feed), so Cochrane contributed
    0 papers to every search.

    Verified live before this change: a Europe PMC query restricted to
    JOURNAL:"Cochrane Database Syst Rev" returns only Cochrane reviews with
    real Cochrane DOIs (10.1002/14651858.CDxxxxxx), and finds the reference
    review used in QA (Hayden et al. 2021, CD009790.pub2). No API key needed,
    and it does not count against NCBI's PubMed rate limit.

    Scope note: this covers Cochrane REVIEWS (CDSR) only. CENTRAL (the
    Cochrane trials register) has no public search API, so it is not
    searched here.

    Keyword combination mirrors search_pubmed(): the grouped query first,
    then all keywords OR'd, then the first keyword alone — each phrase is
    quoted so multi-word keywords are searched as phrases, and every
    strategy is ANDed with the CDSR journal filter.
    """
    url = "https://www.ebi.ac.uk/europepmc/webservices/rest/search"
    journal_filter = 'JOURNAL:"Cochrane Database Syst Rev"'

    # Quote each keyword as a phrase; strip any embedded quotes so a keyword
    # can never break the query syntax.
    quoted = [f'"{kw.replace(chr(34), "").strip()}"' for kw in keywords if kw and kw.strip()]
    if not quoted:
        return []

    strategies = [
        grouped_and_query(quoted),
        "(" + " OR ".join(quoted) + ")",
        quoted[0],
    ]

    try:
        results = []
        for strategy in strategies:
            resp = requests.get(url, params={
                "query":      f"{journal_filter} AND {strategy}",
                "resultType": "core",
                "pageSize":   max_results,
                "format":     "json"
            }, timeout=15)
            if resp.status_code != 200:
                print(f"  Cochrane (via Europe PMC): HTTP {resp.status_code}")
                return None
            results = resp.json().get("resultList", {}).get("result", [])
            if results:
                print(f"  Cochrane (via Europe PMC): matched with query '{strategy[:60]}'")
                break

        papers = []
        for item in results:
            title    = (item.get("title") or "N/A").rstrip(".")
            abstract = (item.get("abstractText") or "")[:500]
            year     = str(item.get("pubYear") or "N/A")
            doi      = item.get("doi") or "N/A"

            author_list = item.get("authorList", {}).get("author", [])
            if author_list:
                names = []
                for a in author_list[:5]:
                    full = a.get("fullName") or f"{a.get('lastName', '')} {a.get('firstName', '')}".strip()
                    if full:
                        names.append(full)
                authors = ", ".join(names) + (" et al." if len(author_list) > 5 else "") if names else "N/A"
            else:
                authors = "N/A"

            papers.append({
                "title": title, "abstract": abstract, "year": year,
                "authors": authors, "journal": "Cochrane Database of Systematic Reviews",
                "doi": doi, "source": "Cochrane Library",
                "pub_types": _design_types((item.get("pubTypeList") or {}).get("pubType")),
            })

        print(f"  Cochrane: Found {len(papers)} papers")
        return papers
    except Exception as e:
        print(f"  Cochrane error: {e}")
        return None


def search_openalex(keywords, max_results=10):
    """Search OpenAlex — 250M+ works, fully free, no API key required."""
    query = " ".join(keywords)
    url = "https://api.openalex.org/works"
    try:
        resp = requests.get(url, params={
            "search": query,
            "per-page": max_results,
            "select": "title,abstract_inverted_index,publication_year,doi,authorships,primary_location,type"
        }, headers={"User-Agent": "AstraPub/2.0 (mailto:research@astrapub.ai)"}, timeout=15)
        if resp.status_code != 200:
            print(f"  OpenAlex: HTTP {resp.status_code}")
            return None
        papers = []
        for work in resp.json().get("results", []):
            title = work.get("title") or "N/A"
            year  = str(work.get("publication_year") or "N/A")
            doi   = work.get("doi") or "N/A"

            # Abstract: OpenAlex stores as inverted index — reconstruct plain text
            inv = work.get("abstract_inverted_index") or {}
            abstract = ""
            if inv:
                words = {pos: word for word, positions in inv.items() for pos in positions}
                abstract = " ".join(words[i] for i in sorted(words))[:500]

            # Authors from authorships list
            authorships = work.get("authorships") or []
            names = [a.get("author", {}).get("display_name", "") for a in authorships[:5] if a.get("author")]
            names = [n for n in names if n]
            authors = ", ".join(names) + (" et al." if len(authorships) > 5 else "") if names else "N/A"

            # Journal from primary_location
            loc = work.get("primary_location") or {}
            source = loc.get("source") or {}
            journal = source.get("display_name") or "N/A"

            papers.append({
                "title": title, "abstract": abstract, "year": year,
                "authors": authors, "journal": journal, "doi": doi,
                "source": "OpenAlex",
                "pub_types": _design_types(work.get("type")),
            })
        print(f"  OpenAlex: Found {len(papers)} papers")
        return papers
    except Exception as e:
        print(f"  OpenAlex error: {e}")
        return None


def search_europe_pmc(keywords, max_results=10):
    """Search Europe PMC — biomedical open access, fully free."""
    query = " ".join(keywords)
    url = "https://www.ebi.ac.uk/europepmc/webservices/rest/search"
    try:
        resp = requests.get(url, params={
            "query": query,
            "resultType": "core",
            "pageSize": max_results,
            "format": "json"
        }, timeout=15)
        if resp.status_code != 200:
            print(f"  Europe PMC: HTTP {resp.status_code}")
            return None
        papers = []
        for item in resp.json().get("resultList", {}).get("result", []):
            title    = (item.get("title") or "N/A").rstrip(".")
            abstract = (item.get("abstractText") or "")[:500]
            year     = str(item.get("pubYear") or "N/A")
            # journalTitle is rarely populated for standard journal articles —
            # the real name lives at journalInfo.journal.title instead (e.g.
            # a record whose journalTitle was None had journalInfo.journal.title
            # = "MedComm"). Check that before falling back to bookOrReportDetails
            # (for books/reports) or finally "N/A".
            journal  = (item.get("journalTitle")
                        or item.get("journalInfo", {}).get("journal", {}).get("title")
                        or item.get("bookOrReportDetails", {}).get("publisher")
                        or "N/A")
            doi      = item.get("doi") or "N/A"

            # Authors: authorList → author[] → fullName or lastName+firstName
            author_list = item.get("authorList", {}).get("author", [])
            if author_list:
                names = []
                for a in author_list[:5]:
                    full = a.get("fullName") or f"{a.get('lastName', '')} {a.get('firstName', '')}".strip()
                    if full:
                        names.append(full)
                authors = ", ".join(names) + (" et al." if len(author_list) > 5 else "")
            else:
                authors = "N/A"

            papers.append({
                "title": title, "abstract": abstract, "year": year,
                "authors": authors, "journal": journal, "doi": doi,
                "source": "Europe PMC",
                "pub_types": _design_types((item.get("pubTypeList") or {}).get("pubType")),
            })
        print(f"  Europe PMC: Found {len(papers)} papers")
        return papers
    except Exception as e:
        print(f"  Europe PMC error: {e}")
        return None


def search_eric(keywords, max_results=10):
    """Search ERIC (Education Resources Information Center) — free US Dept of Education API."""
    query = " ".join(keywords)
    url = "https://api.ies.ed.gov/eric/"
    try:
        resp = requests.get(url, params={
            "search": query,
            "format": "json",
            "rows": max_results,
            "fields": "title,description,publicationdateyear,author,issn,source,id"
        }, timeout=15)
        if resp.status_code != 200:
            print(f"  ERIC: HTTP {resp.status_code}")
            return None
        papers = []
        for doc in resp.json().get("response", {}).get("docs", []):
            title    = doc.get("title") or "N/A"
            abstract = (doc.get("description") or "")[:500]
            year     = str(doc.get("publicationdateyear") or "N/A")
            journal  = doc.get("source") or "N/A"

            # Authors: ERIC returns a list
            raw_authors = doc.get("author") or []
            if isinstance(raw_authors, list):
                authors = ", ".join(raw_authors[:5]) + (" et al." if len(raw_authors) > 5 else "")
            else:
                authors = str(raw_authors) if raw_authors else "N/A"

            # ERIC uses ED/EJ IDs — construct a stable URL as DOI equivalent
            eric_id = doc.get("id") or ""
            doi = f"https://eric.ed.gov/?id={eric_id}" if eric_id else "N/A"

            papers.append({
                "title": title, "abstract": abstract, "year": year,
                "authors": authors, "journal": journal, "doi": doi,
                "source": "ERIC"
            })
        print(f"  ERIC: Found {len(papers)} papers")
        return papers
    except Exception as e:
        print(f"  ERIC error: {e}")
        return None


def search_arxiv(keywords, max_results=10):
    """Search arXiv — CS, AI, physics, maths, biology preprints. Free, no key."""
    query = grouped_and_query(keywords, field_prefix="all:")
    url = "http://export.arxiv.org/api/query"
    try:
        resp = requests.get(url, params={
            "search_query": query,
            "max_results": max_results,
            "sortBy": "relevance"
        }, timeout=15)
        if resp.status_code != 200:
            print(f"  arXiv: HTTP {resp.status_code}")
            return None
        feed = feedparser.parse(resp.content)
        papers = []
        for entry in feed.entries:
            title    = entry.get("title", "N/A").replace("\n", " ").strip()
            abstract = entry.get("summary", "")[:500]
            year     = entry.get("published", "N/A")[:4]

            # Authors: feedparser gives a list of {'name': ...} dicts
            raw_authors = entry.get("authors", [])
            if raw_authors:
                names = [a.get("name", "") for a in raw_authors[:5] if a.get("name")]
                authors = ", ".join(names) + (" et al." if len(raw_authors) > 5 else "")
            else:
                authors = "N/A"

            # DOI: arXiv entries have arxiv_doi when published in a journal,
            # otherwise use the arXiv ID URL as the stable identifier
            doi = entry.get("arxiv_doi") or ""
            if not doi:
                arxiv_id = entry.get("id", "")  # e.g. http://arxiv.org/abs/2301.12345v1
                doi = arxiv_id.replace("http://", "https://") if arxiv_id else "N/A"

            # Journal: arXiv preprints have no journal — label honestly
            journal = entry.get("arxiv_journal_ref") or "arXiv preprint"

            papers.append({
                "title": title, "abstract": abstract, "year": year,
                "authors": authors, "journal": journal, "doi": doi,
                "source": "arXiv"
            })
        print(f"  arXiv: Found {len(papers)} papers")
        return papers
    except Exception as e:
        print(f"  arXiv error: {e}")
        return None


def search_crossref(keywords, max_results=10):
    """Search Crossref — 150M+ scholarly works, fully free, no API key required."""
    query = " ".join(keywords)
    url = "https://api.crossref.org/works"
    try:
        rate_limit()
        resp = requests.get(url, params={
            "query": query, "rows": max_results,
            "select": "title,author,issued,DOI,abstract,container-title",
        }, headers={"User-Agent": "AstraPub/2.0 (mailto:research@astrapub.ai)"}, timeout=15)
        if resp.status_code != 200:
            print(f"  Crossref: HTTP {resp.status_code}")
            return None
        papers = []
        for it in resp.json().get("message", {}).get("items", []):
            title = (it.get("title") or ["N/A"])[0]
            doi   = it.get("DOI") or "N/A"
            dp    = (it.get("issued", {}) or {}).get("date-parts") or [[None]]
            year  = str(dp[0][0]) if dp and dp[0] and dp[0][0] else "N/A"

            au = it.get("author") or []
            names = [(" ".join(filter(None, [a.get("given", ""), a.get("family", "")])).strip() or a.get("name", ""))
                     for a in au[:5]]
            names = [n for n in names if n]
            authors = (", ".join(names) + (" et al." if len(au) > 5 else "")) if names else "N/A"

            journal = (it.get("container-title") or ["N/A"])[0]

            # Crossref abstracts are JATS XML when present — strip tags to plain text.
            abstract = it.get("abstract") or ""
            if abstract:
                abstract = html.unescape(re.sub(r"<[^>]+>", " ", abstract))
                abstract = re.sub(r"\s+", " ", abstract).strip()[:500]

            papers.append({
                "title": title, "abstract": abstract, "year": year,
                "authors": authors, "journal": journal, "doi": doi,
                "source": "Crossref",
            })
        print(f"  Crossref: Found {len(papers)} papers")
        return papers
    except Exception as e:
        print(f"  Crossref error: {e}")
        return None


def search_lens(keywords, max_results=10):
    """Search Lens.org scholarly works. KEY-GATED: needs LENS_API_TOKEN (approval/
    subscription — not free). Returns [] when unconfigured so it is not counted as
    a failure. Field mapping follows the Lens Scholarly API and may need a small
    tweak once a real token is available to test against."""
    if not LENS_API_TOKEN:
        print("  Lens.org: no LENS_API_TOKEN set — skipping (add a key to .env to enable).")
        return []
    url = "https://api.lens.org/scholarly/search"
    headers = {"Authorization": f"Bearer {LENS_API_TOKEN}", "Content-Type": "application/json"}
    body = {
        "query": {"match": {"title": " ".join(keywords)}},
        "size": min(max_results, 50),
        "include": ["title", "abstract", "year_published", "authors", "external_ids", "source"],
    }
    try:
        rate_limit()
        resp = requests.post(url, headers=headers, json=body, timeout=20)
        if resp.status_code != 200:
            print(f"  Lens.org: HTTP {resp.status_code}")
            return None
        papers = []
        for d in resp.json().get("data", []):
            doi = "N/A"
            for eid in d.get("external_ids", []) or []:
                if (eid.get("type") or "").lower() == "doi":
                    doi = eid.get("value") or "N/A"
                    break
            au = d.get("authors") or []
            names = [" ".join(filter(None, [a.get("first_name", ""), a.get("last_name", "")])).strip() for a in au[:5]]
            names = [n for n in names if n]
            authors = (", ".join(names) + (" et al." if len(au) > 5 else "")) if names else "N/A"
            papers.append({
                "title": d.get("title") or "N/A",
                "abstract": (d.get("abstract") or "")[:500],
                "year": str(d.get("year_published") or "N/A"),
                "authors": authors,
                "journal": ((d.get("source") or {}).get("title") or "N/A"),
                "doi": doi, "source": "Lens.org",
            })
        print(f"  Lens.org: Found {len(papers)} papers")
        return papers
    except Exception as e:
        print(f"  Lens.org error: {e}")
        return None


def search_web_of_science(keywords, max_results=10):
    """Search Web of Science via Clarivate's WoS Starter API. KEY-GATED: needs
    WEB_OF_SCIENCE_API_KEY (paid). Returns [] when unconfigured. The Starter API
    returns metadata only (no abstracts — that needs the Expanded API). Field
    mapping may need a small tweak once a real key is available to test against."""
    if not WEB_OF_SCIENCE_API_KEY:
        print("  Web of Science: no WEB_OF_SCIENCE_API_KEY set — skipping (add a key to .env to enable).")
        return []
    url = "https://api.clarivate.com/apis/wos-starter/v1/documents"
    query = " AND ".join(keywords[:3]) if keywords else ""
    headers = {"X-ApiKey": WEB_OF_SCIENCE_API_KEY, "Accept": "application/json"}
    params = {"q": f"TS=({query})", "limit": min(max_results, 50), "page": 1, "db": "WOS"}
    try:
        rate_limit()
        resp = requests.get(url, headers=headers, params=params, timeout=20)
        if resp.status_code != 200:
            print(f"  Web of Science: HTTP {resp.status_code}")
            return None
        papers = []
        for d in resp.json().get("hits", []):
            src = d.get("source") or {}
            authors_list = (d.get("names") or {}).get("authors") or []
            names = [a.get("displayName") or a.get("wosStandard") or "" for a in authors_list[:5]]
            names = [n for n in names if n]
            authors = (", ".join(names) + (" et al." if len(authors_list) > 5 else "")) if names else "N/A"
            papers.append({
                "title": d.get("title") or "N/A",
                "abstract": "",
                "year": str(src.get("publishYear") or "N/A"),
                "authors": authors,
                "journal": src.get("sourceTitle") or "N/A",
                "doi": (d.get("identifiers") or {}).get("doi") or "N/A",
                "source": "Web of Science",
                "pub_types": _design_types(d.get("types")),
            })
        print(f"  Web of Science: Found {len(papers)} papers")
        return papers
    except Exception as e:
        print(f"  Web of Science error: {e}")
        return None


SEARCH_FUNCTIONS = {
    "pubmed":           search_pubmed,
    "semantic_scholar": search_semantic_scholar,
    "scopus":           search_scopus,
    "cochrane":         search_cochrane,
    "openalex":         search_openalex,
    "europe_pmc":       search_europe_pmc,
    "eric":             search_eric,
    "arxiv":            search_arxiv,
    "crossref":         search_crossref,
    "lens":             search_lens,              # key-gated (LENS_API_TOKEN)
    "web_of_science":   search_web_of_science,    # key-gated (WEB_OF_SCIENCE_API_KEY)
}

# Databases that need a key to work — searchable only when their key is present.
# Everything else in SEARCH_FUNCTIONS is free. (Semantic Scholar's key is
# optional — it only raises the rate limit — so it is NOT gated here.)
_KEY_GATED = {
    "scopus":         lambda: bool(ELSEVIER_API_KEY),
    "web_of_science": lambda: bool(WEB_OF_SCIENCE_API_KEY),
    "lens":           lambda: bool(LENS_API_TOKEN),
}


# Domain-specific databases: searched ONLY when the dialogue suggested them for
# the topic. Including them for every topic floods a medical/clinical audit with
# off-topic results — e.g. a "melatonin for jet lag" run pulled 274 ERIC
# (education) + 367 arXiv (physics/CS) papers, ballooning the relevance pass past
# the request timeout. They stay available for the topics they fit (education,
# CS/maths/physics), where the dialogue suggests them.
_DOMAIN_SPECIFIC = {"eric", "arxiv"}


def accessible_databases(suggested=None):
    """Databases the audit should search: every free one plus any key-gated one
    whose key is set — EXCEPT domain-specific sources (ERIC, arXiv), which are
    included only when `suggested` (the dialogue's picks for this topic) lists
    them. So general scholarly databases (Crossref, OpenAlex, Web of Science, …)
    are always in, while cross-disciplinary noise is kept out of off-domain runs."""
    suggested = set(suggested or [])
    out = []
    for db in SEARCH_FUNCTIONS:
        if db in _KEY_GATED and not _KEY_GATED[db]():
            continue
        if db in _DOMAIN_SPECIFIC and db not in suggested:
            continue
        out.append(db)
    return out


def inaccessible_databases():
    """Key-gated databases whose key is NOT set — i.e. the ones that need a key
    before they can be searched (so the UI/logs can say which, and why)."""
    return [db for db in _KEY_GATED if not _KEY_GATED[db]()]


def fetch_abstract_by_doi(doi: str, timeout: int = 15) -> str:
    """Fetch a paper's abstract from Europe PMC by DOI (free, no key — the same
    REST service used for the Cochrane / Europe PMC searches). Returns plain
    text, or "" when Europe PMC has no record or no abstract for that DOI.

    Used to backfill abstracts for records that arrive WITHOUT one — notably
    Crossref, whose API returns an abstract for only a minority of works — so an
    exported RIS/Excel carries a usable abstract for the downstream
    Zotero -> PICO induction instead of only a title."""
    if not doi or doi == "N/A":
        return ""
    try:
        resp = requests.get(
            "https://www.ebi.ac.uk/europepmc/webservices/rest/search",
            params={"query": f'DOI:"{doi}"', "resultType": "core",
                    "pageSize": 1, "format": "json"},
            timeout=timeout,
        )
        if resp.status_code != 200:
            return ""
        results = resp.json().get("resultList", {}).get("result", [])
        raw = (results[0].get("abstractText") or "").strip() if results else ""
        if not raw:
            return ""
        # Europe PMC abstracts are HTML/JATS ("<h4>Background</h4>…") — strip the
        # tags to plain text, same as the Crossref adapter does.
        text = html.unescape(re.sub(r"<[^>]+>", " ", raw))
        return re.sub(r"\s+", " ", text).strip()[:5000]
    except Exception:
        return ""


def fetch_record_by_title(title: str, year="", timeout: int = 15) -> dict:
    """Fallback for a record whose DOI is missing or not in Europe PMC (e.g. a
    metadata-poor Crossref duplicate — a BMJ "shadow" DOI that carries no authors
    or abstract): find the paper by TITLE and return its FULLEST Europe PMC record.

    Europe PMC can hold more than one record for the same title — an empty shadow
    AND the real article — so this picks the match with the LONGEST abstract;
    taking the first title hit would re-select the empty one. Gated on an exact
    title-prefix match and, when available, the publication year, so a different
    paper can't be substituted. Returns {abstract, authors, doi} (any may be
    empty) or {} when there is no confident match."""
    t = (title or "").strip()
    if len(t) < 15:
        return {}
    try:
        resp = requests.get(
            "https://www.ebi.ac.uk/europepmc/webservices/rest/search",
            params={"query": f'TITLE:"{t}"', "resultType": "core",
                    "pageSize": 10, "format": "json"},
            timeout=timeout,
        )
        if resp.status_code != 200:
            return {}
        results = resp.json().get("resultList", {}).get("result", [])
        norm = lambda s: re.sub(r"[^a-z0-9]+", " ", (s or "").lower()).strip()
        key = norm(t)[:60]
        cand = [r for r in results
                if norm(r.get("title", "")).startswith(key)
                and (not year or str(r.get("pubYear", "")) == str(year))]
        if not cand:
            return {}
        best = max(cand, key=lambda r: len(r.get("abstractText") or ""))
        raw = best.get("abstractText") or ""
        abstract = re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", raw))).strip()[:5000]
        authors = [a.get("fullName", "").strip()
                   for a in (best.get("authorList", {}) or {}).get("author", [])
                   if a.get("fullName")]
        return {"abstract": abstract, "authors": authors, "doi": (best.get("doi") or "").strip()}
    except Exception:
        return {}


# Search adapters cap stored abstracts at 500 chars, so an abstract at/near that
# length is very likely truncated mid-sentence (e.g. "…A computer-generate").
_ABSTRACT_TRUNC_THRESHOLD = 480


def fetch_authors_by_doi(doi: str, timeout: int = 15) -> list:
    """Fetch a paper's FULL author list by DOI, for export-time citation
    completeness. The search adapters cap stored authors at 5 (appending
    " et al."), which is fine for the on-screen preview but drops authors from an
    exported RIS/Excel citation. For the handful of SELECTED papers, recover
    every author: OpenAlex first (works/doi:{doi} -> authorships), then Crossref
    (works/{doi} -> author[]). Returns an ordered list of names, or [] when
    neither source resolves the DOI — the caller then keeps the capped string,
    so nothing is ever invented."""
    doi = (doi or "").strip()
    if not doi or doi == "N/A":
        return []
    bare = re.sub(r"(?i)^https?://(dx\.)?doi\.org/", "", doi)
    # 1) OpenAlex — full authorships, no key needed
    try:
        resp = requests.get(
            f"https://api.openalex.org/works/doi:{bare}",
            params={"select": "authorships"},
            headers={"User-Agent": "AstraPub/2.0 (mailto:research@astrapub.ai)"},
            timeout=timeout,
        )
        if resp.status_code == 200:
            names = [a.get("author", {}).get("display_name", "").strip()
                     for a in (resp.json().get("authorships") or [])]
            names = [n for n in names if n]
            if names:
                return names
    except Exception:
        pass
    # 2) Crossref fallback — message.author[] (given + family, or org "name")
    try:
        resp = requests.get(
            f"https://api.crossref.org/works/{bare}",
            headers={"User-Agent": "AstraPub/2.0 (mailto:research@astrapub.ai)"},
            timeout=timeout,
        )
        if resp.status_code == 200:
            names = []
            for a in resp.json().get("message", {}).get("author", []) or []:
                name = " ".join(filter(None, [a.get("given", "").strip(),
                                              a.get("family", "").strip()])).strip()
                if not name:
                    name = (a.get("name") or "").strip()
                if name:
                    names.append(name)
            if names:
                return names
    except Exception:
        pass
    return []


def enrich_abstracts(papers):
    """Backfill or upgrade abstracts from Europe PMC so an exported paper carries
    the FULLEST real abstract for the downstream Zotero -> PICO grounding.

    For each paper with a DOI, fetch Europe PMC's abstract when the current one is
    MISSING or looks TRUNCATED (at/near the 500-char cap the search adapters
    apply), and adopt it ONLY when it is genuinely longer than what we already
    have — so a complete abstract is never replaced by a shorter snippet, and
    nothing is invented (the text comes verbatim from Europe PMC). Mutates and
    returns the list. Intended for export time (a handful of SELECTED papers), so
    the per-DOI lookups are cheap and do not touch NCBI's PubMed rate limit."""
    for p in papers or []:
        current = (p.get("abstract") or "").strip()
        # A complete, short abstract (well under the cap) is left alone — no need
        # to look it up or risk churn. Only empty or likely-truncated ones.
        doi_gave_nothing = False
        if (not current) or len(current) >= _ABSTRACT_TRUNC_THRESHOLD:
            got = fetch_abstract_by_doi(p.get("doi", ""))
            if got and len(got) > len(current):
                p["abstract"] = got
                current = got
            else:
                doi_gave_nothing = True
        # TITLE fallback: a metadata-poor duplicate whose DOI is not in Europe PMC
        # (e.g. a BMJ shadow DOI) can't be fixed by DOI — so an empty abstract or
        # missing authors survive. Recover them (and the real DOI) from the fullest
        # Europe-PMC record found by title.
        authors = p.get("authors")
        missing_authors = (not authors) or authors == "N/A"
        if (not current) or missing_authors:
            rec = fetch_record_by_title(p.get("title", ""), p.get("year", ""))
            if rec:
                if rec.get("abstract") and len(rec["abstract"]) > len(current):
                    p["abstract"] = rec["abstract"]
                if missing_authors and rec.get("authors"):
                    p["authors"] = ", ".join(rec["authors"])
                if doi_gave_nothing and rec.get("doi"):
                    p["doi"] = rec["doi"]
        # Author completeness: the search adapters cap author lists at 5 and
        # append " et al." as the truncation flag. For the SELECTED papers being
        # exported, recover the FULL list by DOI so the citation is complete.
        # Best-effort — on any failure the existing (capped) string is kept, so
        # nothing is ever invented.
        au = p.get("authors")
        if isinstance(au, str) and au.rstrip().endswith("et al."):
            full = fetch_authors_by_doi(p.get("doi", ""))
            if full:
                p["authors"] = ", ".join(full)
    return papers or []


# Back-compat alias: the previous name only backfilled empty abstracts.
def fetch_citation_meta_by_doi(doi: str, timeout: int = 15) -> dict:
    """Fetch a paper's bibliographic metadata by DOI for reference-list
    completeness: journal, year, volume, issue, pages. Records imported into a
    researcher's Zotero via RIS/DOI often lack volume/pages; the authoritative
    publisher deposit (OpenAlex first, then Crossref) usually has them.

    Returns a dict with any of {journal, year, volume, issue, pages} that
    resolved (missing keys simply absent); returns {} when the DOI resolves to
    nothing. The caller fills ONLY its blank fields from this, so a value the
    Zotero record already has is never overwritten and nothing is invented."""
    doi = (doi or "").strip()
    if not doi or doi == "N/A":
        return {}
    bare = re.sub(r"(?i)^https?://(dx\.)?doi\.org/", "", doi)
    out: dict = {}
    # 1) OpenAlex — biblio{volume,issue,first_page,last_page}, host journal, year
    try:
        resp = requests.get(
            f"https://api.openalex.org/works/doi:{bare}",
            params={"select": "biblio,primary_location,publication_year"},
            headers={"User-Agent": "AstraPub/2.0 (mailto:research@astrapub.ai)"},
            timeout=timeout,
        )
        if resp.status_code == 200:
            j = resp.json() or {}
            biblio = j.get("biblio") or {}
            vol = (biblio.get("volume") or "").strip()
            iss = (biblio.get("issue") or "").strip()
            fp = (biblio.get("first_page") or "").strip()
            lp = (biblio.get("last_page") or "").strip()
            pages = (f"{fp}-{lp}" if fp and lp and lp != fp else (fp or lp)).strip()
            journal = ((j.get("primary_location") or {}).get("source") or {}).get("display_name") or ""
            year = j.get("publication_year")
            if vol: out["volume"] = vol
            if iss: out["issue"] = iss
            if pages: out["pages"] = pages
            if journal: out["journal"] = journal.strip()
            if year: out["year"] = str(year)
            # If OpenAlex gave the volume/pages we mainly need, return now.
            if out.get("volume") or out.get("pages"):
                return out
    except Exception:
        pass
    # 2) Crossref fallback — message.{volume,issue,page,container-title,issued}
    try:
        resp = requests.get(
            f"https://api.crossref.org/works/{bare}",
            headers={"User-Agent": "AstraPub/2.0 (mailto:research@astrapub.ai)"},
            timeout=timeout,
        )
        if resp.status_code == 200:
            m = (resp.json() or {}).get("message", {}) or {}
            vol = (m.get("volume") or "").strip()
            iss = (m.get("issue") or "").strip()
            pages = (m.get("page") or "").strip()  # e.g. "1453-1457" or "e1628"
            ct = m.get("container-title") or []
            journal = (ct[0].strip() if ct and ct[0] else "")
            parts = ((m.get("issued") or {}).get("date-parts") or [[None]])
            year = parts[0][0] if parts and parts[0] else None
            if vol and "volume" not in out: out["volume"] = vol
            if iss and "issue" not in out: out["issue"] = iss
            if pages and "pages" not in out: out["pages"] = pages
            if journal and "journal" not in out: out["journal"] = journal
            if year and "year" not in out: out["year"] = str(year)
    except Exception:
        pass
    return out


enrich_missing_abstracts = enrich_abstracts


def search_databases(keywords, selected_databases, max_results_per_db=10):
    """Search multiple databases and return combined results.

    Returns:
        (papers, failed_databases) \u2014 a search_X() function returns None when
        its request failed (network error, rate limit, non-200 response),
        distinct from a database that searched successfully and genuinely
        found nothing (returns []). failed_databases lists the ids that hit
        the former case, so callers can offer an honest retry instead of
        silently reporting "no papers found".
    """
    all_papers = []
    failed_databases = []

    print(f"\n  Searching {len(selected_databases)} database(s): {', '.join(selected_databases)}")

    for db_id in selected_databases:
        fn = SEARCH_FUNCTIONS.get(db_id)
        if fn is None:
            print(f"  \u26a0\ufe0f Unknown database: {db_id}")
            continue
        papers = fn(keywords, max_results_per_db)
        if papers is None:
            failed_databases.append(db_id)
        else:
            all_papers.extend(papers)

    # Strip HTML tags (e.g. Europe PMC's "<h4>Background</h4>...") and decode
    # HTML entities (e.g. "&amp;" -> "&") in text fields. Several source APIs
    # return venue/title/abstract text with markup or HTML-escaping; done
    # before dedup so two records differing only by encoding still match.
    for p in all_papers:
        for field in ("title", "authors", "journal", "abstract"):
            if p.get(field):
                cleaned = re.sub(r'<[^>]+>', ' ', p[field])
                cleaned = re.sub(r'\s+', ' ', cleaned).strip()
                p[field] = html.unescape(cleaned)

    return dedupe_papers(all_papers), failed_databases


def dedupe_papers(all_papers):
    """Deduplicate a list of paper dicts. Standalone so callers who merge
    results from more than one search pass (e.g. several keyword-angle
    queries against the same databases) can dedupe the combined set the
    same way search_databases() dedupes a single pass.

    DOI is the strong, authoritative signal — a real DOI uniquely
    identifies one paper, so two records with the SAME doi are always the
    same paper, and two records with DIFFERENT dois are always different
    papers, however similar their titles look (a title alone is not safe
    proof: unrelated papers can share generic or reused titles, e.g. a
    correction/erratum or a coincidentally similar study name). Title
    matching is only the fallback for records where at least one side has
    no DOI to check — the common case for arXiv/ERIC and some older
    records — normalized to strip trailing periods (not just whitespace)
    because sources disagree here: search_europe_pmc() above does
    `.rstrip(".")` on titles, search_pubmed() doesn't, so the same paper
    from two databases produced "...vagus nerve." vs "...vagus nerve",
    which a plain .strip() doesn't catch (confirmed live: same DOI, same
    paper, counted twice in a real run before this fix).

    When a duplicate is confirmed, it's merged rather than silently
    dropped: the kept record's own `source` is untouched (other code keys
    off it, e.g. domain-relevance lookups), but the other source(s) it was
    also found in are recorded in `also_found_in` for display.
    """
    def _norm_doi(doi):
        d = (doi or "").strip().lower()
        if not d or d == "n/a":
            return None
        for prefix in ("https://doi.org/", "http://doi.org/", "http://dx.doi.org/", "https://dx.doi.org/", "doi:"):
            if d.startswith(prefix):
                d = d[len(prefix):]
        return d or None

    def _norm_title(title):
        return re.sub(r'[.\s]+$', '', (title or "").lower().strip()) or None

    seen_doi   = {}   # normalized doi -> index into `unique`
    seen_title = {}   # normalized title -> list of indices into `unique`
    unique     = []

    for p in all_papers:
        doi_key   = _norm_doi(p.get("doi"))
        title_key = _norm_title(p.get("title"))
        if not title_key:
            continue

        match_idx = None
        if doi_key and doi_key in seen_doi:
            match_idx = seen_doi[doi_key]
        else:
            for candidate_idx in seen_title.get(title_key, []):
                candidate_doi = _norm_doi(unique[candidate_idx].get("doi"))
                if doi_key and candidate_doi and doi_key != candidate_doi:
                    continue  # both have dois and they disagree -> different papers
                match_idx = candidate_idx
                break

        if match_idx is not None:
            canonical = unique[match_idx]
            src = p.get("source")
            already = {canonical.get("source"), *canonical.get("also_found_in", [])}
            if src and src not in already:
                canonical.setdefault("also_found_in", []).append(src)
            # Keep what the other database said about the paper's type: the kept
            # record may come from one that gives none (e.g. Crossref).
            for t in p.get("pub_types") or []:
                if t not in (canonical.get("pub_types") or []):
                    canonical["pub_types"] = [*(canonical.get("pub_types") or []), t]
            if doi_key:
                seen_doi.setdefault(doi_key, match_idx)
            continue

        idx = len(unique)
        unique.append(p)
        if doi_key:
            seen_doi[doi_key] = idx
        seen_title.setdefault(title_key, []).append(idx)

    return unique