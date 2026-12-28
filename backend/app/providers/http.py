"""Shared HTTP access for source adapters: timeouts, bounded retries, clear errors."""
import logging
import time

import httpx

log = logging.getLogger(__name__)


class ProviderError(RuntimeError):
    """A source could not deliver; the message is safe to show to users."""


def get(url: str, *, source: str, params: dict | None = None, user_agent: str = "cadran-research-client/0.1",
        timeout: float = 45, attempts: int = 3) -> httpx.Response:
    last = ""
    for attempt in range(attempts):
        try:
            r = httpx.get(url, params=params, headers={"User-Agent": user_agent}, timeout=timeout, follow_redirects=True)
            if r.status_code == 200:
                return r
            last = f"HTTP {r.status_code}"
            if r.status_code not in (429, 500, 502, 503, 504):
                break
        except httpx.HTTPError as exc:
            # str(exc) can contain the request URL and therefore an API key.
            last = type(exc).__name__
        if attempt + 1 < attempts:
            time.sleep(1.5 * 2**attempt)
    log.warning("%s request failed: %s", source, last)
    raise ProviderError(f"{source} is unavailable ({last}).")
