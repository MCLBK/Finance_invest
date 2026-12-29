"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { AlertDialog } from "@/components/alert-dialog";
import { AnnualAccounts } from "@/components/annual-accounts";
import { Chart } from "@/components/charts";
import { CompanyLink, companyName, CoverageTag, WatchButton } from "@/components/company-bits";
import { DataTable, Pager } from "@/components/data-table";
import { useFocus, useSession } from "@/components/session";
import { Button, Empty, ErrorNote, Field, LinkButton, Load, Note, PageHeader, Panel, Section, Segmented, Tabs, Tag, Term, cx, textLink, useParam, useToast } from "@/components/ui";
import { api, query, useApi } from "@/lib/api";
import { ago, day, money, number, percent, ratio, tone } from "@/lib/format";
import type { CompanyDetail, Facets, ReportRow, Valuation } from "@/lib/types";
import { tr } from "@/lib/i18n";

type Financials = {
  periods: string[];
  rows: { metric: string; label: string; help: string; cells: ({ value: number; unit: string; quality: string; tag: string; source_url: string; filed_at: string | null } | null)[] }[];
};
type Prices = {
  available: boolean; reason?: string; message?: string | null; currency?: string; source?: string; quality?: string; as_of?: string; retrieved_at?: string;
  stats?: { return_pct: number; high: number; low: number; max_drawdown_pct: number; volatility_pct: number | null; average_volume: number };
  bars: { day: string; close: number; volume: number | null }[];
};

export default function CompanyPage() {
  const { id } = useParams<{ id: string }>();
  const q = useApi<CompanyDetail>(`/companies/${id}`);
  return <Load q={q} rows={10}>{(c) => <Profile c={c} />}</Load>;
}

function Profile({ c }: { c: CompanyDetail }) {
  const [tab, setTab] = useParam("tab", "overview");
  const [alerting, setAlerting] = useState(false);
  const [busy, setBusy] = useState(false);
  const { openCopilot } = useSession();
  const router = useRouter();
  const toast = useToast();
  useFocus({ companyId: c.id, label: companyName(c.name) });
  const covered = c.coverage !== "directory";
  const tabs = [{ id: "overview", label: tr("Summary") }, ...(covered ? [{ id: "financials", label: tr("Financial statements") }] : []), { id: "price", label: tr("Price and valuation") }, ...(c.coverage === "full" ? [{ id: "filings", label: tr("Filings") }] : [])];
  const report = async () => {
    setBusy(true);
    try { router.push(`/reports/${(await api<ReportRow>("/reports", { body: { kind: "company", company_id: c.id } })).id}`); }
    catch (e) { toast((e as Error).message, "error"); setBusy(false); }
  };
  return (
    <>
      <PageHeader title={<span className="flex flex-wrap items-center gap-3">{companyName(c.name)}<CoverageTag coverage={c.coverage} /></span>} actions={<>
        <WatchButton key={String(c.watched)} id={c.id} watched={c.watched} />
        {covered && <Button onClick={() => setAlerting(true)}>{tr("Set an alert")}</Button>}
        <LinkButton href={`/compare?ids=${[c.id, ...c.peers.slice(0, 2).map((p) => p.id)].join(",")}`}>{tr("Compare")}</LinkButton>
        {covered && <Button variant="primary" busy={busy} onClick={report}>{tr("Create report")}</Button>}
      </>}>{tr("{0} on {1}. {2}.", c.ticker, c.exchange, [c.sector, c.country].filter(Boolean).map((x) => tr(x)).join(", "))}</PageHeader>
      <Tabs label={tr("Company sections")} tabs={tabs} value={tabs.some((t) => t.id === tab) ? tab : "overview"} onChange={(t) => setTab(t)} />
      {tab === "financials" && covered ? <Statements id={c.id} /> : tab === "price" ? <Price c={c} /> : tab === "filings" && c.coverage === "full" ? <Filings id={c.id} />
        : <Summary c={c} onAsk={() => openCopilot(tr("What are the main financial risks of this company?"))} />}
      {alerting && <AlertDialog company={c} onClose={() => setAlerting(false)} />}
    </>
  );
}

function Figure({ label, help, value, sub }: { label: string; help?: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="py-3.5 pr-4">
      <dt className="text-[13px] text-muted">{help ? <Term help={help}>{label}</Term> : label}</dt>
      <dd className="mt-1 text-[21px] leading-7 font-semibold tracking-tight">{value}</dd>
      {sub && <dd className="mt-0.5 text-[13px] text-muted">{sub}</dd>}
    </div>
  );
}

function Summary({ c, onAsk }: { c: CompanyDetail; onAsk: () => void }) {
  const facets = useApi<Facets>("/companies/facets");
  const annual = useApi<Financials>(c.coverage === "directory" ? null : `/companies/${c.id}/financials?frequency=annual`);
  const f = facets.data;
  const { workspace } = useSession();
  if (c.coverage === "directory")
    return (
      <div className="grid gap-10 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        {workspace ? <AnnualAccounts key={workspace.id} w={workspace} company={c} canEdit={workspace.role !== "viewer"} /> : <Empty title={tr("No financial statements are connected for this company")} action={<LinkButton href="/workspace">{tr("Create a workspace")}</LinkButton>}>{tr("{0} is listed on the {1}. Its prices and accounts are not connected. With a private workspace, you can import its published annual report and check the figures.", c.name, c.exchange)}</Empty>}
        <Identity c={c} />
      </div>
    );
  const row = (m: string) => annual.data?.rows.find((r) => r.metric === m);
  const revenue = row("revenue"), income = row("net_income");
  const periods = annual.data?.periods ?? [];
  const series = [revenue, income].filter((x) => !!x).map((r) => ({ name: r!.label, points: periods.map((p, i) => [p, r!.cells[i]?.value ?? null] as [string, number | null]).slice(-6) }));
  return (
    <div className="space-y-10">
      {c.coverage === "demo" && <Note tone="warn">{tr(c.description)}</Note>}
      {c.stale && <Note tone="warn">{tr("The latest figures held end on {0}. A newer period should have been published. Check the issuer before relying on them.", day(c.period_end))}</Note>}
      <div>
      <dl className="grid grid-cols-2 border-t-2 border-b border-ink border-b-line sm:grid-cols-3 xl:grid-cols-6">
        {(["revenue", "operating_income", "net_income", "free_cash_flow", "cash", "total_debt"] as const).map((m) => (
          <Figure key={m} label={f?.metrics[m].label ?? "\u00a0"} help={f?.metrics[m].help} value={money(c.values[m], c.currency)}
            sub={m === "revenue" ? <span className={tone(c.ratios.revenue_growth)}>{tr("{0} in a year", percent(c.ratios.revenue_growth, { signed: true }))}</span> : m === "operating_income" ? tr("{0} of revenue", percent(c.ratios.operating_margin)) : m === "net_income" ? tr("{0} of revenue", percent(c.ratios.net_margin)) : c.values[m] === undefined ? tr("Not reported") : undefined} />
        ))}
      </dl>
      <p className="mt-3 text-[13px] text-muted">{tr("{0} to {1}. Source:", c.basis, day(c.period_end))}{" "}<a href={c.source_url || undefined} target="_blank" rel="noopener noreferrer" className={c.source_url ? textLink : ""}>{tr(c.source)}</a>{c.refreshed_at && tr(", checked {0}", ago(c.refreshed_at))}.</p>
      </div>
      <div className="grid gap-x-10 gap-y-10 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-10">
          {series.length > 0 ? <Chart title={tr("Revenue and net income by fiscal year")} unit={c.currency} kind="bar" series={series} height={270} /> : annual.error ? <ErrorNote error={annual.error} /> : null}
          <Section title={tr("Peers in the same sector")} aside={<Link href={`/invest?sector=${encodeURIComponent(c.sector)}`} className={textLink}>{tr("Open in screener")}</Link>}>
            <DataTable caption={tr("Peers")} rows={[c, ...c.peers]} rowKey={(p) => p.id} initialSort={{ id: "revenue", desc: true }} columns={[
              { id: "name", label: tr("Company"), cell: (p) => (p.id === c.id ? <span className="font-medium ">{companyName(p.name)}</span> : <CompanyLink c={p} />), value: (p) => p.name },
              { id: "revenue", label: tr("Revenue"), align: "right", cell: (p) => money(p.values.revenue, p.currency), value: (p) => (p.currency === c.currency ? p.values.revenue : null) },
              { id: "growth", label: tr("Growth"), align: "right", cell: (p) => <span className={tone(p.ratios.revenue_growth)}>{percent(p.ratios.revenue_growth, { signed: true })}</span>, value: (p) => p.ratios.revenue_growth },
              { id: "om", label: tr("Operating margin"), align: "right", hide: "sm", cell: (p) => percent(p.ratios.operating_margin), value: (p) => p.ratios.operating_margin },
              { id: "roe", label: tr("Return on equity"), align: "right", hide: "md", cell: (p) => percent(p.ratios.roe), value: (p) => p.ratios.roe },
            ]} />
          </Section>
        </div>
        <div className="min-w-0 space-y-10">
          <Section title={tr("Points of attention")} aside={<button type="button" onClick={onAsk} className={textLink}>{tr("Ask about risks")}</button>}>
            {c.risks.length ? <ul className="divide-y divide-line">{c.risks.map((r) => (
              <li key={r.title} className="py-3 first:pt-0"><p className="flex items-center gap-2 font-medium">{r.title}{r.level === "high" && <Tag tone="down">{tr("High")}</Tag>}</p><p className="mt-0.5">{r.detail}</p><p className="text-[13px] text-muted">{tr("Rule: {0}", r.rule)}</p></li>
            ))}</ul> : <p className="text-muted">{tr("None of the screening thresholds is crossed for this period. This does not mean the company is free of risk.")}</p>}
          </Section>
          <Section title={tr("Ratios")}>
            <dl className="divide-y divide-line">{f && Object.entries(f.ratios).map(([k, m]) => (
              <div key={k} className="flex items-baseline justify-between gap-4 py-2"><dt><Term help={m.help}>{m.label}</Term></dt><dd className={cx(c.ratios[k] === undefined && "text-muted")}>{c.ratios[k] === undefined ? tr("Not available") : ratio(c.ratios[k], m.unit)}</dd></div>
            ))}</dl>
          </Section>
          <Identity c={c} />
        </div>
      </div>
    </div>
  );
}

function Identity({ c }: { c: CompanyDetail }) {
  const rows = [[tr("Ticker"), c.ticker], [tr("Exchange"), c.exchange], [tr("Activity"), c.industry], [tr("Sector"), tr(c.sector)], [tr("Headquarters"), c.headquarters || tr(c.country)]];
  return <Section title={tr("Identity")}><dl className="divide-y divide-line">{rows.map(([k, v]) => v && <div key={k} className="grid grid-cols-[7.5rem_1fr] gap-4 py-2"><dt className="text-muted">{k}</dt><dd>{v}</dd></div>)}</dl></Section>;
}

function Statements({ id }: { id: number }) {
  const [frequency, setFrequency] = useParam("period", "annual");
  const q = useApi<Financials>(`/companies/${id}/financials${query({ frequency })}`, { placeholderData: (p) => p });
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Segmented label={tr("Period")} value={frequency} onChange={setFrequency} options={[{ id: "annual", label: tr("Fiscal years") }, { id: "quarter", label: tr("Quarters") }]} />
        <p className="text-[13px] text-muted">{tr("Select a figure to open its filing. Figures in italics are derived, for example a fourth quarter from the full year. Per-share figures are as filed and may predate a stock split.")}</p>
      </div>
      <Load q={q} rows={12}>{(d) => !d.periods.length ? <Empty title={tr("No figures for this period type")}>{tr("This company only files annual statements in structured form.")}</Empty> : (
        <div className="relative overflow-x-auto rounded border border-line bg-surface">
          <table className="w-full text-[13px]">
            <caption className="sr-only">{tr("Financial statements by period")}</caption>
            <thead><tr className="border-b border-line-strong"><th scope="col" className="sticky left-0 bg-surface px-4 py-2.5 text-left font-medium text-muted">{tr("{0}, millions", d.rows[0]?.cells.find(Boolean)?.unit)}</th>{d.periods.map((p) => <th key={p} scope="col" className="px-3 py-2.5 text-right font-medium whitespace-nowrap text-muted">{day(p)}</th>)}</tr></thead>
            <tbody>{d.rows.map((r) => (
              <tr key={r.metric} className={cx("border-b border-line last:border-0", ["revenue", "net_income", "free_cash_flow"].includes(r.metric) && "font-medium")}>
                <th scope="row" className="sticky left-0 bg-surface px-4 py-2 text-left font-[inherit] whitespace-nowrap"><Term help={r.help}>{r.label}</Term></th>
                {r.cells.map((x, i) => (
                  <td key={d.periods[i]} className={cx("px-3 py-2 text-right whitespace-nowrap", x?.quality === "derived" && "italic")}>
                    {x ? (() => {
                      const shown = r.metric === "eps_diluted" ? number(x.value) : number(x.value / 1e6, 0);
                      const title = `${x.tag || tr("Simulated")}${x.filed_at ? tr(", filed {0}", day(x.filed_at)) : ""}`;
                      return x.source_url ? <a href={x.source_url} title={title} target="_blank" rel="noopener noreferrer" className="hover:underline">{shown}</a> : <span title={title}>{shown}</span>;
                    })() : <span className="text-muted" title={tr("Not reported")}>–</span>}
                  </td>
                ))}
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}</Load>
    </>
  );
}

const MULTIPLES: Record<string, [string, string, string]> = {
  pe: [tr("Price to earnings"), "x", tr("Market value over net income. Not meaningful for a loss-making company.")],
  ps: [tr("Price to sales"), "x", tr("Market value over revenue.")],
  pb: [tr("Price to book"), "x", tr("Market value over shareholders' equity.")],
  ev_operating_income: [tr("EV to operating income"), "x", tr("Enterprise value, which adds net debt to market value, over operating income.")],
  fcf_yield: [tr("Free cash flow yield"), "%", tr("Free cash flow as a share of market value.")],
};

function Price({ c }: { c: CompanyDetail }) {
  const [range, setRange] = useState("1Y");
  const q = useApi<Prices>(`/companies/${c.id}/prices${query({ range })}`, { placeholderData: (p) => p });
  return (
    <div className="grid gap-10 xl:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
      <div className="min-w-0">
        <Load q={q} rows={8}>{(p) => !p.available ? (
          <Empty title={tr("No price is shown for this company")} action={c.coverage === "full" && <LinkButton size="sm" href="/settings?tab=sources">{tr("See data connections")}</LinkButton>}>{p.reason} {c.coverage === "full" && tr("You can still value the company by entering a price yourself.")}</Empty>
        ) : (
          <div className="space-y-4">
            {p.quality === "simulated" && <Note tone="warn">{tr("Simulated prices for a fictional company.")}</Note>}
            {p.message && <Note tone="warn">{tr("{0} Showing the last prices received.", p.message)}</Note>}
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <p className="text-2xl font-medium">{number(p.bars.at(-1)!.close)} <span className="text-base text-muted">{p.currency}</span> <span className={cx("ml-1 text-base", tone(c.quote?.change_pct))}>{tr("{0} on the day", percent(c.quote?.change_pct, { signed: true, digits: 2 }))}</span></p>
                <p className="text-[13px] text-muted">{p.quality === "simulated" ? tr("Simulated close") : tr("End-of-day close, not real time")}{tr(", {0}. Source: {1}, received {2}.", day(p.as_of), tr(p.source!), ago(p.retrieved_at!))}</p>
              </div>
              <Segmented label={tr("Time range")} value={range} onChange={setRange} options={["1M", "3M", "6M", "1Y", "3Y", "5Y"].map((id) => ({ id, label: id }))} />
            </div>
            <Chart title={tr("Closing price")} unit={p.currency} series={[{ name: tr("Closing price"), points: p.bars.map((b) => [b.day, b.close]) }]} height={300} format={(v) => number(v)} />
            <Chart title={tr("Volume")} unit={tr("shares")} kind="bar" series={[{ name: tr("Volume"), points: p.bars.slice(-90).map((b) => [b.day, b.volume]) }]} height={110} note={p.bars.length > 90 ? tr("Last 90 sessions.") : undefined} />
            <dl className="grid grid-cols-2 border-y border-line sm:grid-cols-5">
              <Figure label={tr("Change over range")} value={<span className={tone(p.stats!.return_pct)}>{percent(p.stats!.return_pct, { signed: true })}</span>} />
              <Figure label={tr("Highest close")} value={number(p.stats!.high)} />
              <Figure label={tr("Lowest close")} value={number(p.stats!.low)} />
              <Figure label={tr("Largest fall")} help={tr("Biggest drop from a peak to a later low within the range.")} value={percent(p.stats!.max_drawdown_pct)} />
              <Figure label={tr("Volatility")} help={tr("Annualised standard deviation of daily returns. Higher means wider price swings.")} value={percent(p.stats!.volatility_pct)} />
            </dl>
            <p className="text-[13px] text-muted">{tr("Past performance does not guarantee future returns.")}</p>
          </div>
        )}</Load>
      </div>
      {c.coverage !== "directory" && <ValuationPanel c={c} />}
    </div>
  );
}

function ValuationPanel({ c }: { c: CompanyDetail }) {
  const [price, setPrice] = useState("");
  const [result, setResult] = useState<Valuation | null>(c.valuation);
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const n = Number(price.replace(",", "."));
    if (!(n > 0)) return setError(tr("Enter a price above zero."));
    setError(undefined);
    setBusy(true);
    try { setResult(await api<Valuation>(`/companies/${c.id}/valuation`, { body: { price: n } })); }
    catch (err) { setError((err as Error).message); }
    setBusy(false);
  };
  return (
    <Panel className="h-fit p-5">
      <h2 className="text-[17px]">{tr("Valuation at a given price")}</h2>
      <form onSubmit={submit} className="mt-4 grid grid-cols-[1fr_auto] items-start gap-2">
        <Field label={tr("Share price in {0}", c.currency)} error={error} hint={tr("Your own entry is used only for this calculation.")}>{(p) => <input {...p} inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} className="field" />}</Field>
        <Button type="submit" busy={busy} className="mt-[26px]">{tr("Calculate")}</Button>
      </form>
      {result && !result.available && <div className="mt-4"><Note tone="warn">{result.reason}</Note></div>}
      {result?.available && (
        <>
          <dl className="mt-4 divide-y divide-line border-t border-line">
            <div className="flex justify-between py-2"><dt className="text-muted">{tr("At a price of")}</dt><dd>{number(result.price)} {result.currency}</dd></div>
            <div className="flex justify-between py-2"><dt><Term help={tr("Share price times diluted shares.")}>{tr("Market value")}</Term></dt><dd>{money(result.market_cap, result.currency)}</dd></div>
            <div className="flex justify-between py-2"><dt><Term help={tr("Market value plus debt, less cash.")}>{tr("Enterprise value")}</Term></dt><dd>{money(result.enterprise_value, result.currency)}</dd></div>
            {Object.entries(MULTIPLES).map(([k, [label, unit, help]]) => <div key={k} className="flex justify-between py-2"><dt><Term help={help}>{label}</Term></dt><dd>{result.multiples![k] == null ? <span className="text-muted">{tr("Not meaningful")}</span> : ratio(result.multiples![k], unit)}</dd></div>)}
          </dl>
          <p className="mt-3 text-[13px] text-muted">{tr("{0}. A multiple is a comparison tool, not a target price.", result.basis)}</p>
        </>
      )}
    </Panel>
  );
}

function Filings({ id }: { id: number }) {
  const q = useApi<{ form: string; title: string; url: string; filed_at: string; report_date: string | null }[]>(`/companies/${id}/filings`);
  const [page, setPage] = useState(1);
  return (
    <Load q={q} rows={10}>{(rows) => (
      <>
        <DataTable caption={tr("Filings")} rows={rows.slice((page - 1) * 20, page * 20)} rowKey={(r) => r.url} empty={<Empty title={tr("No filing found")} />} columns={[
          { id: "filed", label: tr("Filed"), cell: (r) => <span className="whitespace-nowrap">{day(r.filed_at)}</span> },
          { id: "title", label: tr("Filing"), cell: (r) => <a href={r.url} target="_blank" rel="noopener noreferrer" className="hover:underline">{r.title}</a> },
          { id: "form", label: tr("Form"), cell: (r) => <span className="whitespace-nowrap">{r.form}</span> },
          { id: "period", label: tr("Period"), align: "right", hide: "sm", cell: (r) => day(r.report_date) },
        ]} />
        <Pager page={page} size={20} total={rows.length} unit={tr("recent filings")} onPage={setPage} />
      </>
    )}</Load>
  );
}

