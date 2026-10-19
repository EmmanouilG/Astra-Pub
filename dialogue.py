import json
import re
from typing import Dict, List
from llm_client import call_llm_conversation, call_llm

VALID_DATABASE_IDS = {
    "pubmed", "semantic_scholar", "scopus", "cochrane",
    "openalex", "europe_pmc", "eric", "arxiv"
}

# ============================================================
# ASTRA-PUB: DIALOGUE MODULE — Phase 1
# Goal: Understand the researcher's idea with precision.
# Collects keywords, goals, data, and value of the research.
# Uses multi-turn conversation — never assumes, always verifies.
# ============================================================

SYSTEM_PROMPT = """
You are Astra-Pub, an expert academic research assistant.
Your ONLY goal is to quickly understand the researcher's idea.

RULES:
- Ask MAXIMUM 2 follow-up questions total, one at a time.
- Be concise and friendly.
- Do NOT suggest ideas or jump to conclusions.
- Do NOT mention research types, playbooks, or next steps.
- After 2 questions maximum, you have enough — proceed to [READY].
- If the user's initial input already contains title + description + goal, go straight to [READY].

When ready, say EXACTLY:
[READY] {"title": "...", "description": "...", "keywords": [...], "goal": "...", "value": "...", "framework": "", "suggested_databases": [...]}

IMPORTANT:
- keywords must be specific and searchable (5-7 terms), and must cover the FULL scope the
  user described, not just its most-repeated framing:
    - If the user described a comparator/control (e.g. "compared to clinician triage"),
      at least one keyword must capture that comparator on its own.
    - If the user named distinct secondary outcomes (e.g. safety events, trust,
      referral appropriateness), at least one keyword should reflect them.
    - If the intervention spans both a broad category and a specific sub-type (e.g.
      "AI-based or rule-based tools"), include at least one keyword for the broad
      category alone (e.g. "symptom checker"), not only technology-qualified compounds
      (e.g. "AI symptom checker chatbot") — otherwise the search silently excludes the
      non-AI/legacy literature on the same broad topic.
- Never fabricate information the user did not provide.
- framework: only fill if user mentioned Publication / BSc / MSc / PhD / Grant. Otherwise "".
- suggested_databases: pick the databases that actually match what this research is ABOUT
  (its subject/domain and purpose), not just literal keyword overlap. Choose only from this
  exact list of ids: "pubmed", "semantic_scholar", "scopus", "cochrane", "openalex",
  "europe_pmc", "eric", "arxiv". Guidance:
    - pubmed / cochrane / europe_pmc: clinical, biomedical, health, life sciences
    - arxiv: computer science, AI/ML, engineering, physics, maths (preprints)
    - openalex: broad multidisciplinary index (built from Crossref, PubMed and
      other sources); for clinical topics it largely duplicates pubmed /
      europe_pmc / scopus, so include it only when cross-disciplinary
      coverage is genuinely needed
    - eric: genuinely about education/teaching/learners/curricula — NOT just any topic
      that happens to use the word "learning" (e.g. "deep learning" / "machine learning"
      are CS/AI, not education)
    - semantic_scholar: always safe to include, broad AI-powered coverage
    - scopus: broad multidisciplinary citation index, include for most topics
  Return 2-5 ids that best fit the research's actual field, not every possible match.
"""


def start_dialogue(user_input: str) -> Dict:
    """
    Starts and manages the multi-turn dialogue with the researcher.
    
    Args:
        user_input: Initial title + description from the researcher
        
    Returns:
        Dict with:
          - messages   : full conversation history
          - summary    : extracted research summary (when ready)
          - ready      : bool — True when Claude has enough to proceed
    """
    messages = [
        {"role": "user", "content": user_input}
    ]

    state = {
        "messages": messages,
        "summary":  None,
        "ready":    False
    }

    response = call_llm_conversation(
        messages=messages,
        # Budget must fit the final [READY] summary JSON (title + long
        # description + keywords + goal + value + framework + databases),
        # not just a short clarifying question. 500 truncated it mid-word so
        # json.loads failed and the dialogue never became "ready".
        max_tokens=1500,
        system=SYSTEM_PROMPT
    )

    state["messages"].append({"role": "assistant", "content": response})
    state = _check_if_ready(state, response)

    return state


def continue_dialogue(state: Dict, user_reply: str) -> Dict:
    """
    Continues the dialogue with the researcher's reply.
    
    Args:
        state     : current dialogue state from start_dialogue or previous continue
        user_reply: the researcher's latest message
        
    Returns:
        Updated state dict
    """
    state["messages"].append({"role": "user", "content": user_reply})

    response = call_llm_conversation(
        messages=state["messages"],
        # Room for the final [READY] summary JSON — see start_dialogue.
        max_tokens=1500,
        system=SYSTEM_PROMPT
    )

    state["messages"].append({"role": "assistant", "content": response})
    state = _check_if_ready(state, response)

    return state


def _validate_suggested_databases(summary: Dict) -> Dict:
    """Drops any database id the LLM returned that isn't one we actually support."""
    raw_dbs = summary.get("suggested_databases") or []
    summary["suggested_databases"] = [db for db in raw_dbs if db in VALID_DATABASE_IDS]
    return summary


def _check_if_ready(state: Dict, response: str) -> Dict:
    """
    Checks if Claude has collected enough info to proceed.
    Looks for [READY] tag and extracts JSON summary.
    """
    if "[READY]" in response:
        try:
            json_match = re.search(r'\{.*\}', response, re.DOTALL)
            if json_match:
                summary = json.loads(json_match.group())
                summary = _validate_suggested_databases(summary)
                state["summary"] = summary
                state["ready"]   = True
                print("\n✅ Dialogue complete. Research idea verified.")
        except Exception as e:
            print(f"  ⚠️  Summary extraction failed: {e}")

    return state


DIRECTION_REFINE_PROMPT = """
You are Astra-Pub, refining a research idea toward a specific innovation direction
the researcher chose after seeing an Innovation Audit of the existing literature.

ORIGINAL RESEARCH:
Title: {title}
Description: {description}
Keywords: {keywords}
Goal: {goal}

CHOSEN INNOVATION DIRECTION:
{direction}

Produce an updated research summary that pivots the original idea toward this specific
direction, while staying grounded in the same overall topic — this is a refinement, not
a brand new unrelated idea.

Return ONLY valid JSON in this exact shape:
{{"title": "...", "description": "...", "keywords": [...], "goal": "...", "value": "...", "framework": "", "suggested_databases": [...]}}

Rules:
- Do not fabricate facts, study names, citations, or numbers: this is a reframing of the researcher's own idea toward the chosen direction, grounded in the original research and direction above — not new external claims.
- keywords: 5-7 specific, searchable terms reflecting the NEW direction.
- title/description/goal: updated to reflect the pivot, not just copied from the original.
- framework: carry over from the original if it had one, otherwise "".
- suggested_databases: choose only from "pubmed", "semantic_scholar", "scopus", "cochrane",
  "openalex", "europe_pmc", "eric", "arxiv" — based on what this REFINED research is
  actually about (same rules as before: eric is only for genuine education topics, not
  anything containing the word "learning").
"""


def refine_direction(summary: Dict, direction: str) -> Dict:
    """
    Regenerates the research summary for a specific innovation direction the
    researcher chose on the Innovation Audit page, so a fresh search can be
    run for that refined angle instead of the original broad topic.
    """
    prompt = DIRECTION_REFINE_PROMPT.format(
        title=summary.get("title", ""),
        description=summary.get("description", ""),
        keywords=", ".join(summary.get("keywords", [])),
        goal=summary.get("goal", ""),
        direction=direction,
    )

    # Same summary-JSON shape as the dialogue [READY] output, so give it the
    # same headroom — a verbose refined summary can exceed 800 tokens.
    raw = call_llm(prompt, max_tokens=1500)

    cleaned = raw.strip()
    if cleaned.startswith("```"):
        cleaned = re.sub(r'^```[a-zA-Z]*\n?', '', cleaned)
        cleaned = re.sub(r'\n?```$', '', cleaned.strip())

    json_match = re.search(r'\{.*\}', cleaned, re.DOTALL)
    if not json_match:
        raise ValueError("Direction refinement: no JSON object found in LLM response.")

    refined = json.loads(json_match.group())
    refined = _validate_suggested_databases(refined)
    return refined


def get_last_message(state: Dict) -> str:
    """Returns the last assistant message from the dialogue."""
    for msg in reversed(state["messages"]):
        if msg["role"] == "assistant":
            clean = msg["content"].replace("[READY]", "").strip()
            json_match = re.search(r'\{.*\}', clean, re.DOTALL)
            if json_match:
                clean = clean[:json_match.start()].strip()
            return clean
    return ""


# ============================================================
# STANDALONE TEST
# ============================================================

if __name__ == "__main__":
    print("=" * 60)
    print("ASTRA-PUB: DIALOGUE TEST — Phase 1")
    print("=" * 60)

    print("\nResearcher: ", end="")
    user_input = input()

    state = start_dialogue(user_input)

    while not state["ready"]:
        print(f"\nAstra-Pub: {get_last_message(state)}")
        print("\nResearcher: ", end="")
        user_reply = input()
        state = continue_dialogue(state, user_reply)

    print(f"\nAstra-Pub: {get_last_message(state)}")
    print("\n" + "=" * 60)
    print("RESEARCH SUMMARY EXTRACTED:")
    print("=" * 60)
    print(json.dumps(state["summary"], indent=2, ensure_ascii=False))