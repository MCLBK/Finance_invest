"use client";

import { ArrowDown, ArrowUp } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button, Term, cx } from "./ui";
import { tr } from "@/lib/i18n";

export type Column<T> = {
  id: string; label: string; help?: string; align?: "right";
  cell: (row: T) => ReactNode;
  /** Provide a value to make the column sortable in the browser. */
  value?: (row: T) => number | string | null | undefined;
  /** Hidden below this breakpoint, so narrow screens keep the essential columns. */
  hide?: "sm" | "md" | "lg" | "xl";
};
const HIDE = { sm: "hidden sm:table-cell", md: "hidden md:table-cell", lg: "hidden lg:table-cell", xl: "hidden xl:table-cell" };

type Sort = { id: string; desc: boolean };

export function DataTable<T>({ rows, columns, rowKey, caption, sort, onSort, sortable, initialSort, empty, instead }: {
  rows: T[]; columns: Column<T>[]; rowKey: (row: T) => string | number; caption: string;
  /** Controlled sorting, for tables sorted by the server. */
  sort?: Sort; onSort?: (s: Sort) => void; sortable?: string[]; initialSort?: Sort; empty?: ReactNode;
  /** Replaces every cell from a column on, for rows where those figures do not exist. */
  instead?: (row: T) => { from: string; node: ReactNode } | null;
}) {
  const [local, setLocal] = useState<Sort | undefined>(initialSort);
  const active = sort ?? local;
  const change = onSort ?? setLocal;
  const canSort = (c: Column<T>) => (onSort ? sortable?.includes(c.id) : !!c.value);
  let shown = rows;
  const by = !onSort && active ? columns.find((c) => c.id === active.id)?.value : undefined;
  if (by) {
    shown = [...rows].sort((a, b) => {
      const x = by(a), y = by(b);
      if (x == null || y == null) return x == null ? (y == null ? 0 : 1) : -1; // missing values stay last
      const order = typeof x === "string" ? x.localeCompare(String(y)) : x - (y as number);
      return active!.desc ? -order : order;
    });
  }
  if (!rows.length && empty) return <>{empty}</>;
  return (
    <div className="relative overflow-x-auto">
      <table className="w-full border-collapse text-[13px]">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b border-line-strong">
            {columns.map((c, i) => {
              const on = active?.id === c.id;
              const label = c.help ? <Term help={c.help}>{c.label}</Term> : c.label;
              return (
                <th key={c.id} scope="col" aria-sort={on ? (active!.desc ? "descending" : "ascending") : undefined}
                  className={cx("group px-3 py-2 align-bottom font-medium text-muted first:pl-0 last:pr-0", c.align === "right" ? "text-right" : "text-left", i > 0 && c.hide && HIDE[c.hide])}>
                  {canSort(c) ? (
                    <span className={cx("inline-flex items-end gap-0.5 align-bottom", c.align === "right" && "flex-row-reverse")}>
                      {label}
                      <button type="button" aria-label={tr("Sort by {0}", c.label)} onClick={() => change({ id: c.id, desc: on ? !active!.desc : c.align === "right" })}
                        className={cx("-my-0.5 rounded-sm p-1 hover:bg-sunken hover:text-ink", on ? "text-accent" : "opacity-0 group-hover:opacity-60 focus-visible:opacity-100 [@media(hover:none)]:opacity-40")}>
                        {on && !active!.desc ? <ArrowUp size={13} /> : <ArrowDown size={13} />}
                      </button>
                    </span>
                  ) : label}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {shown.map((r) => {
            const other = instead?.(r);
            const cut = other ? columns.findIndex((c) => c.id === other.from) : columns.length;
            return (
            <tr key={rowKey(r)} className="border-b border-line hover:bg-sunken/60">
              {columns.slice(0, cut).map((c, i) => (
                <td key={c.id} className={cx("px-3 py-2.5 first:pl-0 last:pr-0", c.align === "right" && "text-right whitespace-nowrap", i > 0 && c.hide && HIDE[c.hide])}>{c.cell(r)}</td>
              ))}
              {other && <td colSpan={columns.length - cut} className="px-3 py-2.5 text-right text-muted last:pr-0">{other.node}</td>}
            </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function Pager({ page, size, total, onPage, unit }: { page: number; size: number; total: number; onPage: (p: number) => void; unit: string }) {
  if (total <= size) return <p className="pt-3 text-[13px] text-muted">{total} {unit}</p>;
  const last = Math.ceil(total / size);
  return (
    <nav aria-label={tr("Pagination")} className="flex items-center justify-between pt-3 text-[13px] text-muted">
      <span>{tr("{0} to {1} of {2} {3}", (page - 1) * size + 1, Math.min(total, page * size), total, unit)}</span>
      <span className="flex gap-2">
        <Button size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>{tr("Previous")}</Button>
        <Button size="sm" disabled={page >= last} onClick={() => onPage(page + 1)}>{tr("Next")}</Button>
      </span>
    </nav>
  );
}
