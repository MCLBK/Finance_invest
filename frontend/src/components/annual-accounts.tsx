"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { Chart } from "@/components/charts";
import { Button, Dialog, Empty, ErrorNote, Field, Load, Note, Section, Tag, Term, cx, textLink, useToast } from "@/components/ui";
import { api, query, useApi } from "@/lib/api";
import { compact, day, money, number, percent } from "@/lib/format";
import { LOCALE, tr } from "@/lib/i18n";
import type { Workspace, WorkspaceDoc } from "@/lib/types";

type Cell = { value: number; reference: string; corrected: boolean; document: string; document_id: string } | null;
type Accounts = {
  years: { period_end: string; currency: string }[];
  lines: { metric: string; label: string; group: string; values: Cell[] }[];
  ratios: { key: string; label: string; unit: string; help: string; values: (number | null)[] }[];
  notes: { year: string; text: string }[];
};
type Proposal = {
  period_end: string | null; unit: number; found: number; syscohada: boolean;
  lines: { metric: string; label: string; code: string; group: string; current: number | null; previous: number | null; where: string; text: string; doubt: boolean }[];
};
const GROUPS: Record<string, string> = { income: tr("Income statement"), assets: tr("Assets"), liabilities: tr("Equity and liabilities"), cash_flow: tr("Cash flow") };
const UNITS: [number, string][] = [[1, tr("Units")], [1e3, tr("Thousands")], [1e6, tr("Millions")], [1e9, tr("Billions")]];

/** Yearly accounts confirmed by the workspace: its own, or those of a listed company. */
export function AnnualAccounts({ w, company, canEdit }: { w: Workspace; company?: { id: number; name: string; source_url?: string }; canEdit: boolean }) {
  const scope = query({ company_id: company?.id });
  const q = useApi<Accounts>(`/workspaces/${w.id}/accounts${scope}`);
  const cache = useQueryClient();
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [checking, setChecking] = useState<WorkspaceDoc | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const docs = useApi<WorkspaceDoc[]>(canEdit ? `/workspaces/${w.id}/documents` : null);
  const refresh = () => cache.invalidateQueries({ predicate: (x) => String(x.queryKey[0]).startsWith(`/workspaces/${w.id}/`) && !String(x.queryKey[0]).endsWith("/statement") });

  const upload = async (file?: File) => {
    if (!file) return;
    setBusy(true);
    setError(null);
    const form = new FormData();
    form.append("file", file);
    try { setChecking(await api<WorkspaceDoc>(`/workspaces/${w.id}/documents`, { form })); await refresh(); }
    catch (e) { setError(e as Error); }
    setBusy(false);
    if (input.current) input.current.value = "";
  };
  const remove = async () => {
    try { await api(`/workspaces/${w.id}/accounts/${removing}${scope}`, { method: "DELETE" }); await refresh(); toast(tr("Year deleted")); }
    catch (e) { toast((e as Error).message, "error"); }
    setRemoving(null);
  };
  const usable = (docs.data ?? []).filter((d) => !d.is_sample);

  const importer = canEdit && (
    <div className="flex flex-wrap items-center gap-3">
      <Button variant="primary" busy={busy} onClick={() => input.current?.click()}>{tr("Import annual accounts")}</Button>
      <input ref={input} type="file" accept=".xlsx,.csv,.pdf" aria-label={tr("Annual accounts file")} className="sr-only" tabIndex={-1} onChange={(e) => upload(e.target.files?.[0])} />
      {usable.length > 0 && (
        <select aria-label={tr("Use a document already in the workspace")} className="field !w-auto max-w-64" value="" onChange={(e) => setChecking(usable.find((d) => d.id === e.target.value) ?? null)}>
          <option value="">{tr("Or use a document already added")}</option>
          {usable.map((d) => <option key={d.id} value={d.id}>{d.filename}</option>)}
        </select>
      )}
    </div>
  );
  return (
    <div className="space-y-8">
      {error && <ErrorNote error={error} />}
      <Load q={q} rows={8}>{(a) => !a.years.length ? (
        <Empty title={company ? tr("No accounts imported for this company yet") : tr("No annual accounts yet")} action={importer || undefined}>
          {company
            ? tr("Its accounts are not connected. Add its published annual report (PDF or Excel): the figures are read, you check them, then they appear here with their page. Only {0} sees them.", w.name)
            : tr("Add your SYSCOHADA statements (balance sheet, income statement) in Excel, or a PDF. The lines are recognised by their reference, you check them, then the ratios are calculated.")}
          {company?.source_url && <>{" "}<a href={company.source_url} target="_blank" rel="noopener noreferrer" className={textLink}>{tr("Find the report on brvm.org")}</a></>}
        </Empty>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <p className="max-w-2xl text-[13px] text-muted">{tr("Figures checked by a member of {0} and visible only in this workspace. Point at a figure to see where it was read.", w.name)}</p>
            {importer}
          </div>
          {a.notes.length > 0 && <Note><ul className="space-y-1">{a.notes.map((n) => <li key={n.year + n.text}><span className="font-medium">{n.year.slice(0, 4)}.</span> {n.text}</li>)}</ul></Note>}
          <Table a={a} w={w} onRemove={canEdit ? setRemoving : undefined} />
          <Trend a={a} />
        </>
      )}</Load>
      {checking && <Check w={w} doc={checking} companyId={company?.id ?? null} onClose={() => setChecking(null)} onSaved={async () => { await refresh(); setChecking(null); toast(tr("Annual accounts saved")); }} />}
      <Dialog open={!!removing} onClose={() => setRemoving(null)} title={tr("Delete this year?")}>
        <p>{tr("The figures for the year ended {0} will be removed. The document stays in the workspace.", day(removing))}</p>
        <div className="mt-6 flex justify-end gap-2"><Button onClick={() => setRemoving(null)}>{tr("Cancel")}</Button><Button variant="danger" onClick={remove}>{tr("Delete year")}</Button></div>
      </Dialog>
    </div>
  );
}

function Table({ a, w, onRemove }: { a: Accounts; w: Workspace; onRemove?: (year: string) => void }) {
  const groups = Object.keys(GROUPS).filter((g) => a.lines.some((l) => l.group === g));
  const show = (v: number | null, unit: string) => (v === null ? "–" : unit === "%" ? percent(v) : unit === "x" ? `${number(v)}×` : compact(v));
  const head = "px-3 py-2 text-right font-medium text-muted last:pr-0";
  const cell = "px-3 py-2.5 text-right whitespace-nowrap last:pr-0";
  return (
    <div className="relative overflow-x-auto">
      <table className="w-full border-collapse text-[13px]">
        <caption className="sr-only">{tr("Annual accounts")}</caption>
        <thead><tr className="border-b border-line-strong">
          <th scope="col" className="py-2 pr-3 text-left font-medium text-muted">{tr("Line")}</th>
          {a.years.map((y) => <th key={y.period_end} scope="col" className={head}>{day(y.period_end)}<span className="block text-xs font-normal">{y.currency}</span>{onRemove && <button type="button" className={cx("text-xs font-normal", textLink)} aria-label={tr("Delete the year {0}", y.period_end.slice(0, 4))} onClick={() => onRemove(y.period_end)}>{tr("Delete")}</button>}</th>)}
        </tr></thead>
        {groups.map((g) => (
          <tbody key={g}>
            <tr><th scope="rowgroup" colSpan={a.years.length + 1} className="pt-5 pb-1.5 text-left font-medium">{GROUPS[g]}</th></tr>
            {a.lines.filter((l) => l.group === g).map((l) => (
              <tr key={l.metric} className="border-b border-line hover:bg-sunken/60">
                <th scope="row" className="py-2.5 pr-3 text-left font-normal">{l.label}</th>
                {l.values.map((v, i) => <td key={i} className={cell}>{v ? <a href={`/api/workspaces/${w.id}/documents/${v.document_id}/download`} className="hover:underline" title={`${v.document}${v.reference ? `, ${v.reference}` : ""}${v.corrected ? `. ${tr("Entered or corrected by hand")}` : ""}`}>{compact(v.value)}{v.corrected && <span aria-label={tr("Entered or corrected by hand")}>*</span>}</a> : "–"}</td>)}
              </tr>
            ))}
          </tbody>
        ))}
        {a.ratios.length > 0 && (
          <tbody>
            <tr><th scope="rowgroup" colSpan={a.years.length + 1} className="pt-5 pb-1.5 text-left font-medium">{tr("Calculated ratios")}</th></tr>
            {a.ratios.map((r) => (
              <tr key={r.key} className="border-b border-line hover:bg-sunken/60">
                <th scope="row" className="py-2.5 pr-3 text-left font-normal"><Term help={r.help}>{r.label}</Term></th>
                {r.values.map((v, i) => <td key={i} className={cell}>{show(v, r.unit)}</td>)}
              </tr>
            ))}
          </tbody>
        )}
      </table>
      {a.lines.some((l) => l.values.some((v) => v?.corrected)) && <p className="mt-2 text-xs text-muted">* {tr("Entered or corrected by hand")}</p>}
    </div>
  );
}

function Trend({ a }: { a: Accounts }) {
  const currency = a.years[a.years.length - 1].currency;
  if (a.years.length < 2 || a.years.some((y) => y.currency !== currency)) return null;
  const series = ["revenue", "net_income"].map((m) => a.lines.find((l) => l.metric === m)).filter((l) => !!l)
    .map((l) => ({ name: l!.label, points: a.years.map((y, i) => [y.period_end, l!.values[i]?.value ?? null] as [string, number | null]) }));
  return series.length ? <Section title={tr("Trend")}><Chart kind="bar" title={tr("Revenue and net income")} unit={currency} series={series} height={260} format={(v) => money(v, currency)} /></Section> : null;
}

const typed = (v: number | null) => (v === null ? "" : v.toLocaleString(LOCALE, { maximumFractionDigits: 3 }));
/** Reads "1 776 402", "1,776,402" or "1 776 402,5"; NaN when it is not a number. */
function amount(text: string): number | null {
  let t = text.replace(/[\s\u00a0\u202f]/g, "").replace("−", "-");
  if (!t) return null;
  if (LOCALE === "fr-FR") t = t.replace(",", ".");
  else t = t.replace(/,/g, "");
  return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : NaN;
}

function Check({ w, doc, companyId, onClose, onSaved }: { w: Workspace; doc: WorkspaceDoc; companyId: number | null; onClose: () => void; onSaved: () => void }) {
  const q = useApi<Proposal>(`/workspaces/${w.id}/documents/${doc.id}/statement`, { staleTime: 0 });
  return (
    <Dialog open wide onClose={onClose} title={tr("Check the figures")}>
      <Load q={q} rows={10}>{(p) => <CheckForm p={p} w={w} doc={doc} companyId={companyId} onClose={onClose} onSaved={onSaved} />}</Load>
    </Dialog>
  );
}

function CheckForm({ p, w, doc, companyId, onClose, onSaved }: { p: Proposal; w: Workspace; doc: WorkspaceDoc; companyId: number | null; onClose: () => void; onSaved: () => void }) {
  const [closing, setClosing] = useState(p.period_end ?? "");
  const [unit, setUnit] = useState(p.unit);
  const [currency, setCurrency] = useState(companyId ? "XOF" : w.currency);
  const [values, setValues] = useState(() => Object.fromEntries(p.lines.map((l) => [l.metric, [typed(l.current), typed(l.previous)] as [string, string]])));
  const [error, setError] = useState<Error | null>(null);
  const [busy, setBusy] = useState(false);
  const year = Number(closing.slice(0, 4)) || null;
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const lines: Record<string, { current: number | null; previous: number | null }> = {};
    for (const l of p.lines) {
      const [current, previous] = values[l.metric].map(amount);
      if (Number.isNaN(current) || Number.isNaN(previous)) return setError(new Error(tr("{0} is not a readable amount.", l.label)));
      lines[l.metric] = { current, previous };
    }
    if (!closing) return setError(new Error(tr("Enter the closing date.")));
    setBusy(true);
    setError(null);
    try { await api(`/workspaces/${w.id}/documents/${doc.id}/statement`, { method: "PUT", body: { company_id: companyId, period_end: closing, currency, unit, lines } }); onSaved(); }
    catch (err) { setError(err as Error); setBusy(false); }
  };
  return (
    <form onSubmit={save} className="space-y-5">
      {p.found === 0
        ? <Note tone="warn">{tr("No figure could be read in {0}. A scanned document holds images, not text. You can type the figures below.", doc.filename)}</Note>
        : <p className="text-muted">{p.syscohada ? tr("SYSCOHADA statements recognised in {0}.", doc.filename) : tr("Figures read in {0}.", doc.filename)} {tr("{0} lines out of {1} were found. Compare them with the document before saving: a reading can be wrong.", p.found, p.lines.length)}</p>}
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label={tr("Closing date")}>{(f) => <input {...f} type="date" required className="field" value={closing} onChange={(e) => setClosing(e.target.value)} />}</Field>
        <Field label={tr("Amounts are in")}>{(f) => <select {...f} className="field" value={unit} onChange={(e) => setUnit(Number(e.target.value))}>{UNITS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>}</Field>
        <Field label={tr("Currency")}>{(f) => <input {...f} className="field uppercase" required pattern="[A-Z]{3}" maxLength={3} value={currency} onChange={(e) => setCurrency(e.target.value.toUpperCase())} />}</Field>
      </div>
      <table className="w-full border-collapse text-[13px]">
        <thead><tr className="border-b border-line-strong text-muted"><th scope="col" className="py-2 text-left font-medium">{tr("Line")}</th><th scope="col" className="w-36 px-2 py-2 text-right font-medium">{year ?? tr("Latest year")}</th><th scope="col" className="w-36 py-2 pl-2 text-right font-medium">{year ? year - 1 : tr("Year before")}</th></tr></thead>
        <tbody>
          {p.lines.map((l) => (
            <tr key={l.metric} className="border-b border-line align-top">
              <th scope="row" className="py-2 pr-2 text-left font-normal"><span className="font-medium">{l.label}</span> <span className="text-xs text-muted">{l.code}</span>{l.doubt && <> <Tag tone="warn">{tr("To check")}</Tag></>}{l.text && <span className="mt-0.5 block text-xs break-words text-muted">{l.where}: {l.text}</span>}</th>
              {[0, 1].map((i) => <td key={i} className="py-2 pl-2"><input aria-label={`${l.label}, ${i ? tr("Year before") : tr("Latest year")}`} inputMode="decimal" className="field text-right" value={values[l.metric][i]}
                onChange={(e) => setValues({ ...values, [l.metric]: values[l.metric].map((v, k) => (k === i ? e.target.value : v)) as [string, string] })} /></td>)}
            </tr>
          ))}
        </tbody>
      </table>
      {error && <ErrorNote error={error} />}
      <div className="flex justify-end gap-2"><Button onClick={onClose}>{tr("Later")}</Button><Button type="submit" variant="primary" busy={busy}>{tr("I checked, save")}</Button></div>
    </form>
  );
}
