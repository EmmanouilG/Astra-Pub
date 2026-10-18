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

# claude-sonnet-5-5 thinks before responding by default; that reasoning is
# emitted as `thinking` blocks AND consumes the max_tokens budget, which can
# truncate the actual answer on calls with a tight budget. These calls need a
# structured text answer, not visible reasoning, so turn pre-response thinking
# off. ("between_tools" = the model does not think before responding; this is
# how this model's thinking is disabled — {"type": "disabled"} is rejected.)
NO_THINKING = {"type": "between_tools"}


def extract_text(response) -> str:
    """
    Return the assistant's text from a Messages API response.

    Joins every text block and skips any non-text block. Claude 5 models
    (e.g. claude-sonnet-5-5) may emit a `thinking` block before the text,
    so content[0] is NOT guaranteed to be the text block — assuming it is
    raises AttributeError('ThinkingBlock' object has no attribute 'text').
    Returns "" when the response carries no text block.
    """
    return "".join(
        block.text
        for block in (response.content or [])
        if getattr(block, "type", None) == "text"
    ).strip()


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
        "messages":   messages,
        "thinking":   NO_THINKING
    }

    if system:
        kwargs["system"] = system

    response = client.messages.create(**kwargs)
    return extract_text(response)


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
        "messages":   messages,
        "thinking":   NO_THINKING
    }

    if system:
        kwargs["system"] = system

    response = client.messages.create(**kwargs)
    return extract_text(response)