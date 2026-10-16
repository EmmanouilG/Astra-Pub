import json
import re
import time
import requests
from typing import Dict, List, Optional
from concurrent.futures import ThreadPoolExecutor
from llm_client import call_llm
from database_search import search_databases, dedupe_papers
from evidence_gatekeeper import classify_paper_relevance

# ============================================================
# ASTRA-PUB: INNOVATION AUDIT — Phase 2
# Takes keywords from dialogue.py and searches:
#   - PubMed (free API, no key needed)
#   - Semantic Scholar (free API, no key needed)
#   - Scopus (requires API key in .env)
# Returns:
#   - Innovation score (%)
#   - Existing research summary
#   - Fields where innovation is possible
# Zero hallucination: only real search results are used.
# ============================================================

PUBMED_SEARCH_URL  = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi"
PUBMED_FETCH_URL   = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi"
SEMANTIC_SEARCH_URL = "https://api.semanticscholar.org/graph/v1/paper/search"

# Maps a paper's display "source" label (set by database_search.py) back to
# the database id used in summary["suggested_databases"], so results can be
# checked against the dialogue LLM's domain-relevance judgement.
SOURCE_LABEL_TO_DB_ID = {
    "PubMed": "pubmed", "Semantic Scholar": "semantic_scholar", "Scopus": "scopus",
    "Cochrane Library": "cochrane", "OpenAlex": "openalex", "Europe PMC": "europe_pmc",
    "ERIC": "eric", "arXiv": "arxiv", "Crossref": "crossref",
    "Lens.org": "lens", "Web of Science": "web_of_science",
}


# ============================================================
# STEP 1: PUBMED SEARCH
# ============================================================

def search_pubmed(keywords: List[str], max_results: int = 10) -> List[Dict]:
    """
    Searches PubMed with smart fallback strategy:
    1. Try top 3 keywords with AND (precise)
    2. If no results -> try top 2 keywords with AND (broader)
    3. If no results -> try top keyword only (broadest)
    """
    strategies = [
        " AND ".join(keywords[:3]),
        " AND ".join(keywords[:2]),
        keywords[0] if keywords else ""
    ]

    ids = []

    for query in strategies:
        if not query:
            continue
        try:
            search_response = requests.get(
                PUBMED_SEARCH_URL,
                params={
                    "db":      "pubmed",
                    "term":    query,
                    "retmax":  max_results,
                    "retmode": "json",
                    "sort":    "relevance"
                },
                timeout=10
            )
            if search_response.status_code != 200:
                continue

            ids = search_response.json().get("esearchresult", {}).get("idlist", [])

            if ids:
                print(f"  \u2705 PubMed: Found {len(ids)} papers (query: '{query[:60]}')")
                break
            else:
                print(f"  \u26a0\ufe0f  PubMed: No results for '{query[:60]}' — trying broader...")

        except Exception as e:
            print(f"  \u26a0\ufe0f  PubMed error: {e}")
            continue

    if not ids:
        print("  \u26a0\ufe0f  PubMed: No results found with any query strategy.")
        return []

    try:
        # Fetch abstracts
        fetch_response = requests.get(
            PUBMED_FETCH_URL,
            params={
                "db":      "pubmed",
                "id":      ",".join(ids),
                "retmode": "xml",
                "rettype": "abstract"
            },
            timeout=15
        )

        papers = _parse_pubmed_xml(fetch_response.text)
        return papers

    except requests.Timeout:
        print("  \u26a0\ufe0f  PubMed timeout.")
        return []
    except Exception as e:
        print(f"  \u26a0\ufe0f  PubMed error: {e}")
        return []


def _parse_pubmed_xml(xml_text: str) -> List[Dict]:
    """
    Parses PubMed XML response to extract titles, abstracts, years.

    Extracts per-article, from within each <PubmedArticle> block, rather
    than taking three separate whole-document regex passes and zipping
    them by position — structured abstracts (multiple <AbstractText>
    segments per article, e.g. BACKGROUND/METHODS/RESULTS/CONCLUSIONS) or
    an article with no abstract at all would otherwise shift every
    subsequent article's abstract out of alignment.
    """
    papers = []

    articles = re.findall(r'<PubmedArticle>.*?</PubmedArticle>', xml_text, re.DOTALL)

    for article_xml in articles:
        title_match = re.search(r'<ArticleTitle>(.*?)</ArticleTitle>', article_xml, re.DOTALL)
        title = re.sub(r'<.*?>', '', title_match.group(1)).strip() if title_match else ""

        abstract_parts = re.findall(r'<AbstractText([^>]*)>(.*?)</AbstractText>', article_xml, re.DOTALL)
        pieces = []
        for attrs, text in abstract_parts:
            clean_text = re.sub(r'<.*?>', '', text).strip()
            if not clean_text:
                continue
            label_match = re.search(r'Label="([^"]*)"', attrs)
            pieces.append(f"{label_match.group(1)}: {clean_text}" if label_match else clean_text)
        abstract = " ".join(pieces)

        year_match = re.search(r'<PubDate>.*?<Year>(\d{4})</Year>', article_xml, re.DOTALL)
        year = year_match.group(1) if year_match else "N/A"

        if title:
            papers.append({
                "title":    title,
                "abstract": abstract,
                "year":     year,
                "source":   "PubMed"
            })

    return papers


# ============================================================
# STEP 2: SEMANTIC SCHOLAR SEARCH
# ============================================================

def search_semantic_scholar(keywords: List[str], max_results: int = 5) -> List[Dict]:
    """
    Searches Semantic Scholar for additional papers.
    Returns list of paper dicts.
    """
    query = " ".join(keywords[:4])

    try:
        response = requests.get(
            SEMANTIC_SEARCH_URL,
            params={
                "query":  query,
                "limit":  max_results,
                "fields": "title,abstract,year,citationCount"
            },
            headers={"User-Agent": "AstraPub/1.0"},
            timeout=10
        )

        if response.status_code != 200:
            print(f"  \u26a0\ufe0f  Semantic Scholar failed: HTTP {response.status_code}")
            return []

        data  = response.json().get("data", [])
        papers = []

        for p in data:
            papers.append({
                "title":    p.get("title", "N/A"),
                "abstract": p.get("abstract", ""),
                "year":     str(p.get("year", "N/A")),
                "citations": p.get("citationCount", 0),
                "source":   "Semantic Scholar"
            })

        print(f"  \u2705 Semantic Scholar: Found {len(papers)} papers")
        return papers

    except requests.Timeout:
        print("  \u26a0\ufe0f  Semantic Scholar timeout.")
        return []
    except Exception as e:
        print(f"  \u26a0\ufe0f  Semantic Scholar error: {e}")
        return []


# ============================================================
# STEP 3: INNOVATION ANALYSIS — Claude evaluates results
# ============================================================

def _rank_by_keyword_overlap(papers: List[Dict], summary: Dict) -> List[Dict]:
    """Cheap, deterministic pre-filter: score each paper by how many of the
    research's own title/keyword tokens appear in its title+abstract, so a
    truncated LLM sample favors likely near-duplicates over raw database
    order (which reflects nothing about relevance)."""
    terms = set()
    for kw in summary.get("keywords", []) or []:
        terms.update(kw.lower().split())
    terms.update((summary.get("title") or "").lower().split())
    terms = {t.strip(".,:;()") for t in terms if len(t.strip(".,:;()")) > 3}

    def score(p: Dict) -> int:
        text = f"{p.get('title', '')} {p.get('abstract', '')}".lower()
        return sum(1 for t in terms if t in text)

    return sorted(papers, key=score, reverse=True)


def _title_coverage(paper_title: str, research_tokens: set) -> float:
    """Fraction of the research title's significant words that appear in a
    paper's title -- a strong signal the paper is about the SAME topic."""
    tw = {w.strip(".,:;()-") for w in (paper_title or "").lower().split()
          if len(w.strip(".,:;()-")) > 3}
    return (len(research_tokens & tw) / len(research_tokens)) if research_tokens else 0.0


def _guarantee_topic_matches(sample: List[Dict], all_papers: List[Dict],
                             summary: Dict, cap: int) -> List[Dict]:
    """Guarantee the papers whose title closely matches the research title are
    in the scored sample. _rank_by_keyword_overlap scores by raw term COUNT in
    title+abstract, so an abstract-rich but tangential paper can outrank the
    exact-topic existing review (e.g. a bare-title Cochrane review) and drop it
    from the top-N sample -- which both inflates the innovation score (the
    scorer never sees the duplicate review) and leaves the review ungrounded.
    Forcing the close title matches -- existing reviews first -- fixes both
    (QA 2026-10-16)."""
    rt = {w.strip(".,:;()-") for w in (summary.get("title") or "").lower().split()
          if len(w.strip(".,:;()-")) > 3}
    if not rt:
        return sample

    def _key(p):
        d = str(p.get("doi") or "").replace("https://doi.org/", "").strip().lower()
        return d if d and d != "n/a" else (p.get("title") or "").lower().strip()

    have = {_key(p) for p in sample}
    seen_titles, forced = set(), []
    # Highest title-coverage first; existing reviews win ties over primaries.
    for p in sorted(all_papers,
                    key=lambda q: (_title_coverage(q.get("title", ""), rt), _looks_like_review(q)),
                    reverse=True):
        if _title_coverage(p.get("title", ""), rt) < 0.75:
            break
        t = (p.get("title") or "").lower().strip()
        if _key(p) in have or t in seen_titles:
            continue
        forced.append(p)
        have.add(_key(p))
        seen_titles.add(t)
        if len(forced) >= 6:
            break
    if not forced:
        return sample
    # Guaranteed topic matches first, then the ranked sample, trimmed to the cap.
    return forced + sample[:max(0, cap - len(forced))]


_PAPER_REF_PATTERNS = [
    re.compile(r"#\s*(\d{1,3})(?!\d)"),                 # "Paper #8", "#18, #32"
    re.compile(r"\bPapers?\s+(\d{1,3})(?!\d)", re.I),     # "Paper 11"
]


def _referenced_sample_numbers(texts: List[str], sample_size: int) -> List[int]:
    """Paper numbers (1-based, into the numbered sample the analysis prompt
    was given) that the analysis text refers to, e.g. "Paper #8" or
    "Papers #18, #32 and #38". Only numbers that exist in the sample are
    kept, so a reference can never resolve to a paper that wasn't shown."""
    found = set()
    for text in texts:
        for pattern in _PAPER_REF_PATTERNS:
            for m in pattern.finditer(text or ""):
                n = int(m.group(1))
                if 1 <= n <= sample_size:
                    found.add(n)
    return sorted(found)


def analyse_innovation(summary: Dict, papers: List[Dict]) -> Dict:
    """
    Uses Claude to analyse search results and calculate innovation score.
    Based ONLY on real search results — no hallucination.

    Args:
        summary : research summary from dialogue.py
        papers  : combined list of papers from selected databases

    Returns:
        Dict with innovation_score, existing_research, innovation_fields
    """
    if not papers:
        return {
            "innovation_score":   None,
            "existing_research":  "No papers found in databases. Unable to assess.",
            "innovation_fields":  [],
            "papers_found":       0,
            "error":              "No search results returned."
        }

    # Build paper summaries for Claude (truncated for token efficiency).
    # Previously this always took the first 8 papers in raw database-search
    # order, which silently produced a "highly novel" score whenever the
    # actual near-duplicate studies happened to land past position 8 in that
    # order — they're real papers, findable by the full-scan Evidence
    # Gatekeeper later, but the headline score never saw them, so the two
    # could flatly contradict each other on the same research. Now: papers
    # are ranked by keyword overlap with the research's own title/keywords
    # first, so duplicates (which by definition share the most vocabulary)
    # are what gets prioritised into the sample once there are more than
    # SAMPLE_SIZE papers to choose from.
    SAMPLE_SIZE = 40
    ranked = papers if len(papers) <= SAMPLE_SIZE else _rank_by_keyword_overlap(papers, summary)[:SAMPLE_SIZE]
    # Guarantee the exact-topic existing reviews are in the sample the scorer
    # sees (and that E1 can later ground), independent of term-count ranking.
    sample_papers = _guarantee_topic_matches(ranked, papers, summary, SAMPLE_SIZE)

    paper_summaries = []
    for i, p in enumerate(sample_papers, 1):
        abstract_preview = p.get("abstract", "")[:300]
        paper_summaries.append(
            f"{i}. [{p['source']}] {p['year']} — {p['title']}\n   {abstract_preview}"
        )

    papers_text = "\n\n".join(paper_summaries)

    prompt = f"""
You are Astra-Pub Innovation Auditor. Your job is to evaluate how innovative a research idea is.

RESEARCHER'S IDEA:
Title      : {summary.get('title')}
Description: {summary.get('description')}
Goal       : {summary.get('goal')}
Keywords   : {', '.join(summary.get('keywords', []))}

PAPERS FOUND IN SCIENTIFIC DATABASES:
{papers_text}

YOUR TASK:
1. Based ONLY on the papers above, assess how much of this research already exists.
2. Calculate an innovation score from 0-100%.
   - 0%  = identical research already exists with published results
   - 50% = partial overlap, some new elements
   - 100% = completely new, nothing found
3. Summarise what already exists (based on papers above only).
4. Suggest 2-4 specific fields/angles where the researcher could innovate.

RULES:
- Base EVERYTHING on the papers provided. Do not use prior knowledge.
- Be honest. If the topic is well-studied, say so clearly.
- Innovation fields must be specific and actionable, not vague.
- When you mention any specific paper listed above, cite it inline by its number as "#N" so every existing-work claim is traceable to a source paper.

Return ONLY valid JSON:
{{
  "innovation_score": 35,
  "existing_research": "Summary of what already exists based on the papers found...",
  "innovation_fields": [
    "Specific field or angle 1 that could be innovative",
    "Specific field or angle 2 that could be innovative",
    "Specific field or angle 3 that could be innovative"
  ],
  "assessment": "One paragraph honest assessment of the idea's novelty"
}}
"""

    failure_reason = "the AI analysis step did not return a usable result"
    try:
        # max_tokens raised from 800 -> 2000: the previous limit truncated the
        # JSON response mid-string, so no closing brace was ever returned and
        # parsing silently failed. 2000 gives comfortable headroom.
        raw = call_llm(prompt, max_tokens=2000)

        # Strip markdown code fences (```json ... ```) if present, so the
        # JSON parser sees clean content regardless of how the model wrapped it.
        cleaned = raw.strip()
        if cleaned.startswith("```"):
            cleaned = re.sub(r'^```[a-zA-Z]*\n?', '', cleaned)
            cleaned = re.sub(r'\n?```$', '', cleaned.strip())

        json_match = re.search(r'\{.*\}', cleaned, re.DOTALL)
        if json_match:
            result = json.loads(json_match.group())
            result["papers_found"]  = len(papers)
            result["_raw_papers"]   = papers  # kept for Evidence Gatekeeper

            # QA fix (G1, 2026-10-15): keep the exact numbered sample the
            # analysis saw, so "Paper #N" in its text is traceable, and so
            # the Evidence Gatekeeper can check grounding against the SAME
            # papers (it previously checked the first 10 of a differently
            # ordered list, which made every suggestion look ungrounded).
            scored_sample = [
                {
                    "n":       i,
                    "title":   p.get("title", "N/A"),
                    "year":    p.get("year", "N/A"),
                    "source":  p.get("source", "N/A"),
                    "doi":     p.get("doi", "N/A"),
                    "authors": p.get("authors", "N/A"),
                    # Carry the relevance verdict through so downstream grounding
                    # (fetch_existing_review_records) can exclude off-topic same-
                    # drug reviews instead of scanning this rebuilt dict blind.
                    "domain_relevant": p.get("domain_relevant"),
                    # Same 300-char snippet the analysis prompt showed (see
                    # abstract_preview above), so the Gatekeeper judges each
                    # claim with the same information the analysis had (G1d).
                    "abstract_preview": (p.get("abstract") or "")[:300],
                }
                for i, p in enumerate(sample_papers, 1)
            ]
            result["_scored_sample"] = scored_sample
            ref_texts = [result.get("existing_research", ""), result.get("assessment", "")]
            ref_texts += [f for f in result.get("innovation_fields", []) if isinstance(f, str)]
            ref_numbers = _referenced_sample_numbers(ref_texts, len(scored_sample))
            result["referenced_papers"] = [scored_sample[n - 1] for n in ref_numbers]
            return result
        else:
            # No JSON found in the response — make this VISIBLE instead of silent
            print("  \u26a0\ufe0f  Innovation analysis: no JSON object found in LLM response.")
    except Exception as e:
        import traceback
        print(f"  \u26a0\ufe0f  Innovation analysis failed: {e}")
        traceback.print_exc()
        # Surface a short, actionable reason to the UI instead of a generic
        # "Claude analysis failed." A billing/rate-limit/auth error is NOT a
        # keyword problem, and the frontend uses this to say so (QA, 2026-10-16).
        _m = str(e).lower()
        if "credit balance is too low" in _m or "plans & billing" in _m:
            failure_reason = "the AI service (Anthropic API) is out of credits - add credits under Plans & Billing, then retry"
        elif "429" in _m or ("rate" in _m and "limit" in _m):
            failure_reason = "the AI service is rate-limiting requests - wait a moment and retry"
        elif "authentication" in _m or "401" in _m or "invalid x-api-key" in _m:
            failure_reason = "the AI service rejected the API key - check its configuration"
        else:
            _short = str(e).split("request_id")[0].strip().rstrip("-").strip()
            failure_reason = (_short[:200] + "...") if len(_short) > 200 else _short

    return {
        "innovation_score":  None,
        "existing_research": "Analysis failed.",
        "innovation_fields": [],
        "papers_found":      len(papers),
        "_raw_papers":       papers,
        "error":             "Claude analysis failed.",
        "error_detail":      failure_reason,
    }


def _expand_search_angles(summary: Dict, max_angles: int = 4) -> List[List[str]]:
    """Uses Claude to generate several distinct keyword-phrase angles for
    the same research topic — different terminology, synonyms, and framings
    a real paper on this topic might use — so the search isn't limited to
    one fixed phrasing of the keywords the dialogue step extracted. The
    original keywords are always included as the first angle; on any
    failure, they're the only angle returned, so search still works exactly
    as before this existed.
    """
    keywords = summary.get("keywords", []) or []
    angles = [keywords] if keywords else []

    prompt = f"""You are helping search academic databases as thoroughly as possible for an existing research idea.

RESEARCH IDEA:
Title      : {summary.get('title')}
Description: {summary.get('description')}
Goal       : {summary.get('goal')}
Keywords   : {', '.join(keywords)}

Generate up to {max_angles - 1} ADDITIONAL distinct search-keyword angles for this exact same research idea — different terminology, synonyms, abbreviations, or framings that a real paper on this topic might use in its own title/abstract. Do NOT invent a different topic; every angle must still be searching for the SAME idea above.

Return ONLY valid JSON, a list of lists of short keyword phrases:
[["phrase one", "phrase two"], ["alternate phrase", "another phrase"]]
"""

    try:
        raw = call_llm(prompt, max_tokens=500)
        cleaned = raw.strip()
        if cleaned.startswith("```"):
            cleaned = re.sub(r'^```[a-zA-Z]*\n?', '', cleaned)
            cleaned = re.sub(r'\n?```$', '', cleaned.strip())
        match = re.search(r'\[.*\]', cleaned, re.DOTALL)
        if match:
            extra_angles = json.loads(match.group())
            for angle in extra_angles:
                if isinstance(angle, list) and angle:
                    angles.append([str(k) for k in angle])
    except Exception as e:
        print(f"  ⚠️  Search-angle expansion failed, using original keywords only: {e}")

    return angles[:max_angles] if angles else [keywords]


def _classify_and_annotate(papers: List[Dict], summary: Dict) -> None:
    """Runs the Gatekeeper's own per-paper relevance/stance classifier over
    `papers` and annotates each dict in place with domain_relevant/stance/
    relevance_reason — computed once here, at search time, so the Databases
    tab already shows matched-vs-less-relevant results instead of raw
    unranked ones. The later Evidence Gatekeeper run reuses these fields
    rather than reclassifying from scratch (see run_evidence_gatekeeper),
    so this is the ONE place classification happens, not a duplicate pass.
    Chunked + parallel, same pattern as run_evidence_gatekeeper.
    """
    if not papers:
        return
    CHUNK_SIZE = 40
    chunks = [papers[i:i + CHUNK_SIZE] for i in range(0, len(papers), CHUNK_SIZE)]
    # 4 -> 6 concurrent Claude calls. Measured in QA (2026-10-15): this step
    # was 127.8 s of a 163.3 s audit (895 papers, 23 calls, 4 at a time),
    # pushing the run close to the /audit/run limit. 6 is well inside
    # Anthropic's published Sonnet 4.x limits even at the lowest tier
    # (1,000 RPM / 400k OTPM). Not 8: evidence_gatekeeper.py records that 8
    # concurrent classification calls crashed the smaller production
    # container on Railway ("upstream error") while working locally, so 6 is
    # a deliberate compromise between speed and that memory ceiling. This
    # step does not feed the innovation score (analyse_innovation never
    # reads domain_relevant), so speed here cannot change the score; on a
    # rate-limit the SDK retries, and a chunk that still fails falls back to
    # "Classification failed" (unknown).
    with ThreadPoolExecutor(max_workers=6) as pool:
        chunk_results = list(pool.map(lambda c: classify_paper_relevance(c, summary), chunks))
    relevance = [r for chunk in chunk_results for r in chunk]
    for p, r in zip(papers, relevance):
        p["domain_relevant"]  = r["relevant"]
        p["stance"]           = r["stance"]
        p["relevance_reason"] = r["reason"]


# ============================================================
# QA fix (E1, 2026-10-15): VERIFIED EXISTING-REVIEW RECORDS
# Downstream steps (PICO value statement, peer review) used to state facts
# about existing reviews -- e.g. "searched up to 2021" -- from the model's
# memory. Here, every paper the audit actually referenced is looked up by
# DOI in Europe PMC; if its published record says it is a systematic
# review / meta-analysis / review, its Objectives, Search methods and
# Selection criteria are stored VERBATIM from the published abstract, so
# later prompts can only state these facts from the source record.
# ============================================================
EUROPE_PMC_SEARCH_URL = "https://www.ebi.ac.uk/europepmc/webservices/rest/search"
_REVIEW_PUB_TYPES = {"systematic review", "meta-analysis", "review"}
# E1b (2026-10-16): probe this many DOIs at Europe PMC (ordered so model-cited
# papers and review-looking titles come first), and keep up to this many
# verified review records. Scanning the whole analysed sample -- not only the
# "#N"-cited papers -- is what guarantees the exact-topic existing review gets
# grounded even when the model named it without a "#N" tag.
_REVIEW_SCAN_BUDGET = 20
_MAX_REVIEW_RECORDS = 10
_ABSTRACT_FALLBACK_CHARS = 3000


def _clean_html(text: str) -> str:
    text = re.sub(r"<[^>]+>", " ", text or "")
    return re.sub(r"\s+", " ", text).strip()


def _split_abstract_sections(abstract_html: str) -> Dict[str, str]:
    """Splits a structured abstract on its <h4>Heading</h4> markers into
    {"heading lower-case": "verbatim text"}. Empty dict if unstructured."""
    parts = re.split(r"<h4>(.*?)</h4>", abstract_html or "", flags=re.I | re.S)
    sections = {}
    # parts = [before, heading1, text1, heading2, text2, ...]
    for i in range(1, len(parts) - 1, 2):
        heading = _clean_html(parts[i]).lower()
        if heading:
            sections[heading] = _clean_html(parts[i + 1])
    return sections


def _abstract_with_inline_headings(abstract_html: str) -> str:
    """Abstract as plain text with any <h4>Heading</h4> kept inline as
    "Heading: ...", cut at a word boundary to _ABSTRACT_FALLBACK_CHARS."""
    text = re.sub(r"<h4>(.*?)</h4>",
                  lambda m: " " + _clean_html(m.group(1)).rstrip(":") + ": ",
                  abstract_html or "", flags=re.I | re.S)
    text = _clean_html(text)
    if len(text) > _ABSTRACT_FALLBACK_CHARS:
        text = text[:_ABSTRACT_FALLBACK_CHARS].rsplit(" ", 1)[0] + " ..."
    return text


def _fetch_europe_pmc_record(doi: str) -> Dict:
    """One Europe PMC core record by exact DOI, or {} if not found/failed."""
    try:
        r = requests.get(
            EUROPE_PMC_SEARCH_URL,
            params={"query": f"DOI:{doi}", "resultType": "core", "format": "json", "pageSize": 1},
            timeout=10,
        )
        if r.status_code != 200:
            print(f"     ⚠️  Europe PMC HTTP {r.status_code} for DOI {doi}")
            return {}
        results = r.json().get("resultList", {}).get("result", [])
        if not results:
            return {}
        rec = results[0]
        # Only accept an exact DOI match -- never a near match.
        if (rec.get("doi") or "").strip().lower() != doi.strip().lower():
            return {}
        return rec
    except Exception as e:
        print(f"     ⚠️  Europe PMC lookup failed for DOI {doi}: {e}")
        return {}


def _looks_like_review(p: Dict) -> bool:
    """Cheap pre-filter so the Europe PMC lookup budget is spent on the papers
    most likely to be existing reviews first. The authoritative check is still
    the record's own pub-types; this only orders the candidates."""
    t = (p.get("title") or "").lower()
    s = (p.get("source") or "").lower()
    return ("cochrane" in s or "cochrane" in t or "review" in t
            or "meta-analys" in t or "umbrella" in t)


def fetch_existing_review_records(referenced_papers: List[Dict],
                                  sample_papers: Optional[List[Dict]] = None) -> List[Dict]:
    """Fetch verified Europe PMC records for the existing REVIEWS the audit
    looked at, so downstream steps state existing-review facts ONLY from a
    source record (zero-hallucination, Objective 2).

    QA fix (E1b, 2026-10-16): previously this grounded ONLY papers the model
    tagged with a "#N" citation (referenced_papers). A highly relevant existing
    review the model named WITHOUT a "#N" -- e.g. the exact-topic Cochrane
    review -- was never grounded, though it sat in the analysed sample. Now we
    also scan the whole relevance-ranked sample, review-looking titles first, so
    the key existing reviews are always grounded. Never raises."""
    # Ordered, DOI-deduped candidate pool: model-cited papers first (most
    # salient), then the rest of the relevance-ranked sample.
    seen, pool = set(), []
    for p in list(referenced_papers or []) + list(sample_papers or []):
        # Only ground reviews the relevance step judged ON-TOPIC. Selecting by
        # publication type alone let a same-drug review for a DIFFERENT
        # indication slip in (e.g. "melatonin for IBS / epilepsy / anxiety" in a
        # "melatonin for jet lag" audit) and be stored as an "existing review",
        # polluting the draft/review grounding. The classifier already marks
        # these domain_relevant=False — respect that (keep relevant and the
        # not-yet-classified; drop only the explicit off-topic ones).
        if p.get("domain_relevant") is False:
            continue
        doi = str(p.get("doi") or "").replace("https://doi.org/", "").strip().lower()
        if not doi or doi == "n/a" or doi in seen:
            continue
        seen.add(doi)
        pool.append(p)
    # Review-looking titles first (stable sort preserves cited-first, then
    # most-relevant order within each group), then cap the probe budget.
    pool.sort(key=lambda p: not _looks_like_review(p))
    candidates = pool[:_REVIEW_SCAN_BUDGET]

    reviews = []
    for p in candidates:
        if len(reviews) >= _MAX_REVIEW_RECORDS:
            break
        doi = str(p["doi"]).replace("https://doi.org/", "").strip()
        rec = _fetch_europe_pmc_record(doi)
        if not rec:
            continue
        pub_types = [t for t in rec.get("pubTypeList", {}).get("pubType", []) if isinstance(t, str)]
        if not any(t.lower() in _REVIEW_PUB_TYPES for t in pub_types):
            continue
        sections = _split_abstract_sections(rec.get("abstractText", ""))
        entry = {
            "n":          p.get("n"),
            "title":      _clean_html(rec.get("title", "")),
            "authors":    rec.get("authorString", ""),
            "year":       rec.get("pubYear", ""),
            "journal":    rec.get("journalInfo", {}).get("journal", {}).get("title", ""),
            "doi":        rec.get("doi", doi),
            "pmid":       rec.get("pmid", ""),
            "pub_types":  pub_types,
            "source":     "Europe PMC record (" + EUROPE_PMC_SEARCH_URL + ")",
        }
        if sections.get("search methods"):
            # Cochrane-style structured abstract: keep the three sections
            # that describe the review's scope and search, verbatim.
            entry["objectives"]         = sections.get("objectives", "")
            entry["search_methods"]     = sections.get("search methods", "")
            entry["selection_criteria"] = sections.get("selection criteria", "")
        else:
            # E1b: any other format (other heading names, or no headings):
            # keep the abstract itself, headings inline, so nothing is lost
            # whatever the journal calls its sections.
            entry["abstract"] = _abstract_with_inline_headings(rec.get("abstractText", ""))
        reviews.append(entry)
    return reviews


# ============================================================
# MAIN FUNCTION — Full Innovation Audit
# ============================================================

def run_innovation_audit(summary: Dict, selected_databases: List[str] = None) -> Dict:
    """
    Main function — runs the full innovation audit.

    Args:
        summary: research summary dict from dialogue.py
        selected_databases: list of database IDs to search (e.g., ['pubmed', 'semantic_scholar', 'scopus'])

    Returns:
        Full audit result dict
    """
    print(f"\n{'='*60}")
    print(f"ASTRA-PUB: INNOVATION AUDIT — Phase 2")
    print(f"{'='*60}")
    print(f"  Searching for: {summary.get('title', 'N/A')}")
    print(f"  Keywords: {', '.join(summary.get('keywords', []))}")
    print(f"{'='*60}\n")

    keywords = summary.get("keywords", [])

    # Stage timings (logging only — no behaviour change). Printed at the end
    # so the slowest stage of a run can be identified from the backend log.
    _t_start = time.perf_counter()
    _timings = {}

    # Use selected databases if provided, otherwise default to PubMed + Semantic Scholar
    if selected_databases is None:
        selected_databases = ["pubmed", "semantic_scholar"]
        print("  No database selection provided. Using defaults: PubMed, Semantic Scholar")

    print(f"  Selected databases: {', '.join(selected_databases)}")

    # Search with several distinct keyword-phrase angles for the same idea
    # (not just the one fixed phrasing from Dialogue), so results aren't
    # limited to whichever exact words the researcher happened to type.
    # Every angle is searched across every selected database, in full — no
    # early cutoff — then merged and deduplicated together.
    _t = time.perf_counter()
    angles = _expand_search_angles(summary)
    _timings["Search-angle expansion (Claude)"] = time.perf_counter() - _t
    print(f"  Search angles: {len(angles)} (expanded from keywords via Claude)")

    # Angles run concurrently, not one-at-a-time -- each angle already loops
    # every selected database serially inside search_databases(), so 4
    # angles x several databases run sequentially could approach the
    # request timeout on a broad database selection (confirmed live: 5
    # databases took 93s of a 120s budget with angles run serially). Angles
    # are fully independent (each just returns its own list), so this is
    # safe to parallelize the same way CrossRef verification and Gatekeeper
    # classification already are elsewhere in this codebase.
    valid_angles = [a for a in angles if a]
    all_papers = []
    failed_candidates = set()
    succeeded_dbs = set()
    _t = time.perf_counter()
    with ThreadPoolExecutor(max_workers=4) as pool:
        angle_results = list(pool.map(
            lambda kw: search_databases(kw, selected_databases, max_results_per_db=100),
            valid_angles
        ))
    for angle_papers, angle_failed in angle_results:
        all_papers.extend(angle_papers)
        failed_candidates.update(angle_failed)
        for p in angle_papers:
            db_id = SOURCE_LABEL_TO_DB_ID.get(p.get("source"))
            if db_id:
                succeeded_dbs.add(db_id)
    # A database only counts as failed if EVERY angle's attempt against it
    # failed -- with several angles now searched, one angle transiently
    # failing while others succeed is not the same as the database being
    # genuinely unreachable. Reporting it as failed when it actually
    # contributed papers would make the UI's "score doesn't include
    # whatever this might have found" banner actively wrong (confirmed
    # live: pubmed flagged failed while showing 185 contributed papers).
    failed_databases = sorted(failed_candidates - succeeded_dbs)

    unique_papers = dedupe_papers(all_papers)
    _timings["Database search + dedupe"] = time.perf_counter() - _t

    # Print breakdown by source
    print(f"\n\U0001f4ca Total unique papers found: {len(unique_papers)}")
    sources = {}
    for p in unique_papers:
        src = p.get("source", "Unknown")
        sources[src] = sources.get(src, 0) + 1
    for src, count in sources.items():
        print(f"     - {src}: {count}")
    if failed_databases:
        print(f"  ⚠️  Failed (not just empty — the request itself failed): {', '.join(failed_databases)}")

    # Classify every paper's own topical relevance/stance now, at search
    # time, so results are already ranked (matched vs. less-relevant) by
    # the time they reach the Databases tab — not raw and unranked. The
    # later Evidence Gatekeeper run reuses these fields instead of
    # reclassifying (see run_evidence_gatekeeper), so this is the one place
    # this classification happens, not a duplicate LLM pass.
    print(f"\n\U0001f3af Classifying topical relevance of {len(unique_papers)} paper(s)...")
    _t = time.perf_counter()
    _classify_and_annotate(unique_papers, summary)
    _n_chunks = (len(unique_papers) + 39) // 40
    _timings[f"Relevance check ({len(unique_papers)} papers, {_n_chunks} Claude calls)"] = time.perf_counter() - _t

    # Score using only papers from databases the dialogue LLM judged relevant
    # to this research's domain (summary["suggested_databases"]) — e.g. for a
    # medical topic, arXiv/ERIC results are cross-disciplinary noise that
    # would otherwise dilute the innovation score with off-topic papers.
    # Nothing is discarded: off-domain papers are kept in the result under
    # "other_domain_papers" for full visibility, just excluded from scoring.
    # Score on papers the per-paper relevance classifier judged ON-TOPIC, not by
    # source database. Now that the audit searches EVERY accessible database
    # (Crossref, OpenAlex, Web of Science, …), a database-level scope would
    # either drop on-topic papers from the new sources or readmit off-topic
    # cross-disciplinary noise (e.g. arXiv/ERIC for a medical query). The
    # classifier already settles topicality per paper — use that. None (not yet
    # classified) is kept rather than risk discarding a real paper.
    relevant_papers = [p for p in unique_papers if p.get("domain_relevant") is not False]
    other_papers    = [p for p in unique_papers if p.get("domain_relevant") is False]

    # Analyse with Claude — score, "what already exists", and innovation
    # fields are all reasoned from relevant-domain papers only.
    print("\n\U0001f50d Analysing innovation...")
    _t = time.perf_counter()
    audit_result = analyse_innovation(summary, relevant_papers or unique_papers)
    _timings["Score analysis (Claude)"] = time.perf_counter() - _t

    # E1: verified published records for existing reviews the analysis cited.
    _t = time.perf_counter()
    audit_result["existing_reviews"] = fetch_existing_review_records(
        audit_result.get("referenced_papers", []),
        audit_result.get("_scored_sample", []))
    _timings[f"Existing-review records (Europe PMC, {len(audit_result['existing_reviews'])} found)"] = time.perf_counter() - _t
    for _rv in audit_result["existing_reviews"]:
        print(f"  📗 Verified review record: {_rv['title'][:80]} ({_rv['year']}, DOI {_rv['doi']})")

    # _raw_papers feeds the Database Selector, Evidence Gatekeeper, and
    # Excel/RIS exports downstream — restore the FULL set (relevant + other)
    # there so off-domain papers stay fully visible and exportable; only the
    # score/narrative above is scoped to relevant-domain papers.
    audit_result["_raw_papers"] = unique_papers

    # Add databases searched to result
    audit_result["databases_searched"] = selected_databases
    audit_result["database_breakdown"] = sources
    audit_result["failed_databases"] = failed_databases
    audit_result["other_domain_papers"] = other_papers

    # Print results
    print(f"\n{'='*60}")
    print(f"INNOVATION AUDIT RESULTS")
    print(f"{'='*60}")
    print(f"  Innovation Score : {audit_result.get('innovation_score')}%")
    print(f"  Papers Found     : {audit_result.get('papers_found')}")
    print(f"  Databases        : {', '.join(selected_databases)}")
    print(f"\n  Existing Research:")
    print(f"  {audit_result.get('existing_research', 'N/A')[:200]}...")
    print(f"\n  Innovation Fields:")
    for field in audit_result.get("innovation_fields", []):
        print(f"    \u2192 {field}")
    print(f"{'='*60}\n")

    _timings["TOTAL"] = time.perf_counter() - _t_start
    print("\u23f1  AUDIT TIMINGS")
    for _label, _secs in _timings.items():
        print(f"     - {_label}: {_secs:.1f}s")
    print()

    return audit_result


# ============================================================
# STANDALONE TEST
# ============================================================

if __name__ == "__main__":
    # Test with remote work example
    test_summary = {
        "title": "The Impact of Remote Work on Employee Mental Health and Productivity: A Systematic Review",
        "description": "A systematic review investigating remote work on employee mental health and productivity.",
        "keywords": ["remote work", "mental health", "productivity", "burnout", "work-life balance"],
        "goal": "To determine whether remote work affects mental health and productivity.",
        "value": "Evidence for organizational policy recommendations.",
        "framework": "Publication"
    }

    # Test with all three databases
    result = run_innovation_audit(test_summary, selected_databases=["pubmed", "semantic_scholar", "scopus"])
    print(json.dumps(result, indent=2, ensure_ascii=False))