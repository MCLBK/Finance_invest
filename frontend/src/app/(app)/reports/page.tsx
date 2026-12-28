"use client";

import Link from "next/link";
import { DataTable, Pager } from "@/components/data-table";
import { REPORT_KIND, ReportState } from "@/components/report-state";
import { Empty, LinkButton, Load, PageHeader, Segmented, useParam } from "@/components/ui";
import { query, useApi } from "@/lib/api";
import { day } from "@/lib/format";
import type { ReportRow } from "@/lib/types";

export default function ReportsPage() {
  const [kind, setKind] = useParam("kind");
  const [page, setPage] = useParam("page", "1");
  const q = useApi<{ total: number; items: ReportRow[] }>(`/reports${query({ kind, page, size: 20 })}`, {
    placeholderData: (p) => p,
    refetchInterval: (s) => (s.state.data?.items.some((r) => r.status === "queued" || r.status === "running") ? 4000 : false),
  });
  return (
    <>
      <PageHeader title="Reports" actions={<LinkButton variant="primary" href="/research">New market study</LinkButton>}>
        Market studies, company analyses and workspace reports, ready to read or export as PDF. Company reports start from a company page.
      </PageHeader>
      <div className="mb-4 max-w-full overflow-x-auto">
        <Segmented label="Report type" value={kind} onChange={(k) => setKind(k, { page: "" })} options={[{ id: "", label: "All" }, { id: "market", label: "Market" }, { id: "company", label: "Company" }, { id: "corporate", label: "Workspace" }]} />
      </div>
      <Load q={q} rows={10}>{(d) => (
        <>
          <DataTable caption="Reports" rows={d.items} rowKey={(r) => r.id}
            empty={<Empty title={kind ? "No report of this type yet" : "No report yet"} action={<><LinkButton size="sm" href="/research">Study a market</LinkButton><LinkButton size="sm" href="/companies">Choose a company</LinkButton></>}>Reports are saved as they were when generated, with their sources.</Empty>}
            columns={[
              { id: "title", label: "Report", cell: (r) => <Link href={`/reports/${r.id}`} className="font-medium hover:underline">{r.title}</Link> },
              { id: "kind", label: "Type", hide: "md", cell: (r) => <span className="text-muted">{REPORT_KIND[r.kind]}</span> },
              { id: "sources", label: "Sources", align: "right", hide: "sm", cell: (r) => r.sources ?? "–" },
              { id: "created", label: "Created", align: "right", hide: "sm", cell: (r) => day(r.created_at) },
              { id: "status", label: "Status", align: "right", cell: (r) => <ReportState r={r} /> },
            ]} />
          {d.total > 0 && <Pager page={Number(page)} size={20} total={d.total} unit="reports" onPage={(p) => setPage(String(p))} />}
        </>
      )}</Load>
    </>
  );
}
