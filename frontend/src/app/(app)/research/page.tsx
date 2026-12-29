"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import Link from "next/link";
import { ReportState } from "@/components/report-state";
import { Button, Field, Load, PageHeader, Section, textLink, useParam } from "@/components/ui";
import { api, useApi } from "@/lib/api";
import { ago } from "@/lib/format";
import type { ReportRow, Status } from "@/lib/types";
import { tr } from "@/lib/i18n";

const EXAMPLES = [
  tr("Compare Tesla and Toyota"),
  tr("Analyze the banking industry in West Africa"),
  tr("Identify the major trends in renewable energy"),
  tr("Study the artificial intelligence market in Africa"),
];

export default function ResearchPage() {
  const [initial] = useParam("q");
  const [question, setQuestion] = useState(initial);
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  const status = useApi<Status>("/status");
  const past = useApi<{ total: number; items: ReportRow[] }>("/reports?kind=market&size=12", {
    refetchInterval: (q) => (q.state.data?.items.some((r) => r.status === "queued" || r.status === "running") ? 3000 : false),
  });
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (question.trim().length < 8) return setError(tr("Describe the market, sector or companies in at least 8 characters."));
    setBusy(true);
    setError(undefined);
    try { router.push(`/reports/${(await api<ReportRow>("/research", { body: { question: question.trim() } })).id}`); }
    catch (err) { setError((err as Error).message); setBusy(false); }
  };
  return (
    <>
      <PageHeader title={tr("Market research")}>{tr("Ask about a market, an industry or a set of companies. You get a sourced report that separates facts from interpretation and says what could not be found.")}</PageHeader>
      <div className="grid gap-x-12 gap-y-10 xl:grid-cols-[minmax(0,1.75fr)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-10">
          <form onSubmit={submit} className="rounded border border-line-strong bg-surface p-5">
            <Field label={tr("Research question")} error={error}>{(p) => (
              <textarea {...p} rows={3} maxLength={300} value={question} onChange={(e) => setQuestion(e.target.value)} placeholder={tr("Which market do you want to understand?")} className="field !h-auto resize-y py-2 text-base"
                onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) e.currentTarget.form?.requestSubmit(); }} />
            )}</Field>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
              <span className="text-[13px] text-muted">{question.length}/300</span>
              <Button type="submit" variant="primary" busy={busy}>{tr("Start research")}</Button>
            </div>
          </form>
          <Section title={tr("Your market studies")} aside={(past.data?.total ?? 0) > 12 && <Link href="/reports?kind=market" className={textLink}>{tr("All studies")}</Link>}>
            <Load q={past}>{(d) => d.items.length ? (
              <ul className="divide-y divide-line">{d.items.map((r) => (
                <li key={r.id} className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 py-3">
                  <Link href={`/reports/${r.id}`} className="font-medium hover:underline">{r.title}</Link>
                  <span className="flex items-center gap-3 text-[13px] text-muted">{r.sources !== null && tr("{0} sources", r.sources)}<span>{ago(r.created_at)}</span>{r.status !== "ready" && <ReportState r={r} />}</span>
                </li>
              ))}</ul>
            ) : <p className="text-muted">{tr("Your studies will be kept here so you can reopen or export them.")}</p>}</Load>
          </Section>
        </div>
        <div className="space-y-10">
          <Section title={tr("Examples")}>
            <ul className="divide-y divide-line">{EXAMPLES.map((x) => <li key={x}><button type="button" onClick={() => { setQuestion(x); setError(undefined); }} className="w-full py-2.5 text-left hover:underline">{x}</button></li>)}</ul>
          </Section>
          <Section title={tr("What a study draws on")}>
            <div className="space-y-3 text-muted">
              <p>{tr("SEC filings, World Bank indicators, ECB exchange rates and announcements from central banks, regulators and the WTO.")}</p>
              {status.data && <p>{status.data.ai_model
                ? tr("Claude analyses this evidence and can add web research. Every web source is cited.")
                : tr("No AI model is connected. Reports are assembled by fixed rules from stored data, without web research, so paid market size estimates are listed as missing.")}</p>}
            </div>
          </Section>
        </div>
      </div>
    </>
  );
}
