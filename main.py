import json
from dialogue import start_dialogue, continue_dialogue, get_last_message
from innovation_audit import run_innovation_audit
from evidence_gatekeeper import run_evidence_gatekeeper, view_latest_report
from router import run_router, display_playbook

# ============================================================
# ASTRA-PUB: MAIN ORCHESTRATOR
# Connects all phases into a single pipeline:
#   Phase 1 — Dialogue       (dialogue.py)
#   Phase 2 — Innovation     (innovation_audit.py)
#   Phase 3 — Decision       (user choice)
#   Phase 4 — Router         (router.py)
#   Phase 5 — Playbook       (router.py)
# ============================================================

def print_banner():
    print("\n" + "=" * 60)
    print("  ASTRA-PUB — Research Orchestration Framework")
    print("  Powered by Claude AI")
    print("=" * 60)


def print_phase(number: int, title: str):
    print(f"\n{'─'*60}")
    print(f"  PHASE {number}: {title}")
    print(f"{'─'*60}")


# ============================================================
# PHASE 1 — DIALOGUE
# ============================================================

def phase_1_dialogue() -> dict:
    """
    Runs the keyword collection dialogue with the researcher.
    Returns the verified research summary.
    """
    print_phase(1, "UNDERSTANDING YOUR RESEARCH IDEA")

    print("""
Please provide:
  - A title for your research
  - A description of your idea, goal, and what you hope to achieve

The more specific you are, the better the analysis will be.
Type your input below (press Enter twice when done):
""")

    # Collect multi-line input
    lines = []
    while True:
        line = input()
        if line == "" and lines and lines[-1] == "":
            break
        lines.append(line)

    user_input = "\n".join(lines).strip()

    if not user_input:
        print("  ⚠️  No input provided. Please try again.")
        return phase_1_dialogue()

    # Start dialogue
    state = start_dialogue(user_input)

    # Continue until Claude has enough info
    while not state["ready"]:
        last_msg = get_last_message(state)
        if last_msg:
            print(f"\n  Astra-Pub: {last_msg}")

        print("\n  You: ", end="")
        user_reply = input().strip()

        if not user_reply:
            print("  ⚠️  Please type your response.")
            continue

        state = continue_dialogue(state, user_reply)

    # Show final confirmation message
    last_msg = get_last_message(state)
    if last_msg:
        print(f"\n  Astra-Pub: {last_msg}")

    summary = state["summary"]

    print(f"\n✅ Research idea verified!")
    print(f"   Title    : {summary.get('title')}")
    print(f"   Keywords : {', '.join(summary.get('keywords', [])[:5])}...")
    print(f"   Framework: {summary.get('framework') or 'Not specified'}")

    return summary


# ============================================================
# PHASE 2 — INNOVATION AUDIT
# ============================================================

def phase_2_innovation(summary: dict) -> dict:
    """
    Runs the innovation audit on the verified research summary.
    Returns the audit result.
    """
    print_phase(2, "INNOVATION AUDIT")
    print("\n  Searching scientific databases...")
    print("  This may take a few seconds...\n")

    audit = run_innovation_audit(summary)
    return audit


# ============================================================
# PHASE 3 — DECISION POINT
# ============================================================

def phase_3_decision(summary: dict, audit: dict) -> dict:
    """
    Presents audit results and asks user to choose path.
    Returns updated summary (possibly with Claude's suggestions).
    """
    print_phase(3, "INNOVATION RESULTS & YOUR DECISION")

    score = audit.get("innovation_score")
    fields = audit.get("innovation_fields", [])
    assessment = audit.get("assessment", "")

    # Display results
    print(f"\n  📊 Innovation Score : {score}%")
    print(f"\n  📝 Assessment:")
    print(f"  {assessment[:300]}...")

    if fields:
        print(f"\n  💡 Fields where your research could be innovative:")
        for i, field in enumerate(fields, 1):
            print(f"\n  {i}. {field[:200]}")

    # Decision
    print(f"\n{'─'*60}")
    print(f"  What would you like to do?")
    print(f"\n  A) Continue with my original research idea")
    if fields:
        print(f"  B) Explore Claude's suggestions to increase innovation")
    print(f"{'─'*60}")

    while True:
        choice = input("\n  Your choice (A/B): ").strip().upper()
        if choice == "A":
            print("\n  ✅ Continuing with your original research idea.")
            return summary
        elif choice == "B" and fields:
            return phase_3b_suggestions(summary, audit)
        elif choice == "B" and not fields:
            print("  ⚠️  No suggestions available. Continuing with original idea.")
            return summary
        else:
            print("  ⚠️  Please enter A or B.")


def phase_3b_suggestions(summary: dict, audit: dict) -> dict:
    """
    Path B — User explores Claude's innovation suggestions.
    Claude proposes a new title and description.
    User confirms before proceeding.
    """
    fields = audit.get("innovation_fields", [])

    print(f"\n{'─'*60}")
    print(f"  SELECT AN INNOVATION DIRECTION")
    print(f"{'─'*60}")

    for i, field in enumerate(fields, 1):
        print(f"\n  {i}. {field[:250]}")

    while True:
        try:
            choice = int(input(f"\n  Your choice (1-{len(fields)}): ").strip())
            if 1 <= choice <= len(fields):
                selected_field = fields[choice - 1]
                break
            else:
                print(f"  ⚠️  Please enter a number between 1 and {len(fields)}.")
        except ValueError:
            print("  ⚠️  Please enter a valid number.")

    # Generate new title and description based on selection
    from llm_client import call_llm
    import re

    prompt = f"""
You are Astra-Pub. A researcher has chosen to innovate their research in this direction:

Original Research:
Title      : {summary.get('title')}
Description: {summary.get('description')}
Keywords   : {', '.join(summary.get('keywords', []))}

Selected Innovation Direction:
{selected_field}

Generate a new, specific research title and description that incorporates this innovation direction.
Keep the core idea but make it more innovative and specific.

Return ONLY valid JSON:
{{
  "new_title": "...",
  "new_description": "...",
  "new_keywords": ["keyword1", "keyword2", "keyword3", "keyword4", "keyword5"]
}}
"""

    try:
        raw = call_llm(prompt, max_tokens=500)
        json_match = re.search(r'\{.*\}', raw, re.DOTALL)
        if json_match:
            new_data = json.loads(json_match.group())

            print(f"\n{'─'*60}")
            print(f"  📝 PROPOSED NEW RESEARCH DIRECTION:")
            print(f"{'─'*60}")
            print(f"\n  New Title:")
            print(f"  {new_data.get('new_title')}")
            print(f"\n  New Description:")
            print(f"  {new_data.get('new_description')}")
            print(f"\n  New Keywords:")
            print(f"  {', '.join(new_data.get('new_keywords', []))}")

            print(f"\n{'─'*60}")
            print(f"  Do you confirm this new research direction?")
            print(f"  Y) Yes — proceed with this new direction")
            print(f"  N) No  — go back to original idea")
            print(f"{'─'*60}")

            while True:
                confirm = input("\n  Your choice (Y/N): ").strip().upper()
                if confirm == "Y":
                    # Update summary with new data
                    updated_summary = dict(summary)
                    updated_summary["title"]       = new_data.get("new_title", summary["title"])
                    updated_summary["description"] = new_data.get("new_description", summary["description"])
                    updated_summary["keywords"]    = new_data.get("new_keywords", summary["keywords"])
                    print("\n  ✅ New research direction confirmed!")
                    return updated_summary
                elif confirm == "N":
                    print("\n  ✅ Returning to original research idea.")
                    return summary
                else:
                    print("  ⚠️  Please enter Y or N.")

    except Exception as e:
        print(f"  ⚠️  Could not generate suggestion: {e}")

    return summary


# ============================================================
# PHASE 4+5 — ROUTER + PLAYBOOK
# ============================================================

def phase_4_router(summary: dict) -> dict:
    """
    Runs the research type router and loads the playbook.
    Returns the combined playbook.
    """
    print_phase(4, "SELECT YOUR RESEARCH TYPE")
    playbook = run_router(summary)
    return playbook


# ============================================================
# FINAL SUMMARY
# ============================================================

def print_final_summary(summary: dict, playbook: dict):
    """Prints the complete session summary."""
    print(f"\n{'='*60}")
    print(f"  ASTRA-PUB SESSION COMPLETE")
    print(f"{'='*60}")
    print(f"\n  Research Title : {summary.get('title')}")
    print(f"  Framework      : {playbook.get('framework_label')}")
    print(f"  Research Type  : {playbook.get('research_label')}")
    print(f"  Checklist      : {playbook.get('checklist')}")
    print(f"  Sections       : {len(playbook.get('sections', []))}")
    print(f"  Steps          : {len(playbook.get('steps', []))}")
    print(f"\n  Your playbook is loaded. Follow the steps above")
    print(f"  to complete your research successfully.")
    print(f"\n{'='*60}\n")


# ============================================================
# MAIN ENTRY POINT
# ============================================================

def main():
    print_banner()

    # Phase 1 — Dialogue
    summary = phase_1_dialogue()

    # Phase 2 — Innovation Audit
    audit = phase_2_innovation(summary)

    # Phase 2b — Evidence Gatekeeper (automatic)
    print_phase(3, "EVIDENCE GATEKEEPER")
    print("\n  Verifying all papers and innovation fields...")
    gatekeeper = run_evidence_gatekeeper(summary, audit)
    print("\n  ✅ Evidence report saved automatically.")

    # Phase 3 — Decision
    summary = phase_3_decision(summary, audit)

    # Phase 4+5 — Router + Playbook
    playbook = phase_4_router(summary)

    # Final summary
    print_final_summary(summary, playbook)


if __name__ == "__main__":
    main()
