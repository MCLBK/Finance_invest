"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { Blocks, SourceList } from "@/components/blocks";
import { REPORT_KIND } from "@/components/report-state";
import { useFocus, useSession } from "@/components/session";
import { Button, Dialog, DownloadLink, Empty, LinkButton, Load, PageHeader, textLink, useToast } from "@/components/ui";
import { api, useApi } from "@/lib/api";
import { day } from "@/lib/format";
import type { Doc, ReportRow } from "@/lib/types";
import { tr } from "@/lib/i18n";

type Report = ReportRow & { content: Doc | null };

export default function ReportPage() {
  const { id } = useParams<{ id: string }>();
  const q = useApi<Report>(`/reports/${id}`, { refetchInterval: (s) => (s.state.data && ["queued", "running"].includes(s.state.data.status) ? 2000 : false) });
  return (
    <Load q={q} rows={12}>{(r) => <View r={r} />}</Load>
  );
}

function View({ r }: { r: Report }) {
  const [confirming, setConfirming] = useState(false);
  const { openCopilot } = useSession();
  const router = useRouter();
  const cache = useQueryClient();
  const toast = useToast();
  useFocus({ reportId: r.status === "ready" ? r.id : undefined, label: r.title });

  const remove = async () => {
    try {
      await api(`/reports/${r.id}`, { method: "DELETE" });
      for (const key of ["/reports", "/overview"]) cache.invalidateQueries({ queryKey: [key] });
      toast(tr("Report deleted"));
      router.replace("/reports");
    } catch (e) { setConfirming(false); toast((e as Error).message, "error"); }
  };
  const confirm = (
    <Dialog title={tr("Delete this report?")} open={confirming} onClose={() => setConfirming(false)}>
      <p>{tr("The report and its sources list will be permanently removed")}{r.org_id ? tr(" for everyone in the workspace") : ""}.</p>
      <div className="mt-6 flex justify-end gap-2"><Button onClick={() => setConfirming(false)}>{tr("Keep report")}</Button><Button variant="danger" onClick={remove}>{tr("Delete report")}</Button></div>
    </Dialog>
  );

  if (r.status === "failed")
    return (
      <>
        <PageHeader title={r.title} />
        <Empty title={tr("This report could not be completed")} action={<><LinkButton variant="primary" size="sm" href={`/research?q=${encodeURIComponent(r.title)}`}>{tr("Edit and try again")}</LinkButton><Button size="sm" variant="danger" onClick={() => setConfirming(true)}>{tr("Delete")}</Button></>}>{r.progress || tr("An unexpected error stopped the work.")}</Empty>
        {confirm}
      </>
    );
  const d = r.content;
  if (!d)
    return (
      <>
        <PageHeader title={r.title} />
        <div role="status" className="max-w-xl rounded bg-accent-wash px-5 py-4">
          <p className="font-medium">{r.progress || tr("Waiting to start")}</p>
          <p className="mt-1 text-muted">{tr("You can leave this page. The study continues and stays in your reports.")}</p>
        </div>
      </>
    );
  return (
    <>
      <PageHeader title={d.title} actions={<>
        <Button onClick={() => openCopilot(tr("Summarise this report"))}>{tr("Ask about this report")}</Button>
        <Button variant="danger" onClick={() => setConfirming(true)}>{tr("Delete")}</Button>
        <DownloadLink variant="primary" href={`/api/reports/${r.id}/pdf`}>{tr("Download PDF")}</DownloadLink>
      </>}>{d.subtitle}</PageHeader>
      <dl className="mb-8 flex flex-wrap gap-x-10 gap-y-3 border-y border-line-strong py-3 text-[13px]">
        {[[tr("Type"), REPORT_KIND[r.kind]], [tr("Generated"), day(d.generated_on)], [tr("Data period"), d.period], [tr("Sources"), String(d.sources.length)], [tr("Prepared by"), r.engine]].map(([k, v]) => v && <div key={k}><dt className="text-muted">{k}</dt><dd className="font-medium">{v}</dd></div>)}
      </dl>
      <div className="grid gap-x-12 gap-y-8 lg:grid-cols-[13rem_minmax(0,1fr)]">
        <nav aria-label={tr("Report contents")} className="hidden lg:block">
          <ul className="sticky top-20 max-h-[calc(100dvh-7rem)] space-y-0.5 overflow-y-auto text-[13px]">
            {[...d.sections, { id: "sources", title: tr("Sources") }].map((s) => <li key={s.id}><a href={`#${s.id}`} className="block py-1.5 text-muted hover:text-ink">{s.title}</a></li>)}
          </ul>
        </nav>
        <article className="min-w-0 max-w-4xl space-y-12">
          {d.sections.map((s) => (
            <section key={s.id} id={s.id} className="scroll-mt-20">
              <h2 className="mb-4 border-b border-line-strong pb-2 text-xl">{s.title}</h2>
              <Blocks blocks={s.blocks} prefix="report" />
            </section>
          ))}
          <section id="sources" className="scroll-mt-20">
            <h2 className="mb-4 border-b border-line-strong pb-2 text-xl">{tr("Sources")}</h2>
            {d.sources.length ? <SourceList sources={d.sources} prefix="report" /> : <p className="text-muted">{tr("No external source was used.")}</p>}
          </section>
          <p className="border-t border-line pt-4 text-[13px] text-muted">{d.disclaimer}</p>
          <a href="#main" className={`text-[13px] ${textLink}`}>{tr("Back to top")}</a>
        </article>
      </div>
      {confirm}
    </>
  );
}
