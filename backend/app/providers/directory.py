"""Companies covered at first launch.

CIK numbers identify SEC registrants; name, exchange and address are read from the
SEC when ingested. Sector is our own grouping, used for peer comparison.
"""

SEC_COMPANIES: dict[str, list[tuple[str, int]]] = {
    "Technology": [("AAPL", 320193), ("MSFT", 789019), ("ORCL", 1341439), ("CRM", 1108524), ("SAP", 1000184)],
    "Semiconductors": [("NVDA", 1045810), ("AVGO", 1730168), ("AMD", 2488), ("INTC", 50863), ("TSM", 1046179),
                       ("ASML", 937966)],
    "Internet & media": [("GOOGL", 1652044), ("META", 1326801), ("NFLX", 1065280)],
    "Commerce & retail": [("AMZN", 1018724), ("WMT", 104169), ("COST", 909832), ("BABA", 1577552), ("JMIA", 1756708)],
    "Automotive & EV": [("TSLA", 1318605), ("GM", 1467858), ("F", 37996), ("RIVN", 1874178), ("LCID", 1811210),
                        ("NIO", 1736541), ("TM", 1094517)],
    "Banking": [("JPM", 19617), ("BAC", 70858), ("GS", 886982)],
    "Payments": [("V", 1403161), ("MA", 1141391)],
    "Renewable energy": [("FSLR", 1274494), ("ENPH", 1463101), ("SEDG", 1419612), ("RUN", 1469367), ("NEE", 753308)],
    "Oil & gas": [("COP", 1163165), ("CVX", 93410), ("KOS", 1509991)],
    "Healthcare": [("JNJ", 200406), ("PFE", 78003), ("LLY", 59478), ("NVO", 353278)],
    "Consumer staples": [("KO", 21344), ("PEP", 77476)],
    "Industrials": [("BA", 12927), ("CAT", 18230), ("GE", 40545)],
    "Telecom": [("VZ", 732712), ("T", 732717), ("IHS", 1876183)],
}

# The SEC registers most names in capitals; these are the usual spellings.
NAMES = {
    "AAPL": "Apple", "MSFT": "Microsoft", "ORCL": "Oracle", "CRM": "Salesforce", "SAP": "SAP SE", "NVDA": "NVIDIA", "AVGO": "Broadcom",
    "AMD": "Advanced Micro Devices", "INTC": "Intel", "TSM": "Taiwan Semiconductor Manufacturing", "ASML": "ASML Holding", "GOOGL": "Alphabet",
    "META": "Meta Platforms", "NFLX": "Netflix", "AMZN": "Amazon.com", "WMT": "Walmart", "COST": "Costco Wholesale", "BABA": "Alibaba Group",
    "JMIA": "Jumia Technologies", "TSLA": "Tesla", "GM": "General Motors", "F": "Ford Motor", "RIVN": "Rivian Automotive", "LCID": "Lucid Group",
    "NIO": "NIO", "TM": "Toyota Motor", "JPM": "JPMorgan Chase", "BAC": "Bank of America", "GS": "Goldman Sachs Group", "V": "Visa",
    "MA": "Mastercard", "FSLR": "First Solar", "ENPH": "Enphase Energy", "SEDG": "SolarEdge Technologies", "RUN": "Sunrun",
    "NEE": "NextEra Energy", "COP": "ConocoPhillips", "CVX": "Chevron", "KOS": "Kosmos Energy", "JNJ": "Johnson & Johnson", "PFE": "Pfizer",
    "LLY": "Eli Lilly", "NVO": "Novo Nordisk", "KO": "Coca-Cola", "PEP": "PepsiCo", "BA": "Boeing", "CAT": "Caterpillar", "GE": "GE Aerospace",
    "VZ": "Verizon Communications", "T": "AT&T", "IHS": "IHS Holding",
}

# Listing identity only. BRVM market data is licensed; figures are not reproduced here.
BRVM_COMPANIES = [
    ("SNTS", "Sonatel", "Senegal", "Telecom", "Telecommunications operator"),
    ("ORAC", "Orange Côte d'Ivoire", "Côte d'Ivoire", "Telecom", "Telecommunications operator"),
    ("ONTBF", "Onatel Burkina Faso", "Burkina Faso", "Telecom", "Telecommunications operator"),
    ("ETIT", "Ecobank Transnational Incorporated", "Togo", "Banking", "Pan-African banking group"),
    ("SGBC", "Société Générale Côte d'Ivoire", "Côte d'Ivoire", "Banking", "Commercial bank"),
    ("SIBC", "Société Ivoirienne de Banque", "Côte d'Ivoire", "Banking", "Commercial bank"),
    ("BOAB", "Bank of Africa Bénin", "Benin", "Banking", "Commercial bank"),
    ("BICB", "Banque Internationale pour l'Industrie et le Commerce", "Benin", "Banking", "Commercial bank"),
    ("LNBB", "Loterie Nationale du Bénin", "Benin", "Leisure", "Lottery operator"),
    ("CBIBF", "Coris Bank International", "Burkina Faso", "Banking", "Commercial bank"),
    ("NTLC", "Nestlé Côte d'Ivoire", "Côte d'Ivoire", "Consumer staples", "Food products"),
    ("PALC", "Palm Côte d'Ivoire", "Côte d'Ivoire", "Agriculture", "Palm oil production"),
    ("SPHC", "SAPH", "Côte d'Ivoire", "Agriculture", "Natural rubber production"),
    ("TTLC", "TotalEnergies Marketing Côte d'Ivoire", "Côte d'Ivoire", "Oil & gas", "Fuel distribution"),
    ("CIEC", "Compagnie Ivoirienne d'Électricité", "Côte d'Ivoire", "Utilities", "Electricity distribution"),
    ("SDCC", "SODECI", "Côte d'Ivoire", "Utilities", "Water distribution"),
]

# ticker, name, sector, currency, first price, drift, volatility, first-year revenue, growth, net margin
DEMO_COMPANIES = [
    ("DEMO-HTL", "Harmattan Telecom (fictional)", "Telecom", "USD", 42.0, 0.09, 0.22, 3.2e9, 0.07, 0.16),
    ("DEMO-LGN", "Lagune Logistics (fictional)", "Industrials", "USD", 18.5, 0.04, 0.30, 1.1e9, 0.05, 0.06),
    ("DEMO-SOL", "Sahel Solar (fictional)", "Renewable energy", "USD", 11.2, 0.14, 0.42, 4.6e8, 0.24, 0.04),
]
