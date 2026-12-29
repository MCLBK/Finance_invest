"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { AlertDialog } from "@/components/alert-dialog";
import { Chart, Sparkline } from "@/components/charts";
import { DataTable, Pager } from "@/components/data-table";
import { useDebounced } from "@/components/search";
import { Button, Empty, LinkButton, Load, Note, PageHeader, Section, Segmented, Tabs, Term, cx, textLink, useParam } from "@/components/ui";
import { query, useApi } from "@/lib/api";
import { ago, compact, day, number, percent, tone } from "@/lib/format";
import type { EconomyMeta, Fx, News, Observation } from "@/lib/types";
import { tr } from "@/lib/i18n";

type NewsDetail = News & {
  method: "ai" | "rules"; note: string | null; companies: { id: number; ticker: string; name: string; sector: string }[];
  analysis: { what_happened: string; why_it_matters: string | null; industries: string[]; implications: string | null; uncertain: string };
};
type Matrix = { columns: string[]; rows: { area: string; name: string; cells: Record<string, { value: number; year: number; previous: number | null }> }[] };
type SeriesData = Record<string, Observation[]>;

export default function EconomyPage() {
  const [tab, setTab] = useParam("tab");
  const [pair] = useParam("pair");
  const [indicator] = useParam("indicator");
  const [alerting, setAlerting] = useState(false);
  const meta = useApi<EconomyMeta>("/economy/meta");
  const isMarket = meta.data?.market_series.some((s) => s.key === indicator);
  const active = tab || (pair ? "rates" : isMarket ? "commodities" : indicator ? "economies" : "announcements");
  return (
    <>
      <PageHeader title={tr("Economic radar")} actions={<Button onClick={() => setAlerting(true)}>{tr("Set an alert")}</Button>}>{tr("Official announcements, country indicators and exchange rates, with a focus on the UEMOA region.")}</PageHeader>
      <Tabs label={tr("Radar sections")} value={active} onChange={(t) => setTab(t, { pair: "", indicator: "", item: "", page: "" })} tabs={[{ id: "announcements", label: tr("Announcements") }, { id: "economies", label: tr("Economies") }, { id: "rates", label: tr("Exchange rates") }, { id: "commodities", label: tr("Commodities and US rates") }]} />
      <Load q={meta} rows={10}>{(m) => active === "economies" ? <Economies m={m} /> : active === "rates" ? <Rates /> : active === "commodities" ? <Commodities m={m} /> : <Announcements m={m} />}</Load>
      {alerting && <AlertDialog onClose={() => setAlerting(false)} indicator={active === "rates" ? pair || "USDXOF" : active === "economies" ? indicator || "inflation" : undefined} />}
    </>
  );
}

function Announcements({ m }: { m: EconomyMeta }) {
  const [region, setRegion] = useParam("region");
  const [topic, setTopic] = useParam("topic");
  const [item, setItem] = useParam("item");
  const [q, setQ] = useParam("q");
  const [page, setPage] = useParam("page", "1");
  const [text, setText] = useState(q);
  const typed = useDebounced(text, 300);
  useEffect(() => { if (typed !== q) setQ(typed, { page: "", item: "" }); }, [typed]); // eslint-disable-line react-hooks/exhaustive-deps
  const list = useApi<{ total: number; items: News[] }>(`/economy/news${query({ region, topic, q, page })}`, { placeholderData: (p) => p });
  const selected = item || String(list.data?.items[0]?.id ?? "");
  return (
    <>
      <div className="mb-5 grid gap-3 sm:grid-cols-[1.5fr_1fr_1fr]">
        <input aria-label={tr("Search announcements")} value={text} onChange={(e) => setText(e.target.value)} placeholder={tr("Search announcements")} className="field" />
        <select aria-label={tr("Region")} className="field" value={region} onChange={(e) => setRegion(e.target.value, { page: "", item: "" })}><option value="">{tr("All regions")}</option>{m.news_regions.map((r) => <option key={r} value={r}>{tr(r)}</option>)}</select>
        <select aria-label={tr("Topic")} className="field" value={topic} onChange={(e) => setTopic(e.target.value, { page: "", item: "" })}><option value="">{tr("All topics")}</option>{Object.entries(m.topics).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
      </div>
      <Load q={list} rows={10}>{(d) => !d.items.length ? <Empty title={tr("No announcement matches these filters")} action={<Button size="sm" onClick={() => { setText(""); setQ("", { region: "", topic: "", item: "", page: "" }); }}>{tr("Clear filters")}</Button>} /> : (
        <div className="grid gap-x-10 gap-y-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)]">
          <div className={cx("min-w-0", item && "max-lg:order-2")}>
            <ul className="divide-y divide-line border-y border-line-strong">{d.items.map((n) => (
              <li key={n.id}><button type="button" aria-pressed={String(n.id) === selected} onClick={() => { setItem(String(n.id)); if (window.innerWidth < 1024) window.scrollTo({ top: 0 }); }} className={cx("block w-full px-3 py-3 text-left hover:bg-sunken/60", String(n.id) === selected ? "bg-accent-wash" : "")}>
                <span className="block leading-5">{n.title}</span><span className="mt-1 block text-[13px] text-muted">{tr(n.source)}, {day(n.published_at)}</span>
              </button></li>
            ))}</ul>
            <Pager page={Number(page)} size={15} total={d.total} unit={tr("announcements")} onPage={(p) => setPage(String(p), { item: "" })} />
          </div>
          <div className={cx("min-w-0", !item && "max-lg:hidden")}>{selected && <Detail key={selected} id={selected} topics={m.topics} />}</div>
        </div>
      )}</Load>
    </>
  );
}

function Detail({ id, topics }: { id: string; topics: Record<string, string> }) {
  const q = useApi<NewsDetail>(`/economy/news/${id}`, { staleTime: 600_000 });
  return (
    <Load q={q} rows={9}>{(n) => (
      <article className="lg:sticky lg:top-20">
        <p className="text-[13px] text-muted">{[tr(n.source), tr(n.region), day(n.published_at), ...n.topics.map((t) => topics[t])].filter(Boolean).join(" · ")}</p>
        <h2 className="mt-1.5 text-[21px] leading-7">{n.title}</h2>
        <a href={n.url} target="_blank" rel="noopener noreferrer" className={cx("mt-2 inline-block", textLink)}>{tr("Read the official text")}</a>
        <dl className="mt-5 divide-y divide-line border-t border-line-strong">
          {([[tr("What happened"), n.analysis.what_happened], [tr("Why it matters"), n.analysis.why_it_matters], [tr("Industries affected"), n.analysis.industries.join(", ")], [tr("Possible implications"), n.analysis.implications], [tr("Still uncertain"), n.analysis.uncertain]] as const).map(([k, v]) => (
            <div key={k} className="grid gap-x-6 gap-y-1 py-3.5 sm:grid-cols-[9.5rem_1fr]"><dt className="font-medium">{k}</dt><dd className={cx("leading-6", !v && "text-muted")}>{v || tr("Not established. This announcement matches no tracked topic.")}</dd></div>
          ))}
          {n.companies.length > 0 && <div className="grid gap-x-6 gap-y-1 py-3.5 sm:grid-cols-[9.5rem_1fr]"><dt className="font-medium">{tr("Companies in these sectors")}</dt><dd className="flex flex-wrap gap-x-4 gap-y-1">{n.companies.map((c) => <Link key={c.id} href={`/companies/${c.id}`} className={textLink}>{c.name}</Link>)}</dd></div>}
        </dl>
        <p className="mt-3 text-[13px] text-muted">{n.note && `${n.note} `}{n.method === "ai" ? tr("Written by AI from the published headline and summary. Check the official text before acting on it.") : tr("Context comes from fixed rules for the topic, not from an analysis of this specific text. Sector links are indicative.")}</p>
      </article>
    )}</Load>
  );
}

function SeriesChart({ title, unit, indicator, areas, names, since, decimals = 1 }: { title: string; unit: string; indicator: string; areas: string[]; names: Record<string, string>; since: number; decimals?: number }) {
  const q = useApi<SeriesData>(`/economy/series${query({ indicator, areas, since })}`, { placeholderData: (p) => p });
  return (
    <Load q={q} rows={7}>{(d) => {
      const filled = areas.filter((a) => d[a]?.length);
      const last = filled.length ? d[filled[0]].at(-1)! : null;
      if (!last) return <Empty title={tr("No observation for this selection")}>{tr("The source has not published this indicator for the chosen economies.")}</Empty>;
      return <Chart title={title} unit={unit} height={300} format={(v) => (Math.abs(v) >= 1e5 ? compact(v, 2) : number(v, decimals))} series={filled.map((a) => ({ name: names[a] ?? a, points: d[a].map((o) => [o.period, o.value]) }))}
        note={<>{tr("Source:")}{" "}{last.source_url ? <a className={textLink} href={last.source_url} target="_blank" rel="noopener noreferrer">{last.source}</a> : last.source}{tr(", retrieved {0}.", ago(last.retrieved_at))}{filled.length < areas.length && tr(" No data for {0}.", areas.filter((a) => !filled.includes(a)).map((a) => names[a] ?? a).join(", "))}{last.quality === "derived" && tr(" Derived from the euro rate and the fixed parity of 655.957.")}</>} />;
    }}</Load>
  );
}

function Economies({ m }: { m: EconomyMeta }) {
  const [region, setRegion] = useParam("group", "UEMOA");
  const [indicator, setIndicator] = useParam("indicator", "inflation");
  const [raw, setRaw] = useParam("areas");
  const table = useApi<Matrix>(`/economy/table${query({ region })}`, { placeholderData: (p) => p });
  const def = m.indicators.find((i) => i.key === indicator) ?? m.indicators[0];
  const chosen = raw ? raw.split(",").filter((a) => a in m.areas).slice(0, 5) : m.regions[region]?.slice(0, 3) ?? [];
  const toggle = (a: string) => setRaw((chosen.includes(a) ? chosen.filter((x) => x !== a) : [...chosen, a].slice(-5)).join(","));
  return (
    <div className="space-y-10">
      <div>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <Segmented label={tr("Region")} value={region} onChange={(r) => setRegion(r, { areas: "" })} options={Object.keys(m.regions).map((id) => ({ id, label: tr(id) }))} />
          <p className="text-[13px] text-muted">{tr("Latest year published by the World Bank. Tick up to five economies to chart them.")}</p>
        </div>
        <Load q={table} rows={9}>{(d) => (
          <DataTable caption={tr("Economies, {0}", region)} rows={d.rows} rowKey={(r) => r.area} columns={[
            { id: "name", label: tr("Economy"), cell: (r) => <label className="flex cursor-pointer items-center gap-2.5 font-medium whitespace-nowrap"><input type="checkbox" checked={chosen.includes(r.area)} onChange={() => toggle(r.area)} className="accent-(--accent)" />{r.name}</label>, value: (r) => r.name },
            ...d.columns.map((k) => {
              const i = m.indicators.find((x) => x.key === k)!;
              return { id: k, label: i.label, help: tr("{0} Unit: {1}.", i.help, i.unit), align: "right" as const, hide: k === "gdp_growth" || k === "inflation" ? undefined : ("lg" as const),
                value: (r: Matrix["rows"][number]) => r.cells[k]?.value,
                cell: (r: Matrix["rows"][number]) => { const c = r.cells[k]; return c ? <span title={c.previous !== null ? tr("Previous year: {0}", Math.abs(c.previous) >= 1e5 ? compact(c.previous) : number(c.previous, i.decimals)) : undefined}>{Math.abs(c.value) >= 1e5 ? compact(c.value) : number(c.value, i.decimals)}<span className="block text-xs text-muted">{c.year}</span></span> : <span className="text-muted">–</span>; } };
            }),
          ]} />
        )}</Load>
      </div>
      <Section title={tr("History")} aside={<select aria-label={tr("Indicator")} className="field !h-8 !w-auto !py-0" value={def.key} onChange={(e) => setIndicator(e.target.value, { tab: "economies" })}>{m.indicators.map((i) => <option key={i.key} value={i.key}>{i.label}</option>)}</select>}>
        <p className="mb-4 max-w-2xl text-muted">{def.help}</p>
        {chosen.length ? <SeriesChart title={def.label} unit={def.unit} indicator={def.key} areas={chosen} names={m.areas} since={2000} decimals={def.decimals} /> : <Empty title={tr("Tick at least one economy in the table")} />}
      </Section>
    </div>
  );
}

function Rates() {
  const [pair, setPair] = useParam("pair", "USDXOF");
  const [years, setYears] = useState("2");
  const q = useApi<Fx[]>("/economy/fx");
  return (
    <Load q={q} rows={10}>{(rows) => {
      if (!rows.length) return <Empty title={tr("Exchange rates have not been received yet")}>{tr("They are downloaded from the European Central Bank once a day.")}</Empty>;
      const current = rows.find((r) => r.pair === pair) ?? rows[0];
      return (
        <div className="grid gap-x-10 gap-y-8 xl:grid-cols-[minmax(0,1.1fr)_minmax(0,1.3fr)]">
          <div className="min-w-0">
            <DataTable caption={tr("Exchange rates")} rows={rows} rowKey={(r) => r.pair} columns={[
              { id: "pair", label: tr("Pair"), cell: (r) => <button type="button" aria-pressed={r.pair === current.pair} onClick={() => setPair(r.pair, { tab: "rates" })} className={cx("text-left font-medium whitespace-nowrap hover:underline", r.pair === current.pair && "text-accent")}>{r.pair.slice(0, 3)}/{r.pair.slice(3)}<span className="block text-xs font-normal text-muted">{r.label}</span></button>, value: (r) => r.label },
              { id: "trend", label: tr("60 days"), hide: "sm", cell: (r) => <Sparkline values={r.trend} label={tr("{0}, last 60 sessions", r.label)} /> },
              { id: "value", label: tr("Rate"), align: "right", cell: (r) => number(r.value, r.value > 50 ? 2 : 4) },
              { id: "1d", label: tr("Day"), align: "right", hide: "sm", cell: (r) => <span className={tone(r.change_1d)}>{percent(r.change_1d, { signed: true, digits: 2 })}</span>, value: (r) => r.change_1d },
              { id: "1w", label: tr("Week"), align: "right", cell: (r) => <span className={tone(r.change_1w)}>{percent(r.change_1w, { signed: true, digits: 2 })}</span>, value: (r) => r.change_1w },
              { id: "1m", label: tr("Month"), align: "right", cell: (r) => <span className={tone(r.change_1m)}>{percent(r.change_1m, { signed: true, digits: 2 })}</span>, value: (r) => r.change_1m },
            ]} />
            <p className="mt-3 text-[13px] text-muted">{tr("Daily reference rates of {0}, not real time. The CFA franc has a fixed parity of 655.957 per euro, so its rate against other currencies is derived from the euro.", day(rows[0].day))}</p>
          </div>
          <div className="min-w-0 space-y-3">
            <Segmented label={tr("Time range")} value={years} onChange={setYears} options={[{ id: "0", label: tr("This year") }, { id: "2", label: tr("2 years") }, { id: "5", label: tr("5 years") }]} />
            <SeriesChart title={current.label} unit={current.unit} indicator={current.pair} areas={["FX"]} names={{ FX: current.label }} since={new Date().getFullYear() - Number(years)} decimals={current.value > 50 ? 2 : 4} />
          </div>
        </div>
      );
    }}</Load>
  );
}

function Commodities({ m }: { m: EconomyMeta }) {
  const [indicator, setIndicator] = useParam("indicator", m.market_series[0]?.key);
  if (!m.commodities_connected)
    return (
      <Empty title={tr("Commodity prices and US interest rates are not connected")} action={<LinkButton size="sm" href="/settings?tab=sources">{tr("See data connections")}</LinkButton>}>
        <p>{tr("They come from FRED, a free service that requires a key. Once an administrator adds one, this page will show:")}</p>
        <ul className="mt-2 list-disc pl-5">{m.market_series.map((s) => <li key={s.key}><Term help={s.help}>{s.label}</Term></li>)}</ul>
      </Empty>
    );
  const s = m.market_series.find((x) => x.key === indicator) ?? m.market_series[0];
  return (
    <div className="space-y-5">
      <select aria-label={tr("Series")} className="field sm:!w-80" value={s.key} onChange={(e) => setIndicator(e.target.value, { tab: "commodities" })}>{m.market_series.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}</select>
      <p className="max-w-2xl text-muted">{s.help}</p>
      <SeriesChart title={s.label} unit={s.unit} indicator={s.key} areas={["US", "WLD"]} names={{ US: s.label, WLD: s.label }} since={2015} decimals={2} />
    </div>
  );
}
