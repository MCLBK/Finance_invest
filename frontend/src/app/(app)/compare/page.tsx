"use client";

import { X } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { Chart } from "@/components/charts";
import { CompanyPicker, CoverageTag, PriceCell } from "@/components/company-bits";
import { useSession } from "@/components/session";
import { Button, Empty, Load, Note, PageHeader, Term, cx, useParam } from "@/components/ui";
import { query, useApi } from "@/lib/api";
import { day, money, ratio } from "@/lib/format";
import type { Company, Facets, Risk } from "@/lib/types";
import { tr } from "@/lib/i18n";

type Compared = Company & { risks: Risk[]; history: { year: number; revenue: number; unit: string; operating_margin: number | null }[] };
const AMOUNTS = ["revenue", "operating_income", "net_income", "free_cash_flow", "cash", "total_debt"];
// Only ratios where one direction is generally preferable get a marker.
const BEST: Record<string, 1 | -1> = { revenue_growth: 1, revenue_cagr_3y: 1, gross_margin: 1, operating_margin: 1, net_margin: 1, fcf_margin: 1, roe: 1, roa: 1, debt_to_equity: -1 };

export default function ComparePage() {
  const [raw, setRaw] = useParam("ids");
  const { openCopilot } = useSession();
  const ids = [...new Set(raw.split(",").filter((x) => /^\d+$/.test(x)))].slice(0, 5);
  const facets = useApi<Facets>("/companies/facets");
  const q = useApi<{ companies: Compared[] }>(ids.length ? `/compare${query({ ids })}` : null, { placeholderData: (p) => p });
  const set = (next: string[]) => setRaw(next.join(","));
  return (
    <>
      <PageHeader title={tr("Compare companies")} actions={(q.data?.companies.length ?? 0) > 1 && ids.length > 1 && <Button onClick={() => openCopilot(tr("Compare {0} based on their latest results", q.data!.companies.map((c) => c.name).join(tr(" and "))))}>{tr("Ask for an analysis")}</Button>}>{tr("Up to five companies side by side, on their latest reported figures.")}</PageHeader>
      {ids.length < 5 && <div className="mb-6 max-w-md"><CompanyPicker label={tr("Add a company")} placeholder={tr("Add a company by name or ticker")} exclude={ids.map(Number)} onPick={(c) => set([...ids, String(c.id)])} /></div>}
      {!ids.length ? <Empty title={tr("Choose at least two companies")}>{tr("Ratios can be compared across currencies. Amounts stay in each company's reporting currency.")}</Empty>
        : <Load q={q} rows={14}>{(d) => <Table companies={d.companies.filter((c) => ids.includes(String(c.id)))} facets={facets.data} remove={(id) => set(ids.filter((x) => x !== String(id)))} />}</Load>}
    </>
  );
}

function Table({ companies, facets, remove }: { companies: Compared[]; facets?: Facets; remove: (id: number) => void }) {
  if (!companies.length) return <Empty title={tr("These companies could not be found")} />;
  const currencies = new Set(companies.map((c) => c.currency).filter(Boolean));
  const row = (key: string, label: ReactNode, cells: ReactNode[]) => (
    <tr key={key} className="border-b border-line"><th scope="row" className="sticky left-0 bg-bg py-2.5 pr-4 text-left font-normal">{label}</th>{cells.map((c, i) => <td key={companies[i].id} className="px-3 py-2.5 text-right">{c}</td>)}</tr>
  );
  const group = (label: string) => <tr key={label}><th scope="colgroup" colSpan={companies.length + 1} className="border-b border-line-strong pt-7 pb-2 text-left text-[17px] font-medium">{label}</th></tr>;
  const best = (key: string) => {
    const direction = BEST[key], values = companies.map((c) => c.ratios[key]).filter((v) => v !== undefined);
    return direction && values.length > 1 ? (direction === 1 ? Math.max(...values) : Math.min(...values)) : null;
  };
  const withHistory = companies.filter((c) => c.history.length > 1);
  return (
    <div className="space-y-10">
      {currencies.size > 1 && <Note tone="warn">{tr("These companies report in different currencies ({0}). Compare amounts with care. Ratios and growth are comparable.", [...currencies].join(", "))}</Note>}
      <div className="relative overflow-x-auto">
        <table className="w-full text-[13px]" style={{ minWidth: `${11 + companies.length * 9}rem` }}>
          <caption className="sr-only">{tr("Company comparison")}</caption>
          <thead><tr className="border-b border-line-strong align-bottom"><td className="sticky left-0 w-48 bg-bg" />{companies.map((c) => (
            <th key={c.id} scope="col" className="px-3 pb-3 text-right font-normal">
              <button type="button" onClick={() => remove(c.id)} aria-label={tr("Remove {0}", c.name)} className="mb-1 rounded p-1 text-muted hover:bg-sunken hover:text-ink"><X size={14} /></button>
              <Link href={`/companies/${c.id}`} className="block text-sm font-medium hover:underline">{c.name}</Link><span className="text-muted">{c.ticker}</span> <CoverageTag coverage={c.coverage} />
            </th>
          ))}</tr></thead>
          <tbody>
            {row("period", tr("Figures to"), companies.map((c) => <span key={c.id}>{day(c.period_end)}<span className={cx("block text-xs", c.stale ? "text-warn" : "text-muted")}>{c.stale ? tr("Newer figures missing") : c.basis}</span></span>))}
            {row("price", tr("Last close"), companies.map((c) => <PriceCell key={c.id} quote={c.quote} />))}
            {group(tr("Amounts"))}
            {AMOUNTS.map((m) => row(m, facets ? <Term help={facets.metrics[m].help}>{facets.metrics[m].label}</Term> : "\u00a0", companies.map((c) => money(c.values[m], c.currency))))}
            {group(tr("Ratios"))}
            {facets && Object.entries(facets.ratios).map(([k, m]) => {
              const top = best(k);
              return row(k, <Term help={m.help}>{m.label}</Term>, companies.map((c) => <span key={c.id} className={cx(top !== null && c.ratios[k] === top && "border-b-2 border-accent font-medium")} title={top !== null && c.ratios[k] === top ? tr("Most favourable in this group") : undefined}>{ratio(c.ratios[k], m.unit)}</span>));
            })}
            {group(tr("Points of attention"))}
            {row("risks", tr("Thresholds crossed"), companies.map((c) => (c.coverage === "directory" ? tr("No data") : c.risks.length ? <ul key={c.id} className="space-y-1">{c.risks.map((r) => <li key={r.title} title={tr("{0} Rule: {1}", r.detail, r.rule)} className={cx(r.level === "high" && "text-down")}>{r.title}</li>)}</ul> : tr("None"))))}
          </tbody>
        </table>
      </div>
      {withHistory.length > 0 && (
        <div className="grid gap-6 xl:grid-cols-2">
          <Chart title={tr("Revenue, first common year = 100")} series={indexed(withHistory)} note={tr("Indexed so that growth can be compared across currencies.")} />
          <Chart title={tr("Operating margin")} unit="%" series={withHistory.map((c) => ({ name: c.name, points: c.history.map((h) => [`${h.year}-12-31`, h.operating_margin]) }))} />
        </div>
      )}
      <p className="text-[13px] text-muted">{tr("The underline marks the most favourable value in a row. It is not a recommendation, and past performance does not guarantee future returns.")}</p>
    </div>
  );
}

function indexed(companies: Compared[]) {
  const start = Math.max(...companies.map((c) => Math.min(...c.history.map((h) => h.year))));
  return companies.flatMap((c) => {
    const base = c.history.find((h) => h.year === start)?.revenue;
    return base && base > 0 ? [{ name: c.name, points: c.history.filter((h) => h.year >= start).map((h) => [`${h.year}-12-31`, (h.revenue / base) * 100] as [string, number]) }] : [];
  });
}
