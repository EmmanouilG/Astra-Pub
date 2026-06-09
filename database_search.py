"""
ASTRA-PUB: DATABASE SEARCH MODULE
Unified search across PubMed, Semantic Scholar, Scopus, and Cochrane
"""

import os
import time
import re
import requests
import xml.etree.ElementTree as ET
import feedparser
from urllib.parse import quote_plus
from dotenv import load_dotenv

load_dotenv()

ELSEVIER_API_KEY = os.environ.get("ELSEVIER_API_KEY", "")
SEMANTIC_SCHOLAR_API_KEY = os.environ.get("SEMANTIC_SCHOLAR_API_KEY", "")
RATE_LIMIT = 1.0  # 1 second between API calls

_last_call_time = 0

def rate_limit():
    global _last_call_time
    now = time.time()
    elapsed = now - _last_call_time
    if elapsed < RATE_LIMIT:
        time.sleep(RATE_LIMIT - elapsed)
    _last_call_time = now


def search_pubmed(keywords, max_results=10):
    """Search PubMed via NCBI E-utilities"""
    query = " AND ".join(keywords[:3])
    search_url = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi"
    fetch_url = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi"

    try:
        # Search for IDs
        search_resp = requests.get(search_url, params={
            "db": "pubmed", "term": query, "retmax": max_results, "retmode": "json"
        }, timeout=10)

        ids = search_resp.json().get("esearchresult", {}).get("idlist", [])
        if not ids:
            return []

        # Fetch details
        fetch_resp = requests.get(fetch_url, params={
            "db": "pubmed", "id": ",".join(ids), "retmode": "xml"
        }, timeout=15)

        papers = []
        root = ET.fromstring(fetch_resp.content)

        for article in root.findall(".//PubmedArticle"):
            # Guard against both a missing element AND an element whose
            # .text is None (e.g. an empty <AbstractText></AbstractText> tag).
            # Indexing None (None[:500]) was the source of the
            # "'NoneType' object is not subscriptable" crash.
            title_elem = article.find(".//ArticleTitle")
            title = title_elem.text if (title_elem is not None and title_elem.text) else "N/A"

            year_elem = article.find(".//PubDate/Year")
            year = year_elem.text if (year_elem is not None and year_elem.text) else "N/A"

            abstract_elem = article.find(".//Abstract/AbstractText")
            abstract = abstract_elem.text if (abstract_elem is not None and abstract_elem.text) else ""

            papers.append({
                "title": title,
                "abstract": abstract[:500],
                "year": year,
                "source": "PubMed"
            })

        print(f"  PubMed: Found {len(papers)} papers")
        return papers
    except Exception as e:
        print(f"  PubMed error: {e}")
        return []


def search_semantic_scholar(keywords, max_results=5):
    """Search Semantic Scholar API.

    Uses an API key (x-api-key header) when SEMANTIC_SCHOLAR_API_KEY is set,
    which provides a higher rate limit. Falls back to an unauthenticated
    request when no key is present.
    """
    query = " ".join(keywords[:4])
    url = "https://api.semanticscholar.org/graph/v1/paper/search"

    headers = {}
    if SEMANTIC_SCHOLAR_API_KEY:
        headers["x-api-key"] = SEMANTIC_SCHOLAR_API_KEY

    try:
        resp = requests.get(url, params={
            "query": query, "limit": max_results, "fields": "title,abstract,year"
        }, headers=headers, timeout=10)

        if resp.status_code != 200:
            print(f"  Semantic Scholar: non-200 response (HTTP {resp.status_code}) — likely rate-limited")
            return []

        papers = []
        for paper in resp.json().get("data", []):
            papers.append({
                "title": paper.get("title", "N/A"),
                "abstract": (paper.get("abstract") or "")[:500],
                "year": str(paper.get("year", "N/A")),
                "source": "Semantic Scholar"
            })
        print(f"  Semantic Scholar: Found {len(papers)} papers")
        return papers
    except Exception as e:
        print(f"  Semantic Scholar error: {e}")
        return []


def search_scopus(keywords, max_results=10):
    """Search Scopus via Elsevier API"""
    if not ELSEVIER_API_KEY:
        print("  \u26a0\ufe0f Scopus: No API key found. Skipping.")
        return []

    query = " AND ".join(keywords[:5])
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
            return []

        papers = []
        entries = resp.json().get("search-results", {}).get("entry", [])

        for entry in entries[:max_results]:
            title = entry.get("dc:title", "N/A")
            abstract = (entry.get("dc:description") or "")[:500]
            year = entry.get("prism:coverDate", "")[:4]

            papers.append({
                "title": title,
                "abstract": abstract,
                "year": year if year else "N/A",
                "source": "Scopus"
            })

        print(f"  Scopus: Found {len(papers)} papers")
        return papers
    except Exception as e:
        print(f"  Scopus error: {e}")
        return []


def search_cochrane(keywords, max_results=10):
    """Search Cochrane Library via RSS feeds (no API key required)"""
    # Build query from keywords, then URL-encode so spaces and special
    # characters are safe to place inside the URL query string.
    query = " ".join(keywords[:3])
    encoded_query = quote_plus(query)

    # Cochrane RSS feed URL (free, no key)
    url = f"https://www.cochranelibrary.com/rss/cochrane-reviews.xml?searchTerm={encoded_query}"

    try:
        feed = feedparser.parse(url)
        papers = []

        for entry in feed.entries[:max_results]:
            # Extract year from published date
            year = entry.published[:4] if hasattr(entry, 'published') else "N/A"

            papers.append({
                "title": entry.title,
                "abstract": entry.summary[:500] if hasattr(entry, 'summary') else "",
                "year": year,
                "source": "Cochrane Library",
                "url": entry.link if hasattr(entry, 'link') else ""
            })

        print(f"  Cochrane: Found {len(papers)} papers")
        return papers
    except Exception as e:
        print(f"  Cochrane error: {e}")
        return []


def search_databases(keywords, selected_databases, max_results_per_db=10):
    """Search multiple databases and return combined results."""
    all_papers = []

    print(f"\n  Searching {len(selected_databases)} database(s): {', '.join(selected_databases)}")

    for db_id in selected_databases:
        if db_id == "pubmed":
            papers = search_pubmed(keywords, max_results_per_db)
            all_papers.extend(papers)
        elif db_id == "semantic_scholar":
            papers = search_semantic_scholar(keywords, max_results_per_db)
            all_papers.extend(papers)
        elif db_id == "scopus":
            papers = search_scopus(keywords, max_results_per_db)
            all_papers.extend(papers)
        elif db_id == "cochrane":
            papers = search_cochrane(keywords, max_results_per_db)
            all_papers.extend(papers)
        else:
            print(f"  \u26a0\ufe0f Unknown database: {db_id}")

    # Deduplicate by title
    seen = set()
    unique = []
    for p in all_papers:
        title = p.get("title", "").lower().strip()
        if title and title not in seen:
            seen.add(title)
            unique.append(p)

    return unique