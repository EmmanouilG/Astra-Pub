import json
import re
from typing import Dict, List
from llm_client import call_llm_conversation

# ============================================================
# ASTRA-PUB: DIALOGUE MODULE — Phase 1
# Goal: Understand the researcher's idea with precision.
# Collects keywords, goals, data, and value of the research.
# Uses multi-turn conversation — never assumes, always verifies.
# ============================================================

SYSTEM_PROMPT = """
You are Astra-Pub, an expert academic research assistant.
Your ONLY goal right now is to fully understand the researcher's idea.

RULES:
- Ask ONE question at a time. Never more.
- Be concise and friendly.
- Do NOT suggest ideas or jump to conclusions.
- Do NOT mention research types, playbooks, or next steps.
- Collect: main idea, goal, data/samples available, what will change, value to the world.
- When you have enough to search scientific databases accurately, say EXACTLY:
  [READY] followed by a JSON summary like this:
  [READY] {"title": "...", "description": "...", "keywords": [...], "goal": "...", "value": "...", "framework": "..."}

IMPORTANT:
- "framework" is ONLY included if the user mentioned it (Publication / BSc / MSc / PhD / Grant). Otherwise leave it as "".
- keywords must be specific and searchable — not vague terms.
- Never fabricate information the user did not provide.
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
        max_tokens=500,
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
        max_tokens=500,
        system=SYSTEM_PROMPT
    )

    state["messages"].append({"role": "assistant", "content": response})
    state = _check_if_ready(state, response)

    return state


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
                state["summary"] = summary
                state["ready"]   = True
                print("\n✅ Dialogue complete. Research idea verified.")
        except Exception as e:
            print(f"  ⚠️  Summary extraction failed: {e}")

    return state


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