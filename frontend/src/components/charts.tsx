"use client";

import { useState, type ReactNode } from "react";
import { Area, Bar, BarChart, CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { Series } from "@/lib/types";
import { compact, day, month as monthLabel } from "@/lib/format";
import { cx } from "./ui";
import { LOCALE, tr } from "@/lib/i18n";

export const COLORS = ["var(--c1)", "var(--c2)", "var(--c3)", "var(--c4)", "var(--c5)"];
const AXIS = { fontSize: 12, fill: "var(--muted)" };
const isDate = (x: string) => /^\d{4}-\d{2}-\d{2}$/.test(x);

/** Annual observations are dated 31 December; month starts mark monthly data. */
function xLabel(x: string, span: "year" | "month" | "day" | "days", long = false) {
  if (!isDate(x)) return x;
  if (span === "year") return x.slice(0, 4);
  if (span === "month" || (span === "days" && !long)) return monthLabel(x);
  return long ? day(x) : new Date(x).toLocaleDateString(LOCALE, { day: "numeric", month: "short", timeZone: "UTC" });
}

type TipProps = { active?: boolean; label?: string | number; payload?: readonly { name?: unknown; value?: unknown; color?: string; dataKey?: unknown }[] };

function Tip({ active, label, payload, format, fmtX }: TipProps & { format: (v: number) => string; fmtX: (x: string) => string }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded border border-line bg-surface px-3 py-2 text-[13px] shadow-pop">
      <p className="mb-1 text-muted">{fmtX(String(label))}</p>
      {payload.filter((p) => typeof p.value === "number").map((p) => (
        <p key={String(p.dataKey)} className="flex items-center gap-2">
          <span className="h-2 w-2 rounded-[1px]" style={{ background: p.color }} />
          <span className="font-medium">{format(p.value as number)}</span>
          <span className="text-muted">{String(p.name)}</span>
        </p>
      ))}
    </div>
  );
}

export function Chart({ title, unit = "", series, kind = "line", height = 240, format, note, aside, band, bare }: {
  title: string; unit?: string; series: Series[]; kind?: "line" | "bar"; height?: number; format?: (v: number) => string;
  note?: ReactNode; aside?: ReactNode; band?: { x: string; low: number; high: number }[]; bare?: boolean;
}) {
  const [asTable, setAsTable] = useState(false);
  const shown = series.slice(0, 5);
  const xs = [...new Set(shown.flatMap((s) => s.points.map((p) => p[0])))];
  if (xs.every(isDate)) xs.sort();
  const lookup = shown.map((s) => new Map(s.points));
  const bands = new Map(band?.map((b) => [b.x, [b.low, b.high]]));
  const data = xs.map((x) => ({ x, band: bands.get(x), ...Object.fromEntries(lookup.map((m, i) => [`s${i}`, m.get(x) ?? null])) }));
  const span = xs.every((x) => x.endsWith("-12-31")) || (xs.length > 1 && xs.every(isDate) && (Date.parse(xs[1]) - Date.parse(xs[0])) / 864e5 > 200) ? "year" : xs.every((x) => x.endsWith("-01")) ? "month" : xs.length > 1 && Date.parse(xs.at(-1)!) - Date.parse(xs[0]) > 400 * 864e5 ? "days" : "day";
  const show = format ?? ((v: number) => compact(v, 2));
  const fmtX = (x: string) => xLabel(x, span, true);
  const values = shown.flatMap((s) => s.points.map((p) => p[1] ?? 0));
  const crossesZero = Math.min(...values) < 0;
  const common = {
    x: <XAxis key="x" dataKey="x" tick={AXIS} tickLine={false} axisLine={{ stroke: "var(--line-strong)" }} minTickGap={28} interval={kind === "bar" && xs.length <= 12 ? 0 : undefined} tickFormatter={(x: string) => xLabel(x, span)} />,
    y: <YAxis key="y" tick={AXIS} tickLine={false} axisLine={false} width={LOCALE === "fr-FR" ? 62 : 54} tickFormatter={(v: number) => compact(v, 1)} domain={kind === "line" && !crossesZero ? ["auto", "auto"] : undefined} />,
    grid: <CartesianGrid key="g" vertical={false} stroke="var(--line)" />,
    zero: crossesZero ? <ReferenceLine key="z" y={0} stroke="var(--line-strong)" /> : null,
  };

  return (
    <figure className={cx("min-w-0", !bare && "chart border-t border-line-strong pt-3")}>
      <figcaption className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <span><span className="font-semibold">{title}</span>{unit && <span className="text-muted"> ({unit})</span>}</span>
        <span className="flex items-center gap-3 text-[13px]">
          {aside}
          <button type="button" className="text-muted underline decoration-line-strong underline-offset-3 hover:text-ink" onClick={() => setAsTable(!asTable)}>{asTable ? tr("Show chart") : tr("Show table")}</button>
        </span>
      </figcaption>
      {shown.length > 1 && !asTable && (
        <ul className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-muted">
          {shown.map((s, i) => <li key={s.name} className="flex items-center gap-1.5"><span className={cx("w-3 rounded-[1px]", kind === "line" ? "h-0.5" : "h-2.5")} style={{ background: COLORS[i] }} />{s.name}</li>)}
        </ul>
      )}
      {asTable ? (
        <div className="overflow-auto" style={{ maxHeight: height + 40 }}>
          <table className="w-full text-[13px]">
            <thead><tr className="border-b border-line-strong text-muted"><th scope="col" className="py-1.5 text-left font-medium">{tr("Period")}</th>{shown.map((s) => <th key={s.name} scope="col" className="py-1.5 pl-4 text-right font-medium">{s.name}</th>)}</tr></thead>
            <tbody>{data.map((d) => <tr key={d.x} className="border-b border-line"><th scope="row" className="py-1.5 text-left font-normal">{fmtX(d.x)}</th>{lookup.map((m, i) => <td key={i} className="py-1.5 pl-4 text-right">{m.get(d.x) == null ? "–" : show(m.get(d.x)!)}</td>)}</tr>)}</tbody>
          </table>
        </div>
      ) : (
        <div style={{ height }} role="img" aria-label={tr("{0}. Use Show table for the values.", title)}>
          <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 600, height }}>
            {kind === "bar" ? (
              <BarChart data={data} margin={{ top: 4, right: 4, bottom: 0, left: 0 }} barGap={2} barCategoryGap="28%" accessibilityLayer>
                {common.grid}{common.x}{common.y}{common.zero}
                <Tooltip cursor={{ fill: "var(--sunken)" }} content={(p) => <Tip {...(p as unknown as TipProps)} format={show} fmtX={fmtX} />} />
                {shown.map((s, i) => <Bar key={s.name} dataKey={`s${i}`} name={s.name} fill={COLORS[i]} maxBarSize={24} radius={[2, 2, 0, 0]} isAnimationActive={false} />)}
              </BarChart>
            ) : (
              <ComposedChart data={data} margin={{ top: 4, right: 8, bottom: 0, left: 0 }} accessibilityLayer>
                {common.grid}{common.x}{common.y}{common.zero}
                <Tooltip cursor={{ stroke: "var(--line-strong)" }} content={(p) => <Tip {...(p as unknown as TipProps)} format={show} fmtX={fmtX} />} />
                {band && <Area dataKey="band" stroke="none" fill={COLORS[shown.length - 1]} fillOpacity={0.12} isAnimationActive={false} activeDot={false} />}
                {shown.map((s, i) => <Line key={s.name} dataKey={`s${i}`} name={s.name} stroke={COLORS[i]} strokeWidth={2} dot={xs.length < 3} connectNulls={span !== "month"} isAnimationActive={false} activeDot={{ r: 4, stroke: "var(--surface)", strokeWidth: 2 }} />)}
              </ComposedChart>
            )}
          </ResponsiveContainer>
        </div>
      )}
      {note && <div className="mt-3 text-[13px] text-muted">{note}</div>}
    </figure>
  );
}

export function Sparkline({ values, label }: { values: number[]; label: string }) {
  const lo = Math.min(...values), range = Math.max(...values) - lo || 1;
  const pts = values.map((v, i) => `${((i / (values.length - 1)) * 96 + 2).toFixed(1)},${(26 - ((v - lo) / range) * 22).toFixed(1)}`);
  return <svg viewBox="0 0 100 28" className="h-7 w-24" role="img" aria-label={label}><polygon points={`2,28 ${pts.join(" ")} 98,28`} fill="var(--c1)" opacity="0.1" /><polyline points={pts.join(" ")} fill="none" stroke="var(--c1)" strokeWidth="1.5" vectorEffect="non-scaling-stroke" strokeLinejoin="round" /></svg>;
}
