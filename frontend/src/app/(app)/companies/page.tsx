"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { CompanyLink, PriceCell } from "@/components/company-bits";
import { DataTable, Pager } from "@/components/data-table";
import { useDebounced } from "@/components/search";
import { Button, Dialog, Empty, ErrorNote, Field, LinkButton, Load, PageHeader, useParam } from "@/components/ui";
import { api, query, useApi } from "@/lib/api";
import { day, money, percent, tone } from "@/lib/format";
import type { Company, Facets } from "@/lib/types";

type Page = { total: number; page: number; size: number; items: Company[] };

export default function CompaniesPage() {
  const [q, setQ] = useParam("q");
  const [sector, setSector] = useParam("sector");
  const [exchange, setExchange] = useParam("exchange");
  const [chosen, setSort] = useParam("sort");
  const sort = chosen || (q ? "relevance" : "revenue"); // an exact ticker comes first in a search
  const [order] = useParam("order", "desc");
  const [page, setPage] = useParam("page", "1");
  const [text, setText] = useState(q);
  const [adding, setAdding] = useState(false);
  const typed = useDebounced(text, 300);
  useEffect(() => { if (typed !== q) setQ(typed, { page: "" }); }, [typed]); // eslint-disable-line react-hooks/exhaustive-deps
  const facets = useApi<Facets>("/companies/facets");
  const list = useApi<Page>(`/companies${query({ q, sector, exchange, sort, descending: String(order === "desc"), page })}`, { placeholderData: (p) => p });
  const clear = () => { setText(""); setQ("", { sector: "", exchange: "", page: "" }); };
  const help = facets.data;
  return (
    <>
      <PageHeader title="Companies" actions={<><LinkButton href="/compare">Compare</LinkButton><Button onClick={() => setAdding(true)}>Add a US-listed company</Button></>}>
        Statements come from SEC filings. Companies on the BRVM are listed for reference until a licensed data feed is connected.
      </PageHeader>
      <div className="mb-5 grid gap-3 sm:grid-cols-[minmax(0,1.6fr)_1fr_1fr_auto]">
        <input value={text} onChange={(e) => setText(e.target.value)} aria-label="Search companies" placeholder="Name, ticker, country or activity" className="field" />
        <select aria-label="Sector" value={sector} onChange={(e) => setSector(e.target.value, { page: "" })} className="field"><option value="">All sectors</option>{help?.sectors.map((s) => <option key={s.value} value={s.value}>{s.value} ({s.count})</option>)}</select>
        <select aria-label="Exchange" value={exchange} onChange={(e) => setExchange(e.target.value, { page: "" })} className="field"><option value="">All exchanges</option>{help?.exchanges.map((s) => <option key={s.value} value={s.value}>{s.value} ({s.count})</option>)}</select>
        <Button variant="quiet" disabled={!q && !sector && !exchange} onClick={clear}>Clear</Button>
      </div>
      <Load q={list} rows={12}>{(d) => (
        <>
          <DataTable caption="Companies" rows={d.items} rowKey={(c) => c.id} sort={{ id: sort, desc: order === "desc" }} sortable={["name", "revenue", "revenue_growth", "operating_margin", "net_margin"]}
            onSort={(s) => setSort(s.id, { order: s.desc ? "" : "asc", page: "" })}
            empty={<Empty title="No company matches these filters" action={<Button size="sm" onClick={clear}>Clear filters</Button>}>If the company files with the SEC, you can add it with its CIK number.</Empty>}
            columns={[
              { id: "name", label: "Company", cell: (c) => <CompanyLink c={c} /> },
              { id: "sector", label: "Sector", hide: "lg", cell: (c) => <span className="text-muted">{c.sector}</span> },
              { id: "price", label: "Last close", align: "right", hide: "sm", cell: (c) => <PriceCell quote={c.quote} /> },
              { id: "revenue", label: "Revenue", align: "right", help: help?.metrics.revenue.help, cell: (c) => money(c.values.revenue, c.currency) },
              { id: "revenue_growth", label: "Growth", align: "right", help: help?.ratios.revenue_growth.help, cell: (c) => <span className={tone(c.ratios.revenue_growth)}>{percent(c.ratios.revenue_growth, { signed: true })}</span> },
              { id: "operating_margin", label: "Operating margin", align: "right", hide: "md", help: help?.ratios.operating_margin.help, cell: (c) => percent(c.ratios.operating_margin) },
              { id: "net_margin", label: "Net margin", align: "right", hide: "sm", help: help?.ratios.net_margin.help, cell: (c) => percent(c.ratios.net_margin) },
              { id: "period", label: "Figures to", align: "right", hide: "xl", cell: (c) => <span className={c.stale ? "text-warn" : "text-muted"} title={c.stale ? "A newer period should have been filed by now" : undefined}>{day(c.period_end)}</span> },
            ]} />
          <Pager page={d.page} size={d.size} total={d.total} unit="companies" onPage={(p) => setPage(String(p))} />
          {sort === "revenue" && <p className="pt-2 text-[13px] text-muted">Amounts are ranked in US dollars at ECB reference rates. Companies reporting in a currency the ECB feed does not cover come last.</p>}
        </>
      )}</Load>
      <AddCompany open={adding} onClose={() => setAdding(false)} />
    </>
  );
}

function AddCompany({ open, onClose }: { open: boolean; onClose: () => void }) {
  const router = useRouter();
  const [cik, setCik] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^\d{1,10}$/.test(cik.trim())) return setError(new Error("A CIK is a number of up to 10 digits."));
    setBusy(true);
    setError(null);
    try { router.push(`/companies/${(await api<{ id: number }>("/companies", { body: { cik: Number(cik) } })).id}`); }
    catch (err) { setError(err as Error); setBusy(false); }
  };
  return (
    <Dialog open={open} onClose={onClose} title="Add a US-listed company">
      <form onSubmit={submit} className="space-y-4">
        <p className="text-muted">Any listed company that files with the SEC can be added. Find its CIK with the <a className="text-link underline" href="https://www.sec.gov/search-filings/cik-lookup" target="_blank" rel="noopener noreferrer">SEC lookup</a>.</p>
        {error && <ErrorNote error={error} />}
        <Field label="CIK number">{(p) => <input {...p} value={cik} onChange={(e) => setCik(e.target.value)} inputMode="numeric" placeholder="1018724" className="field" autoFocus />}</Field>
        {busy && <p role="status" className="text-[13px] text-muted">Downloading statements from the SEC. This can take up to a minute.</p>}
        <div className="flex justify-end gap-2"><Button onClick={onClose}>Cancel</Button><Button type="submit" variant="primary" busy={busy}>Add company</Button></div>
      </form>
    </Dialog>
  );
}
