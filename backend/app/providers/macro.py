"""Macroeconomic sources: World Bank, ECB reference rates (via Frankfurter) and FRED."""
from dataclasses import dataclass
from datetime import date, timedelta

from ..config import get_settings
from ..i18n import Labels, Translated
from .http import ProviderError, get

UEMOA = {"BEN": "Benin", "BFA": "Burkina Faso", "CIV": "Côte d'Ivoire", "GNB": "Guinea-Bissau",
         "MLI": "Mali", "NER": "Niger", "SEN": "Senegal", "TGO": "Togo"}
AREAS = {**UEMOA, "NGA": "Nigeria", "GHA": "Ghana", "KEN": "Kenya", "ZAF": "South Africa", "EGY": "Egypt",
         "MAR": "Morocco", "USA": "United States", "CHN": "China", "IND": "India", "DEU": "Germany",
         "FRA": "France", "GBR": "United Kingdom", "JPN": "Japan", "BRA": "Brazil",
         "EMU": "Euro area", "SSF": "Sub-Saharan Africa", "WLD": "World"}
REGIONS = {"UEMOA": list(UEMOA), "Africa": [*UEMOA, "NGA", "GHA", "KEN", "ZAF", "EGY", "MAR", "SSF"],
           "Major economies": ["USA", "CHN", "EMU", "DEU", "FRA", "GBR", "JPN", "IND", "BRA", "WLD"]}


@dataclass(frozen=True)
class Indicator(Translated):
    key: str
    code: str
    label: str
    unit: str
    help: str
    decimals: int = 1


WORLD_BANK = [
    Indicator("inflation", "FP.CPI.TOTL.ZG", "Inflation, consumer prices", "%",
              "Annual change in the cost of a typical basket of goods and services."),
    Indicator("gdp_growth", "NY.GDP.MKTP.KD.ZG", "Real GDP growth", "%",
              "Annual growth of output with the effect of prices removed."),
    Indicator("gdp", "NY.GDP.MKTP.CD", "GDP, current prices", "USD", "Total value added in the economy, in US dollars."),
    Indicator("gdp_per_capita", "NY.GDP.PCAP.CD", "GDP per capita", "USD", "GDP divided by population.", 0),
    Indicator("population", "SP.POP.TOTL", "Population", "people", "Mid-year resident population.", 0),
    Indicator("current_account", "BN.CAB.XOKA.GD.ZS", "Current account balance", "% of GDP",
              "Net trade, income and transfers with the rest of the world. Negative means external financing is needed."),
    Indicator("fdi", "BX.KLT.DINV.WD.GD.ZS", "Foreign direct investment, net inflows", "% of GDP",
              "Long-term equity investment entering the economy."),
    Indicator("trade", "NE.TRD.GNFS.ZS", "Trade openness", "% of GDP", "Exports plus imports relative to GDP."),
    Indicator("private_credit", "FS.AST.PRVT.GD.ZS", "Credit to the private sector", "% of GDP",
              "Depth of domestic bank and market lending to firms and households."),
    Indicator("lending_rate", "FR.INR.LEND", "Lending interest rate", "%",
              "Rate banks charge on short- and medium-term private loans."),
    Indicator("unemployment", "SL.UEM.TOTL.ZS", "Unemployment (ILO estimate)", "% of labour force",
              "Modelled estimate; under-employment is not captured."),
    Indicator("internet_users", "IT.NET.USER.ZS", "Internet users", "% of population",
              "People who used the internet in the last three months."),
    Indicator("electricity_access", "EG.ELC.ACCS.ZS", "Access to electricity", "% of population",
              "Share of population with an electricity connection."),
    Indicator("renewables", "EG.ELC.RNEW.ZS", "Renewable share of electricity", "% of output",
              "Hydro, wind, solar, biomass and geothermal share of generation."),
]
WB_BY_KEY = {i.key: i for i in WORLD_BANK}

XOF_PER_EUR = 655.957  # legal fixed parity of the CFA franc
FX_CURRENCIES = ["USD", "GBP", "JPY", "CNY", "CHF", "ZAR", "INR", "BRL"]
FX_LABELS = Labels({"EURUSD": "Euro / US dollar", "EURGBP": "Euro / pound sterling", "EURJPY": "Euro / yen",
             "EURCNY": "Euro / yuan", "EURCHF": "Euro / Swiss franc", "EURZAR": "Euro / rand",
             "EURINR": "Euro / rupee", "EURBRL": "Euro / real", "USDXOF": "US dollar / CFA franc"})

FRED = [
    Indicator("fed_funds", "DFF", "US federal funds rate", "%", "Overnight rate steered by the Federal Reserve.", 2),
    Indicator("us_10y", "DGS10", "US 10-year Treasury yield", "%", "Benchmark long-term borrowing cost.", 2),
    Indicator("brent", "DCOILBRENTEU", "Brent crude oil", "USD/barrel", "Spot price, Europe.", 2),
    Indicator("cocoa", "PCOCOUSDM", "Cocoa", "USD/tonne", "Global benchmark price, monthly.", 0),
    Indicator("cotton", "PCOTTINDUSDM", "Cotton", "US cents/lb", "Global benchmark price, monthly.", 1),
]
FRED_BY_KEY = {i.key: i for i in FRED}


@dataclass
class Obs:
    indicator: str
    area: str
    period: date
    value: float
    unit: str
    frequency: str
    quality: str
    source: str
    source_url: str


def world_bank(ind: Indicator, since: int = 2000) -> list[Obs]:
    base = f"https://api.worldbank.org/v2/country/{';'.join(AREAS)}/indicator/{ind.code}"
    page, pages, out = 1, 1, []
    while page <= pages:
        body = get(base, source="World Bank", params={"format": "json", "per_page": 1000, "page": page,
                                                      "date": f"{since}:{date.today().year}"}).json()
        if len(body) < 2 or body[1] is None:
            raise ProviderError(f"World Bank returned no data for {ind.label}.")
        pages = body[0]["pages"]
        for r in body[1]:
            if r["value"] is not None:
                out.append(Obs(ind.key, r["countryiso3code"], date(int(r["date"]), 12, 31), float(r["value"]), ind.unit,
                               "annual", "official", "World Bank, World Development Indicators",
                               f"https://data.worldbank.org/indicator/{ind.code}?locations={r['country']['id']}"))
        page += 1
    return out


def ecb_rates(days: int = 1100) -> list[Obs]:
    start = date.today() - timedelta(days=days)
    body = get(f"https://api.frankfurter.dev/v1/{start}..", source="Frankfurter (ECB rates)",
               params={"base": "EUR", "symbols": ",".join(FX_CURRENCIES)}).json()
    src = "European Central Bank reference rates (via Frankfurter)"
    url = "https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/"
    out = []
    for day, rates in body["rates"].items():
        d = date.fromisoformat(day)
        out += [Obs(f"EUR{c}", "FX", d, float(v), f"{c} per EUR", "daily", "official", src, url) for c, v in rates.items()]
        if "USD" in rates:
            out.append(Obs("USDXOF", "FX", d, XOF_PER_EUR / rates["USD"], "XOF per USD", "daily", "derived",
                           f"{src}; fixed parity of {XOF_PER_EUR} XOF per EUR", url))
    return out


def fred(ind: Indicator, since: str = "2015-01-01") -> list[Obs]:
    key = get_settings().fred_api_key
    if not key:
        raise ProviderError("FRED needs FRED_API_KEY.")
    body = get("https://api.stlouisfed.org/fred/series/observations", source="FRED",
               params={"series_id": ind.code, "api_key": key, "file_type": "json", "observation_start": since}).json()
    freq = "monthly" if ind.code.startswith("PC") else "daily"
    return [Obs(ind.key, "GLOBAL", date.fromisoformat(r["date"]), float(r["value"]), ind.unit, freq, "official",
                "FRED, Federal Reserve Bank of St. Louis", f"https://fred.stlouisfed.org/series/{ind.code}")
            for r in body["observations"] if r["value"] != "."]
