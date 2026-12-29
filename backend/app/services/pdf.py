"""Renders the shared document format as a print-ready A4 PDF."""
import io
import math
from datetime import date
from pathlib import Path
from xml.sax.saxutils import escape

from reportlab.graphics.shapes import Drawing, Line, PolyLine, Rect, String
from reportlab.lib.colors import HexColor, white
from reportlab.lib.enums import TA_RIGHT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import BaseDocTemplate, CondPageBreak, Frame, KeepTogether, NextPageTemplate, PageBreak, PageTemplate, Paragraph, Spacer, Table, TableStyle
from reportlab.platypus.tableofcontents import TableOfContents

from ..config import get_settings
from ..i18n import Labels, fmt, language, tr

FONTS = Path(__file__).resolve().parent.parent / "assets" / "fonts"
for _name in ("Plex", "Plex-SemiBold"):
    pdfmetrics.registerFont(TTFont(_name, str(FONTS / f"{_name}.ttf")))
pdfmetrics.registerFontFamily("Plex", normal="Plex", bold="Plex-SemiBold", italic="Plex", boldItalic="Plex-SemiBold")

BLACK, INK, MUTED, RULE, ACCENT, WASH = (HexColor(c) for c in ("#101418", "#1D2228", "#59626B", "#D8DDE2", "#1B44C8", "#F1F3F5"))
SERIES = [HexColor(c) for c in ("#1B44C8", "#D06A00", "#00906A", "#7A3FB8", "#9A8A00")]
KIND = Labels({"fact": "Fact", "calculation": "Calculation", "interpretation": "Interpretation", "projection": "Projection", "gap": "Information gap"})
W, H = A4
MARGIN = 22 * mm
WIDTH = W - 2 * MARGIN


def _style(name, font="Plex", size=9.5, lead=14, color=INK, **kw):
    return ParagraphStyle(name, fontName=font, fontSize=size, leading=lead, textColor=color, **kw)


BODY = _style("body", spaceAfter=6)
H1 = _style("h1", "Plex-SemiBold", 17, 22, BLACK, spaceBefore=16, spaceAfter=8)
CAPTION = _style("caption", "Plex-SemiBold", 9, 12, BLACK, spaceBefore=8, spaceAfter=4)
NOTE = _style("note", size=7.8, lead=11, color=MUTED, spaceBefore=3, spaceAfter=8)
TAG = _style("tag", "Plex-SemiBold", 7.8, 14, ACCENT)
CELL = _style("cell", size=8, lead=10.5)
CELL_R = _style("cellr", size=8, lead=10.5, alignment=TA_RIGHT)
HEAD = _style("head", "Plex-SemiBold", 8, 10.5, MUTED)
HEAD_R = _style("headr", "Plex-SemiBold", 8, 10.5, MUTED, alignment=TA_RIGHT)


def _cites(ids) -> str:
    return f' <font size="7" color="#1B44C8">[{", ".join(map(str, ids))}]</font>' if ids else ""


class _Template(BaseDocTemplate):
    def __init__(self, buf, doc):
        super().__init__(buf, pagesize=A4, title=doc["title"], author=get_settings().product_name, subject=doc["subtitle"],
                         leftMargin=MARGIN, rightMargin=MARGIN, topMargin=28 * mm, bottomMargin=22 * mm)
        self.doc = doc
        frame = Frame(MARGIN, 22 * mm, WIDTH, H - 50 * mm, 0, 0, 0, 0)
        self.addPageTemplates([PageTemplate("cover", [Frame(MARGIN, 22 * mm, WIDTH, H - 60 * mm, 0, 0, 0, 0)], onPage=self._cover),
                               PageTemplate("body", [frame], onPage=self._page)])

    def afterFlowable(self, f):
        if isinstance(f, Paragraph) and f.style.name == "h1":
            key = f"h{self.seq.nextf('h')}"
            self.canv.bookmarkPage(key)
            self.canv.addOutlineEntry(f.getPlainText(), key, 0)
            self.notify("TOCEntry", (0, f.getPlainText(), self.page, key))

    def _cover(self, c, _):
        c.saveState()
        c.setFillColor(BLACK)
        c.rect(0, H - 14 * mm, W, 14 * mm, stroke=0, fill=1)
        c.setFillColor(white)
        c.setFont("Plex-SemiBold", 13)
        c.drawString(MARGIN, H - 9.5 * mm, get_settings().product_name)
        c.setFillColor(MUTED)
        c.setFont("Plex", 8)
        c.drawString(MARGIN, 14 * mm, self.doc["disclaimer"])
        c.restoreState()

    def _page(self, c, _):
        c.saveState()
        c.setStrokeColor(RULE)
        c.setLineWidth(0.5)
        c.line(MARGIN, H - 20 * mm, W - MARGIN, H - 20 * mm)
        c.line(MARGIN, 16 * mm, W - MARGIN, 16 * mm)
        c.setFillColor(MUTED)
        c.setFont("Plex", 7.8)
        title = self.doc["title"]
        c.drawString(MARGIN, H - 17 * mm, title if len(title) < 85 else title[:82] + "...")
        c.drawRightString(W - MARGIN, H - 17 * mm, self.doc["period"])
        c.drawString(MARGIN, 11 * mm, self.doc["disclaimer"])
        c.drawRightString(W - MARGIN, 11 * mm, tr("Page {0}", self.page))
        c.restoreState()


def _table(b) -> list:
    cols = len(b["columns"])
    # Prose columns read left; figures align right.
    prose = [i == 0 or any(len(str(r[i])) > 34 for r in b["rows"]) for i in range(cols)]
    data = [[Paragraph(escape(str(x)), HEAD if prose[i] else HEAD_R) for i, x in enumerate(b["columns"])]]
    data += [[Paragraph(escape(str(x)), CELL if prose[i] else CELL_R) for i, x in enumerate(r)] for r in b["rows"]]
    weight = [min(38, max(len(str(r[i])) for r in [b["columns"], *b["rows"]])) + 4 for i in range(cols)]
    t = Table(data, colWidths=[WIDTH * w / sum(weight) for w in weight], repeatRows=1)
    t.setStyle(TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "TOP"), ("LINEBELOW", (0, 0), (-1, 0), 0.8, BLACK), ("LINEBELOW", (0, 1), (-1, -1), 0.4, RULE),
        ("TOPPADDING", (0, 0), (-1, -1), 4), ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
        ("LEFTPADDING", (0, 0), (0, -1), 0), ("RIGHTPADDING", (-1, 0), (-1, -1), 0)]))
    return [CondPageBreak(40 * mm), Paragraph(escape(b["title"]) + _cites(b["sources"]), CAPTION), t,
            Paragraph(escape(b.get("note") or ""), NOTE) if b.get("note") else Spacer(1, 8)]


def nice_ticks(lo: float, hi: float, n: int = 4) -> list[float]:
    span = (hi - lo) or abs(hi) or 1
    step = 10 ** math.floor(math.log10(span / n))
    step *= next(m for m in (1, 2, 2.5, 5, 10) if span / (step * m) <= n)
    first, last = math.floor(lo / step), math.ceil(hi / step)
    return [i * step for i in range(first, last + 1)]


def _num(v: float) -> str:
    for size, s in ((1e9, "\u00a0Md"), (1e6, "\u00a0M"), (1e4, "\u00a0k")) if language() == "fr" else ((1e12, "tn"), (1e9, "bn"), (1e6, "m"), (1e4, "k")):
        if abs(v) >= size:
            return fmt(v / (1e3 if s[-1] == "k" else size), ",.4g") + s
    return fmt(v, ",.4g")


def _axis_label(x: str) -> str:
    return x[:4] if len(x) == 10 and x[4] == "-" and x.endswith("12-31") else fmt(date.fromisoformat(x), "%b %y") if len(x) == 10 and x[4] == "-" else x


def _chart(b) -> list:
    series = b["series"][:5]
    h, left, bottom = 150, 44, 20
    plot_w, plot_h = WIDTH - left - 4, h - bottom - 10
    xs = sorted({p[0] for s in series for p in s["points"]}) if b["kind"] == "line" else \
        list(dict.fromkeys(p[0] for s in series for p in s["points"]))
    values = [p[1] for s in series for p in s["points"] if p[1] is not None]
    if not values:
        return []
    lo, hi = min(values), max(values)
    if b["kind"] == "bar":
        lo, hi = min(lo, 0), max(hi, 0)
    ticks = nice_ticks(lo, hi)
    y = lambda v: bottom + (v - ticks[0]) / ((ticks[-1] - ticks[0]) or 1) * plot_h  # noqa: E731
    d = Drawing(WIDTH, h)
    for t in ticks:
        d.add(Line(left, y(t), left + plot_w, y(t), strokeColor=RULE, strokeWidth=0.4))
        d.add(String(left - 6, y(t) - 2.5, _num(t), fontName="Plex", fontSize=7, fillColor=MUTED, textAnchor="end"))
    band = plot_w / len(xs)
    pos = {x: left + band * (i + 0.5) for i, x in enumerate(xs)}
    if b["kind"] == "bar":
        bw = min(18, band * 0.7 / len(series))
        for n, s in enumerate(series):
            for x, v in s["points"]:
                if v is not None:
                    x0 = pos[x] + (n - len(series) / 2) * bw
                    d.add(Rect(x0 + 0.5, min(y(0), y(v)), bw - 1, abs(y(v) - y(0)), fillColor=SERIES[n], strokeColor=None))
        d.add(Line(left, y(0), left + plot_w, y(0), strokeColor=MUTED, strokeWidth=0.6))
    else:
        for n, s in enumerate(series):
            pts = [c for x, v in sorted(s["points"]) if v is not None for c in (pos[x], y(v))]
            if len(pts) >= 4:
                d.add(PolyLine(pts, strokeColor=SERIES[n], strokeWidth=1.5, strokeLineJoin=1, strokeLineCap=1))
    every = max(1, math.ceil(len(xs) / 9))
    for i, x in enumerate(xs):
        if i % every == 0:
            d.add(String(pos[x], 6, _axis_label(str(x)), fontName="Plex", fontSize=7, fillColor=MUTED, textAnchor="middle"))
    out = [Paragraph(f"{escape(b['title'])} <font color='#59626B' name='Plex'>({escape(b['unit'])})</font>{_cites(b['sources'])}", CAPTION)]
    if len(series) > 1:
        legend, x = Drawing(WIDTH, 14), left
        for n, s in enumerate(series):
            legend.add(Rect(x, 4, 8, 6, fillColor=SERIES[n], strokeColor=None))
            legend.add(String(x + 12, 4, s["name"], fontName="Plex", fontSize=7.5, fillColor=INK))
            x += 28 + pdfmetrics.stringWidth(s["name"], "Plex", 7.5)
        out.append(legend)
    out += [d, Paragraph(escape(b["note"]), NOTE) if b.get("note") else Spacer(1, 6)]
    return [KeepTogether(out)]


def _claims(b) -> list:
    rows = [[Paragraph(KIND[i["kind"]], TAG), Paragraph(escape(i["text"]) + _cites(i["sources"]), BODY)] for i in b["items"]]
    if not rows:
        return []
    t = Table(rows, colWidths=[27 * mm, WIDTH - 27 * mm])
    t.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP"), ("LEFTPADDING", (0, 0), (-1, -1), 0), ("RIGHTPADDING", (0, 0), (-1, -1), 0),
                           ("TOPPADDING", (0, 0), (-1, -1), 1), ("BOTTOMPADDING", (0, 0), (-1, -1), 1)]))
    return [t, Spacer(1, 6)]


def render(doc: dict) -> bytes:
    buf = io.BytesIO()
    toc = TableOfContents()
    toc.levelStyles = [_style("toc", size=9.5, lead=17)]
    toc.dotsMinLevel = -1
    generated = date.fromisoformat(doc["generated_on"])
    story = [
        Spacer(1, 42 * mm), Paragraph(escape(doc["subtitle"]), _style("sub", "Plex-SemiBold", 10, 14, ACCENT)), Spacer(1, 4 * mm),
        Paragraph(escape(doc["title"]), _style("title", "Plex-SemiBold", 28, 34, BLACK)), Spacer(1, 8 * mm),
        Paragraph(tr("Reporting period: {0}", escape(doc["period"])), BODY), Paragraph(tr("Generated on {0:%d %B %Y}", generated), BODY),
        NextPageTemplate("body"), PageBreak(), Paragraph(tr("Contents"), _style("contents", "Plex-SemiBold", 17, 24, BLACK, spaceAfter=8)), toc, PageBreak(),
    ]
    for s in doc["sections"]:
        story += [CondPageBreak(45 * mm), Paragraph(escape(s["title"]), H1)]
        for b in s["blocks"]:
            story += {"text": lambda b: [Paragraph(escape(b["text"]), BODY)], "claims": _claims, "table": _table, "chart": _chart}[b["type"]](b)
    if doc["sources"]:
        story += [CondPageBreak(45 * mm), Paragraph(tr("Sources and references"), H1)]
        for s in doc["sources"]:
            quality = {"simulated": tr(" Simulated data."), "private": tr(" Private data."), "web": tr(" Retrieved by web research.")}.get(s["quality"], "")
            link = f'<br/><font size="7.5" color="#59626B">{escape(s["url"])}</font>' if s["url"] else ""
            story.append(Paragraph(f"[{s['id']}] {escape(s['publisher'])}. {escape(s['title'])}{', ' + escape(str(s['date'])) if s['date'] else ''}.{quality}{link}", BODY))
    _Template(buf, doc).multiBuild(story)
    return buf.getvalue()
