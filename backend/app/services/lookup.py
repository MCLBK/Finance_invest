"""Recognises companies, places, sectors and indicators named in free text."""
import re
import unicodedata

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models import Company
from ..providers.macro import AREAS, UEMOA

SECTOR_WORDS = {
    "Automotive & EV": r"electric vehicles?|\bevs?\b|automotive|automobile|\bcars?\b|carmaker|vehicules? electriques?",
    "Semiconductors": r"semiconductor|\bchips?\b|\bgpus?\b|artificial intelligence|\bai\b|intelligence artificielle",
    "Technology": r"software|logiciel|technolog|\bcloud\b|artificial intelligence|\bai\b|intelligence artificielle",
    "Internet & media": r"internet|social media|reseaux sociaux|streaming|advertising|publicite",
    "Commerce & retail": r"e-?commerce|retail|commerce de detail|grande distribution",
    "Banking": r"\bbank|\bbanque|bancaire|financial services|services financiers",
    "Payments": r"fintech|payment|card network|paiement",
    "Renewable energy": r"renewable|solar|wind power|clean energy|energies? renouvelables?|solaire",
    "Oil & gas": r"\boil\b|petrol|natural gas|\bgas\b|\bgaz\b",
    "Healthcare": r"health|pharma|\bdrugs?\b|\bsante\b|medicament",
    "Consumer staples": r"beverage|food|consumer staples|consumer goods|agroalimentaire|boissons|biens de consommation",
    "Industrials": r"industrials?|aerospace|machinery|logistics|\bindustriel|aeronautique|logistique",
    "Telecom": r"telecom|operateurs? mobiles?|mobile operator|telecommunication",
    "Agriculture": r"agricultur|agribusiness|palm oil|rubber|cocoa|cacao|agricole|huile de palme|caoutchouc|hevea",
    "Utilities": r"utilities|electricity distribution|water distribution|services publics|distribution d.(eau|electricite)",
}
INDICATOR_WORDS = {
    "inflation": r"inflation|consumer prices?|prix",
    "gdp_growth": r"gdp growth|economic growth|growth rate|croissance",
    "gdp": r"\bgdp\b|\bpib\b|size of the economy",
    "current_account": r"current account|compte courant",
    "fdi": r"foreign (direct )?investment|\bfdi\b|\bide\b",
    "trade": r"trade openness|exports|imports|exportations|importations|commerce exterieur",
    "private_credit": r"credit prive|credit au secteur prive|private credit|bank credit|lending to",
    "lending_rate": r"lending rate|interest rates?|taux",
    "unemployment": r"unemployment|jobless|chomage",
    "internet_users": r"internet (users|penetration)",
    "electricity_access": r"acces a l.electricite|access to electricity|electrification",
    "renewables": r"renewable share",
    "population": r"population",
}
GROUPS = {
    r"uemoa|waemu|umoa": list(UEMOA),
    r"west africa|afrique de l.ouest": [*UEMOA, "NGA", "GHA"],
    r"sub-?saharan": ["SSF"],
    r"\bafrica\b|\bafrican\b|\bafrique\b": ["SSF", "NGA", "ZAF", "EGY", "KEN", "MAR", "CIV", "BEN"],
    r"euro ?zone|euro area|europe": ["EMU", "DEU", "FRA"],
}
ALIASES = {"ivory coast": "CIV", "cote d'ivoire": "CIV", "usa": "USA", "u.s.": "USA", "united states": "USA",
           "american": "USA", "uk": "GBR", "britain": "GBR", "chinese": "CHN", "beninese": "BEN", "global": "WLD",
           "worldwide": "WLD", "etats-unis": "USA", "allemagne": "DEU", "chine": "CHN", "royaume-uni": "GBR", "japon": "JPN", "bresil": "BRA", "inde": "IND",
                   "maroc": "MAR", "egypte": "EGY",
           "afrique du sud": "ZAF", "guinee-bissau": "GNB", "mondial": "WLD", "monde": "WLD"}
_SUFFIX = re.compile(r"\b(inc|corp|corporation|co|company|ltd|limited|plc|se|nv|n v|sa|holding|holdings|group|de|com|"
                     r"platforms|motors|the|international|adr|cl a|new)\b|\([^)]*\)|/[a-z]+/?|[.,&]")


def fold(text: str) -> str:
    text = unicodedata.normalize("NFKD", text.replace("’", "'"))
    return "".join(c for c in text if not unicodedata.combining(c)).lower()


def short_name(name: str) -> str:
    return re.sub(r"\s+", " ", _SUFFIX.sub(" ", fold(name))).strip()


def find_companies(db: Session, question: str) -> list[Company]:
    q = fold(question)
    caps = set(re.findall(r"\b[A-Z][A-Z\-]{0,9}\b", question))
    hits = []
    for c in db.scalars(select(Company)):
        core = short_name(c.name)
        m = re.search(rf"\b{re.escape(core)}\b", q) if len(core) > 2 else None
        # One-letter tickers and tickers that are ordinary words are matched by name only.
        ticker = len(c.ticker) > 1 and c.ticker in caps and c.ticker not in {"IT", "GE", "EV", "AI", "ALL"}
        brand = {"GOOGL": "google", "META": "facebook", "F": "ford", "GM": "general motors", "KO": "coca-cola",
                 "TM": "toyota", "TSM": "tsmc", "AMD": r"\bamd\b", "GE": "general electric", "JPM": "jpmorgan"}.get(c.ticker)
        b = re.search(brand, q) if brand else None
        if m or ticker or b:
            pos = m.start() if m else b.start() if b else q.find(c.ticker.lower())
            hits.append((pos, c))
    return [c for _, c in sorted(hits, key=lambda h: h[0])]


def unknown_names(db: Session, question: str) -> list[str]:
    """Names in a comparison that match no covered company, so they can be reported as missing."""
    m = re.search(r"\b(?:compare|comparer|comparez)\b(.+)|(.+\b(?:vs\.?|versus)\b.+)", question, re.I | re.S)
    if not m:
        return []
    listing = re.split(r"\b(?:based on|in terms|on their|by their|over the|using|since|selon|sur)\b", m[1] or m[2], maxsplit=1)[0]
    out = []
    for part in re.split(r",|\bvs\.?(?=\s)|\b(?:and|versus|with|to|et|avec)\b", listing):
        name = part.strip(" .?!:;'\"")
        words = name.split()
        proper = len(words) > 1 and all(w[0].isupper() for w in words)  # "Quill Foods" is a name, "Solar power" a sector
        if name[:1].isupper() and len(words) <= 4 and not (find_companies(db, name) or find_areas(name) or (find_sectors(name) and not proper)):
            out.append(name[:60])
    return list(dict.fromkeys(out))[:5]


def find_areas(question: str) -> list[str]:
    q, out = fold(question), []
    for code, name in AREAS.items():
        # "Niger" must not match "Nigeria", nor "Guinea-Bissau" plain "Guinea".
        if re.search(rf"\b{re.escape(fold(name))}\b", q):
            out.append(code)
    out += [code for word, code in ALIASES.items() if re.search(rf"(?<!\w){re.escape(word)}(?!\w)", q)]
    for rx, codes in GROUPS.items():
        if re.search(rx, q) and not (codes[0] == "SSF" and out and rx.startswith(r"\bafrica") ):
            out += codes
            break
    return list(dict.fromkeys(out))


def find_sectors(question: str) -> list[str]:
    q = fold(question)
    return [s for s, rx in SECTOR_WORDS.items() if re.search(rx, q)]


def find_indicators(question: str) -> list[str]:
    q = fold(question)
    out = [k for k, rx in INDICATOR_WORDS.items() if re.search(rx, q)]
    return [k for k in out if not (k == "gdp" and "gdp_growth" in out)]
