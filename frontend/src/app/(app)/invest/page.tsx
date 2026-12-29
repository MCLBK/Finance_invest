"use client";

import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { CompanyLink, CompanyPicker, PriceCell } from "@/components/company-bits";
import { DataTable, Pager } from "@/components/data-table";
import { useSession } from "@/components/session";
import { Button, Dialog, Empty, ErrorNote, Field, LinkButton, Load, Note, PageHeader, Section, Segmented, Tabs, Tag, cx, textLink, useParam, useToast } from "@/components/ui";
import { api, query, useApi } from "@/lib/api";
import { day, money, number, percent, ratio, tone } from "@/lib/format";
import type { Company, Facets, Portfolio } from "@/lib/types";
import { tr } from "@/lib/i18n";

export default function InvestPage() {
  const [tab, setTab] = useParam("tab", "screener");
  return (
    <>
      <PageHeader title={tr("Investment research")}>{tr("Narrow down companies with explicit criteria, then follow or simulate positions.")}</PageHeader>
      <Tabs label={tr("Investment sections")} value={tab} onChange={(t) => setTab(t)} tabs={[{ id: "screener", label: tr("Screener") }, { id: "portfolios", label: tr("Portfolios") }]} />
      {tab === "portfolios" ? <Portfolios /> : <Screener />}
      <p className="mt-10 border-t border-line pt-4 text-[13px] text-muted">{tr("These tools support research and are not investment advice. Past performance does not guarantee future returns.")}</p>
    </>
  );
}

const PRESETS: { label: string; rule: string; set: Record<string, string> }[] = [
  { label: tr("Growing and profitable"), rule: tr("growth of at least 10%, net margin of at least 10%"), set: { min_growth: "10", min_net_margin: "10", sort: "revenue_growth" } },
  { label: tr("Low debt, cash generating"), rule: tr("debt to equity up to 0.5, positive free cash flow"), set: { max_debt_to_equity: "0.5", positive_fcf: "true", sort: "roe" } },
  { label: tr("Renewable energy"), rule: tr("sector only"), set: { sector: "Renewable energy", sort: "revenue_growth" } },
];
const FILTERS = ["sector", "min_growth", "min_net_margin", "max_debt_to_equity", "profitable", "positive_fcf"] as const;
const SHOWN = ["revenue_growth", "operating_margin", "net_margin", "roe", "debt_to_equity"];
const HIDE_BELOW: Record<string, "sm" | "md" | "xl" | undefined> = { net_margin: "sm", operating_margin: "md", roe: "xl", debt_to_equity: "xl" };

function Screener() {
  const [sector, setSector] = useParam("sector");
  const [growth, setGrowth] = useParam("min_growth");
  const [margin, setMargin] = useParam("min_net_margin");
  const [debt, setDebt] = useParam("max_debt_to_equity");
  const [profitable, setProfitable] = useParam("profitable");
  const [fcf, setFcf] = useParam("positive_fcf");
  const [sort, setSort] = useParam("sort", "revenue");
  const [order] = useParam("order", "desc");
  const [page, setPage] = useParam("page", "1");
  const [picked, setPicked] = useState<number[]>([]);
  const { openCopilot } = useSession();
  const facets = useApi<Facets>("/companies/facets");
  const q = useApi<{ total: number; page: number; size: number; items: Company[] }>(`/companies${query({ coverage: "full", sector, min_growth: growth, min_net_margin: margin, max_debt_to_equity: debt, profitable, positive_fcf: fcf, sort, descending: String(order === "desc"), page, size: 20 })}`, { placeholderData: (p) => p });
  const reset = Object.fromEntries([...FILTERS, "page", "order", "sort"].map((k) => [k, ""]));
  const f = facets.data;
  const active = !!(sector || growth || margin || debt || profitable || fcf);
  return (
    <div className="grid gap-x-10 gap-y-8 lg:grid-cols-[15rem_minmax(0,1fr)]">
      <aside aria-label={tr("Criteria")} className="space-y-5">
        <Field label={tr("Sector")}>{(p) => <select {...p} className="field" value={sector} onChange={(e) => setSector(e.target.value, { page: "" })}><option value="">{tr("All sectors")}</option>{f?.sectors.map((s) => <option key={s.value} value={s.value}>{tr(s.value)}</option>)}</select>}</Field>
        <Threshold label={tr("Minimum revenue growth (%)")} value={growth} onCommit={(v) => setGrowth(v, { page: "" })} />
        <Threshold label={tr("Minimum net margin (%)")} value={margin} onCommit={(v) => setMargin(v, { page: "" })} />
        <Threshold label={tr("Maximum debt to equity")} value={debt} onCommit={(v) => setDebt(v, { page: "" })} />
        <div className="space-y-2">
          <label className="flex items-center gap-2.5"><input type="checkbox" className="accent-(--accent)" checked={!!profitable} onChange={(e) => setProfitable(e.target.checked ? "true" : "", { page: "" })} />{tr("Positive net income")}</label>
          <label className="flex items-center gap-2.5"><input type="checkbox" className="accent-(--accent)" checked={!!fcf} onChange={(e) => setFcf(e.target.checked ? "true" : "", { page: "" })} />{tr("Positive free cash flow")}</label>
        </div>
        <Button size="sm" disabled={!active} onClick={() => setSector("", reset)}>{tr("Clear criteria")}</Button>
        <div className="border-t border-line pt-4">
          <p className="mb-1 text-[13px] font-medium">{tr("Starting points")}</p>
          <ul className="divide-y divide-line">{PRESETS.map((p) => <li key={p.label}><button type="button" className="w-full py-2 text-left hover:underline" onClick={() => { const { sector: s = "", ...rest } = p.set; setSector(s, { ...reset, ...rest }); }}>{p.label}<span className="block text-[13px] text-muted">{p.rule}</span></button></li>)}</ul>
        </div>
      </aside>
      <div className="min-w-0">
        <Load q={q} rows={14}>{(d) => (
          <>
            <div className="mb-3 flex min-h-8 flex-wrap items-center justify-between gap-3">
              <p className="text-muted">{active ? tr(d.total === 1 ? "{0} company meets these criteria" : "{0} companies meet these criteria", d.total) : tr("All {0} companies with statements. Add criteria to narrow them down.", d.total)}</p>
              <div className="flex gap-2">
                {picked.length > 0 && <Button size="sm" variant="quiet" onClick={() => setPicked([])}>{tr("Clear selection")}</Button>}
                {picked.length > 1 ? <LinkButton size="sm" variant="primary" href={`/compare?ids=${picked.join(",")}`}>{tr("Compare {0} companies", picked.length)}</LinkButton> : <Button size="sm" onClick={() => openCopilot(sector ? tr("Which {0} companies deserve further research?", sector) : tr("Which companies deserve further research?"))}>{tr("Ask for an analysis")}</Button>}
              </div>
            </div>
            <DataTable caption={tr("Screening results")} rows={d.items} rowKey={(c) => c.id} sort={{ id: sort, desc: order === "desc" }} sortable={["name", "revenue", ...SHOWN]} onSort={(s) => setSort(s.id, { order: s.desc ? "" : "asc", page: "" })}
              empty={<Empty title={tr("No company meets every criterion")} action={<Button size="sm" onClick={() => setSector("", reset)}>{tr("Clear criteria")}</Button>}>{tr("Loosen a threshold. Companies that do not report a figure are excluded when you filter on it.")}</Empty>}
              columns={[
                { id: "name", label: tr("Company"), cell: (c) => <span className="flex items-start gap-3"><input type="checkbox" aria-label={tr("Select {0}", c.name)} className="mt-1 accent-(--accent)" checked={picked.includes(c.id)} disabled={!picked.includes(c.id) && picked.length >= 5} onChange={() => setPicked(picked.includes(c.id) ? picked.filter((x) => x !== c.id) : [...picked, c.id])} /><CompanyLink c={c} /></span> },
                { id: "revenue", label: tr("Revenue"), align: "right", help: f?.metrics.revenue.help, cell: (c) => money(c.values.revenue, c.currency) },
                ...SHOWN.map((k) => ({ id: k, label: f?.ratios[k]?.label ?? "\u00a0", help: f?.ratios[k]?.help, align: "right" as const, hide: HIDE_BELOW[k], cell: (c: Company) => <span className={k === "revenue_growth" ? tone(c.ratios[k]) : ""}>{ratio(c.ratios[k], f?.ratios[k]?.unit ?? "%")}</span> })),
                { id: "risk", label: tr("Attention"), align: "right", hide: "xl", help: tr("Number of risk thresholds crossed. Open the company to read them."), cell: (c) => c.risk_count ?? "–" },
              ]} />
            <Pager page={d.page} size={d.size} total={d.total} unit={tr("companies")} onPage={(p) => setPage(String(p))} />
            {sort === "revenue" && <p className="pt-2 text-[13px] text-muted">{tr("Amounts are ranked in US dollars at ECB reference rates. Companies reporting in a currency the ECB feed does not cover come last.")}</p>}
          </>
        )}</Load>
      </div>
    </div>
  );
}

function Threshold({ label, value, onCommit }: { label: string; value: string; onCommit: (v: string) => void }) {
  const [error, setError] = useState<string>();
  const commit = (raw: string) => {
    const v = raw.trim().replace(",", ".");
    if (v && Number.isNaN(Number(v))) return setError(tr("Enter a number."));
    setError(undefined);
    if (v !== value) onCommit(v);
  };
  return <Field label={label} error={error}>{(p) => <input {...p} key={value} defaultValue={value} inputMode="decimal" placeholder={tr("Any")} className="field" onBlur={(e) => commit(e.target.value)} onKeyDown={(e) => e.key === "Enter" && commit(e.currentTarget.value)} />}</Field>;
}

const CURRENCIES = ["USD", "EUR", "XOF", "GBP", "JPY", "CNY", "TWD", "DKK"];

function Portfolios() {
  const q = useApi<Portfolio[]>("/portfolios");
  const [id, setId] = useParam("p");
  const [creating, setCreating] = useState(false);
  return (
    <Load q={q} rows={10}>{(all) => {
      const p = all.find((x) => x.id === id) ?? all[0];
      return (
        <>
          {!p ? <Empty title={tr("No portfolio yet")} action={<Button variant="primary" size="sm" onClick={() => setCreating(true)}>{tr("Create a portfolio")}</Button>}>{tr("Simulate positions with virtual money, or track ones you already hold. No order is ever placed.")}</Empty> : (
            <>
              <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
                <select aria-label={tr("Portfolio")} className="field !w-auto min-w-56" value={p.id} onChange={(e) => setId(e.target.value)}>{all.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
                <Button onClick={() => setCreating(true)}>{tr("New portfolio")}</Button>
              </div>
              <Detail key={p.id} p={p} />
            </>
          )}
          {creating && <CreatePortfolio onClose={() => setCreating(false)} onDone={(x) => { setCreating(false); setId(x.id); }} />}
        </>
      );
    }}</Load>
  );
}

function CreatePortfolio({ onClose, onDone }: { onClose: () => void; onDone: (p: Portfolio) => void }) {
  const cache = useQueryClient();
  const [f, setF] = useState({ name: "", kind: "virtual" as "virtual" | "tracked", currency: "USD" });
  const [error, setError] = useState<Error | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!f.name.trim()) return setError(new Error(tr("Give the portfolio a name.")));
    setBusy(true);
    try { const p = await api<Portfolio>("/portfolios", { body: f }); await cache.invalidateQueries({ queryKey: ["/portfolios"] }); onDone(p); }
    catch (err) { setError(err as Error); setBusy(false); }
  };
  return (
    <Dialog open onClose={onClose} title={tr("New portfolio")}>
      <form onSubmit={submit} className="space-y-4">
        {error && <ErrorNote error={error} />}
        <Field label={tr("Name")}>{(p) => <input {...p} autoFocus maxLength={120} className="field" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />}</Field>
        <div><p className="mb-1.5 text-[13px] font-medium">{tr("Type")}</p><Segmented label={tr("Portfolio type")} value={f.kind} onChange={(kind) => setF({ ...f, kind })} options={[{ id: "virtual", label: tr("Virtual, for simulation") }, { id: "tracked", label: tr("Positions I hold") }]} /></div>
        <Field label={tr("Reporting currency")}>{(p) => <select {...p} className="field" value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value })}>{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</select>}</Field>
        <div className="flex justify-end gap-2 pt-2"><Button onClick={onClose}>{tr("Cancel")}</Button><Button type="submit" variant="primary" busy={busy}>{tr("Create portfolio")}</Button></div>
      </form>
    </Dialog>
  );
}

type Position = Portfolio["positions"][number];
const BASIS = { entered: tr("Entered by you"), end_of_day: tr("End of day"), simulated: tr("Simulated"), missing: tr("No price") };

function Detail({ p }: { p: Portfolio }) {
  const cache = useQueryClient();
  const toast = useToast();
  const [adding, setAdding] = useState(false);
  const [pricing, setPricing] = useState<Position | null>(null);
  const [removing, setRemoving] = useState(false);
  const [shock, setShock] = useState("-10");
  const [scope, setScope] = useState("");
  const refresh = () => cache.invalidateQueries({ queryKey: ["/portfolios"] });
  const drop = async (path: string, done: string) => {
    try { await api(path, { method: "DELETE" }); await refresh(); toast(done); } catch (e) { toast((e as Error).message, "error"); }
  };
  const base = scope ? (p.sectors.find((s) => s.name === scope)?.value ?? 0) : p.value;
  const n = Number(shock.replace(",", "."));
  const valid = shock.trim() !== "" && !Number.isNaN(n) && n >= -100 && n <= 500;
  const effect = valid ? (base * n) / 100 : 0;
  return (
    <div className="space-y-10">
      <div>
        <dl className="flex flex-wrap items-end gap-x-12 gap-y-4 border-y border-line-strong py-4">
          <div><dt className="text-[13px] text-muted">{tr("Value")}{" "}<Tag>{p.kind === "virtual" ? tr("Virtual") : tr("Tracked")}</Tag></dt><dd className="mt-1 text-2xl font-medium">{p.value ? `${p.currency} ${number(p.value)}` : "–"}</dd></div>
          <div><dt className="text-[13px] text-muted">{tr("Cost of priced positions")}</dt><dd className="mt-1 text-lg">{p.value ? number(p.cost) : "–"}</dd></div>
          <div><dt className="text-[13px] text-muted">{tr("Unrealised result")}</dt><dd className={cx("mt-1 text-lg", tone(p.gain))}>{p.value ? `${number(p.gain)} (${percent(p.gain_pct, { signed: true })})` : "–"}</dd></div>
          <div className="ml-auto flex gap-2"><Button variant="danger" onClick={() => setRemoving(true)}>{tr("Delete")}</Button><Button variant="primary" onClick={() => setAdding(true)}>{tr("Add position")}</Button></div>
        </dl>
        {p.notes.length > 0 && <div className="mt-4"><Note>{p.notes.map((x) => <p key={x}>{x}</p>)}</Note></div>}
      </div>
      <DataTable caption={tr("Positions")} rows={p.positions} rowKey={(x) => x.id} empty={<Empty title={tr("This portfolio is empty")} action={<Button size="sm" variant="primary" onClick={() => setAdding(true)}>{tr("Add position")}</Button>} />} columns={[
        { id: "name", label: tr("Company"), cell: (x) => <Link href={`/companies/${x.company_id}`} className="font-medium hover:underline">{x.name}<span className="block text-xs font-normal text-muted">{x.ticker}</span></Link>, value: (x) => x.name },
        { id: "qty", label: tr("Quantity"), align: "right", hide: "sm", cell: (x) => number(x.quantity, Number.isInteger(x.quantity) ? 0 : 4) },
        { id: "cost", label: tr("Unit cost"), align: "right", hide: "md", cell: (x) => `${number(x.cost_price)} ${x.currency}` },
        { id: "price", label: tr("Price"), align: "right", cell: (x) => <button type="button" onClick={() => setPricing(x)} className={cx("text-right", textLink)}>{x.price ? number(x.price) : tr("Enter price")}<span className="block text-xs text-muted">{BASIS[x.price_basis]}{x.price_day && `, ${day(x.price_day)}`}</span></button> },
        { id: "value", label: tr("Value ({0})", p.currency), align: "right", cell: (x) => number(x.value), value: (x) => x.value },
        { id: "gain", label: tr("Result"), align: "right", cell: (x) => <span className={tone(x.gain)}>{percent(x.gain_pct, { signed: true })}</span>, value: (x) => x.gain_pct },
        { id: "weight", label: tr("Weight"), align: "right", hide: "md", cell: (x) => percent(x.weight), value: (x) => x.weight },
        { id: "x", label: tr("Actions"), align: "right", hide: "sm", cell: (x) => <Button size="sm" variant="danger" aria-label={tr("Remove {0}", x.name)} onClick={() => drop(`/portfolios/${p.id}/positions/${x.id}`, tr("Position removed"))}>{tr("Remove")}</Button> },
      ]} />
      {p.value > 0 && (
        <div className="grid gap-10 lg:grid-cols-2">
          <Section title={tr("Weight by sector")}>
            <ul className="space-y-3">{p.sectors.map((s) => <li key={s.name}><div className="mb-1 flex justify-between"><span>{tr(s.name)}</span><span>{percent(s.weight)}</span></div><div className="h-1.5 rounded-sm bg-sunken"><div className="h-full rounded-sm bg-(--c1)" style={{ width: `${s.weight}%` }} /></div></li>)}</ul>
          </Section>
          <Section title={tr("Scenario")}>
            <div className="grid grid-cols-2 gap-3">
              <Field label={tr("Price change (%)")} error={valid ? undefined : tr("From -100 to 500")}>{(f) => <input {...f} inputMode="decimal" className="field" value={shock} onChange={(e) => setShock(e.target.value)} />}</Field>
              <Field label={tr("Applied to")}>{(f) => <select {...f} className="field" value={scope} onChange={(e) => setScope(e.target.value)}><option value="">{tr("All positions")}</option>{p.sectors.map((s) => <option key={s.name} value={s.name}>{tr(s.name)}</option>)}</select>}</Field>
            </div>
            {valid && <p className="mt-4 text-base">{tr("The portfolio would be worth")}{" "}<strong className="font-medium">{p.currency} {number(p.value + effect)}</strong>, <span className={tone(effect)}>{number(effect)} ({percent((effect / p.value) * 100, { signed: true })})</span>.</p>}
            <p className="mt-2 text-[13px] text-muted">{tr("A uniform move at constant exchange rates. Real prices rarely move together this way.")}</p>
          </Section>
        </div>
      )}
      {adding && <AddPosition p={p} onClose={() => setAdding(false)} />}
      {pricing && <SetPrice p={p} x={pricing} onClose={() => setPricing(null)} />}
      <Dialog open={removing} onClose={() => setRemoving(false)} title={tr("Delete {0}?", p.name)}>
        <p>{tr("Its {0} positions will be permanently removed.", p.positions.length)}</p>
        <div className="mt-6 flex justify-end gap-2"><Button onClick={() => setRemoving(false)}>{tr("Keep portfolio")}</Button><Button variant="danger" onClick={() => { setRemoving(false); drop(`/portfolios/${p.id}`, tr("Portfolio deleted")); }}>{tr("Delete portfolio")}</Button></div>
      </Dialog>
    </div>
  );
}

function AddPosition({ p, onClose }: { p: Portfolio; onClose: () => void }) {
  const cache = useQueryClient();
  const [company, setCompany] = useState<Company | null>(null);
  const [f, setF] = useState({ quantity: "", cost_price: "", currency: p.currency, manual_price: "", opened_on: new Date().toISOString().slice(0, 10) });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const num = (s: string) => Number(s.replace(",", "."));
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const found: Record<string, string> = {};
    if (!company) found.company = tr("Choose a company.");
    if (!(num(f.quantity) > 0)) found.quantity = tr("Enter a quantity above zero.");
    if (!(num(f.cost_price) > 0)) found.cost_price = tr("Enter a price above zero.");
    if (f.manual_price && !(num(f.manual_price) > 0)) found.manual_price = tr("Enter a price above zero, or leave empty.");
    if (!f.opened_on) found.opened_on = tr("Choose a date.");
    setErrors(found);
    if (Object.keys(found).length) return;
    setBusy(true);
    try {
      await api(`/portfolios/${p.id}/positions`, { body: { company_id: company!.id, quantity: num(f.quantity), cost_price: num(f.cost_price), currency: f.currency, manual_price: f.manual_price ? num(f.manual_price) : null, opened_on: f.opened_on } });
      await cache.invalidateQueries({ queryKey: ["/portfolios"] });
      onClose();
    } catch (err) { setErrors({ form: (err as Error).message }); setBusy(false); }
  };
  const input = (key: "quantity" | "cost_price" | "manual_price", label: string, hint?: string) => <Field label={label} error={errors[key]} hint={hint}>{(a) => <input {...a} inputMode="decimal" className="field" value={f[key]} onChange={(e) => setF({ ...f, [key]: e.target.value })} />}</Field>;
  return (
    <Dialog open onClose={onClose} title={tr("Add position")}>
      <form onSubmit={submit} className="space-y-4">
        {errors.form && <ErrorNote error={errors.form} />}
        <Field label={tr("Company")} error={errors.company} hint={company ? tr("Selected: {0}", company.name) : undefined}>{(a) => <CompanyPicker id={a.id} onPick={(c) => { setCompany(c); setF((x) => ({ ...x, currency: c.quote?.currency ?? x.currency })); }} />}</Field>
        {company?.quote && <p className="text-[13px] text-muted">{tr("Last close:")}{" "}<PriceCell quote={company.quote} /></p>}
        <div className="grid grid-cols-2 gap-3">{input("quantity", tr("Quantity"))}{input("cost_price", tr("Purchase price"))}</div>
        <div className="grid grid-cols-2 gap-3">
          <Field label={tr("Currency")}>{(a) => <select {...a} className="field" value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value })}>{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</select>}</Field>
          <Field label={tr("Purchase date")} error={errors.opened_on}>{(a) => <input {...a} type="date" max={new Date().toISOString().slice(0, 10)} className="field" value={f.opened_on} onChange={(e) => setF({ ...f, opened_on: e.target.value })} />}</Field>
        </div>
        {!company?.quote && input("manual_price", tr("Current price (optional)"), tr("No price feed covers this company. Enter a price to value the position."))}
        <div className="flex justify-end gap-2 pt-2"><Button onClick={onClose}>{tr("Cancel")}</Button><Button type="submit" variant="primary" busy={busy}>{tr("Add position")}</Button></div>
      </form>
    </Dialog>
  );
}

function SetPrice({ p, x, onClose }: { p: Portfolio; x: Position; onClose: () => void }) {
  const cache = useQueryClient();
  const [value, setValue] = useState(x.price_basis === "entered" ? String(x.price) : "");
  const [error, setError] = useState<string>();
  const save = async (price: number | null) => {
    if (price !== null && !(price > 0)) return setError(tr("Enter a price above zero."));
    try { await api(`/portfolios/${p.id}/positions/${x.id}`, { method: "PATCH", body: { manual_price: price } }); await cache.invalidateQueries({ queryKey: ["/portfolios"] }); onClose(); }
    catch (e) { setError((e as Error).message); }
  };
  return (
    <Dialog open onClose={onClose} title={tr("Price of {0}", x.name)}>
      <form onSubmit={(e) => { e.preventDefault(); save(Number(value.replace(",", "."))); }} className="space-y-4">
        <Field label={tr("Price in {0}", x.currency)} error={error} hint={tr("It replaces any feed price and is labelled as entered by you.")}>{(a) => <input {...a} autoFocus inputMode="decimal" className="field" value={value} onChange={(e) => setValue(e.target.value)} />}</Field>
        <div className="flex justify-end gap-2">{x.price_basis === "entered" && <Button onClick={() => save(null)}>{tr("Remove my price")}</Button>}<Button type="submit" variant="primary">{tr("Save price")}</Button></div>
      </form>
    </Dialog>
  );
}
