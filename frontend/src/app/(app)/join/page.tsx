"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { useSession } from "@/components/session";
import { Button, ErrorNote, PageHeader } from "@/components/ui";
import { api, query } from "@/lib/api";
import type { Workspace } from "@/lib/types";
import { tr } from "@/lib/i18n";

export default function Join() {
  const token = useSearchParams().get("token") ?? "";
  const { me, selectWorkspace } = useSession();
  const router = useRouter();
  const cache = useQueryClient();
  const [error, setError] = useState<Error | null>(null);
  const [busy, setBusy] = useState(false);
  const accept = async () => {
    setBusy(true);
    try {
      const w = await api<Workspace>(`/workspaces/join${query({ token })}`, { method: "POST" });
      await cache.invalidateQueries({ queryKey: ["/auth/me"] });
      selectWorkspace(w.id);
      router.replace("/workspace");
    } catch (e) { setError(e as Error); setBusy(false); }
  };
  return (
    <div className="max-w-lg">
      <PageHeader title={tr("Join a workspace")}>{tr("You will join as {0}. The invitation must have been sent to this address.", me.email)}</PageHeader>
      {error && <div className="mb-4"><ErrorNote error={error} /></div>}
      <Button variant="primary" busy={busy} disabled={!token} onClick={accept}>{tr("Accept invitation")}</Button>
    </div>
  );
}
