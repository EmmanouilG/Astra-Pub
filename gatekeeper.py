import anthropic
import requests
import json
import re
import os
import time
from typing import Dict, List

# ============================================================
# ASTRA-PUB: EVIDENCE GATEKEEPER — Objective 2
# Zero-hallucination policy:
#   Step 1 — DOI extraction & CrossRef verification
#   Step 2 — Title-claim alignment check (mismatch detection)
#   Step 3 — Citation stance detection (support/contradict/mention)
#   Step 4 — Confidence aggregation
# Model backend: Claude API (claude-sonnet-4-20250514)
# ============================================================


# ============================================================
# CLAUDE API CALL
# ============================================================

def call_llm(prompt: str, max_tokens: int = 300) -> str:
    """
    Calls Claude API. Uses ANTHROPIC_API_KEY from environment.
    """
    client = anthropic.Anthropic(api_key=os.environ.get("ANTHROPIC_API_KEY"))
    response = client.messages.create(
        model="claude-sonnet-4-5",
        max_tokens=max_tokens,
        messages=[{"role": "user", "content": prompt}]
    )
    return response.content[0].text.strip()


# ============================================================
# STEP 1: DOI EXTRACTION & CROSSREF VERIFICATION
# ============================================================

def extract_doi(citation: str) -> str:
    """
    Extracts DOI from a citation string using a robust regex.
    Returns clean DOI or empty string if not found.
    """
    doi_pattern = r'\b10\.\d{4,9}/\S+'
    match = re.search(doi_pattern, citation, re.IGNORECASE)
    if match:
        doi = match.group().strip().rstrip('.,')
        return doi
    return ""


def verify_doi(doi: str) -> Dict:
    """
    Verifies a DOI against the CrossRef API (free, no key needed).
    Returns verification result with real metadata.
    """
    if not doi or not doi.startswith("10."):
        return {
            "verified": False,
            "reason": "No valid DOI found",
            "title": "N/A",
            "authors": [],
            "journal": "N/A",
            "year": "N/A"
        }

    try:
        url = f"https://api.crossref.org/works/{doi}"
        response = requests.get(
            url,
            timeout=10,
            headers={"User-Agent": "AstraPub/1.0 (mailto:research@astrapub.com)"}
        )

        if response.status_code == 200:
            work = response.json().get("message", {})

            authors = [
                a.get("family", "Unknown")
                for a in work.get("author", [])
            ]

            date_parts = work.get("published", {}).get("date-parts", [[None]])
            year = date_parts[0][0] if date_parts and date_parts[0] else "N/A"

            journal = work.get("container-title", ["N/A"])
            journal = journal[0] if journal else "N/A"

            title = work.get("title", ["N/A"])
            title = title[0] if title else "N/A"

            return {
                "verified": True,
                "reason": "Verified via CrossRef",
                "title": title,
                "authors": authors if authors else [],
                "journal": journal,
                "year": str(year)
            }

        elif response.status_code == 404:
            return {
                "verified": False,
                "reason": "DOI not found in CrossRef",
                "title": "N/A",
                "authors": [],
                "journal": "N/A",
                "year": "N/A"
            }
        else:
            return {
                "verified": False,
                "reason": f"CrossRef returned HTTP {response.status_code}",
                "title": "N/A",
                "authors": [],
                "journal": "N/A",
                "year": "N/A"
            }

    except requests.Timeout:
        return {
            "verified": False,
            "reason": "CrossRef timeout",
            "title": "N/A",
            "authors": [],
            "journal": "N/A",
            "year": "N/A"
        }
    except Exception as e:
        return {
            "verified": False,
            "reason": f"Verification error: {e}",
            "title": "N/A",
            "authors": [],
            "journal": "N/A",
            "year": "N/A"
        }


# ============================================================
# STEP 2: TITLE-CLAIM ALIGNMENT CHECK (Hallucination Guard)
# ============================================================

def check_title_claim_alignment(claim: str, verified_title: str) -> Dict:
    """
    Checks whether the CrossRef-verified paper title plausibly
    supports the claim it is cited for.

    This catches cases where a DOI exists but the paper is
    completely unrelated to the claim — a critical hallucination
    vector that DOI verification alone cannot catch.

    Returns:
        aligned  : bool
        confidence: int
        reason   : str
    """
    if not verified_title or verified_title == "N/A":
        return {
            "aligned": False,
            "alignment_confidence": 0,
            "alignment_reason": "No verified title to check against"
        }

    prompt = f"""
You are Astra-Pub Evidence Gatekeeper enforcing a zero-hallucination policy.

A researcher cites a paper to support a specific claim.
Your task: determine if the paper title is plausibly related to the claim.

Claim: "{claim[:500]}"
Paper Title: "{verified_title[:300]}"

RULES:
- If the paper topic is clearly relevant to the claim → YES
- If the paper is about a completely different domain → NO
- If uncertain → NO (default to caution)

Return ONLY valid JSON:
{{"aligned": true, "confidence": 85, "reason": "One sentence explanation"}}
"""
    try:
        raw = call_llm(prompt, max_tokens=120)
        json_match = re.search(r'\{.*\}', raw, re.DOTALL)
        if json_match:
            data = json.loads(json_match.group())
            return {
                "aligned": bool(data.get("aligned", False)),
                "alignment_confidence": int(data.get("confidence", 50)),
                "alignment_reason": data.get("reason", "N/A")
            }
    except Exception as e:
        print(f"  ⚠️  Alignment check error: {e}")

    return {
        "aligned": False,
        "alignment_confidence": 0,
        "alignment_reason": "Alignment check failed — treated as misaligned (caution)"
    }


# ============================================================
# STEP 3: STANCE DETECTION
# ============================================================

def detect_stance(claim: str, citation: str) -> Dict:
    """
    Uses Claude to detect citation stance: support, contradict, or mention.
    Falls back to rule-based detection if LLM fails.
    """
    prompt = f"""
You are Astra-Pub Evidence Gatekeeper. Zero-hallucination policy.
Analyze the relationship between the CITATION and the CLAIM CONTEXT.

Claim Context: "{claim[:400]}"
Citation: "{citation[:200]}"

STANCE RULES:
1. "support"    → citation confirms, aligns with, or corroborates the claim
2. "contradict" → citation opposes or shows different results from the claim
3. "mention"    → citation is referenced without clear support or contradiction

Return ONLY valid JSON:
{{"stance": "support", "confidence": 85, "explanation": "One sentence explanation"}}
"""
    try:
        raw = call_llm(prompt, max_tokens=150)
        json_match = re.search(r'\{.*\}', raw, re.DOTALL)
        if json_match:
            data = json.loads(json_match.group())
            stance = data.get("stance", "").lower()

            if stance not in ["support", "contradict", "mention"]:
                stance = _rule_based_stance(claim)

            return {
                "stance": stance,
                "confidence": int(data.get("confidence", 70)),
                "explanation": data.get("explanation", "N/A")
            }

    except Exception as e:
        print(f"  ⚠️  Stance detection error: {e}")

    return _rule_based_stance_full(claim)


def _rule_based_stance(claim: str) -> str:
    """Returns only the stance string based on keywords."""
    claim_lower = claim.lower()

    support_kw = [
        'consistent with', 'align with', 'supports', 'confirm',
        'corroborate', 'similar to', 'in agreement'
    ]
    contradict_kw = [
        'however', 'in contrast', 'contradict', 'failed',
        'no effect', 'no association', 'not significant', 'conversely'
    ]

    is_support    = any(kw in claim_lower for kw in support_kw)
    is_contradict = any(kw in claim_lower for kw in contradict_kw)

    if is_contradict:       # contradict overrides in mixed cases
        return "contradict"
    elif is_support:
        return "support"
    return "mention"


def _rule_based_stance_full(claim: str) -> Dict:
    """Returns full stance dict when LLM fails completely."""
    stance = _rule_based_stance(claim)
    return {
        "stance": stance,
        "confidence": 40,
        "explanation": f"Rule-based fallback: detected '{stance}' from contextual keywords"
    }


# ============================================================
# STEP 4: MAIN GATEKEEPER — COMBINES ALL STEPS
# ============================================================

def evidence_gatekeeper(claim: str, citation: str) -> Dict:
    """
    Main gatekeeper function enforcing zero-hallucination policy.

    Step 1: Extract & verify DOI via CrossRef
    Step 2: Check title-claim alignment (hallucination guard)
    Step 3: Detect stance via Claude
    Step 4: Aggregate confidence

    Confidence rules:
    - Unverified DOI          → cap at 40%
    - Title-claim misaligned  → cap at 30%
    - Both pass               → use LLM stance confidence as-is
    """
    print(f"  🔍 Checking: {citation[:70]}...")

    # Step 1: CrossRef verification
    doi = extract_doi(citation)
    verification = verify_doi(doi)

    if verification["verified"]:
        print(f"  ✅ CrossRef verified: {verification['title'][:60]}...")
    else:
        print(f"  ⚠️  Not verified: {verification['reason']}")

    # Step 2: Title-claim alignment (only if verified)
    alignment = {
        "aligned": False,
        "alignment_confidence": 0,
        "alignment_reason": "Skipped — DOI not verified"
    }
    if verification["verified"]:
        alignment = check_title_claim_alignment(claim, verification["title"])
        if not alignment["aligned"]:
            print(f"  ⚠️  Title-claim mismatch: {alignment['alignment_reason']}")
        else:
            print(f"  ✅ Title-claim aligned ({alignment['alignment_confidence']}%)")

    # Step 3: Stance detection
    stance_result = detect_stance(claim, citation)

    # Step 4: Confidence aggregation
    if not verification["verified"]:
        final_confidence = min(stance_result["confidence"], 40)
    elif not alignment["aligned"]:
        final_confidence = min(stance_result["confidence"], 30)
    else:
        final_confidence = stance_result["confidence"]

    return {
        # Verification
        "verified":              verification["verified"],
        "verification_source":   "CrossRef" if verification["verified"] else "None",
        "doi":                   doi if doi else "N/A",
        "verified_title":        verification["title"],
        "verified_authors":      ", ".join(verification["authors"][:3]) or "Authors not found",
        "verified_journal":      verification["journal"],
        "verified_year":         verification["year"],
        "reason":                verification["reason"],
        # Alignment
        "title_claim_aligned":       alignment["aligned"],
        "alignment_confidence":      alignment["alignment_confidence"],
        "alignment_reason":          alignment["alignment_reason"],
        # Stance
        "stance":                stance_result["stance"],
        "confidence":            final_confidence,
        "explanation":           stance_result["explanation"]
    }


# ============================================================
# BATCH MODE — for high-volume screening (Objective 4)
# ============================================================

def batch_gatekeeper(items: List[Dict], delay: float = 0.5) -> List[Dict]:
    """
    Batch processes a list of {"claim": ..., "citation": ...} dicts.
    Includes polite rate limiting between CrossRef calls.

    Args:
        items : list of dicts with "claim" and "citation" keys
        delay : seconds to wait between calls (default 0.5s)

    Returns:
        list of gatekeeper result dicts
    """
    results = []
    for i, item in enumerate(items, 1):
        print(f"\n  [Batch {i}/{len(items)}]")
        result = evidence_gatekeeper(item["claim"], item["citation"])
        results.append(result)
        if i < len(items):
            time.sleep(delay)
    return results


# ============================================================
# STANDALONE TEST
# ============================================================

if __name__ == "__main__":
    print("=" * 60)
    print("GATEKEEPER TEST — Claude API Backend")
    print("=" * 60)

    test_cases = [
        {
            "label": "Real DOI — should verify & align",
            "claim": "Mindfulness-based stress reduction is consistent with "
                     "improved outcomes for chronic low back pain.",
            "citation": "Cherkin et al., 2016, DOI: 10.1001/jama.2016.2323"
        },
        {
            "label": "Fake DOI — should fail verification",
            "claim": "However, some studies found no significant effect on depression.",
            "citation": "Smith & Jones, 2023, DOI: 10.9999/fake.doi.99999"
        },
        {
            "label": "No DOI — mention stance",
            "claim": "Several studies have examined the role of exercise in cognitive function.",
            "citation": "Johnson et al., 2021"
        },
        {
            "label": "Real DOI — topic mismatch test",
            "claim": "Cognitive behavioural therapy reduces anxiety in adolescents.",
            "citation": "Cherkin et al., 2016, DOI: 10.1001/jama.2016.2323"
        }
    ]

    for i, case in enumerate(test_cases, 1):
        print(f"\n[Test {i}] {case['label']}")
        print("-" * 50)
        result = evidence_gatekeeper(case["claim"], case["citation"])
        print(f"  Verified          : {result['verified']} ({result['reason']})")
        print(f"  Title             : {result['verified_title'][:60]}")
        print(f"  Title Aligned     : {result['title_claim_aligned']} — {result['alignment_reason'][:60]}")
        print(f"  Stance            : {result['stance']}")
        print(f"  Final Confidence  : {result['confidence']}%")
        print(f"  Explanation       : {result['explanation']}")

    print("\n" + "=" * 60)
    print("GATEKEEPER TEST COMPLETE")
    print("=" * 60)
