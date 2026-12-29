"""Interface language of the server's text.

English source text is the key. `tr` translates it for the current request or job, and writes
numbers and dates the way the reader expects. Text without a translation stays in English.
"""
import re
from contextlib import contextmanager
from contextvars import ContextVar
from datetime import date
from functools import lru_cache
from string import Formatter

from .locales.fr import FR

LANGUAGES = ("en", "fr")
COOKIE = "cadran_lang"
_current: ContextVar[str] = ContextVar("language", default="en")
_MONTHS = "janvier février mars avril mai juin juillet août septembre octobre novembre décembre".split()
_SHORT = "janv. févr. mars avr. mai juin juil. août sept. oct. nov. déc.".split()
_NBSP = "\u00a0"


def language() -> str:
    return _current.get()


def set_language(value: str | None) -> None:
    _current.set(value if value in LANGUAGES else "en")


@contextmanager
def using(value: str | None):
    token = _current.set(value if value in LANGUAGES else "en")
    try:
        yield
    finally:
        _current.reset(token)


def fmt(value, spec: str = "") -> str:
    """format(), with French separators and month names when the reader uses French."""
    if language() != "fr" or isinstance(value, (str, bool)) or value is None:
        return format(value, spec)
    if isinstance(value, date):
        spec = spec.replace("%B", _MONTHS[value.month - 1]).replace("%b", _SHORT[value.month - 1])
        return format(value, spec) if spec else value.isoformat()
    if isinstance(value, (int, float)):
        return format(value, spec).replace(",", _NBSP).replace(".", ",").replace("%", f"{_NBSP}%")
    return format(value, spec)


class _Localised(Formatter):
    def format_field(self, value, format_spec):
        return fmt(value, format_spec)


def tr(text: str, *args) -> str:
    found = FR.get(text, text) if language() == "fr" else text
    return _Localised().vformat(found, args, {}) if args else found


class Labels(dict):
    """A table of labels, or of tuples of labels, translated when read."""

    def __getitem__(self, key):
        return _deep(super().__getitem__(key))

    def get(self, key, default=None):
        return self[key] if key in self else default

    def values(self):
        return [self[k] for k in self]

    def items(self):
        return [(k, self[k]) for k in self]


def _deep(v):
    return tr(v) if isinstance(v, str) else tuple(_deep(x) for x in v) if isinstance(v, tuple) else v


class Translated:
    """Mixin for dataclasses whose descriptive fields are shown to readers."""

    def __getattribute__(self, name):
        value = super().__getattribute__(name)
        return tr(value) if name in ("label", "help", "unit", "why", "implications") else value


# Text written by background jobs is stored in English and recognised by its pattern when shown.
STORED = (
    "{0} observations", "{0} observations; {1} indicators unavailable", "{0} daily rates to {1}", "{0} new of {1} items",
    "{0} companies refreshed", "{0} followed companies refreshed", "{0} rows, {1} to {2}", "{0} pages, searchable",
    "{0} closed above {1} {2}", "{0} closed below {1} {2}", "{0} closed above {1} {2} (simulated price)", "{0} closed below {1} {2} (simulated price)",
    "Close of {0} on {1}. Source: {2}.", "Form {0} filed on {1}.", "{0} is above {1}", "{0} is below {1}",
    "Latest value {0} {1} for {2}. Source: {3}.", "New filing from {0}", "{0} closes above {1}", "{0} closes below {1}", "Announcements: {0}",
    "Quarterly report for {0}", "Annual report for {0}", "Annual accounts {0}",
    "{0} above {1}", "{0} below {1}", "{0} is unavailable ({1}).", "{0} returned an unreadable feed.", "Page {0}",
    "Report ready: {0}", "Report failed: {0}",
    "Fiscal year to {0}", "Trailing 12 months to {0}",
    "String should have at least {0} characters", "String should have at most {0} characters", "String should have at least {0} character",
    "Input should be greater than {0}", "Input should be greater than or equal to {0}", "Input should be less than {0}", "Input should be less than or equal to {0}",
)
_EN_MONTHS = {m: i for i, m in enumerate("Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split())}


@lru_cache
def _patterns():
    out = []
    for key in sorted(STORED, key=lambda k: -len(re.sub(r"\{\d\}", "", k))):
        out.append((re.compile(re.sub(r"\\\{\d\\\}", "(.+?)", re.escape(key)) + r"\Z", re.S), key))
    return out


def shown(text: str | None) -> str:
    """Translates stored text: an exact entry first, then the known patterns."""
    if not text or language() != "fr":
        return text or ""
    if text in FR:
        return FR[text]
    for rx, key in _patterns():
        if (m := rx.match(text)) and key in FR:
            return FR[key].format(*(_value(g) for g in m.groups()))
    return text


def filing_title(title: str) -> str:
    """"Current report: Results of operations, Other event", one part at a time."""
    head, sep, items = title.partition(": ")
    return title if language() != "fr" else tr(head) + (f"{_NBSP}: " + ", ".join(tr(i) for i in items.split(", ")) if sep else "")


def _value(raw: str) -> str:
    if re.fullmatch(r"[+-]?[\d,]+(\.\d+)?", raw):
        return raw.replace(",", _NBSP).replace(".", ",")
    head, sep, rest = raw.partition(": ")
    if sep and rest in FR:  # "Benin: Inflation, consumer prices"
        return f"{FR.get(head, head)}{_NBSP}: {FR[rest]}"
    for i in (m.start() for m in re.finditer(", ", raw)):  # "Inflation, consumer prices, Benin"
        if raw[:i] in FR and raw[i + 2:] in FR:
            return f"{FR[raw[:i]]}, {FR[raw[i + 2:]]}"
    return re.sub(r"\b(" + "|".join(_EN_MONTHS) + r") (?=\d{4}\b)", lambda m: _SHORT[_EN_MONTHS[m[1]]] + " ", FR.get(raw, raw))
