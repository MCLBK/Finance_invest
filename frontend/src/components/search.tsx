"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { query, useApi } from "@/lib/api";
import { useSession } from "./session";
import { cx } from "./ui";
import { tr } from "@/lib/i18n";

type Hit = { type: string; title: string; detail: string; href: string };
const PAGES: Hit[] = [
  { type: "page", title: tr("Start a market study"), detail: tr("Market research"), href: "/research" },
  { type: "page", title: tr("Screen companies"), detail: tr("Investment research"), href: "/invest" },
  { type: "page", title: tr("Compare companies"), detail: tr("Companies"), href: "/compare" },
  { type: "page", title: tr("Exchange rates"), detail: tr("Economic radar"), href: "/economy?tab=rates" },
];

export function useDebounced<T>(value: T, ms = 200): T {
  const [v, set] = useState(value);
  useEffect(() => { const t = setTimeout(() => set(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}

export function SearchDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const router = useRouter();
  const { openCopilot } = useSession();
  const [text, setText] = useState("");
  const [index, setIndex] = useState(0);
  const q = useDebounced(text.trim());
  const { data, isFetching, error } = useApi<Hit[]>(open && q ? `/search${query({ q })}` : null, { placeholderData: (p) => p });
  useEffect(() => {
    const d = ref.current;
    if (open && d && !d.open) { d.showModal(); setText(""); }
    if (!open && d?.open) d.close();
  }, [open]);
  useEffect(() => setIndex(0), [q]);

  const hits = q ? (data ?? []) : PAGES;
  const extra = q ? [{ title: tr("Research “{0}”", q), run: () => router.push(`/research${query({ q })}`) }, { title: tr("Ask the copilot: “{0}”", q), run: () => openCopilot(q) }] : [];
  const total = hits.length + extra.length;
  const choose = (i: number) => {
    onClose();
    if (i < hits.length) router.push(hits[i].href);
    else extra[i - hits.length]?.run();
  };
  const key = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setIndex((index + 1) % total); }
    if (e.key === "ArrowUp") { e.preventDefault(); setIndex((index - 1 + total) % total); }
    if (e.key === "Enter" && total) { e.preventDefault(); choose(index); }
  };
  const row = (i: number) => cx("flex w-full items-baseline justify-between gap-4 px-5 py-2.5 text-left", i === index && "bg-sunken");
  return (
    <dialog ref={ref} aria-label={tr("Search")} onClose={onClose} onClick={(e) => e.target === ref.current && onClose()} className="mx-auto mt-[12vh] w-[min(38rem,calc(100vw-2rem))] overflow-hidden rounded border border-line bg-surface p-0 text-ink shadow-pop backdrop:bg-black/40">
      <input autoFocus value={text} onChange={(e) => setText(e.target.value)} onKeyDown={key} role="combobox" aria-expanded="true" aria-controls="search-results" aria-activedescendant={total ? `hit-${index}` : undefined}
        aria-label={tr("Search companies, sectors, indicators and reports")} placeholder={tr("Company, sector, indicator or report")} className="h-14 w-full border-b border-line bg-transparent px-5 text-base outline-none placeholder:text-muted" />
      <div id="search-results" role="listbox" aria-label={tr("Results")} className="max-h-[50vh] overflow-y-auto py-2">
        {hits.map((h, i) => (
          <button key={h.href + h.title} id={`hit-${i}`} role="option" aria-selected={i === index} type="button" tabIndex={-1} onMouseMove={() => setIndex(i)} onClick={() => choose(i)} className={row(i)}>
            <span className="truncate">{h.title}</span><span className="shrink-0 text-[13px] text-muted">{h.detail}</span>
          </button>
        ))}
        {q && !hits.length && <p className="px-5 py-2.5 text-muted">{error ? error.message : isFetching ? tr("Searching…") : tr("No match in companies, sectors, indicators or your reports.")}</p>}
        {extra.map((x, j) => {
          const i = hits.length + j;
          return <button key={j} id={`hit-${i}`} role="option" aria-selected={i === index} type="button" tabIndex={-1} onMouseMove={() => setIndex(i)} onClick={() => choose(i)} className={cx(row(i), j === 0 && "border-t border-line")}><span className="truncate text-link">{x.title}</span></button>;
        })}
      </div>
    </dialog>
  );
}
