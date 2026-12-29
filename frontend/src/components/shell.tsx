"use client";

import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Bell, ChevronDown, Menu, MessageSquareText, Search, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { api, useApi } from "@/lib/api";
import { ago, day, number, percent } from "@/lib/format";
import type { Fx, Notice } from "@/lib/types";
import { Copilot } from "./copilot";
import { SearchDialog } from "./search";
import { PRODUCT, useSession } from "./session";
import { Mark } from "./mark";
import { cx } from "./ui";
import { tr } from "@/lib/i18n";
import { LanguageSwitch } from "./language";

const NAV = [
  { href: "/", label: tr("Overview") }, { href: "/economy", label: tr("Economy") }, { href: "/companies", label: tr("Companies") },
  { href: "/research", label: tr("Market research") }, { href: "/invest", label: tr("Investing") }, { href: "/reports", label: tr("Reports") },
];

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

function WorkspaceSwitcher({ active }: { active: boolean }) {
  const { me, workspace, selectWorkspace } = useSession();
  const router = useRouter();
  const item = "block w-full px-3.5 py-2 text-left hover:bg-sunken";
  if (!workspace) return <Link href="/workspace?new=1" className="font-medium text-link hover:underline">{tr("Create a workspace")}</Link>;
  return (
    <div className="flex h-full min-w-0 items-center">
      <Link href="/workspace" aria-current={active ? "page" : undefined} className={cx("flex h-full max-w-44 min-w-0 items-center border-b-[3px] pt-[3px] lg:max-w-32 xl:max-w-44", active ? "border-accent font-semibold" : "border-transparent hover:border-line-strong")}><span className="truncate">{workspace.name}</span></Link>
      <Popover label={tr("Switch workspace")} className="ml-0.5 rounded p-1.5 text-muted hover:bg-sunken hover:text-ink" trigger={<ChevronDown size={16} />}>
        {(close) => (
          <div className="w-64 py-1.5">
            {me.workspaces.map((w) => (
              <button key={w.id} type="button" className={cx(item, w.id === workspace.id && "font-semibold")} onClick={() => { selectWorkspace(w.id); close(); router.push("/workspace"); }}>
                <span className="block truncate">{w.name}</span><span className="text-xs font-normal text-muted capitalize">{tr(w.role)}</span>
              </button>
            ))}
            <Link href="/workspace?new=1" onClick={close} className={cx(item, "mt-1 border-t border-line pt-2.5 text-link")}>{tr("Create a workspace")}</Link>
          </div>
        )}
      </Popover>
    </div>
  );
}

/** Reference rates on every screen. They are published once a day, so the strip states their date. */
function RateStrip() {
  const { data } = useApi<Fx[]>("/economy/fx", { staleTime: 600_000 });
  if (!data?.length) return null;
  const rates = [...data].sort((a, b) => Number(b.pair === "USDXOF") - Number(a.pair === "USDXOF"));
  return (
    <div data-chrome className="bg-strip text-strip-ink">
      <div className="mx-auto flex h-9 max-w-[1440px] items-center gap-7 overflow-x-auto px-4 text-[13px] whitespace-nowrap [scrollbar-width:none] sm:px-8">
        <span className="shrink-0">{tr("ECB, {0}", day(rates[0].day))}</span>
        {rates.map((r) => (
          <Link key={r.pair} href={`/economy?tab=rates&pair=${r.pair}`} title={r.label} className="group shrink-0 text-white">
            <span className="text-strip-ink group-hover:underline">{r.pair.slice(0, 3)}/{r.pair.slice(3)}</span>{" "}
            <span className="font-semibold">{number(r.value, r.value > 50 ? 2 : 4)}</span>{" "}
            <span className={r.change_1w > 0 ? "text-[#5fd39b]" : r.change_1w < 0 ? "text-[#ff9a94]" : "text-strip-ink"}>{percent(r.change_1w, { signed: true, digits: 2 })}</span>
          </Link>
        ))}
        <span className="shrink-0">{tr("change over 1 week")}</span>
      </div>
    </div>
  );
}

function Notifications() {
  const cache = useQueryClient();
  const { data } = useApi<{ unread: number; items: Notice[] }>("/notifications", { refetchInterval: 60_000 });
  const read = async () => { await api("/notifications/read", { method: "POST" }); cache.invalidateQueries({ queryKey: ["/notifications"] }); };
  return (
    <Popover label={data?.unread ? tr("Notifications, {0} unread", data.unread) : tr("Notifications")} className="relative rounded p-2 hover:bg-sunken" trigger={
      <><Bell size={18} />{!!data?.unread && <span className="absolute top-0.5 right-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-action px-1 text-[10px] font-semibold text-action-ink">{Math.min(99, data.unread)}</span>}</>}>
      {(close) => (
        <div className="w-[min(24rem,calc(100vw-2rem))]">
          <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
            <span className="font-medium">{tr("Notifications")}</span>
            <span className="flex gap-3 text-[13px]">
              {!!data?.unread && <button type="button" className="text-link" onClick={read}>{tr("Mark all read")}</button>}
              <Link href="/settings?tab=alerts" onClick={close} className="text-link">{tr("Manage alerts")}</Link>
            </span>
          </div>
          <div className="max-h-96 overflow-y-auto">
            {data?.items.length ? data.items.map((n) => (
              <Link key={n.id} href={n.href || "/"} onClick={close} className="block border-b border-line px-4 py-3 last:border-0 hover:bg-sunken">
                <span className={cx("block", !n.read && "font-medium")}>{n.title}</span>
                {n.body && <span className="block text-[13px] text-muted">{n.body}</span>}
                <span className="text-xs text-muted">{ago(n.created_at)}</span>
              </Link>
            )) : <p className="px-4 py-6 text-muted">{tr("Nothing yet. Alerts you set and finished reports appear here.")}</p>}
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
  return <button type="button" onClick={flip} className="block w-full px-3.5 py-2 text-left hover:bg-sunken">{dark ? tr("Use light theme") : tr("Use dark theme")}</button>;
}

function UserMenu() {
  const { me } = useSession();
  const cache = useQueryClient();
  const router = useRouter();
  const out = async () => { await api("/auth/logout", { method: "POST" }); cache.clear(); router.replace("/login"); };
  const initials = me.name.split(/\s+/).map((p) => p[0]).slice(0, 2).join("").toUpperCase();
  return (
    <Popover label={tr("Your account")} className="ml-1 grid h-8 w-8 place-items-center rounded-full bg-ink text-xs font-semibold text-bg" trigger={initials}>
      {(close) => (
        <div className="w-60 py-1.5">
          <div className="mb-1.5 border-b border-line px-3.5 pt-1.5 pb-3"><p className="truncate font-medium">{me.name}</p><p className="truncate text-[13px] text-muted">{me.email}</p></div>
          <Link href="/settings" onClick={close} className="block px-3.5 py-2 hover:bg-sunken">{tr("Settings")}</Link>
          <ThemeToggle />
          <LanguageSwitch className="px-1.5 py-1" />
          <button type="button" onClick={out} className="mt-1.5 block w-full border-t border-line px-3.5 pt-3 pb-2 text-left hover:bg-sunken">{tr("Sign out")}</button>
        </div>
      )}
    </Popover>
  );
}

/** On a detail page, one step back to the list it belongs to. */
function BackLink() {
  const parts = usePathname().split("/").filter(Boolean);
  const parent = parts.length > 1 && NAV.find((n) => n.href === `/${parts[0]}`);
  return parent ? <Link data-chrome href={parent.href} className="mb-4 inline-flex items-center gap-1.5 text-[13px] text-muted hover:text-ink"><ArrowLeft size={14} />{parent.label}</Link> : null;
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
    <div className="min-h-dvh">
      <a href="#main" className="sr-only z-50 rounded bg-surface px-4 py-2 focus:not-sr-only focus:fixed focus:top-2 focus:left-2">{tr("Skip to content")}</a>
      <RateStrip />
      <header data-chrome className="sticky top-0 z-20 border-b border-line bg-bg">
        <div className="mx-auto flex h-16 max-w-[1440px] items-center gap-1 px-4 sm:px-8">
          <Link href="/" className="mr-7 flex shrink-0 items-center gap-2.5 text-xl font-bold tracking-tight"><Mark />{PRODUCT}</Link>
          <nav aria-label={tr("Main")} className="flex h-full items-center gap-5 max-lg:hidden xl:gap-7">
            {NAV.map((i) => <Link key={i.href} href={i.href} aria-current={active(i.href) ? "page" : undefined} className={cx("flex h-full items-center border-b-[3px] pt-[3px] whitespace-nowrap", active(i.href) ? "border-accent font-semibold" : "border-transparent hover:border-line-strong")}>{i.label}</Link>)}
          </nav>
          <div className="flex-1" />
          <div className="mr-2 h-full border-l border-line pl-5 max-lg:hidden"><WorkspaceSwitcher active={path.startsWith("/workspace")} /></div>
          <button type="button" onClick={() => setSearching(true)} aria-label={tr("Search")} title="Ctrl K" className="rounded p-2 hover:bg-sunken"><Search size={19} /></button>
          <Notifications />
          <button type="button" aria-expanded={copilotOpen} aria-label={tr("Ask the copilot")} title={tr("Ask the copilot")} onClick={() => (copilotOpen ? closeCopilot() : openCopilot())} className={cx("rounded p-2 hover:bg-sunken", copilotOpen && "bg-accent-wash text-accent")}><MessageSquareText size={19} /></button>
          <UserMenu />
          <button type="button" aria-label={menu ? tr("Close") : tr("Open menu")} aria-expanded={menu} onClick={() => setMenu(!menu)} className="-mr-2 ml-1 rounded p-2 hover:bg-sunken lg:hidden">{menu ? <X size={21} /> : <Menu size={21} />}</button>
        </div>
        {menu && (
          <nav aria-label={tr("Main")} className="border-t border-line px-4 pb-5 sm:px-8 lg:hidden">
            {NAV.map((i) => <Link key={i.href} href={i.href} aria-current={active(i.href) ? "page" : undefined} className={cx("block border-b border-line py-3.5 text-base", active(i.href) && "font-semibold text-accent")}>{i.label}</Link>)}
            <div className="flex h-14 items-center text-base"><WorkspaceSwitcher active={path.startsWith("/workspace")} /></div>
          </nav>
        )}
      </header>
      <div className={cx("transition-[padding]", copilotOpen && "xl:pr-[26rem]")}>
        <main id="main" tabIndex={-1} className="mx-auto max-w-[1440px] px-4 pt-8 pb-20 outline-none sm:px-8"><BackLink />{children}</main>
      </div>
      <SearchDialog open={searching} onClose={() => setSearching(false)} />
      <Copilot />
    </div>
  );
}
