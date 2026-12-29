"use client";

import { X } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, useApi } from "@/lib/api";
import type { Block, Source, Status } from "@/lib/types";
import { Blocks, SourceList } from "./blocks";
import { useSession } from "./session";
import { Button, ErrorNote, cx } from "./ui";
import { tr } from "@/lib/i18n";

type Answer = { thread_id: string; text: string; evidence: { blocks: Block[]; sources: Source[]; assumptions: string[]; missing: string[]; engine: string } };
type Turn = { id: number; question: string; answer?: Answer; error?: string };

export function Copilot() {
  const { copilotOpen, closeCopilot, workspace, focus, pending, clearPending } = useSession();
  const status = useApi<Status>(copilotOpen ? "/status" : null, { staleTime: 300_000 });
  const [turns, setTurns] = useState<Turn[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [useWorkspace, setUseWorkspace] = useState(true);
  const thread = useRef<string | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const orgId = useWorkspace ? (workspace?.id ?? null) : null;

  // A conversation belongs to one data scope; changing scope starts a new one.
  useEffect(() => { thread.current = null; setTurns([]); }, [orgId]);

  const ask = useCallback(async (question: string) => {
    if (question.trim().length < 3 || busy) return;
    const id = Date.now();
    setTurns((t) => [...t, { id, question }]);
    setText("");
    setBusy(true);
    try {
      const answer = await api<Answer>("/copilot", { body: { question, thread_id: thread.current, org_id: orgId, company_id: focus.companyId, report_id: focus.reportId } });
      thread.current = answer.thread_id;
      setTurns((t) => t.map((x) => (x.id === id ? { ...x, answer } : x)));
    } catch (e) {
      setTurns((t) => t.map((x) => (x.id === id ? { ...x, error: (e as Error).message } : x)));
    } finally {
      setBusy(false);
    }
  }, [busy, orgId, focus.companyId, focus.reportId]);

  useEffect(() => {
    if (!copilotOpen) return;
    input.current?.focus();
    if (pending) { clearPending(); ask(pending); }
  }, [copilotOpen, pending, ask, clearPending]);
  useEffect(() => { if (turns.length) end.current?.scrollIntoView({ block: "end" }); }, [turns]);

  if (!copilotOpen) return null;
  const ideas = [
    ...(focus.companyId ? [tr("What are the main financial risks of this company?")] : []),
    ...(orgId ? [tr("Why did our operating expenses increase this quarter?"), tr("What happens to our cash position if revenue decreases by 10%?")] : []),
    tr("Compare NVIDIA and Microsoft on their latest results"), tr("How has inflation evolved in Benin and Côte d'Ivoire?"), tr("Which renewable energy companies deserve further research?"),
  ].slice(0, 4);

  return (
    <aside data-chrome aria-label={tr("Copilot")} onKeyDown={(e) => e.key === "Escape" && closeCopilot()} className="fixed inset-y-0 right-0 z-30 flex w-full flex-col border-l border-line bg-surface shadow-pop sm:w-[26rem] xl:shadow-none">
      <div className="flex h-14 shrink-0 items-center justify-between border-b border-line pr-3 pl-5">
        <h2 className="text-[17px]">{tr("Copilot")}</h2>
        <div className="flex items-center gap-1">
          {turns.length > 0 && <Button size="sm" variant="quiet" onClick={() => { thread.current = null; setTurns([]); }}>{tr("New conversation")}</Button>}
          <button type="button" onClick={closeCopilot} aria-label={tr("Close copilot")} className="rounded p-2 hover:bg-sunken"><X size={18} /></button>
        </div>
      </div>
      <div className="flex-1 space-y-8 overflow-y-auto px-5 py-5">
        {!turns.length && (
          <div>
            <p className="prose-line">{tr("Ask about covered companies, economies")}{orgId ? tr(", or the figures and documents of {0}", workspace!.name) : ""}{tr(". Every answer shows its sources.")}</p>
            {status.data && !status.data.ai_model && <p className="mt-3 text-[13px] text-muted">{tr("No AI model is connected. A rule-based engine answers common questions from stored data.")}{" "}<Link href="/settings?tab=sources" className="text-link">{tr("See connections")}</Link></p>}
            <ul className="mt-5 border-t border-line">
              {ideas.map((i) => <li key={i} className="border-b border-line"><button type="button" onClick={() => ask(i)} className="w-full py-2.5 text-left text-link hover:underline">{i}</button></li>)}
            </ul>
          </div>
        )}
        {turns.map((t) => (
          <article key={t.id}>
            <p className="mb-3 rounded bg-sunken px-3.5 py-2.5 font-medium">{t.question}</p>
            {t.error && <ErrorNote error={t.error} />}
            {!t.answer && !t.error && <p role="status" className="text-muted">{tr("Looking through the data…")}</p>}
            {t.answer && (
              <div className="space-y-5">
                {t.answer.text.split(/\n{2,}/).map((p, i) => <p key={i} className="leading-6 whitespace-pre-line">{p}</p>)}
                <Blocks blocks={t.answer.evidence.blocks} prefix={`t${t.id}`} narrow />
                {([[tr("Assumptions"), t.answer.evidence.assumptions], [tr("What is missing"), t.answer.evidence.missing]] as const).map(([title, items]) => items.length > 0 && (
                  <div key={title} className="text-[13px]"><p className="mb-1 font-medium">{title}</p><ul className="list-disc space-y-1 pl-4 text-muted">{items.map((a) => <li key={a}>{a}</li>)}</ul></div>
                ))}
                {t.answer.evidence.sources.length > 0 && <div><p className="mb-2 text-[13px] font-medium">{tr("Sources")}</p><SourceList sources={t.answer.evidence.sources} prefix={`t${t.id}`} /></div>}
                <p className="text-xs text-muted">{tr("{0}. Research support, not investment advice.", t.answer.evidence.engine)}</p>
              </div>
            )}
          </article>
        ))}
        <div ref={end} />
      </div>
      <form onSubmit={(e) => { e.preventDefault(); ask(text); }} className="shrink-0 border-t border-line p-4">
        {workspace && (
          <label className="mb-2.5 flex items-center gap-2 text-[13px]"><input type="checkbox" checked={useWorkspace} onChange={(e) => setUseWorkspace(e.target.checked)} className="accent-[var(--accent)]" />{tr("Include private data from {0}", workspace.name)}</label>
        )}
        {focus.label && <p className="mb-2 truncate text-[13px] text-muted">{tr("Reading: {0}", focus.label)}</p>}
        <div className="flex items-end gap-2">
          <textarea ref={input} value={text} onChange={(e) => setText(e.target.value)} rows={2} maxLength={500} aria-label={tr("Your question")} placeholder={tr("Ask a question")}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); ask(text); } }} className={cx("field h-auto resize-none py-2")} />
          <Button type="submit" variant="primary" disabled={text.trim().length < 3 || busy}>{tr("Ask")}</Button>
        </div>
      </form>
    </aside>
  );
}
