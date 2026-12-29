"use client";

import Link from "next/link";
import { CompanyLink, PriceCell } from "@/components/company-bits";
import { Sparkline } from "@/components/charts";
import { DataTable } from "@/components/data-table";
import { ReportState } from "@/components/report-state";
import { useSession } from "@/components/session";
import { Empty, LinkButton, Load, Section, cx, textLink } from "@/components/ui";
import { useApi } from "@/lib/api";
import { ago, compact, day, number, percent, tone } from "@/lib/format";
import type { Company, Fx, News, ReportRow } from "@/lib/types";
import { LOCALE, tr } from "@/lib/i18n";

type Overview = {
  brief: { text: string; source: string; date: string; href: string }[]; fx: Fx[]; news: News[]; watchlist: Company[]; reports: ReportRow[];
  results: { company_id: number; ticker: string; name: string; title: string; form: string; filed_at: string; url: string; growth: number | null }[];
};

export default function OverviewPage() {
  const q = useApi<Overview>("/overview", { refetchInterval: 300_000 });
  const { workspace } = useSession();
  const today = new Date().toLocaleDateString(LOCALE, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  return (
    <>
      <div className="mb-7 flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-[30px] leading-9 first-letter:uppercase">{today}</h1>
        <nav aria-label={tr("Shortcuts")} className="flex flex-wrap gap-2">
          <LinkButton size="sm" href="/research">{tr("Start a market study")}</LinkButton>
          <LinkButton size="sm" href="/compare">{tr("Compare companies")}</LinkButton>
          <LinkButton size="sm" href={workspace ? "/workspace" : "/workspace?new=1"}>{workspace ? tr("Open {0}", workspace.name) : tr("Create a workspace")}</LinkButton>
        </nav>
      </div>
      <Load q={q} rows={12}>{(d) => (
        <div className="grid gap-x-12 gap-y-10 xl:grid-cols-[minmax(0,1.75fr)_minmax(0,1fr)]">
          <div className="min-w-0 space-y-10">
            <section aria-label={tr("Daily briefing")} >
              {d.brief.length ? <ul className="grid gap-x-10 border-t-2 border-ink sm:grid-cols-2">{d.brief.map((b, i) => (
                <li key={b.text} className={cx("border-b border-line py-4", i === 0 && "sm:col-span-2 sm:py-6")}>
                  <Link href={b.href} className={cx("block hover:text-link", i === 0 ? "max-w-[38ch] text-[27px] leading-[1.25] font-semibold tracking-tight text-pretty" : "text-base leading-6")}>{b.text}</Link>
                  <span className="mt-2 block text-[13px] text-muted">{tr(b.source)}, {day(b.date)}</span>
                </li>))}</ul>
                : <p className="border-t-2 border-ink py-4 text-muted">{tr("The first synchronisation with official sources is under way. The briefing will appear in a few minutes.")}</p>}
            </section>
            <Section title={tr("Your watchlist")} aside={<Link href="/companies" className={textLink}>{tr("Find companies")}</Link>}>
              <DataTable caption={tr("Watchlist")} rows={d.watchlist} rowKey={(c) => c.id}
                empty={<Empty title={tr("You are not following any company yet")} action={<LinkButton size="sm" variant="primary" href="/companies">{tr("Browse companies")}</LinkButton>}>{tr("Add companies to see their latest results and prices here, and to receive filing alerts.")}</Empty>}
                columns={[
                  { id: "name", label: tr("Company"), cell: (c) => <CompanyLink c={c} />, value: (c) => c.name },
                  { id: "price", label: tr("Last close"), align: "right", cell: (c) => <PriceCell quote={c.quote} />, value: (c) => c.quote?.change_pct },
                  { id: "growth", label: tr("Revenue growth"), align: "right", hide: "sm", cell: (c) => <span className={tone(c.ratios.revenue_growth)}>{percent(c.ratios.revenue_growth, { signed: true })}</span>, value: (c) => c.ratios.revenue_growth },
                  { id: "margin", label: tr("Net margin"), align: "right", hide: "sm", cell: (c) => percent(c.ratios.net_margin), value: (c) => c.ratios.net_margin },
                  { id: "period", label: tr("Figures to"), align: "right", hide: "md", cell: (c) => day(c.period_end) },
                ]} />
            </Section>
            <Section title={tr("Official announcements")} aside={<Link href="/economy" className={textLink}>{tr("Open the radar")}</Link>}>
              <ul className="divide-y divide-line">
                {d.news.map((n) => (
                  <li key={n.id} className="grid gap-x-6 gap-y-1 py-3 sm:grid-cols-[8.5rem_1fr]">
                    <span className="text-[13px] leading-6 text-muted">{n.source === "US Securities and Exchange Commission" ? "SEC" : tr(n.source)}<span className="block max-sm:ml-2 max-sm:inline">{day(n.published_at)}</span></span>
                    <Link href={`/economy?item=${n.id}`} className="leading-6 hover:underline">{n.title}</Link>
                  </li>
                ))}
              </ul>
              {!d.news.length && <p className="text-muted">{tr("No announcement has been received yet.")}</p>}
            </Section>
          </div>
          <div className="min-w-0 space-y-10">
            <Section title={tr("Exchange rates")} aside={d.fx[0] && tr("ECB, {0}", day(d.fx[0].day))}>
              <DataTable caption={tr("Exchange rates")} rows={[...d.fx].sort((a) => (a.pair === "USDXOF" ? -1 : 0)).slice(0, 6)} rowKey={(r) => r.pair} columns={[
                { id: "pair", label: tr("Pair"), cell: (r) => <Link href={`/economy?tab=rates&pair=${r.pair}`} className="hover:underline">{r.pair.slice(0, 3)}/{r.pair.slice(3)}</Link> },
                { id: "trend", label: tr("60 days"), hide: "sm", cell: (r) => <Sparkline values={r.trend} label={tr("{0}, last 60 sessions", r.label)} /> },
                { id: "value", label: tr("Rate"), align: "right", cell: (r) => number(r.value, r.value > 50 ? 2 : 4) },
                { id: "week", label: tr("1 week"), align: "right", cell: (r) => <span className={tone(r.change_1w)}>{percent(r.change_1w, { signed: true, digits: 2 })}</span> },
              ]} empty={<p className="text-muted">{tr("Rates have not been received yet.")}</p>} />
            </Section>
            <Section title={tr("Latest company results")}>
              <ul className="divide-y divide-line">
                {d.results.map((r) => (
                  <li key={r.company_id} className="flex items-baseline justify-between gap-4 py-2.5">
                    <span className="min-w-0"><Link href={`/companies/${r.company_id}`} className="font-medium hover:underline">{r.name}</Link><a href={r.url} target="_blank" rel="noopener noreferrer" className="block text-[13px] text-muted hover:underline">{tr("Form {0}, {1}", r.form, day(r.filed_at))}</a></span>
                    {r.growth !== null && <span className="shrink-0 text-right"><span className={cx(tone(r.growth))}>{percent(r.growth, { signed: true })}</span><span className="block text-xs text-muted">{tr("revenue, 1 year")}</span></span>}
                  </li>
                ))}
              </ul>
              {!d.results.length && <p className="text-muted">{tr("Company filings are being collected.")}</p>}
            </Section>
            <Section title={tr("Your reports")} aside={d.reports.length > 0 && <Link href="/reports" className={textLink}>{tr("All reports")}</Link>}>
              {d.reports.length ? <ul className="divide-y divide-line">{d.reports.map((r) => (
                <li key={r.id} className="py-2.5"><Link href={`/reports/${r.id}`} className="hover:underline">{r.title}</Link><span className="mt-0.5 flex items-center gap-2 text-[13px] text-muted">{ago(r.created_at)}{r.status !== "ready" && <ReportState r={r} />}</span></li>
              ))}</ul> : <p className="text-muted">{tr("Reports you generate from research, companies or your workspace are listed here.")}</p>}
            </Section>
          </div>
        </div>
      )}</Load>
    </>
  );
}
