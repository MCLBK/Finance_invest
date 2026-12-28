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

type Overview = {
  brief: { text: string; source: string; date: string; href: string }[]; fx: Fx[]; news: News[]; watchlist: Company[]; reports: ReportRow[];
  results: { company_id: number; ticker: string; name: string; title: string; form: string; filed_at: string; url: string; growth: number | null }[];
};

export default function OverviewPage() {
  const q = useApi<Overview>("/overview", { refetchInterval: 300_000 });
  const { workspace } = useSession();
  const today = new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  return (
    <>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <h1 className="text-[26px] leading-8">{today}</h1>
        <nav aria-label="Shortcuts" className="flex flex-wrap gap-2">
          <LinkButton size="sm" href="/research">Start a market study</LinkButton>
          <LinkButton size="sm" href="/compare">Compare companies</LinkButton>
          <LinkButton size="sm" href={workspace ? "/workspace" : "/workspace?new=1"}>{workspace ? `Open ${workspace.name}` : "Create a workspace"}</LinkButton>
        </nav>
      </div>
      <Load q={q} rows={12}>{(d) => (
        <div className="grid gap-x-12 gap-y-10 xl:grid-cols-[minmax(0,1.75fr)_minmax(0,1fr)]">
          <div className="min-w-0 space-y-10">
            <section aria-label="Daily briefing" className="border-y-2 border-ink/80 py-1">
              {d.brief.length ? <ul className="divide-y divide-line">{d.brief.map((b) => (
                <li key={b.text} className="py-3.5">
                  <Link href={b.href} className="prose-line block max-w-[62ch] hover:underline hover:decoration-line-strong hover:underline-offset-4">{b.text}</Link>
                  <span className="text-[13px] text-muted">{b.source}, {day(b.date)}</span>
                </li>))}</ul>
                : <p className="py-4 text-muted">The first synchronisation with official sources is under way. The briefing will appear in a few minutes.</p>}
            </section>
            <Section title="Your watchlist" aside={<Link href="/companies" className={textLink}>Find companies</Link>}>
              <DataTable caption="Watchlist" rows={d.watchlist} rowKey={(c) => c.id}
                empty={<Empty title="You are not following any company yet" action={<LinkButton size="sm" variant="primary" href="/companies">Browse companies</LinkButton>}>Add companies to see their latest results and prices here, and to receive filing alerts.</Empty>}
                columns={[
                  { id: "name", label: "Company", cell: (c) => <CompanyLink c={c} />, value: (c) => c.name },
                  { id: "price", label: "Last close", align: "right", cell: (c) => <PriceCell quote={c.quote} />, value: (c) => c.quote?.change_pct },
                  { id: "growth", label: "Revenue growth", align: "right", hide: "sm", cell: (c) => <span className={tone(c.ratios.revenue_growth)}>{percent(c.ratios.revenue_growth, { signed: true })}</span>, value: (c) => c.ratios.revenue_growth },
                  { id: "margin", label: "Net margin", align: "right", hide: "sm", cell: (c) => percent(c.ratios.net_margin), value: (c) => c.ratios.net_margin },
                  { id: "period", label: "Figures to", align: "right", hide: "md", cell: (c) => day(c.period_end) },
                ]} />
            </Section>
            <Section title="Official announcements" aside={<Link href="/economy" className={textLink}>Open the radar</Link>}>
              <ul className="divide-y divide-line">
                {d.news.map((n) => (
                  <li key={n.id} className="grid gap-x-6 gap-y-1 py-3 sm:grid-cols-[8.5rem_1fr]">
                    <span className="text-[13px] leading-6 text-muted">{n.source === "US Securities and Exchange Commission" ? "SEC" : n.source}<span className="block max-sm:ml-2 max-sm:inline">{day(n.published_at)}</span></span>
                    <Link href={`/economy?item=${n.id}`} className="leading-6 hover:underline">{n.title}</Link>
                  </li>
                ))}
              </ul>
              {!d.news.length && <p className="text-muted">No announcement has been received yet.</p>}
            </Section>
          </div>
          <div className="min-w-0 space-y-10">
            <Section title="Exchange rates" aside={d.fx[0] && `ECB, ${day(d.fx[0].day)}`}>
              <DataTable caption="Exchange rates" rows={[...d.fx].sort((a) => (a.pair === "USDXOF" ? -1 : 0)).slice(0, 6)} rowKey={(r) => r.pair} columns={[
                { id: "pair", label: "Pair", cell: (r) => <Link href={`/economy?tab=rates&pair=${r.pair}`} className="hover:underline">{r.pair.slice(0, 3)}/{r.pair.slice(3)}</Link> },
                { id: "trend", label: "60 days", hide: "sm", cell: (r) => <Sparkline values={r.trend} label={`${r.label}, last 60 sessions`} /> },
                { id: "value", label: "Rate", align: "right", cell: (r) => number(r.value, r.value > 50 ? 2 : 4) },
                { id: "week", label: "1 week", align: "right", cell: (r) => <span className={tone(r.change_1w)}>{percent(r.change_1w, { signed: true, digits: 2 })}</span> },
              ]} empty={<p className="text-muted">Rates have not been received yet.</p>} />
            </Section>
            <Section title="Latest company results">
              <ul className="divide-y divide-line">
                {d.results.map((r) => (
                  <li key={r.company_id} className="flex items-baseline justify-between gap-4 py-2.5">
                    <span className="min-w-0"><Link href={`/companies/${r.company_id}`} className="font-medium hover:underline">{r.name}</Link><a href={r.url} target="_blank" rel="noopener noreferrer" className="block text-[13px] text-muted hover:underline">Form {r.form}, {day(r.filed_at)}</a></span>
                    {r.growth !== null && <span className="shrink-0 text-right"><span className={cx(tone(r.growth))}>{percent(r.growth, { signed: true })}</span><span className="block text-xs text-muted">revenue, 1 year</span></span>}
                  </li>
                ))}
              </ul>
              {!d.results.length && <p className="text-muted">Company filings are being collected.</p>}
            </Section>
            <Section title="Your reports" aside={d.reports.length > 0 && <Link href="/reports" className={textLink}>All reports</Link>}>
              {d.reports.length ? <ul className="divide-y divide-line">{d.reports.map((r) => (
                <li key={r.id} className="py-2.5"><Link href={`/reports/${r.id}`} className="hover:underline">{r.title}</Link><span className="mt-0.5 flex items-center gap-2 text-[13px] text-muted">{ago(r.created_at)}{r.status !== "ready" && <ReportState r={r} />}</span></li>
              ))}</ul> : <p className="text-muted">Reports you generate from research, companies or your workspace are listed here.</p>}
            </Section>
          </div>
        </div>
      )}</Load>
    </>
  );
}
