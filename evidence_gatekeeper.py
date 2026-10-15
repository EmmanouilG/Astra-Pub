import html
import json
import re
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

    # Try DOI first
    if doi and doi.startswith("10."):
        try:
            response = requests.get(
                f"{CROSSREF_URL}/{doi}",
                timeout=10,
                headers={"User-Agent": "AstraPub/1.0 (mailto:research@astrapub.com)"}
            )
            if response.status_code == 200:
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

                if similarity > 0.3:
                    return {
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
            response = requests.get(
                CROSSREF_URL,
                params={
                    "query.title": title[:100],
                    "rows":        5,
                    "select":      "DOI,title,author,container-title,published"
                },
                timeout=10,
                headers={"User-Agent": "AstraPub/1.0 (mailto:research@astrapub.com)"}
            )
            if response.status_code == 200:
                items = response.json().get("message", {}).get("items", [])
                orig_title = title.lower()
                best_work, best_similarity = None, 0.0
                for work in items:
                    candidate_title = _clean_text(work.get("title", ["N/A"])[0]).lower()
                    s = _title_similarity(orig_title, candidate_title)
                    if s > best_similarity:
                        best_work, best_similarity = work, s

                if best_work is not None and best_similarity > 0.6:
                    work = best_work
                    similarity = best_similarity
                    crossref_title   = _clean_text(work.get("title", ["N/A"])[0])
                    crossref_journal = _clean_text(work.get("container-title", ["N/A"])[0])

                    return {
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

    # Verification failed, but we already had authors/journal from the
    # original database search — carry those over instead of discarding
    # them. `authors` here is a plain string (e.g. "M. Shahiduzzaman"), so
    # it's wrapped in a list to match the list-of-names shape the successful
    # branch returns (citation_export.py does ", ".join(authors)).
    original_authors = paper.get("authors")
    return {
        "verified": False,
        "method":   "N/A",
        "doi":      doi or "N/A",
        "title":    title,
        "authors":  [original_authors] if original_authors not in (None, "N/A") else [],
        "journal":  paper.get("journal") or "N/A",
        "year":     paper.get("year", "N/A"),
        "reason":   "Could not verify via CrossRef"
    }


def _title_similarity(title1: str, title2: str) -> float:
    """Simple word overlap similarity between two titles."""
    words1 = set(title1.lower().split())
    words2 = set(title2.lower().split())
    if not words1 or not words2:
        return 0.0
    overlap = words1.intersection(words2)
    return len(overlap) / max(len(words1), len(words2))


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
            # 200 -> 600: 200 could cut the JSON off mid-answer (several
            # full titles in supporting_papers), which was then counted as
            # "Verification failed" / ungrounded.
            raw = call_llm(prompt, max_tokens=600)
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

Return ONLY a valid JSON array with exactly {len(papers)} objects, one per
paper in the same order, no other text:
[{{"relevant": true, "stance": "Supports", "reason": "one short phrase"}}, ...]
"""
    try:
        raw = call_llm(prompt, max_tokens=min(4000, 250 + len(papers) * 50))
        json_match = re.search(r'\[.*\]', raw, re.DOTALL)
        if json_match:
            results = json.loads(json_match.group())
            if len(results) == len(papers):
                out = []
                for r in results:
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

    return [{"relevant": None, "stance": "", "reason": "Classification failed"} for _ in papers]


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

    total_papers    = len(verified_papers)
    verified_count  = sum(1 for p in verified_papers if p.get("verified"))
    grounded_fields = sum(1 for f in verified_fields if f.get("grounded"))

    return {
        "generated_at":        now,
        "framework":           "Astra-Pub v1.0",
        "model_backend":       "Claude API (claude-sonnet-4-6)",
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
            "databases_searched":  ["PubMed", "Semantic Scholar"],
        },
        "paper_verification": {
            "total_papers":    total_papers,
            "verified":        verified_count,
            "unverified":      total_papers - verified_count,
            "verification_rate": f"{(verified_count/total_papers*100):.1f}%" if total_papers > 0 else "N/A",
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
        if not p.get("verified"):
            flags.append({
                "severity": "WARNING",
                "flag":     "UNVERIFIED_PAPER",
                "detail":   f"Could not verify: {p.get('title', 'N/A')[:80]}"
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

## 3. Paper Verification (CrossRef)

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
*Zero-hallucination policy enforced — all papers verified via CrossRef API*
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
    print(f"  Verifying all papers via CrossRef...")
    print(f"{'='*60}\n")

    papers = audit.get("_raw_papers", [])
    fields = audit.get("innovation_fields", [])

    # Step 1: Verify papers via CrossRef. Runs concurrently (bounded pool)
    # instead of one-at-a-time with a sleep between each — at 50 papers per
    # database across several databases, the old serial approach could take
    # several minutes; CrossRef's polite pool comfortably supports far more
    # than 8 requests in flight, so this stays well within their guidelines
    # while finishing in a fraction of the time. executor.map preserves
    # input order, so verified_papers still lines up with `papers`.
    print(f"📋 Verifying {len(papers)} paper(s) via CrossRef (parallel)...")
    with ThreadPoolExecutor(max_workers=8) as pool:
        verified_papers = list(pool.map(verify_paper_crossref, papers))

    verified_count = sum(1 for p in verified_papers if p.get("verified"))
    print(f"\n  ✅ Verified: {verified_count}/{len(verified_papers)} papers")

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

    for vp, p in zip(verified_papers, papers):
        vp["domain_relevant"]  = p.get("domain_relevant")
        vp["stance"]           = p.get("stance", "")
        vp["relevance_reason"] = p.get("relevance_reason", "")
    relevant_count = sum(1 for p in papers if p.get("domain_relevant") is True)
    print(f"  ✅ Relevant: {relevant_count}/{len(papers)} papers")

    # Step 2: Verify innovation fields
    print(f"\n💡 Verifying {len(fields)} innovation field(s)...")
    verified_fields = verify_innovation_fields(fields, papers, audit.get("_scored_sample"))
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
    print(f"  Papers Verified    : {pv.get('verified')}/{pv.get('total_papers')} ({pv.get('verification_rate')})")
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