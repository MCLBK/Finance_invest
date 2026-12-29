"use client";

import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { api, query, useApi } from "@/lib/api";
import { day, number, percent, tone } from "@/lib/format";
import type { Company, Quote } from "@/lib/types";
import { useDebounced } from "./search";
import { Button, Tag, cx, useToast } from "./ui";
import { tr } from "@/lib/i18n";

/** Fictional companies carry a tag, so the English suffix of their stored name is not repeated. */
export const companyName = (name: string) => name.replace(" (fictional)", "");

export function CoverageTag({ coverage }: { coverage: Company["coverage"] }) {
  if (coverage === "demo") return <Tag tone="warn">{tr("Fictional demo")}</Tag>;
  return null;
}

export function CompanyLink({ c }: { c: Pick<Company, "id" | "name" | "ticker" | "exchange" | "coverage"> }) {
  return (
    <Link href={`/companies/${c.id}`} className="group block min-w-40">
      <span className="font-medium group-hover:underline">{companyName(c.name)}</span>
      <span className="mt-0.5 flex items-center gap-2 text-xs text-muted">{c.ticker} · {c.exchange}<CoverageTag coverage={c.coverage} /></span>
    </Link>
  );
}

export function PriceCell({ quote }: { quote: Quote | null }) {
  if (!quote) return <span className="text-muted" title={tr("No price feed is connected for this company")}>{tr("No feed")}</span>;
  return (
    <span title={tr("{0}, close of {1}", quote.source, day(quote.day))}>
      {number(quote.price)} <span className="text-xs text-muted">{quote.currency}</span>
      <span className={cx("ml-2", tone(quote.change_pct))}>{percent(quote.change_pct, { signed: true, digits: 2 })}</span>
      {quote.quality === "simulated" && <span className="block text-xs text-warn">{tr("Simulated")}</span>}
    </span>
  );
}

export function WatchButton({ id, watched, size }: { id: number; watched: boolean; size?: "sm" | "md" }) {
  const cache = useQueryClient();
  const toast = useToast();
  const [on, setOn] = useState(watched);
  const flip = async () => {
    setOn(!on);
    try {
      await api(`/watchlist/${id}`, { method: on ? "DELETE" : "PUT" });
      for (const key of ["/watchlist", "/overview", `/companies/${id}`]) cache.invalidateQueries({ queryKey: [key] });
      toast(on ? tr("Removed from your watchlist") : tr("Added to your watchlist"));
    } catch (e) { setOn(on); toast((e as Error).message, "error"); }
  };
  return <Button size={size} aria-pressed={on} onClick={flip}>{on ? tr("Remove from watchlist") : tr("Add to watchlist")}</Button>;
}

/** Search field that returns one company; used by comparison, portfolios and alerts. */
export function CompanyPicker({ onPick, exclude = [], label, id, placeholder = tr("Search by name or ticker") }: { onPick: (c: Company) => void; exclude?: number[]; label?: string; id?: string; placeholder?: string }) {
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [index, setIndex] = useState(0);
  const q = useDebounced(text.trim());
  const { data } = useApi<{ items: Company[] }>(q ? `/companies${query({ q, sort: "relevance", size: 10 })}` : null, { placeholderData: (p) => p });
  const hits = (q ? (data?.items ?? []) : []).filter((c) => !exclude.includes(c.id)).slice(0, 7);
  const pick = (c?: Company) => { if (c) { onPick(c); setText(""); setOpen(false); setIndex(0); } };
  return (
    <div className="relative" onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setOpen(false)}>
      <input id={id} aria-label={label} role="combobox" aria-expanded={open && hits.length > 0} aria-controls="company-options" autoComplete="off" value={text} placeholder={placeholder} className="field"
        onChange={(e) => { setText(e.target.value); setOpen(true); setIndex(0); }} onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); setIndex(Math.min(index + 1, hits.length - 1)); }
          if (e.key === "ArrowUp") { e.preventDefault(); setIndex(Math.max(index - 1, 0)); }
          if (e.key === "Enter") { e.preventDefault(); pick(hits[index]); }
          if (e.key === "Escape" && open) { e.stopPropagation(); setOpen(false); }
        }} />
      {open && q && (
        <ul id="company-options" role="listbox" className="absolute z-30 mt-1 w-full min-w-64 overflow-hidden rounded border border-line bg-surface shadow-pop">
          {hits.map((c, i) => (
            <li key={c.id} role="option" aria-selected={i === index}>
              <button type="button" onMouseMove={() => setIndex(i)} onClick={() => pick(c)} className={cx("flex w-full justify-between gap-3 px-3 py-2 text-left", i === index && "bg-sunken")}><span className="truncate">{c.name}</span><span className="shrink-0 text-muted">{c.ticker}</span></button>
            </li>
          ))}
          {!hits.length && <li className="px-3 py-2 text-muted">{data ? tr("No company found") : tr("Searching…")}</li>}
        </ul>
      )}
    </div>
  );
}
