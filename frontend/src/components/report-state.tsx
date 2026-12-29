import type { ReportRow } from "@/lib/types";
import { Tag } from "./ui";
import { tr } from "@/lib/i18n";

export function ReportState({ r }: { r: Pick<ReportRow, "status" | "progress"> }) {
  if (r.status === "ready") return <Tag>{tr("Ready")}</Tag>;
  if (r.status === "failed") return <Tag tone="down">{tr("Not completed")}</Tag>;
  return <Tag tone="accent">{r.progress || tr("Waiting to start")}</Tag>;
}

export const REPORT_KIND = { market: tr("Market study"), company: tr("Company analysis"), corporate: tr("Workspace report") } as const;
