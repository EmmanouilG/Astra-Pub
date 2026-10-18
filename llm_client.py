# Verify TLS against the OS certificate store (Windows/macOS/Linux), so HTTPS
# keeps working when an antivirus / proxy / VPN re-signs certificates with a CA
# that is trusted by the OS but absent from certifi's bundle (observed: AVG
# Web/Mail Shield "SSL/TLS scanning"). Verification stays ON — nothing disabled.
import truststore
truststore.inject_into_ssl()

import os
from anthropic import Anthropic
from dotenv import load_dotenv

load_dotenv()

# ============================================================
# ASTRA-PUB: LLM CLIENT
# Single point of communication with Claude API.
# All modules use this — never call Anthropic directly.
# Model: claude-sonnet-5-5
# ============================================================

client = Anthropic(api_key=os.environ.get("ANTHROPIC_API_KEY"))

def call_llm(prompt: str, max_tokens: int = 1000, system: str = None) -> str:
    """
    Calls Claude API with a user prompt.
    Optionally accepts a system prompt for role/context setting.
    Returns the text response as a string.
    """
    messages = [{"role": "user", "content": prompt}]

    kwargs = {
        "model":      "claude-sonnet-5-5",
        "max_tokens": max_tokens,
        "messages":   messages
    }

    if system:
        kwargs["system"] = system

    response = client.messages.create(**kwargs)
    return response.content[0].text.strip()


def call_llm_conversation(messages: list, max_tokens: int = 1000, system: str = None) -> str:
    """
    Calls Claude API with a full conversation history.
    Used for multi-turn dialogue (Phase 1 — keyword collection).
    messages format: [{"role": "user"/"assistant", "content": "..."}]
    Returns the text response as a string.
    """
    kwargs = {
        "model":      "claude-sonnet-5-5",
        "max_tokens": max_tokens,
        "messages":   messages
    }

    if system:
        kwargs["system"] = system

    response = client.messages.create(**kwargs)
    return response.content[0].text.strip()