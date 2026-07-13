import json
import re
import time
import requests
from typing import Dict, List
from llm_client import call_llm
from database_search import search_databases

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
    """Parses PubMed XML response to extract titles, abstracts, years."""
    papers = []

    titles    = re.findall(r'<ArticleTitle>(.*?)</ArticleTitle>', xml_text, re.DOTALL)
    abstracts = re.findall(r'<AbstractText.*?>(.*?)</AbstractText>',    xml_text, re.DOTALL)
    years     = re.findall(r'<PubDate>.*?<Year>(\d{4})</Year>.*?</PubDate>', xml_text, re.DOTALL)

    for i, title in enumerate(titles):
        papers.append({
            "title":    re.sub(r'<.*?>', '', title).strip(),
            "abstract": re.sub(r'<.*?>', '', abstracts[i]).strip() if i < len(abstracts) else "",
            "year":     years[i] if i < len(years) else "N/A",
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

    # Build paper summaries for Claude (truncated for token efficiency)
    paper_summaries = []
    for i, p in enumerate(papers[:8], 1):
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
            return result
        else:
            # No JSON found in the response — make this VISIBLE instead of silent
            print("  \u26a0\ufe0f  Innovation analysis: no JSON object found in LLM response.")
    except Exception as e:
        import traceback
        print(f"  \u26a0\ufe0f  Innovation analysis failed: {e}")
        traceback.print_exc()

    return {
        "innovation_score":  None,
        "existing_research": "Analysis failed.",
        "innovation_fields": [],
        "papers_found":      len(papers),
        "_raw_papers":       papers,
        "error":             "Claude analysis failed."
    }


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

    # Use selected databases if provided, otherwise default to PubMed + Semantic Scholar
    if selected_databases is None:
        selected_databases = ["pubmed", "semantic_scholar"]
        print("  No database selection provided. Using defaults: PubMed, Semantic Scholar")

    print(f"  Selected databases: {', '.join(selected_databases)}")

    # Search ALL selected databases using the unified function
    unique_papers, failed_databases = search_databases(keywords, selected_databases, max_results_per_db=10)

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

    # Analyse with Claude
    print("\n\U0001f50d Analysing innovation...")
    audit_result = analyse_innovation(summary, unique_papers)

    # Add databases searched to result
    audit_result["databases_searched"] = selected_databases
    audit_result["database_breakdown"] = sources
    audit_result["failed_databases"] = failed_databases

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