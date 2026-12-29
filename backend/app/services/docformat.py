"""The document format shared by research, reports and copilot answers.

A document is a list of sections made of blocks. Every claim carries its nature
(fact, calculation, interpretation, projection, gap) and the sources behind it.
"""
import re
import unicodedata
from datetime import date, datetime

from ..i18n import tr
from ..models import Company, Observation
from .fundamentals import METRICS, RATIOS, money

KINDS = ("fact", "calculation", "interpretation", "projection", "gap")


def claim(kind: str, text: str, *sources: int) -> dict:
    return {"kind": kind, "text": text, "sources": sorted({s for s in sources if s})}


def claims(*items: dict) -> dict:
    return {"type": "claims", "items": [i for i in items if i]}


def text(value: str) -> dict:
    return {"type": "text", "text": value}


def table(title: str, columns: list[str], rows: list[list], *sources: int, note: str = "") -> dict:
    """The first column is a label; the others are right-aligned values."""
    return {"type": "table", "title": title, "columns": columns, "rows": rows, "sources": sorted(set(sources)), "note": note}


def chart(title: str, kind: str, unit: str, series: list[dict], *sources: int, note: str = "") -> dict:
    return {"type": "chart", "title": title, "kind": kind, "unit": unit, "series": series,
            "sources": sorted(set(sources)), "note": note}


class Sources:
    """Numbers sources in order of first use and never lists the same one twice."""

    def __init__(self, existing: list[dict] | None = None):
        self.items: list[dict] = list(existing or [])
        self._ids = {(s["publisher"], s["title"], s["url"]): s["id"] for s in self.items}

    def add(self, publisher: str, title: str, url: str = "", dated: date | datetime | str | None = None,
            quality: str = "official") -> int:
        key = (publisher, title, url)
        if key not in self._ids:
            self._ids[key] = len(self.items) + 1
            self.items.append({"id": self._ids[key], "publisher": publisher, "title": title, "url": url,
                               "date": dated.isoformat()[:10] if isinstance(dated, (date, datetime)) else dated,
                               "quality": quality})
        return self._ids[key]

    def company(self, c: Company) -> int:
        end = (c.snapshot or {}).get("period_end")
        return self.add(tr(c.source), tr("{0}: financial statements", c.name), c.source_url, end,
                        "simulated" if c.coverage == "demo" else "official")

    def observation(self, o: Observation, label: str) -> int:
        return self.add(tr(o.source), label, o.source_url.split("?")[0], o.period, o.quality)


def fmt_ratio(key: str, value: float | None) -> str:
    if value is None:
        return tr("n/a")
    return tr("{0:.1f}%", value) if RATIOS[key][1] == "%" else tr("{0:.2f}x", value)


def comparison_table(companies: list[Company], src: Sources, metrics=("revenue", "net_income", "free_cash_flow", "total_debt"),
                     ratios=("revenue_growth", "gross_margin", "operating_margin", "net_margin", "roe", "debt_to_equity")) -> dict:
    ids = [src.company(c) for c in companies]
    rows = [[tr("Period")] + [tr("{0} to {1}", tr(c.snapshot["basis"]), c.snapshot["period_end"]) for c in companies]]
    rows += [[METRICS[m][0]] + [money(c.snapshot["values"].get(m), c.snapshot["currency"]) if m in c.snapshot["values"] else tr("n/a")
                                for c in companies] for m in metrics]
    rows += [[RATIOS[r][0]] + [fmt_ratio(r, c.snapshot["ratios"].get(r)) for c in companies] for r in ratios]
    return table(tr("Side by side"), [tr("Measure")] + [c.ticker for c in companies], rows, *ids,
                 note=tr("n/a means the company did not report the figure in a comparable form."))


def slug(value: str) -> str:
    """ASCII filename, safe inside a Content-Disposition header."""
    plain = unicodedata.normalize("NFKD", value).encode("ascii", "ignore").decode()
    return re.sub(r"[^A-Za-z0-9]+", "-", plain).strip("-").lower()[:80] or "report"
