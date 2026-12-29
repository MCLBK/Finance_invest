"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api, useApi } from "@/lib/api";
import type { Company, EconomyMeta } from "@/lib/types";
import { CompanyPicker } from "./company-bits";
import { Button, Dialog, ErrorNote, Field, Segmented, useToast } from "./ui";
import { tr } from "@/lib/i18n";

type Kind = "filing" | "price" | "indicator" | "news";

/** One form for every alert; opened from a company, the radar or settings. */
export function AlertDialog({ company, area, indicator, onClose }: { company?: Pick<Company, "id" | "name" | "coverage">; area?: string; indicator?: string; onClose: () => void }) {
  const cache = useQueryClient();
  const toast = useToast();
  const meta = useApi<EconomyMeta>("/economy/meta");
  const [kind, setKind] = useState<Kind>(company ? (company.coverage === "demo" ? "price" : "filing") : indicator ? "indicator" : "news");
  const [picked, setPicked] = useState(company);
  const [f, setF] = useState({ op: "above", value: "", topic: "", region: "", keyword: "", area: area ?? "BEN", indicator: indicator ?? "inflation" });
  const [error, setError] = useState<Error | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const numeric = kind === "price" || kind === "indicator";
    const value = Number(f.value.replace(",", "."));
    if (numeric && (!f.value.trim() || Number.isNaN(value))) return setError(new Error(tr("Enter the value that should trigger the alert.")));
    if ((kind === "price" || kind === "filing") && !picked) return setError(new Error(tr("Choose a company.")));
    setBusy(true);
    setError(null);
    const body = { kind, ...(kind === "price" || kind === "filing" ? { company_id: picked!.id } : {}), ...(numeric ? { op: f.op, value } : {}),
      ...(kind === "indicator" ? { area: f.indicator in (meta.data?.pairs ?? {}) ? "FX" : f.area, indicator: f.indicator } : {}),
      ...(kind === "news" ? { topic: f.topic || null, region: f.region || null, keyword: f.keyword } : {}) };
    try {
      const r = await api<{ triggered: number }>("/alerts", { body });
      cache.invalidateQueries({ queryKey: ["/alerts"] });
      cache.invalidateQueries({ queryKey: ["/notifications"] });
      toast(r.triggered ? tr("Alert saved. Its condition is already met, so you have a notification.") : tr("Alert saved"));
      onClose();
    } catch (err) { setError(err as Error); setBusy(false); }
  };
  const condition = (
    <div className="grid grid-cols-2 gap-3">
      <Field label={tr("Condition")}>{(p) => <select {...p} value={f.op} onChange={set("op")} className="field"><option value="above">{tr("Rises above")}</option><option value="below">{tr("Falls below")}</option></select>}</Field>
      <Field label={tr("Value")}>{(p) => <input {...p} inputMode="decimal" value={f.value} onChange={set("value")} className="field" />}</Field>
    </div>
  );
  return (
    <Dialog open onClose={onClose} title={company ? tr("Alert on {0}", company.name) : tr("New alert")}>
      <form onSubmit={submit} className="space-y-4">
        <Segmented<Kind> label={tr("Alert type")} value={kind} onChange={(k) => { setKind(k); setError(null); }} options={[{ id: "filing", label: tr("New filing") }, { id: "price", label: tr("Price") }, ...(company ? [] : [{ id: "indicator" as const, label: tr("Indicator") }, { id: "news" as const, label: tr("Announcement") }])]} />
        {error && <ErrorNote error={error} />}
        {(kind === "price" || kind === "filing") && !company && <Field label={tr("Company")} hint={picked ? tr("Selected: {0}", picked.name) : undefined}>{(p) => <CompanyPicker id={p.id} onPick={setPicked} />}</Field>}
        {kind === "price" && condition}
        {kind === "indicator" && (
          <>
            <Field label={tr("Indicator")}>{(p) => <select {...p} value={f.indicator} onChange={set("indicator")} className="field">
              <optgroup label={tr("Economies")}>{meta.data?.indicators.map((i) => <option key={i.key} value={i.key}>{i.label}</option>)}</optgroup>
              <optgroup label={tr("Exchange rates")}>{Object.entries(meta.data?.pairs ?? {}).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</optgroup>
            </select>}</Field>
            {!(f.indicator in (meta.data?.pairs ?? {})) && <Field label={tr("Economy")}>{(p) => <select {...p} value={f.area} onChange={set("area")} className="field">{Object.entries(meta.data?.areas ?? {}).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>}</Field>}
            {condition}
          </>
        )}
        {kind === "news" && (
          <>
            <div className="grid grid-cols-2 gap-3">
              <Field label={tr("Topic")}>{(p) => <select {...p} value={f.topic} onChange={set("topic")} className="field"><option value="">{tr("Any topic")}</option>{Object.entries(meta.data?.topics ?? {}).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>}</Field>
              <Field label={tr("Region")}>{(p) => <select {...p} value={f.region} onChange={set("region")} className="field"><option value="">{tr("Any region")}</option>{meta.data?.news_regions.map((r) => <option key={r} value={r}>{tr(r)}</option>)}</select>}</Field>
            </div>
            <Field label={tr("Keyword (optional)")}>{(p) => <input {...p} value={f.keyword} onChange={set("keyword")} maxLength={60} className="field" />}</Field>
          </>
        )}
        <div className="flex justify-end gap-2 pt-2"><Button onClick={onClose}>{tr("Cancel")}</Button><Button type="submit" variant="primary" busy={busy}>{tr("Save alert")}</Button></div>
      </form>
    </Dialog>
  );
}
