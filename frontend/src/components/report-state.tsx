import type { ReportRow } from "@/lib/types";
import { Tag } from "./ui";

export function ReportState({ r }: { r: Pick<ReportRow, "status" | "progress"> }) {
  if (r.status === "ready") return <Tag>Ready</Tag>;
  if (r.status === "failed") return <Tag tone="down">Not completed</Tag>;
  return <Tag tone="accent">{r.progress || "Waiting to start"}</Tag>;
}

export const REPORT_KIND = { market: "Market study", company: "Company analysis", corporate: "Workspace report" } as const;
