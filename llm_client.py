import anthropic
import os
from dotenv import load_dotenv

load_dotenv()


def call_llm(prompt: str, max_tokens: int = 1000) -> str:
    """Calls Claude API. Uses ANTHROPIC_API_KEY from .env or environment."""
    client = anthropic.Anthropic(api_key=os.environ.get("ANTHROPIC_API_KEY"))
    response = client.messages.create(
        model="claude-sonnet-4-6",
        max_tokens=max_tokens,
        messages=[{"role": "user", "content": prompt}]
    )
    return response.content[0].text.strip()
