"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { AnnualAccounts } from "@/components/annual-accounts";
import { Chart } from "@/components/charts";
import { DataTable, Pager } from "@/components/data-table";
import { useSession } from "@/components/session";
import { Button, Dialog, Empty, ErrorNote, Field, Load, Note, PageHeader, Section, Segmented, Tabs, Tag, Term, cx, textLink, useParam, useToast } from "@/components/ui";
import { api, query, useApi } from "@/lib/api";
import { ago, compact, day, money, month, number, percent, tone } from "@/lib/format";
import type { Analysis, ReportRow, Role, Scenario, Variance, Workspace, WorkspaceDoc } from "@/lib/types";
import { LOCALE, tr } from "@/lib/i18n";

const RANK: Record<Role, number> = { viewer: 0, analyst: 1, admin: 2, owner: 3 };
const ROLE_HELP: Record<string, string> = { viewer: tr("Reads analyses, documents and reports"), analyst: tr("Also adds data and creates reports"), admin: tr("Also manages the team, settings and activity log") };

export default function WorkspacePage() {
  const { workspace } = useSession();
  const [creating, setCreating] = useParam("new");
  if (creating || !workspace) return <Create cancel={workspace ? () => setCreating("") : undefined} />;
  return <Space key={workspace.id} w={workspace} />;
}

type OrgForm = { name: string; industry: string; country: string; currency: string; fiscal_year_start: number; retention_days: number | null };
const MONTHS = Array.from({ length: 12 }, (_, i) => new Date(Date.UTC(2024, i, 1)).toLocaleDateString(LOCALE, { month: "long", timeZone: "UTC" }));

function OrgFields({ f, set, errors }: { f: OrgForm; set: (f: OrgForm) => void; errors: Record<string, string> }) {
  return (
    <>
      <Field label={tr("Organisation name")} error={errors.name}>{(p) => <input {...p} maxLength={160} className="field" value={f.name} onChange={(e) => set({ ...f, name: e.target.value })} />}</Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={tr("Activity (optional)")}>{(p) => <input {...p} maxLength={120} className="field" value={f.industry} onChange={(e) => set({ ...f, industry: e.target.value })} />}</Field>
        <Field label={tr("Country (optional)")}>{(p) => <input {...p} maxLength={120} className="field" value={f.country} onChange={(e) => set({ ...f, country: e.target.value })} />}</Field>
        <Field label={tr("Currency")} error={errors.currency} hint={tr("Three-letter code, for example XOF")}>{(p) => <input {...p} maxLength={3} className="field uppercase" value={f.currency} onChange={(e) => set({ ...f, currency: e.target.value.toUpperCase() })} />}</Field>
        <Field label={tr("Financial year starts in")}>{(p) => <select {...p} className="field" value={f.fiscal_year_start} onChange={(e) => set({ ...f, fiscal_year_start: Number(e.target.value) })}>{MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</select>}</Field>
      </div>
    </>
  );
}
const check = (f: OrgForm) => ({ ...(f.name.trim().length < 2 ? { name: tr("Enter at least 2 characters.") } : {}), ...(/^[A-Z]{3}$/.test(f.currency) ? {} : { currency: "Enter a three-letter code." }) }) as Record<string, string>;

function Create({ cancel }: { cancel?: () => void }) {
  const { selectWorkspace } = useSession();
  const cache = useQueryClient();
  const router = useRouter();
  const [f, setF] = useState<OrgForm>({ name: "", industry: "", country: "", currency: "XOF", fiscal_year_start: 1, retention_days: null });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const found = check(f);
    setErrors(found);
    if (Object.keys(found).length) return;
    setBusy(true);
    try {
      const w = await api<Workspace>("/workspaces", { body: f });
      await cache.invalidateQueries({ queryKey: ["/auth/me"] });
      selectWorkspace(w.id);
      router.replace("/workspace");
    } catch (err) { setErrors({ form: (err as Error).message }); setBusy(false); }
  };
  return (
    <div className="grid gap-x-16 gap-y-10 lg:grid-cols-[minmax(0,34rem)_minmax(0,22rem)]">
      <div>
        <PageHeader title={tr("Create a workspace")}>{tr("A private space to analyse your organisation's own accounts.")}</PageHeader>
        <form onSubmit={submit} className="space-y-4">
          {errors.form && <ErrorNote error={errors.form} />}
          <OrgFields f={f} set={setF} errors={errors} />
          <div className="flex gap-2 pt-2"><Button type="submit" variant="primary" busy={busy}>{tr("Create workspace")}</Button>{cancel && <Button onClick={cancel}>{tr("Cancel")}</Button>}</div>
        </form>
      </div>
      <Section title={tr("What you can do here")} className="lg:mt-2">
        <ul className="space-y-3 text-muted">
          <li>{tr("Import a monthly ledger or your SYSCOHADA statements, and search PDF documents.")}</li>
          <li>{tr("Follow revenue, costs, margins, cash and budget execution.")}</li>
          <li>{tr("Ask why a figure changed and see the entries behind the answer.")}</li>
          <li>{tr("Invite colleagues with a role. Only members can open the workspace.")}</li>
        </ul>
      </Section>
    </div>
  );
}

function Space({ w }: { w: Workspace }) {
  const [tab, setTab] = useParam("tab", "performance");
  const rank = RANK[w.role];
  const analysis = useApi<Analysis>(`/workspaces/${w.id}/analysis`);
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  const toast = useToast();
  const { openCopilot } = useSession();
  const tabs = [{ id: "performance", label: tr("Performance") }, { id: "scenario", label: tr("Cash scenario") }, { id: "accounts", label: tr("Annual accounts") }, { id: "data", label: tr("Data") }, { id: "team", label: tr("Team") }, ...(rank >= 2 ? [{ id: "activity", label: tr("Activity log") }, { id: "settings", label: tr("Settings") }] : [])];
  const report = async () => {
    setBusy(true);
    try { router.push(`/reports/${(await api<ReportRow>("/reports", { body: { kind: "corporate", org_id: w.id } })).id}`); }
    catch (e) { toast((e as Error).message, "error"); setBusy(false); }
  };
  const a = analysis.data;
  return (
    <>
      <PageHeader title={w.name} actions={a?.has_data && <><Button onClick={() => openCopilot(tr("Why did our operating expenses change this quarter?"))}>{tr("Ask about this data")}</Button>{rank >= 1 && <Button variant="primary" busy={busy} onClick={report}>{tr("Create report")}</Button>}</>}>
        {a?.has_data ? tr("Accounts from {0} to {1}, in {2}.", month(a.from), month(a.to), a.currency) : tr("Private to members of this workspace.")}
      </PageHeader>
      {a?.sample && <div className="mb-6"><Note tone="warn">{tr("This workspace shows sample data from a fictional company. Delete the sample file under Data before importing your own accounts.")}</Note></div>}
      <Tabs label={tr("Workspace sections")} tabs={tabs} value={tabs.some((t) => t.id === tab) ? tab : "performance"} onChange={(t) => setTab(t, { page: "" })} />
      {tab === "accounts" ? <AnnualAccounts w={w} canEdit={rank >= 1} /> : tab === "data" ? <Data w={w} canEdit={rank >= 1} /> : tab === "team" ? <Team w={w} /> : tab === "activity" && rank >= 2 ? <Activity w={w} /> : tab === "settings" && rank >= 2 ? <OrgSettings w={w} />
        : <Load q={analysis} rows={12}>{(d) => !d.has_data ? <Start w={w} canEdit={rank >= 1} toData={() => setTab("data")} /> : tab === "scenario" ? <Scenarios w={w} /> : <Performance a={d} />}</Load>}
    </>
  );
}

function useRefresh(w: Workspace) {
  const cache = useQueryClient();
  return () => Promise.all(["analysis", "documents", "scenario"].map((k) => cache.invalidateQueries({ queryKey: [`/workspaces/${w.id}/${k}`] })));
}

function Start({ w, canEdit, toData }: { w: Workspace; canEdit: boolean; toData: () => void }) {
  const refresh = useRefresh(w);
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const sample = async () => {
    setBusy(true);
    try { await api(`/workspaces/${w.id}/sample`, { method: "POST" }); await refresh(); toast(tr("Sample data loaded")); }
    catch (e) { toast((e as Error).message, "error"); }
    setBusy(false);
  };
  return (
    <Empty title={tr("No accounts have been imported")} action={canEdit && <><Button variant="primary" onClick={toData}>{tr("Import your data")}</Button><Button busy={busy} onClick={sample}>{tr("Try with sample data")}</Button></>}>
      {canEdit ? tr("Import a monthly ledger to see results, cash and budget execution. Sample data belongs to a fictional company and can be deleted at any time.") : tr("An analyst or administrator of this workspace can import them.")}
    </Empty>
  );
}

function Performance({ a }: { a: Analysis }) {
  const t = a.trailing, p = a.prior;
  const change = (k: "revenue" | "operating_expense" | "operating_income" | "net_income") => (p && p[k] ? ((t[k] - p[k]) / Math.abs(p[k])) * 100 : null);
  const cash = a.cash.at(-1);
  const figures: [string, string, number | null, string | null, boolean][] = [
    [tr("Revenue"), money(t.revenue, a.currency), change("revenue"), null, true],
    [tr("Gross profit"), money(t.gross_profit, a.currency), null, t.revenue ? tr("{0} of revenue", percent((t.gross_profit / t.revenue) * 100)) : null, true],
    [tr("Operating income"), money(t.operating_income, a.currency), change("operating_income"), t.revenue ? tr("{0} of revenue", percent((t.operating_income / t.revenue) * 100)) : null, true],
    [tr("Net income"), money(t.net_income, a.currency), change("net_income"), t.revenue ? tr("{0} of revenue", percent((t.net_income / t.revenue) * 100)) : null, true],
  ];
  return (
    <div className="space-y-12">
      <div>
        <dl className="grid grid-cols-2 border-t-2 border-b border-ink border-b-line lg:grid-cols-5">
          {figures.map(([label, value, delta, sub]) => <div key={label} className="py-3.5 pr-4"><dt className="text-[13px] text-muted">{label}</dt><dd className="mt-1 text-[21px] leading-7 font-semibold tracking-tight">{value}</dd><dd className="text-[13px] text-muted">{delta !== null && <span className={tone(delta)}>{percent(delta, { signed: true })} </span>}{sub}</dd></div>)}
          <div className="py-3.5"><dt className="text-[13px] text-muted">{tr("Cash balance")}</dt><dd className="mt-1 text-[21px] leading-7 font-semibold tracking-tight">{cash ? money(cash.value, a.currency) : tr("Not provided")}</dd>{cash && <dd className="text-[13px] text-muted">{tr("End of {0}", month(cash.month))}</dd>}</div>
        </dl>
        <p className="mt-3 text-[13px] text-muted">{tr("Last {0} months to {1}", t.months, month(a.to))}{p ? tr(", compared with the same length of time before") : ""}.{a.missing_months.length > 0 && tr(" No entries for {0}.", a.missing_months.map(month).join(", "))}</p>
      </div>
      <div className="grid gap-6 xl:grid-cols-2">
        <Chart title={tr("Revenue and operating income")} unit={a.currency} series={[{ name: tr("Revenue"), points: a.monthly.map((m) => [m.month, m.revenue]) }, { name: tr("Operating income"), points: a.monthly.map((m) => [m.month, m.operating_income]) }]} />
        {a.cash.length > 0 ? <Chart title={tr("Cash balance")} unit={a.currency} series={[{ name: tr("Cash"), points: a.cash.map((c) => [c.month, c.value]) }]} /> : <Empty title={tr("No cash balance in this data")}>{tr("Add entries with the category Cash balance to follow cash and run scenarios.")}</Empty>}
      </div>
      <Changes a={a} />
      {a.budget && (
        <Section title={tr("Budget execution")} aside={tr("{0} to {1}", month(a.budget.from), month(a.budget.to))}>
          <DataTable caption={tr("Budget execution")} rows={a.budget.rows} rowKey={(r) => r.key} columns={[
            { id: "label", label: tr("Line"), cell: (r) => <span className="font-medium">{r.label}</span> },
            { id: "actual", label: tr("Actual"), align: "right", cell: (r) => compact(r.actual) },
            { id: "budget", label: tr("Budget"), align: "right", cell: (r) => compact(r.budget) },
            { id: "gap", label: tr("Gap"), align: "right", cell: (r) => <span className={r.favourable ? "text-up" : "text-down"}>{r.gap > 0 && "+"}{compact(r.gap)}<span className="block text-xs">{r.favourable ? tr("Favourable") : tr("Unfavourable")}</span></span> },
            { id: "exec", label: tr("Execution"), align: "right", hide: "sm", cell: (r) => percent(r.execution) },
          ]} />
        </Section>
      )}
      <div className="grid gap-x-10 gap-y-12 xl:grid-cols-2">
        <Section title={tr("Contribution by activity")}>
          <DataTable caption={tr("Activities")} rows={a.activities.rows} rowKey={(r) => r.name} initialSort={{ id: "contribution", desc: true }} empty={<p className="text-muted">{tr("Entries carry no activity.")}</p>} columns={[
            { id: "name", label: tr("Activity"), cell: (r) => r.name },
            { id: "revenue", label: tr("Revenue"), align: "right", cell: (r) => compact(r.revenue), value: (r) => r.revenue },
            { id: "contribution", label: tr("Contribution"), help: tr("Revenue less the costs recorded against the activity."), align: "right", cell: (r) => compact(r.contribution), value: (r) => r.contribution },
            { id: "margin", label: tr("Margin"), align: "right", cell: (r) => percent(r.margin), value: (r) => r.margin },
          ]} />
          {a.activities.shared_costs > 0 && <p className="mt-3 text-[13px] text-muted">{tr("{0} of shared costs are not allocated to any activity.", money(a.activities.shared_costs, a.currency))}</p>}
        </Section>
        <Section title={tr("Unusual entries")}>
          {a.anomalies.length ? <ul className="divide-y divide-line">{a.anomalies.map((x) => <li key={x.month + x.account} className="flex justify-between gap-4 py-2.5"><span><span className="font-medium">{x.account}</span><span className="block text-[13px] text-muted">{tr("{0}, usually near {1}", month(x.month), compact(x.typical))}</span></span><span className="text-right">{compact(x.amount)}<span className="block text-[13px] text-muted">{percent(x.deviation_pct, { signed: true, digits: 0 })}</span></span></li>)}</ul>
            : <p className="text-muted">{tr("No entry stands far from the usual level of its account.")}</p>}
          <p className="mt-3 text-[13px] text-muted">{tr("Statistical outliers to check, not proven errors.")}</p>
        </Section>
      </div>
      {a.forecast && (
        <Section title={tr("Projection")}>
          <div className="grid gap-6 xl:grid-cols-2">{(["revenue", "operating_expense"] as const).map((k) => {
            const f = a.forecast!.series[k], last = a.monthly.at(-1)!;
            return <Chart key={k} title={k === "revenue" ? tr("Revenue") : tr("Operating expenses")} unit={a.currency} height={220} band={f.map((x) => ({ x: x.month, low: x.low, high: x.high }))} series={[{ name: tr("Actual"), points: a.monthly.map((m) => [m.month, m[k]]) }, { name: tr("Projection"), points: [[last.month, last[k]], ...f.map((x) => [x.month, x.value] as [string, number])] }]} />;
          })}</div>
          <p className="mt-3 max-w-3xl text-[13px] text-muted">{a.forecast.basis}. {a.forecast.assumptions.join(" ")}</p>
        </Section>
      )}
    </div>
  );
}

function Changes({ a }: { a: Analysis }) {
  const [key, setKey] = useState<"revenue" | "cost_of_sales" | "operating_expense">("operating_expense");
  const v: Variance | null = a.variance[key];
  return (
    <Section title={tr("What changed last quarter")}>
      <Segmented label={tr("Line")} value={key} onChange={setKey} options={[{ id: "operating_expense", label: tr("Operating expenses") }, { id: "revenue", label: tr("Revenue") }, { id: "cost_of_sales", label: tr("Cost of sales") }]} />
      {!v ? <p className="mt-4 text-muted">{tr("Two complete quarters are needed.")}</p> : (
        <div className="mt-4 grid gap-x-10 gap-y-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)]">
          <p className="prose-line">{tr("{0} went from {1} in {2} to {3} in {4},", v.label, money(v.before, a.currency), v.from, money(v.after, a.currency), v.to)}{" "}{v.change >= 0 ? tr("up") : tr("down")} {compact(Math.abs(v.change))}{v.change_pct !== null && ` (${percent(v.change_pct, { signed: true })})`}.</p>
          <DataTable caption={tr("Drivers of the change")} rows={v.drivers} rowKey={(d) => d.name} columns={[
            { id: "name", label: tr("Account"), cell: (d) => d.name },
            { id: "before", label: v.from, align: "right", hide: "sm", cell: (d) => compact(d.before) },
            { id: "after", label: v.to, align: "right", hide: "sm", cell: (d) => compact(d.after) },
            { id: "change", label: tr("Change"), align: "right", cell: (d) => `${d.change > 0 ? "+" : ""}${compact(d.change)}` },
          ]} />
        </div>
      )}
    </Section>
  );
}

function Scenarios({ w }: { w: Workspace }) {
  const [f, setF] = useState({ revenue: -10, opex: 0, months: 6 });
  const q = useApi<Scenario>(`/workspaces/${w.id}/scenario${query({ revenue: String(f.revenue), opex: String(f.opex), months: f.months })}`, { placeholderData: (p) => p });
  const slider = (key: "revenue" | "opex", label: string) => (
    <Field label={tr("{0}: {1}", label, percent(f[key], { signed: true, digits: 0 }))}>{(p) => <input {...p} type="range" min={-50} max={50} step={5} value={f[key]} onChange={(e) => setF({ ...f, [key]: Number(e.target.value) })} className="w-full accent-(--accent)" />}</Field>
  );
  return (
    <div className="grid gap-x-12 gap-y-8 lg:grid-cols-[17rem_minmax(0,1fr)]">
      <div className="space-y-6">
        {slider("revenue", tr("Revenue"))}{slider("opex", tr("Operating expenses"))}
        <Field label={tr("Horizon")}>{(p) => <select {...p} className="field" value={f.months} onChange={(e) => setF({ ...f, months: Number(e.target.value) })}>{[3, 6, 12, 18, 24].map((m) => <option key={m} value={m}>{tr("{0} months", m)}</option>)}</select>}</Field>
        <Button size="sm" onClick={() => setF({ revenue: -10, opex: 0, months: 6 })}>{tr("Reset")}</Button>
      </div>
      <Load q={q} rows={9}>{(s) => (
        <div className="space-y-6">
          {s.path.length ? <>
            <p className="prose-line max-w-[62ch]">{s.runway_months !== null ? tr("Cash would run out after about {0} months.", number(s.runway_months, 0)) : tr("Cash would reach {0} by {1}.", money(s.path.at(-1)!.scenario, s.currency), month(s.path.at(-1)!.month))}{" "}{tr("That is {0}", money(Math.abs(s.impact), s.currency))}{" "}{s.impact < 0 ? tr("less") : tr("more")}{" "}{tr("than if recent months simply repeated.")}</p>
            <Chart title={tr("Cash balance")} unit={s.currency} height={280} series={[{ name: tr("Recent trend continues"), points: s.path.map((x) => [x.month, x.base]) }, { name: tr("Your scenario"), points: s.path.map((x) => [x.month, x.scenario]) }]} />
          </> : <Note tone="warn">{tr("There is no cash balance in the data, so only the monthly effect can be shown.")}</Note>}
          <DataTable caption={tr("Average month")} rows={Object.keys(s.base_monthly)} rowKey={(k) => k} columns={[
            { id: "k", label: tr("Average month"), cell: (k) => tr(k.replaceAll("_", " ").replace(/^./, (c) => c.toUpperCase())) },
            { id: "b", label: tr("Recent"), align: "right", cell: (k) => compact(s.base_monthly[k]) },
            { id: "s", label: tr("Scenario"), align: "right", cell: (k) => compact(s.scenario_monthly[k]) },
          ]} />
          <div className="text-[13px] text-muted"><p>{s.basis}.</p><ul className="mt-1 list-disc pl-5">{s.assumptions.map((x) => <li key={x}>{x}</li>)}</ul></div>
        </div>
      )}</Load>
    </div>
  );
}

const size = (b: number) => (b > 1048576 ? tr("{0} MB", (b / 1048576).toFixed(1)) : tr("{0} KB", Math.max(1, Math.round(b / 1024))));

function Data({ w, canEdit }: { w: Workspace; canEdit: boolean }) {
  const q = useApi<WorkspaceDoc[]>(`/workspaces/${w.id}/documents`);
  const refresh = useRefresh(w);
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [mapping, setMapping] = useState<WorkspaceDoc | null>(null);
  const [removing, setRemoving] = useState<WorkspaceDoc | null>(null);
  const upload = async (file?: File) => {
    if (!file) return;
    setBusy(true);
    setError(null);
    const form = new FormData();
    form.append("file", file);
    try {
      const d = await api<WorkspaceDoc>(`/workspaces/${w.id}/documents`, { form });
      await refresh();
      if (d.kind === "pdf") toast(tr("Document stored. Its text can now be searched by the assistant."));
      else setMapping(d);
    } catch (e) { setError(e as Error); }
    setBusy(false);
    if (input.current) input.current.value = "";
  };
  const remove = async () => {
    try { await api(`/workspaces/${w.id}/documents/${removing!.id}`, { method: "DELETE" }); await refresh(); toast(tr("Document and its entries deleted")); }
    catch (e) { toast((e as Error).message, "error"); }
    setRemoving(null);
  };
  return (
    <div className="space-y-8">
      {canEdit && (
        <div onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); upload(e.dataTransfer.files[0]); }} className="rounded bg-sunken px-6 py-6">
          <p className="font-medium">{tr("Add a ledger or a document")}</p>
          <p className="mt-1 max-w-2xl text-muted">{tr("Excel and CSV files become figures after you confirm the columns. PDF files become searchable text. One row per period, category and account works best.")}</p>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <Button variant="primary" busy={busy} onClick={() => input.current?.click()}>{tr("Choose a file")}</Button>
            <a href={`/api/workspaces/${w.id}/template`} className={textLink}>{tr("Download a template")}</a>
            <input ref={input} type="file" accept=".csv,.xlsx,.pdf" aria-label={tr("File to add")} className="sr-only" tabIndex={-1} onChange={(e) => upload(e.target.files?.[0])} />
          </div>
        </div>
      )}
      {error && <ErrorNote error={error} />}
      <Load q={q}>{(docs) => (
        <DataTable caption={tr("Documents")} rows={docs} rowKey={(d) => d.id} empty={<Empty title={tr("No document yet")} />} columns={[
          { id: "name", label: tr("Document"), cell: (d) => <span><span className="font-medium break-all">{d.filename}</span> {d.is_sample && <Tag tone="warn">{tr("Sample")}</Tag>}<span className="block text-[13px] text-muted">{d.detail}</span></span> },
          { id: "size", label: tr("Size"), align: "right", hide: "md", cell: (d) => size(d.size) },
          { id: "date", label: tr("Added"), align: "right", hide: "sm", cell: (d) => day(d.created_at) },
          { id: "act", label: tr("Actions"), align: "right", cell: (d) => <span className="inline-flex flex-wrap items-center justify-end gap-2">{canEdit && d.kind !== "pdf" && <Button size="sm" onClick={() => setMapping(d)}>{d.status === "imported" ? tr("Review columns") : tr("Import")}</Button>}<a className={cx("px-1", textLink)} href={`/api/workspaces/${w.id}/documents/${d.id}/download`}>{tr("Download")}</a>{canEdit && <Button size="sm" variant="danger" aria-label={tr("Delete {0}", d.filename)} onClick={() => setRemoving(d)}>{tr("Delete")}</Button>}</span> },
        ]} />
      )}</Load>
      {mapping && <Mapping w={w} d={mapping} onClose={() => setMapping(null)} />}
      <Dialog open={!!removing} onClose={() => setRemoving(null)} title={tr("Delete this document?")}>
        <p>{tr("{0} and every figure imported from it will be permanently removed from the workspace.", removing?.filename)}</p>
        <div className="mt-6 flex justify-end gap-2"><Button onClick={() => setRemoving(null)}>{tr("Keep document")}</Button><Button variant="danger" onClick={remove}>{tr("Delete document")}</Button></div>
      </Dialog>
    </div>
  );
}

type Preview = { headers: string[]; rows: string[][]; total: number; mapping: Record<string, number | null>; fields: Record<string, boolean> };
const FIELD_HELP: Record<string, string> = {
  period: tr("The month, for example 2026-01."), category: tr("Revenue, cost of sales, operating expenses, financial cost, tax or cash balance."), account: tr("The name of the line, for example Salaries."),
  amount: tr("A positive number."), activity: tr("Business line, used to compare contributions."), scenario: tr("Actual or budget. Without it, every row counts as actual."),
};

function Mapping({ w, d, onClose }: { w: Workspace; d: WorkspaceDoc; onClose: () => void }) {
  const q = useApi<Preview>(`/workspaces/${w.id}/documents/${d.id}/preview`, { staleTime: 0 });
  const refresh = useRefresh(w);
  const toast = useToast();
  const [edited, setEdited] = useState<Record<string, number | null>>({});
  const [error, setError] = useState<Error | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (m: Record<string, number | null>, fields: Record<string, boolean>) => {
    const missing = Object.keys(fields).filter((k) => fields[k] && m[k] == null);
    if (missing.length) return setError(new Error(tr("Choose a column for: {0}.", missing.map((k) => tr(k)).join(", "))));
    setBusy(true);
    setError(null);
    try { const r = await api<{ rows: number }>(`/workspaces/${w.id}/documents/${d.id}/import`, { body: { mapping: m } }); await refresh(); toast(tr("{0} rows imported", r.rows)); onClose(); }
    catch (e) { setError(e as Error); setBusy(false); }
  };
  return (
    <Dialog open onClose={onClose} title={tr("Match the columns")}>
      <Load q={q} rows={6}>{(p) => {
        const m = { ...p.mapping, ...edited };
        return (
          <div className="space-y-4">
            <p className="text-muted">{tr("{0} rows found in {1}. Check which column holds each piece of information.", p.total, d.filename)}</p>
            {error && <ErrorNote error={error} />}
            {Object.entries(p.fields).map(([k, required]) => {
              const column = m[k];
              return (
                <div key={k} className="grid grid-cols-[8rem_1fr] items-center gap-3">
                  <label htmlFor={`map-${k}`} className="font-medium capitalize"><Term help={FIELD_HELP[k]}>{tr(k)}</Term>{!required && <span className="block text-xs font-normal text-muted normal-case">{tr("optional")}</span>}</label>
                  <div className="min-w-0"><select id={`map-${k}`} className="field" value={column ?? ""} onChange={(e) => setEdited({ ...edited, [k]: e.target.value === "" ? null : Number(e.target.value) })}><option value="">{tr("Not in this file")}</option>{p.headers.map((h, i) => <option key={i} value={i}>{h || tr("Column {0}", i + 1)}</option>)}</select>
                    {column != null && <p className="mt-1 truncate text-xs text-muted">{p.rows.slice(0, 3).map((r) => r[column]).filter(Boolean).join(", ")}</p>}</div>
                </div>
              );
            })}
            <div className="flex justify-end gap-2 pt-2"><Button onClick={onClose}>{tr("Later")}</Button><Button variant="primary" busy={busy} onClick={() => submit(m, p.fields)}>{tr("Import {0} rows", p.total)}</Button></div>
          </div>
        );
      }}</Load>
    </Dialog>
  );
}

type TeamData = { members: { user_id: string; name: string; email: string; role: Role; since: string }[]; invitations: { id: string; email: string; role: Role; expires_at: string }[] };

function Team({ w }: { w: Workspace }) {
  const { me } = useSession();
  const path = `/workspaces/${w.id}/team`;
  const q = useApi<TeamData>(path);
  const cache = useQueryClient();
  const router = useRouter();
  const toast = useToast();
  const admin = RANK[w.role] >= 2;
  const [f, setF] = useState({ email: "", role: "analyst" });
  const [error, setError] = useState<string>();
  const [link, setLink] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const roles = w.role === "owner" ? ["viewer", "analyst", "admin"] : ["viewer", "analyst"];
  const act = async (fn: () => Promise<unknown>, done: string) => {
    try { await fn(); await cache.invalidateQueries({ queryKey: [path] }); toast(done); } catch (e) { toast((e as Error).message, "error"); }
  };
  const invite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^\S+@\S+\.\S+$/.test(f.email)) return setError(tr("Enter a valid email address."));
    setError(undefined);
    setBusy(true);
    try { const r = await api<{ path: string }>(`/workspaces/${w.id}/invitations`, { body: f }); setLink(window.location.origin + r.path); setF({ ...f, email: "" }); cache.invalidateQueries({ queryKey: [path] }); }
    catch (err) { setError((err as Error).message); }
    setBusy(false);
  };
  const copy = async () => { try { await navigator.clipboard.writeText(link!); toast(tr("Link copied")); } catch { toast(tr("Copying is blocked by the browser. Select the link and copy it."), "error"); } };
  const leave = async () => {
    try { await api(`${path}/${me.id}`, { method: "DELETE" }); await cache.invalidateQueries({ queryKey: ["/auth/me"] }); router.replace("/"); } catch (e) { toast((e as Error).message, "error"); }
  };
  return (
    <div className="grid gap-x-12 gap-y-10 xl:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
      <div className="min-w-0 space-y-10">
        <Load q={q}>{(d) => (
          <>
            <DataTable caption={tr("Members")} rows={d.members} rowKey={(m) => m.user_id} columns={[
              { id: "name", label: tr("Member"), cell: (m) => <span className="font-medium">{m.name}{m.user_id === me.id && <span className="font-normal text-muted">{" "}{tr("(you)")}</span>}<span className="block text-[13px] font-normal text-muted">{m.email}</span></span> },
              { id: "since", label: tr("Since"), hide: "sm", cell: (m) => day(m.since) },
              { id: "role", label: tr("Role"), cell: (m) => admin && m.role !== "owner" && m.user_id !== me.id && roles.includes(m.role) ? <select aria-label={tr("Role of {0}", m.name)} className="field !w-auto" value={m.role} onChange={(e) => act(() => api(`${path}/${m.user_id}`, { method: "PATCH", body: { role: e.target.value } }), tr("Role changed"))}>{roles.map((r) => <option key={r} value={r}>{tr(r)}</option>)}</select> : <span className="capitalize">{tr(m.role)}</span> },
              { id: "x", label: tr("Actions"), align: "right", cell: (m) => m.role === "owner" ? null : m.user_id === me.id ? <Button size="sm" variant="danger" onClick={leave}>{tr("Leave")}</Button> : admin && roles.includes(m.role) ? <Button size="sm" variant="danger" aria-label={tr("Remove {0}", m.name)} onClick={() => act(() => api(`${path}/${m.user_id}`, { method: "DELETE" }), tr("Member removed"))}>{tr("Remove")}</Button> : null },
            ]} />
            {d.invitations.length > 0 && <Section title={tr("Pending invitations")}><ul className="divide-y divide-line">{d.invitations.map((i) => <li key={i.id} className="flex items-center justify-between gap-4 py-2.5"><span>{i.email}<span className="block text-[13px] text-muted">{tr("As {0}, valid until {1}", tr(i.role), day(i.expires_at))}</span></span><Button size="sm" onClick={() => act(() => api(`/workspaces/${w.id}/invitations/${i.id}`, { method: "DELETE" }), tr("Invitation cancelled"))}>{tr("Cancel")}</Button></li>)}</ul></Section>}
          </>
        )}</Load>
      </div>
      <div className="space-y-10">
        {admin && (
          <Section title={tr("Invite someone")}>
            <form onSubmit={invite} noValidate className="space-y-4">
              <Field label={tr("Email")} error={error}>{(p) => <input {...p} type="email" className="field" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />}</Field>
              <Field label={tr("Role")} hint={ROLE_HELP[f.role]}>{(p) => <select {...p} className="field" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>{roles.map((r) => <option key={r} value={r}>{tr(r)}</option>)}</select>}</Field>
              <Button type="submit" variant="primary" busy={busy}>{tr("Create invitation link")}</Button>
            </form>
            {link && <div className="mt-5 rounded border border-line-strong bg-surface p-4"><p className="font-medium">{tr("Send this link yourself")}</p><p className="mt-1 text-[13px] text-muted">{tr("No email is sent. The link works once, for that address only, for 7 days. It is not shown again.")}</p><input readOnly aria-label={tr("Invitation link")} value={link} onFocus={(e) => e.target.select()} className="field mt-3" /><Button size="sm" className="mt-3" onClick={copy}>{tr("Copy link")}</Button></div>}
          </Section>
        )}
        <Section title={tr("Roles")}><dl className="space-y-2.5">{Object.entries(ROLE_HELP).map(([r, h]) => <div key={r}><dt className="font-medium capitalize">{tr(r)}</dt><dd className="text-muted">{h}</dd></div>)}</dl></Section>
      </div>
    </div>
  );
}

function Activity({ w }: { w: Workspace }) {
  const [page, setPage] = useParam("page", "1");
  const q = useApi<{ total: number; size: number; items: { id: number; action: string; detail: string; user: string; created_at: string }[] }>(`/workspaces/${w.id}/audit${query({ page })}`, { placeholderData: (p) => p, staleTime: 0 });
  return (
    <Load q={q} rows={10}>{(d) => (
      <>
        <DataTable caption={tr("Activity log")} rows={d.items} rowKey={(r) => r.id} columns={[
          { id: "at", label: tr("When"), cell: (r) => <span className="whitespace-nowrap" title={new Date(r.created_at).toLocaleString(LOCALE)}>{ago(r.created_at)}</span> },
          { id: "user", label: tr("Who"), cell: (r) => r.user },
          { id: "action", label: tr("Action"), cell: (r) => tr(r.action.replace(/[._]/g, " ").replace(/^./, (c) => c.toUpperCase())) },
          { id: "detail", label: tr("Detail"), hide: "sm", cell: (r) => <span className="break-words text-muted">{r.detail}</span> },
        ]} />
        <Pager page={Number(page)} size={d.size} total={d.total} unit={tr("events")} onPage={(p) => setPage(String(p))} />
      </>
    )}</Load>
  );
}

function OrgSettings({ w }: { w: Workspace }) {
  const q = useApi<OrgForm>(`/workspaces/${w.id}`);
  return <Load q={q}>{(o) => <OrgSettingsForm w={w} o={o} />}</Load>;
}

function OrgSettingsForm({ w, o }: { w: Workspace; o: OrgForm }) {
  const cache = useQueryClient();
  const toast = useToast();
  const [f, setF] = useState<OrgForm>({ name: o.name, industry: o.industry, country: o.country, currency: o.currency, fiscal_year_start: o.fiscal_year_start, retention_days: o.retention_days });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const found = check(f);
    setErrors(found);
    if (Object.keys(found).length) return;
    setBusy(true);
    try {
      await api(`/workspaces/${w.id}`, { method: "PUT", body: f });
      for (const key of [`/workspaces/${w.id}`, `/workspaces/${w.id}/analysis`, "/auth/me"]) cache.invalidateQueries({ queryKey: [key] });
      toast(tr("Workspace saved"));
    } catch (err) { setErrors({ form: (err as Error).message }); }
    setBusy(false);
  };
  return (
    <form onSubmit={save} className="max-w-xl space-y-4">
      {errors.form && <ErrorNote error={errors.form} />}
      <OrgFields f={f} set={setF} errors={errors} />
      <Field label={tr("Keep documents for")} hint={tr("Older documents, and the figures imported from them, are deleted automatically.")}>{(p) => <select {...p} className="field" value={f.retention_days ?? ""} onChange={(e) => setF({ ...f, retention_days: e.target.value ? Number(e.target.value) : null })}><option value="">{tr("No limit")}</option>{[...new Set([90, 365, 1095, 1825, 3650, ...(f.retention_days ? [f.retention_days] : [])])].sort((x, y) => x - y).map((n) => <option key={n} value={n}>{n < 365 ? tr("{0} days", n) : tr("{0} years", number(n / 365, n % 365 ? 1 : 0))}</option>)}</select>}</Field>
      <Button type="submit" variant="primary" busy={busy}>{tr("Save changes")}</Button>
    </form>
  );
}
