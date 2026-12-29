"""Topic rules for official announcements and the transmission channels they imply.

This is a published rule set, not a model: the interface labels its output as a
general economic channel, never as a verified consequence of one announcement.
"""
import re
from dataclasses import dataclass

from ..i18n import Translated


@dataclass(frozen=True)
class Topic(Translated):
    label: str
    keywords: str  # regular expression, English and French
    why: str
    sectors: tuple[str, ...]
    implications: str


TOPICS: dict[str, Topic] = {
    "rates": Topic(
        "Interest rates", r"interest rate|policy rate|monetary policy|federal funds|fomc|rate decision|discount rate|"
        r"taux directeur|taux d.int[ée]r[êe]t|politique mon[ée]taire|refinancement|appel d.offres",
        "Policy rates set the cost of borrowing for banks, firms and households.",
        ("Banking", "Renewable energy", "Automotive & EV", "Industrials"),
        "Higher rates tend to lift bank lending margins while weighing on indebted and capital-intensive businesses; lower rates work the other way."),
    "inflation": Topic(
        "Inflation", r"inflation|consumer price|price stability|purchasing power|prix [àa] la consommation",
        "Inflation erodes purchasing power and steers central bank decisions.",
        ("Commerce & retail", "Consumer staples", "Industrials"),
        "Companies able to pass on costs protect their margins; retailers and import-dependent firms are more exposed."),
    "currency": Topic(
        "Exchange rates", r"exchange rate|currenc(y|ies)|foreign exchange|digital euro|r[ée]serves de change|taux de change|\bdevises\b",
        "Exchange rates change import costs, export competitiveness and the weight of foreign debt.",
        ("Oil & gas", "Consumer staples", "Technology"),
        "For UEMOA economies, a stronger dollar raises the cost of fuel and dollar debt because the CFA franc follows the euro."),
    "banking": Topic(
        "Banking regulation", r"\bbanks?\b|capital requirement|supervis|stress test|prudential|\bbanques?\b|[ée]tablissements? de cr[ée]dit|bancaire",
        "Prudential rules determine how much banks can lend and distribute.",
        ("Banking",),
        "Tighter requirements limit distributions and lending capacity but improve resilience."),
    "payments": Topic(
        "Payments and fintech", r"payment|stablecoin|crypto|fintech|tokeni|paiement|mon[ée]tique|monnaie [ée]lectronique",
        "Payment rules shape competition between banks, card networks, telecom operators and fintechs.",
        ("Payments", "Banking", "Telecom", "Technology"),
        "New rules can open markets to entrants or raise compliance costs for incumbents."),
    "trade": Topic(
        "International trade", r"\btrade\b|tariff|export|import|dispute|subsid|commerce ext[ée]rieur|douan",
        "Trade rules affect supply chains, input costs and market access.",
        ("Semiconductors", "Automotive & EV", "Industrials", "Agriculture"),
        "Restrictions favour domestic producers and penalise businesses with long cross-border supply chains."),
    "markets": Topic(
        "Securities markets", r"securities|investor|disclosure|enforcement|fraud|exchange act|fund|march[ée] financier|titres publics|obligations",
        "Market rules affect listing costs, disclosure and investor protection.",
        ("Banking", "Technology"),
        "Changes are usually gradual and matter most to asset managers, brokers and issuers."),
    "growth": Topic(
        "Growth and activity", r"economic outlook|gdp|growth|recession|economic activity|employment|croissance|conjoncture|activit[ée] [ée]conomique",
        "The pace of activity drives demand, tax receipts and credit quality.",
        ("Banking", "Industrials", "Commerce & retail"),
        "Cyclical sectors respond first; defensive sectors such as healthcare and staples are less sensitive."),
}
_COMPILED = {k: re.compile(t.keywords, re.I) for k, t in TOPICS.items()}


def classify(text: str) -> list[str]:
    return [k for k, rx in _COMPILED.items() if rx.search(text)]
