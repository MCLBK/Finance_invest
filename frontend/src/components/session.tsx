"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { ApiError, useApi } from "@/lib/api";
import type { Me, Workspace } from "@/lib/types";
import { ErrorNote, ToastProvider } from "./ui";
import { tr } from "@/lib/i18n";

export const PRODUCT = "Cadran";

export function Providers({ children }: { children: ReactNode }) {
  const [client] = useState(() => new QueryClient({
    defaultOptions: { queries: { staleTime: 60_000, refetchOnWindowFocus: false, retry: (n, e) => n < 1 && (e as ApiError).status >= 500 } },
  }));
  // The language is only known in the browser, so nothing is drawn on the server.
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  if (!ready) return null;
  return <QueryClientProvider client={client}><ToastProvider>{children}</ToastProvider></QueryClientProvider>;
}

/** What the reader is looking at, so the copilot can resolve "this company". */
type Focus = { companyId?: number; reportId?: string; label?: string };
type SessionValue = {
  me: Me; workspace: Workspace | null; selectWorkspace: (id: string) => void;
  focus: Focus; setFocus: (f: Focus) => void;
  copilotOpen: boolean; openCopilot: (question?: string) => void; closeCopilot: () => void; pending: string | null; clearPending: () => void;
};
const Context = createContext<SessionValue | null>(null);

export function useSession() {
  const value = useContext(Context);
  if (!value) throw new Error("useSession must be used inside SessionProvider");
  return value;
}

export function useFocus(focus: Focus) {
  const { setFocus } = useSession();
  const { companyId, reportId, label } = focus;
  useEffect(() => {
    setFocus({ companyId, reportId, label });
    return () => setFocus({});
  }, [companyId, reportId, label, setFocus]);
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const path = usePathname();
  const me = useApi<Me>("/auth/me", { staleTime: 300_000 });
  const [workspaceId, setWorkspaceId] = useState<string | null>(null);
  const [focus, setFocus] = useState<Focus>({});
  const [copilotOpen, setOpen] = useState(false);
  const [pending, setPending] = useState<string | null>(null);

  useEffect(() => setWorkspaceId(localStorage.getItem("cadran.workspace")), []);
  useEffect(() => {
    if (me.error?.status === 401) router.replace(`/login?next=${encodeURIComponent(path + window.location.search)}`);
  }, [me.error, router, path]);

  const selectWorkspace = useCallback((id: string) => {
    localStorage.setItem("cadran.workspace", id);
    setWorkspaceId(id);
  }, []);
  const openCopilot = useCallback((question?: string) => { setPending(question ?? null); setOpen(true); }, []);
  const closeCopilot = useCallback(() => setOpen(false), []);
  const clearPending = useCallback(() => setPending(null), []);

  const data = me.data;
  const value = useMemo(() => data && {
    me: data, workspace: data.workspaces.find((w) => w.id === workspaceId) ?? data.workspaces[0] ?? null, selectWorkspace,
    focus, setFocus, copilotOpen, openCopilot, closeCopilot, pending, clearPending,
  }, [data, workspaceId, selectWorkspace, focus, copilotOpen, openCopilot, closeCopilot, pending, clearPending]);

  if (!value) {
    return (
      <main className="grid min-h-dvh place-items-center p-6">
        {me.error && me.error.status !== 401 ? <ErrorNote error={me.error} retry={() => me.refetch()} /> : <p role="status" className="text-muted">{tr("Opening {0}…", PRODUCT)}</p>}
      </main>
    );
  }
  return <Context value={value}>{children}</Context>;
}
