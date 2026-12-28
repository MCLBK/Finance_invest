"""Official institutional feeds, published for syndication by their issuers."""
import re
from dataclasses import dataclass
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from html import unescape

from defusedxml import ElementTree

from .http import ProviderError, get


@dataclass(frozen=True)
class Feed:
    key: str
    source: str
    region: str
    url: str


FEEDS = [
    Feed("bceao", "BCEAO", "UEMOA", "https://www.bceao.int/fr/rss.xml"),
    Feed("ecb", "European Central Bank", "Euro area", "https://www.ecb.europa.eu/rss/press.html"),
    Feed("fed", "Federal Reserve", "United States", "https://www.federalreserve.gov/feeds/press_all.xml"),
    Feed("wto", "World Trade Organization", "World", "https://www.wto.org/library/rss/latest_news_e.xml"),
    Feed("sec", "US Securities and Exchange Commission", "United States", "https://www.sec.gov/news/pressreleases.rss"),
]


def _text(value: str | None) -> str:
    text = unescape(re.sub(r"<[^>]+>", " ", unescape(value or "")))
    return re.sub(r"\s+", " ", text).strip()


_STAMP = r"(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2}/\d{2}/\d{4} - \d{2}:\d{2}"


def _summary(description: str | None, title: str) -> str:
    """Drops the title, author and form fields some content systems leak into the description."""
    text = _text(description)
    if text.startswith(title):
        text = text[len(title):].strip()
    text = re.sub(rf"^\S+ {_STAMP}\s*", "", text)
    leak = re.search(_STAMP, text)
    if leak:
        head = text[:leak.start()]
        text = head[:head.rfind(". ") + 1]
    return text[:1200]


def _date(value: str | None) -> datetime | None:
    if not value:
        return None
    try:
        d = parsedate_to_datetime(value.strip())
    except (ValueError, TypeError):
        try:
            d = datetime.fromisoformat(value.strip())
        except ValueError:
            return None
    return d if d.tzinfo else d.replace(tzinfo=timezone.utc)


def parse_feed(feed: Feed, body: bytes) -> list[dict]:
    try:
        root = ElementTree.fromstring(body)
    except Exception as exc:
        raise ProviderError(f"{feed.source} returned an unreadable feed.") from exc
    out = []
    for item in root.iter("item"):
        title, link = _text(item.findtext("title")), (item.findtext("link") or "").strip()
        published = _date(item.findtext("pubDate") or item.findtext("{http://purl.org/dc/elements/1.1/}date"))
        # Items without a date cannot be placed in time, so they are not shown.
        if title and link.startswith(("https://", "http://")) and published:
            out.append({"title": title[:500], "url": link[:500], "published_at": published,
                        "summary": _summary(item.findtext("description"), title),
                        "source": feed.source, "region": feed.region})
    return out


def fetch(feed: Feed) -> list[dict]:
    return parse_feed(feed, get(feed.url, source=feed.source).content)
