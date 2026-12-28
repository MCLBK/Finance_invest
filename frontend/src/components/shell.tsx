"use client";

import { useQueryClient } from "@tanstack/react-query";
import { Bell, ChevronsUpDown, Menu, MessageSquareText, Moon, Search, Sun } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { api, useApi } from "@/lib/api";
import { ago } from "@/lib/format";
import type { Notice } from "@/lib/types";
import { Copilot } from "./copilot";
import { SearchDialog } from "./search";
import { PRODUCT, useSession } from "./session";
import { Button, cx } from "./ui";

const NAV = [
  { group: "Follow", items: [{ href: "/", label: "Overview" }, { href: "/economy", label: "Economic radar" }] },
  { group: "Analyse", items: [{ href: "/research", label: "Market research" }, { href: "/companies", label: "Companies" }, { href: "/invest", label: "Investment research" }] },
  { group: "Work", items: [{ href: "/workspace", label: "Workspace" }, { href: "/reports", label: "Reports" }] },
];

function Mark() {
  // A dial with one reading: the product name means "dial face" in French.
  return (
    <svg viewBox="0 0 24 24" className="h-6 w-6" aria-hidden="true">
      <path d="M3 17a9 9 0 0 1 18 0" fill="none" stroke="currentColor" strokeWidth="1.75" />
      <path d="M12 17 17 9.5" stroke="#d0a867" strokeWidth="2" strokeLinecap="round" />
      <path d="M3 20.25h18" stroke="currentColor" strokeWidth="1.25" />
    </svg>
  );
}

/** Closes on outside click and Escape; focus returns to the trigger. */
function Popover({ label, trigger, children, className, align = "right" }: { label: string; trigger: ReactNode; children: (close: () => void) => ReactNode; className?: string; align?: "left" | "right" }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const click = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); btn.current?.focus(); } };
    document.addEventListener("mousedown", click);
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("mousedown", click); document.removeEventListener("keydown", key); };
  }, [open]);
  return (
    <div ref={ref} className="relative">
      <button ref={btn} type="button" aria-label={label} aria-expanded={open} onClick={() => setOpen(!open)} className={className}>{trigger}</button>
      {open && <div className={cx("absolute z-40 mt-1.5 rounded border border-line bg-surface text-ink shadow-pop", align === "right" ? "right-0" : "left-0")}>{children(() => setOpen(false))}</div>}
    </div>
  );
}

function WorkspaceSwitcher({ onNavigate }: { onNavigate: () => void }) {
  const { me, workspace, selectWorkspace } = useSession();
  const router = useRouter();
  const item = "block w-full px-3 py-2 text-left hover:bg-sunken";
  return (
    <Popover align="left" label="Switch workspace" className="flex w-52 items-center justify-between gap-2 rounded border border-rail-line px-3 py-2 text-left hover:bg-rail-active" trigger={
      <><span className="min-w-0"><span className="block text-xs text-rail-ink">Workspace</span><span className="block truncate text-white">{workspace?.name ?? "None yet"}</span></span><ChevronsUpDown size={14} className="shrink-0" /></>}>
      {(close) => (
        <div className="w-60 py-1">
          {me.workspaces.map((w) => (
            <button key={w.id} type="button" className={cx(item, w.id === workspace?.id && "font-medium")} onClick={() => { selectWorkspace(w.id); close(); onNavigate(); router.push("/workspace"); }}>
              <span className="block truncate">{w.name}</span><span className="text-xs text-muted capitalize">{w.role}</span>
            </button>
          ))}
          <Link href="/workspace?new=1" onClick={() => { close(); onNavigate(); }} className={cx(item, me.workspaces.length > 0 && "border-t border-line text-link")}>Create a workspace</Link>
        </div>
      )}
    </Popover>
  );
}

function Notifications() {
  const cache = useQueryClient();
  const { data } = useApi<{ unread: number; items: Notice[] }>("/notifications", { refetchInterval: 60_000 });
  const read = async () => { await api("/notifications/read", { method: "POST" }); cache.invalidateQueries({ queryKey: ["/notifications"] }); };
  return (
    <Popover label={data?.unread ? `Notifications, ${data.unread} unread` : "Notifications"} className="relative rounded p-2 hover:bg-sunken" trigger={
      <><Bell size={18} />{!!data?.unread && <span className="absolute top-0.5 right-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-accent px-1 text-[10px] font-semibold text-surface">{Math.min(99, data.unread)}</span>}</>}>
      {(close) => (
        <div className="w-[min(24rem,calc(100vw-2rem))]">
          <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
            <span className="font-medium">Notifications</span>
            <span className="flex gap-3 text-[13px]">
              {!!data?.unread && <button type="button" className="text-link" onClick={read}>Mark all read</button>}
              <Link href="/settings?tab=alerts" onClick={close} className="text-link">Manage alerts</Link>
            </span>
          </div>
          <div className="max-h-96 overflow-y-auto">
            {data?.items.length ? data.items.map((n) => (
              <Link key={n.id} href={n.href || "/"} onClick={close} className="block border-b border-line px-4 py-3 last:border-0 hover:bg-sunken">
                <span className={cx("block", !n.read && "font-medium")}>{n.title}</span>
                {n.body && <span className="block text-[13px] text-muted">{n.body}</span>}
                <span className="text-xs text-muted">{ago(n.created_at)}</span>
              </Link>
            )) : <p className="px-4 py-6 text-muted">Nothing yet. Alerts you set and finished reports appear here.</p>}
          </div>
        </div>
      )}
    </Popover>
  );
}

function ThemeToggle() {
  const [dark, setDark] = useState(false);
  useEffect(() => setDark(document.documentElement.dataset.theme === "dark"), []);
  const flip = () => {
    const next = dark ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    localStorage.setItem("cadran.theme", next);
    setDark(!dark);
  };
  return <button type="button" onClick={flip} aria-label={dark ? "Use light theme" : "Use dark theme"} className="rounded p-2 hover:bg-sunken">{dark ? <Sun size={18} /> : <Moon size={18} />}</button>;
}

function UserMenu() {
  const { me } = useSession();
  const cache = useQueryClient();
  const router = useRouter();
  const out = async () => { await api("/auth/logout", { method: "POST" }); cache.clear(); router.replace("/login"); };
  const initials = me.name.split(/\s+/).map((p) => p[0]).slice(0, 2).join("").toUpperCase();
  return (
    <Popover label="Your account" className="ml-1 grid h-8 w-8 place-items-center rounded-full bg-action text-xs font-semibold text-action-ink" trigger={initials}>
      {(close) => (
        <div className="w-56 py-1">
          <div className="border-b border-line px-3 py-2"><p className="truncate font-medium">{me.name}</p><p className="truncate text-[13px] text-muted">{me.email}</p></div>
          <Link href="/settings" onClick={close} className="block px-3 py-2 hover:bg-sunken">Settings</Link>
          <button type="button" onClick={out} className="block w-full px-3 py-2 text-left hover:bg-sunken">Sign out</button>
        </div>
      )}
    </Popover>
  );
}

const LABELS: Record<string, string> = { economy: "Economic radar", research: "Market research", companies: "Companies", compare: "Compare", invest: "Investment research", workspace: "Workspace", reports: "Reports", settings: "Settings" };

function Breadcrumbs() {
  const parts = usePathname().split("/").filter(Boolean);
  const { focus, workspace } = useSession();
  if (!parts.length) return <span className="text-muted">Overview</span>;
  const last = parts.length > 1 ? focus.label : parts[0] === "workspace" ? workspace?.name : undefined;
  return (
    <nav aria-label="Breadcrumb" className="min-w-0">
      <ol className="flex min-w-0 items-center gap-2 text-muted">
        <li className={last ? "shrink-0 max-sm:hidden" : "truncate"}>{last ? <Link href={`/${parts[0]}`} className="hover:text-ink">{LABELS[parts[0]]}</Link> : LABELS[parts[0]]}</li>
        {last && <><li aria-hidden="true" className="max-sm:hidden">/</li><li aria-current="page" className="truncate text-ink">{last}</li></>}
      </ol>
    </nav>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const [menu, setMenu] = useState(false);
  const [searching, setSearching] = useState(false);
  const { copilotOpen, openCopilot, closeCopilot } = useSession();
  useEffect(() => setMenu(false), [path]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setSearching(true); }
      if (e.key === "Escape") setMenu(false);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  const active = (href: string) => (href === "/" ? path === "/" : path.startsWith(href) || (href === "/companies" && path === "/compare"));
  return (
    <div className="min-h-dvh lg:pl-60">
      <a href="#main" className="sr-only z-50 rounded bg-surface px-4 py-2 focus:not-sr-only focus:fixed focus:top-2 focus:left-2">Skip to content</a>
      {menu && <div className="fixed inset-0 z-30 bg-black/40 lg:hidden" onClick={() => setMenu(false)} />}
      <aside data-chrome className={cx("fixed inset-y-0 left-0 z-40 flex w-60 flex-col bg-rail px-4 py-5 text-rail-ink transition-[translate,visibility] lg:visible lg:translate-x-0", menu ? "translate-x-0" : "invisible -translate-x-full")}>
        <Link href="/" className="mb-6 flex items-center gap-2.5 px-2 text-white"><Mark /><span className="font-serif text-xl font-semibold">{PRODUCT}</span></Link>
        <WorkspaceSwitcher onNavigate={() => setMenu(false)} />
        <nav aria-label="Main" className="mt-6 flex-1 space-y-6 overflow-y-auto">
          {NAV.map((g) => (
            <div key={g.group}>
              <p className="mb-1 px-3 text-xs">{g.group}</p>
              {g.items.map((i) => <Link key={i.href} href={i.href} aria-current={active(i.href) ? "page" : undefined} className={cx("block rounded px-3 py-2", active(i.href) ? "bg-rail-active font-medium text-white" : "hover:text-white")}>{i.label}</Link>)}
            </div>
          ))}
        </nav>
        <Link href="/settings" aria-current={path === "/settings" ? "page" : undefined} className={cx("rounded px-3 py-2", path === "/settings" ? "bg-rail-active font-medium text-white" : "hover:text-white")}>Settings</Link>
      </aside>
      <header data-chrome className="sticky top-0 z-20 flex h-14 items-center gap-2 border-b border-line bg-bg px-4 sm:px-8">
        <button type="button" aria-label="Open menu" aria-expanded={menu} onClick={() => setMenu(true)} className="-ml-2 rounded p-2 hover:bg-sunken lg:hidden"><Menu size={20} /></button>
        <div className="min-w-0 flex-1"><Breadcrumbs /></div>
        <button type="button" onClick={() => setSearching(true)} aria-label="Search" className="flex h-9 items-center gap-2 rounded text-muted hover:text-ink max-sm:p-2 sm:w-64 sm:border sm:border-line-strong sm:bg-surface sm:px-3">
          <Search size={16} /><span className="flex-1 text-left max-sm:hidden">Search</span><kbd className="font-sans text-xs max-sm:hidden">Ctrl K</kbd>
        </button>
        <Notifications />
        <ThemeToggle />
        <Button size="sm" aria-expanded={copilotOpen} aria-label="Ask the copilot" onClick={() => (copilotOpen ? closeCopilot() : openCopilot())}><MessageSquareText size={16} /><span className="max-md:hidden">Ask</span></Button>
        <UserMenu />
      </header>
      <div className={cx("transition-[padding]", copilotOpen && "xl:pr-[26rem]")}>
        <main id="main" tabIndex={-1} className="mx-auto max-w-[1360px] px-4 py-7 outline-none sm:px-8">{children}</main>
      </div>
      <SearchDialog open={searching} onClose={() => setSearching(false)} />
      <Copilot />
    </div>
  );
}
