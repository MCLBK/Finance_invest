"use client";

import type { Block, ClaimKind, Source } from "@/lib/types";
import { day } from "@/lib/format";
import { Chart } from "./charts";
import { cx, textLink } from "./ui";
import { tr } from "@/lib/i18n";

const KINDS: Record<ClaimKind, { label: string; help: string; tone: string }> = {
  fact: { label: tr("Fact"), help: tr("Reported by the cited source"), tone: "text-link" },
  calculation: { label: tr("Calculation"), help: tr("Derived from sourced figures"), tone: "text-link" },
  interpretation: { label: tr("Interpretation"), help: tr("A judgement, not a reported fact"), tone: "text-accent" },
  projection: { label: tr("Projection"), help: tr("A possible future, not a forecast of record"), tone: "text-accent" },
  gap: { label: tr("Information gap"), help: tr("Missing or unverified information"), tone: "text-warn" },
};

function Cites({ ids, prefix }: { ids: number[]; prefix: string }) {
  if (!ids.length) return null;
  return (
    <span className="ml-1 text-xs whitespace-nowrap">
      {ids.map((i) => <a key={i} href={`#${prefix}-source-${i}`} aria-label={tr("Source {0}", i)} className="mr-0.5 rounded-sm px-1 py-0.5 text-link hover:bg-sunken">{i}</a>)}
    </span>
  );
}

/** The one renderer for research reports, generated reports and copilot answers. */
export function Blocks({ blocks, prefix, narrow }: { blocks: Block[]; prefix: string; narrow?: boolean }) {
  return (
    <div className="space-y-5">
      {blocks.map((b, n) => {
        if (b.type === "text") return <p key={n} className="max-w-[70ch] leading-6">{b.text}</p>;
        if (b.type === "claims")
          return (
            <ul key={n} className="space-y-3">
              {b.items.map((c, i) => (
                <li key={i} className={cx(!narrow && "grid gap-x-5 sm:grid-cols-[7.5rem_1fr]")}>
                  <span title={KINDS[c.kind].help} className={cx("text-xs leading-6 font-medium", KINDS[c.kind].tone)}>{KINDS[c.kind].label}</span>
                  <p className="max-w-[70ch] leading-6">{c.text}<Cites ids={c.sources} prefix={prefix} /></p>
                </li>
              ))}
            </ul>
          );
        if (b.type === "chart")
          return <Chart key={n} title={b.title} unit={b.unit} kind={b.kind} series={b.series} height={narrow ? 180 : 250} note={(b.note || b.sources.length > 0) && <>{b.note}<Cites ids={b.sources} prefix={prefix} /></>} />;
        // Long text cells read left; figures align right.
        const prose = b.columns.map((_, i) => i === 0 || b.rows.some((r) => String(r[i]).length > 34));
        return (
          <div key={n}>
            <p className="mb-1.5 font-medium">{b.title}<Cites ids={b.sources} prefix={prefix} /></p>
            <div className="relative overflow-x-auto">
              <table className="w-full text-[13px]">
                <caption className="sr-only">{b.title}</caption>
                <thead><tr className="border-b border-line-strong text-muted">{b.columns.map((c, i) => <th key={i} scope="col" className={cx("py-2 pr-4 align-bottom font-medium last:pr-0", prose[i] ? "text-left" : "text-right")}>{c}</th>)}</tr></thead>
                <tbody>
                  {b.rows.map((r, j) => (
                    <tr key={j} className="border-b border-line align-top">
                      {r.map((v, i) => i === 0 ? <th key={i} scope="row" className="py-2 pr-4 text-left font-normal">{v}</th>
                        : <td key={i} className={cx("py-2 pr-4 last:pr-0", !prose[i] && "text-right", v === "n/a" && "text-muted")}>{v}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {b.note && <p className="mt-2 text-[13px] text-muted">{b.note}</p>}
          </div>
        );
      })}
    </div>
  );
}

const QUALITY: Record<string, string> = { simulated: tr("Simulated data"), private: tr("Private workspace data"), web: tr("Found by web research"), directory: tr("Listing directory"), derived: tr("Derived from official data") };

export function SourceList({ sources, prefix }: { sources: Source[]; prefix: string }) {
  return (
    <ol className="space-y-2.5 text-[13px]">
      {sources.map((s) => (
        <li key={s.id} id={`${prefix}-source-${s.id}`} className="grid scroll-mt-20 grid-cols-[1.5rem_1fr] rounded-sm target:bg-accent-wash">
          <span className="text-muted">{s.id}</span>
          <span className="min-w-0">
            <span className="font-medium">{s.publisher}</span>. {/^https?:\/\//.test(s.url) ? <a href={s.url} target="_blank" rel="noopener noreferrer" className={textLink}>{s.title}</a> : s.title}
            {(s.date || QUALITY[s.quality]) && <span className="block text-muted">{[s.date && (/^\d{4}-\d{2}-\d{2}/.test(s.date) ? tr("Data to {0}", day(s.date.slice(0, 10))) : s.date), QUALITY[s.quality]].filter(Boolean).join(". ")}</span>}
          </span>
        </li>
      ))}
    </ol>
  );
}
