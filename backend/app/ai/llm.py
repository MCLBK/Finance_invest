"""Language model access behind a small provider interface.

The application asks for three things only: research with web sources, structured
output, and a tool-using conversation. Supporting another vendor means implementing
`LLMProvider` and returning it from `get_llm`.
"""
import json
import logging
from collections.abc import Callable
from functools import lru_cache
from typing import Protocol
from urllib.parse import urlparse

import anthropic

from ..config import get_settings
from ..i18n import tr

log = logging.getLogger(__name__)
MAX_TURNS = 10


class LLMError(RuntimeError):
    """Message is safe to show to users."""


class LLMProvider(Protocol):
    model: str

    def research(self, system: str, prompt: str) -> tuple[str, list[dict]]: ...
    def structured(self, system: str, prompt: str, schema: dict) -> dict: ...
    def converse(self, system: str, messages: list[dict], tools: list[dict], run: Callable[[str, dict], str]) -> str: ...


class ClaudeProvider:
    def __init__(self, api_key: str, model: str):
        self.model = model
        self._client = anthropic.Anthropic(api_key=api_key)

    def _send(self, **kw):
        """One streamed request. If the model declines, the API retries on a fallback model."""
        try:
            with self._client.beta.messages.stream(
                model=self.model, betas=["server-side-fallback-2026-07-01"], fallbacks="default", **kw
            ) as stream:
                return stream.get_final_message()
        except anthropic.AuthenticationError as exc:
            raise LLMError(tr("The AI key was rejected.")) from exc
        except anthropic.RateLimitError as exc:
            raise LLMError(tr("The AI service is at its rate limit. Try again shortly.")) from exc
        except anthropic.APIStatusError as exc:
            log.error("AI request failed with status %s", exc.status_code)
            raise LLMError(tr("The AI service returned an error ({0}).", exc.status_code)) from exc
        except anthropic.APIConnectionError as exc:
            raise LLMError(tr("The AI service could not be reached.")) from exc

    def _loop(self, messages: list[dict], run: Callable[[str, dict], str] | None = None, **kw):
        """Continues paused turns and tool calls until the model finishes. History is append-only."""
        container, responses = None, []
        for _ in range(MAX_TURNS):
            r = self._send(messages=messages, **kw, **({"container": container} if container else {}))
            responses.append(r)
            if getattr(r, "container", None):
                container = r.container.id
            if r.stop_reason == "end_turn":
                return responses
            if r.stop_reason not in ("pause_turn", "tool_use"):
                raise LLMError(tr("The AI declined this request.") if r.stop_reason == "refusal"
                               else tr("The AI answer was interrupted ({0}).", r.stop_reason))
            messages.append({"role": "assistant", "content": r.content})
            if r.stop_reason == "tool_use":
                results = []
                for b in r.content:
                    if b.type != "tool_use":
                        continue
                    try:
                        results.append({"type": "tool_result", "tool_use_id": b.id, "content": run(b.name, b.input)})
                    except (ValueError, TypeError, KeyError) as exc:
                        results.append({"type": "tool_result", "tool_use_id": b.id, "content": str(exc), "is_error": True})
                messages.append({"role": "user", "content": results})
        raise LLMError(tr("The AI needed too many steps for this request."))

    def research(self, system, prompt):
        responses = self._loop(
            [{"role": "user", "content": prompt}], system=system, max_tokens=32000,
            output_config={"effort": "medium"},
            tools=[{"type": "web_search_20260318", "name": "web_search", "max_uses": 12}])
        notes, sources = [], {}

        def add(url, title, age=None):
            if url and url.startswith("https://") and url not in sources:
                sources[url] = {"url": url[:400], "title": (title or url)[:300], "date": age,
                                "publisher": (urlparse(url).hostname or "").removeprefix("www.")}

        for r in responses:
            for b in r.content:
                if b.type == "text":
                    notes.append(b.text)
                    for c in b.citations or []:
                        add(getattr(c, "url", None), getattr(c, "title", None))
        for r in responses:
            for b in r.content:
                # On failure the content is a single error object rather than a list.
                if b.type == "web_search_tool_result" and isinstance(b.content, list):
                    for item in b.content:
                        add(getattr(item, "url", None), getattr(item, "title", None), getattr(item, "page_age", None))
        return "\n".join(notes), list(sources.values())

    def structured(self, system, prompt, schema):
        r = self._send(system=system, max_tokens=32000, messages=[{"role": "user", "content": prompt}],
                       output_config={"effort": "medium", "format": {"type": "json_schema", "schema": schema}})
        if r.stop_reason != "end_turn":
            raise LLMError(tr("The AI did not return a complete result ({0}).", r.stop_reason))
        try:
            return json.loads("".join(b.text for b in r.content if b.type == "text"))
        except json.JSONDecodeError as exc:
            raise LLMError(tr("The AI returned an unreadable result.")) from exc

    def converse(self, system, messages, tools, run):
        responses = self._loop(list(messages), run, system=system, max_tokens=16000,
                               output_config={"effort": "medium"}, tools=tools)
        return "".join(b.text for b in responses[-1].content if b.type == "text").strip()


@lru_cache
def get_llm() -> LLMProvider | None:
    s = get_settings()
    return ClaudeProvider(s.anthropic_api_key, s.anthropic_model) if s.anthropic_api_key else None
