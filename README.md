# Cadran

Financial and market intelligence: company filings, economic indicators, market research and private workspace analysis. "Cadran" is a working name, set in `backend/app/config.py` (`product_name`) and `frontend/src/components/session.tsx` (`PRODUCT`).

## Run it locally

Needs Python 3.12+ and Node 22+. SQLite is used by default, and no key is required.

```bash
cd backend
python -m venv .venv
.venv/Scripts/pip install -r requirements-dev.txt    # .venv/bin/pip on macOS and Linux
.venv/Scripts/python -m alembic upgrade head
.venv/Scripts/python -m uvicorn app.main:app --port 8000 --timeout-keep-alive 75
```

```bash
cd frontend
npm install
npm run dev        # or: npm run build && npm start
```

Open http://localhost:3000 and create an account. The first start downloads filings, indicators, rates and announcements, which takes a few minutes. Settings, Data sources shows progress.

Tests: `python -m pytest` and `ruff check app tests` in `backend`, `npm run typecheck` in `frontend`. Tests use SQLite; set `TEST_DATABASE_URL` to an empty, disposable PostgreSQL database to run them there. It is dropped and recreated.

`docker compose up --build` starts PostgreSQL, the API, a worker and the web app. Read the comments at the top of `docker-compose.yml` first.

## Deploy for free

`render.yaml` runs the site and the API in one free [Render](https://render.com/docs/free) service. The database is a free [Neon](https://neon.com/pricing) project, because Render's own free database expires after 30 days.

1. In Neon, create a project in the Frankfurt region and copy its connection string (`postgresql://…`).
2. In Render, choose New, Blueprint, and connect this repository.
3. Paste the connection string in `DATABASE_URL`, enter a contact address in `SEC_USER_AGENT`, and apply.

Limits, as published in December 2026:

- The service sleeps after 15 minutes without visits. The next visit takes a minute or more.
- Uploaded documents are kept in the database, which is limited to 1 GB in total.
- Neon's free database has a monthly compute allowance, and Render says not to use free services for production.
- With a custom domain, set `ALLOWED_ORIGINS` to its full `https://` address.

## Deploy on paid plans

`deploy/render-paid.yaml` describes the site, a private API with a disk for documents, and PostgreSQL. All three use paid plans.

1. In Render, choose New, Blueprint, connect this repository and set Blueprint Path to `deploy/render-paid.yaml`.
2. Enter `SEC_USER_AGENT` (a contact address) and, if you have one, `ANTHROPIC_API_KEY`.
3. Apply, then open the `cadran-web` address. The first data download takes a few minutes.

- **Custom domain:** add it to `cadran-web`, then set `ALLOWED_ORIGINS` to its full `https://` address on `cadran-api`. Without this, signed-in users on that domain get "Request origin is not allowed".
- **More keys:** add price and FRED keys on `cadran-api`, in Environment.
- **Site cannot reach the API:** its address is compiled in, so redeploy `cadran-web` after the API exists.
- **One API instance only:** the disk and the rate limits depend on it. Updates cause a few seconds of downtime.

## Optional connections

Copy `backend/.env.example` to `backend/.env`.

| Setting | Enables | Without it |
|---|---|---|
| `ANTHROPIC_API_KEY` | Written analysis, web research, conversational assistant | Fixed rules over stored data, labelled as such |
| `TWELVE_DATA_API_KEY` or `ALPHA_VANTAGE_API_KEY` | End-of-day share prices | No price is shown for real companies; users can enter one to value a company |
| `FRED_API_KEY` | US rates, oil, cocoa, cotton | The page explains what is missing |
| `SEC_USER_AGENT` | A contact address, which the SEC asks automated clients to give | A generic client name |

The assistant uses Claude Opus 5.6, which requires 30-day data retention at Anthropic. Questions and the evidence needed to answer them, including workspace figures, are sent there once a key is set.

## Architecture

```
frontend/src/app          screens, one folder per module
frontend/src/components   design system, charts, report renderer, assistant panel
backend/app/providers     one adapter per external source; no business logic
backend/app/services      ingestion, ratios, research, corporate analysis, reports, PDF, alerts
backend/app/ai            model client, tools, rule-based router
backend/app/api           HTTP endpoints, validation, access control
```

- **One document format.** Research, reports, assistant answers and PDFs share the same blocks. Each statement is a fact, calculation, interpretation, projection or information gap, with numbered sources.
- **The model does not supply figures from memory.** It calls the same tools as the rule-based engine, and citations it did not receive are removed.
- **Jobs live in the database.** The `reports` table is the queue, so there is no broker to run. Rate limits are kept in memory per process; add Redis before running several API instances.
- **Workspace isolation.** Every workspace route resolves membership and role first, and answers 404 to outsiders. Tests try the read, delete and assistant routes from another tenant.
- **Annual accounts.** `services/statements.py` reads SYSCOHADA statements by their reference (XB, XI, BZ…) and published reports by their wording. It only proposes: a member confirms each figure, which then keeps its document, page and whether it was corrected by hand. Figures, including those of BRVM companies, stay in the workspace that confirmed them.
- **Two languages.** English source text is the key; French is in `frontend/src/lib/fr.ts` and `backend/app/locales/fr.py`. The choice is kept in the `cadran_lang` cookie, which the API also reads. A report keeps the language it was written in.
- **Demo data.** `DEMO_MODE` adds three fictional companies with simulated prices. Real companies never receive simulated figures.

## Data sources

In use: SEC EDGAR, World Bank, ECB rates through Frankfurter, and the RSS feeds of the BCEAO, ECB, Federal Reserve, WTO and SEC.

Price providers, checked in December 2026. Confirm terms and prices with the provider before going live.

| Provider | Free plan | Commercial display | Status |
|---|---|---|---|
| [Twelve Data](https://twelvedata.com/pricing) | 8 credits a minute, 800 a day | Business plans only | Adapter written |
| [Alpha Vantage](https://www.alphavantage.co/premium) | 25 requests a day | Contact their sales team | Adapter written |
| [Financial Modeling Prep](https://site.financialmodelingprep.com/api/pricing-md) | 250 calls a day | Separate agreement | Not integrated |
| [Finnhub](https://finnhub.io/pricing) | About 60 calls a minute, personal use | Terms not confirmed | Not integrated |
| Polygon | Reported as 5 calls a minute | Terms not confirmed | Not integrated |
| Yahoo Finance | No official public API | Not suitable | Rejected |
| [BRVM](https://www.brvm.org/en/delayed-data-feed) | None found | Sells delayed and real-time feeds; no public tariff found | Listing directory only |

Free plans suit evaluation, not a commercial product. A new price provider implements the adapter interface in `backend/app/providers/prices.py`.

## Known limits

- No email is sent. Invitation links are copied by hand, and there is no password reset yet.
- Document search is lexical (BM25), not based on embeddings.
- BRVM companies have no prices. Their accounts appear only after a workspace imports a published report.
- Annual accounts cannot be read from scanned PDFs; figures can then be typed. They are not yet used by the assistant or in PDF reports.
- Company statements cover SEC registrants only. Some issuers do not tag every line, and those figures show as not reported.
- Forecasts are linear and ignore seasonality.

## Next steps

1. Email delivery for password reset, invitations and alerts.
2. A licensed price feed, then BRVM data under agreement.
3. Embedding search for long documents.
4. Shared rate limiting and error monitoring for several instances.
