"use client";

import { X } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { tr } from "@/lib/i18n";

export const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(" ");

type Variant = "primary" | "secondary" | "quiet" | "danger";
const VARIANTS: Record<Variant, string> = {
  primary: "bg-action text-action-ink hover:brightness-90",
  secondary: "border border-line-strong bg-surface text-ink hover:bg-sunken",
  quiet: "text-ink hover:bg-sunken",
  danger: "border border-line-strong bg-surface text-down hover:bg-down-wash",
};
const button = (variant: Variant, size: "sm" | "md") =>
  cx("inline-flex shrink-0 items-center justify-center gap-2 rounded font-medium whitespace-nowrap transition-colors", size === "sm" ? "h-8 px-3 text-[13px]" : "h-9 px-4", VARIANTS[variant]);

export function Button({ variant = "secondary", size = "md", busy, className, children, ...rest }: ComponentProps<"button"> & { variant?: Variant; size?: "sm" | "md"; busy?: boolean }) {
  return (
    <button type="button" {...rest} disabled={rest.disabled || busy} aria-busy={busy || undefined} className={cx(button(variant, size), className)}>
      {busy ? tr("Working…") : children}
    </button>
  );
}

export function LinkButton({ variant = "secondary", size = "md", className, ...rest }: ComponentProps<typeof Link> & { variant?: Variant; size?: "sm" | "md" }) {
  return <Link {...rest} className={cx(button(variant, size), className)} />;
}

/** Plain link, so the browser or a download manager handles the file itself; those managers empty files read through fetch. */
export function DownloadLink({ variant = "secondary", size = "md", className, ...rest }: ComponentProps<"a"> & { variant?: Variant; size?: "sm" | "md" }) {
  return <a download {...rest} className={cx(button(variant, size), className)} />;
}

export const textLink = "text-link underline decoration-line-strong underline-offset-3 hover:decoration-link";

export function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string; children: (p: { id: string; "aria-invalid"?: boolean; "aria-describedby"?: string }) => ReactNode }) {
  const id = useId();
  const note = error ?? hint;
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-[13px] font-medium">{label}</label>
      {children({ id, "aria-invalid": error ? true : undefined, "aria-describedby": note ? `${id}-note` : undefined })}
      {note && <p id={`${id}-note`} className={cx("mt-1.5 text-[13px]", error ? "text-down" : "text-muted")}>{note}</p>}
    </div>
  );
}

export function PageHeader({ title, children, actions }: { title: ReactNode; children?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="mb-7 flex flex-wrap items-start justify-between gap-x-10 gap-y-4 lg:flex-nowrap">
      <div className="min-w-0 shrink grow basis-72">
        <h1 className="text-[30px] leading-9">{title}</h1>
        {children && <div className="mt-1.5 max-w-2xl leading-6 text-muted">{children}</div>}
      </div>
      {actions && <div className="flex flex-wrap gap-2 pt-0.5 lg:shrink-0">{actions}</div>}
    </header>
  );
}

export function Section({ title, aside, children, className }: { title: string; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cx("min-w-0", className)}>
      <div className="mb-2 flex min-h-8 items-baseline justify-between gap-4 border-t-2 border-ink pt-2.5">
        <h2 className="text-[17px] leading-6">{title}</h2>
        {aside && <div className="text-[13px] text-muted">{aside}</div>}
      </div>
      {children}
    </section>
  );
}

export function Panel({ className, ...rest }: ComponentProps<"div">) {
  return <div {...rest} className={cx("rounded border border-line bg-surface", className)} />;
}

export function Skeleton({ rows = 5, className }: { rows?: number; className?: string }) {
  return (
    <div role="status" className={cx("space-y-3 py-1", className)}>
      <span className="sr-only">{tr("Loading")}</span>
      {Array.from({ length: rows }, (_, i) => <div key={i} className="h-4 animate-pulse rounded-sm bg-sunken" style={{ width: `${92 - ((i * 17) % 40)}%` }} />)}
    </div>
  );
}

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="rounded bg-sunken px-6 py-7">
      <p className="text-base font-semibold">{title}</p>
      {children && <div className="mt-1 max-w-prose text-muted">{children}</div>}
      {action && <div className="mt-4 flex flex-wrap gap-2">{action}</div>}
    </div>
  );
}

export function ErrorNote({ error, retry }: { error: { message: string } | string; retry?: () => void }) {
  return (
    <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded border border-down/40 bg-down-wash px-4 py-3">
      <p>{typeof error === "string" ? error : error.message}</p>
      {retry && <Button size="sm" onClick={retry}>{tr("Try again")}</Button>}
    </div>
  );
}

/** Renders the right state of a query, so no screen forgets one. */
export function Load<T>({ q, rows, children }: { q: { data?: T; error: { message: string } | null; refetch: () => unknown }; rows?: number; children: (data: T) => ReactNode }) {
  if (q.data !== undefined) return <>{children(q.data)}</>;
  if (q.error) return <ErrorNote error={q.error} retry={() => q.refetch()} />;
  return <Skeleton rows={rows} />;
}

export function Note({ children, tone = "neutral" }: { children: ReactNode; tone?: "neutral" | "warn" }) {
  return <div className={cx("rounded px-4 py-3 text-[13px] leading-5", tone === "warn" ? "bg-warn-wash" : "bg-sunken")}>{children}</div>;
}

export function Tag({ children, tone = "neutral" }: { children: ReactNode; tone?: "neutral" | "warn" | "down" | "accent" }) {
  const tones = { neutral: "bg-sunken text-muted", warn: "bg-warn-wash text-warn", down: "bg-down-wash text-down", accent: "bg-accent-wash text-accent" };
  return <span className={cx("inline-block rounded-sm px-1.5 py-0.5 text-xs font-medium whitespace-nowrap", tones[tone])}>{children}</span>;
}

/** A definition available on hover, focus and touch. */
export function Term({ children, help }: { children: ReactNode; help: string }) {
  const id = useId();
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const show = (e: { currentTarget: HTMLElement }) => {
    const r = e.currentTarget.getBoundingClientRect();
    setPos({ x: Math.min(r.left, window.innerWidth - 272), y: r.bottom + 6 });
  };
  return (
    <>
      <span tabIndex={0} aria-describedby={pos ? id : undefined} onMouseEnter={show} onFocus={show} onClick={show} onMouseLeave={() => setPos(null)} onBlur={() => setPos(null)}
        className="cursor-help underline decoration-line decoration-1 underline-offset-4 hover:decoration-accent">{children}</span>
      {pos && <span id={id} role="tooltip" style={{ left: Math.max(8, pos.x), top: pos.y }} className="fixed z-50 w-64 rounded border border-line bg-surface p-3 text-left text-[13px] leading-5 font-normal whitespace-normal text-ink shadow-pop">{help}</span>}
    </>
  );
}

export function useParam(name: string, fallback = ""): [string, (value: string, extra?: Record<string, string>) => void] {
  const params = useSearchParams();
  const router = useRouter();
  const path = usePathname();
  const set = useCallback((value: string, extra: Record<string, string> = {}) => {
    const next = new URLSearchParams(window.location.search);
    for (const [k, v] of Object.entries({ [name]: value, ...extra })) {
      if (v && !(k === name && v === fallback)) next.set(k, v);
      else next.delete(k);
    }
    router.replace(`${path}${next.size ? `?${next}` : ""}`, { scroll: false });
  }, [name, fallback, path, router]);
  return [params.get(name) ?? fallback, set];
}

export function Tabs({ tabs, value, onChange, label }: { tabs: { id: string; label: string }[]; value: string; onChange: (id: string) => void; label: string }) {
  const move = (e: React.KeyboardEvent, i: number) => {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    const next = (i + step + tabs.length) % tabs.length;
    onChange(tabs[next].id);
    (e.currentTarget.parentElement?.children[next] as HTMLElement)?.focus();
  };
  return (
    <div role="tablist" aria-label={label} className="mb-8 flex gap-7 overflow-x-auto border-b border-line">
      {tabs.map((t, i) => (
        <button key={t.id} type="button" role="tab" aria-selected={t.id === value} tabIndex={t.id === value ? 0 : -1} onClick={() => onChange(t.id)} onKeyDown={(e) => move(e, i)}
          className={cx("-mb-px border-b-[3px] pt-1 pb-2.5 whitespace-nowrap -outline-offset-2", t.id === value ? "border-accent font-semibold" : "border-transparent text-muted hover:text-ink")}>
          {t.label}
        </button>
      ))}
    </div>
  );
}

export function Segmented<T extends string>({ options, value, onChange, label }: { options: { id: T; label: string }[]; value: T; onChange: (v: T) => void; label: string }) {
  return (
    <div role="group" aria-label={label} className="inline-flex rounded border border-line-strong bg-surface p-0.5">
      {options.map((o) => (
        <button key={o.id} type="button" aria-pressed={o.id === value} onClick={() => onChange(o.id)}
          className={cx("h-7 rounded-sm px-2.5 text-[13px]", o.id === value ? "bg-ink font-medium text-bg" : "text-muted hover:text-ink")}>{o.label}</button>
      ))}
    </div>
  );
}

export function Dialog({ title, open, onClose, wide, children }: { title: string; open: boolean; wide?: boolean; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (open && d && !d.open) d.showModal();
    if (!open && d?.open) d.close();
  }, [open]);
  return (
    <dialog ref={ref} onClose={onClose} onClick={(e) => e.target === ref.current && onClose()} aria-label={title}
      className={cx("m-auto rounded border border-line bg-surface p-0 text-ink shadow-pop backdrop:bg-black/40", wide ? "w-[min(52rem,calc(100vw-2rem))]" : "w-[min(34rem,calc(100vw-2rem))]")}>
      {open && (
        <div className="p-6">
          <div className="mb-5 flex items-start justify-between gap-4">
            <h2 className="text-lg">{title}</h2>
            <button type="button" onClick={onClose} aria-label={tr("Close")} className="-m-1 rounded p-1 text-muted hover:bg-sunken hover:text-ink"><X size={18} /></button>
          </div>
          {children}
        </div>
      )}
    </dialog>
  );
}

const ToastContext = createContext<(message: string, tone?: "ok" | "error") => void>(() => {});
export const useToast = () => useContext(ToastContext);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<{ id: number; message: string; tone: "ok" | "error" }[]>([]);
  const push = useCallback((message: string, tone: "ok" | "error" = "ok") => {
    const id = Date.now() + Math.random();
    setItems((x) => [...x.slice(-2), { id, message, tone }]);
    setTimeout(() => setItems((x) => x.filter((i) => i.id !== id)), tone === "error" ? 8000 : 4000);
  }, []);
  return (
    <ToastContext value={push}>
      {children}
      <div aria-live="polite" className="fixed bottom-4 left-1/2 z-50 flex w-[min(28rem,calc(100vw-2rem))] -translate-x-1/2 flex-col gap-2">
        {items.map((i) => (
          <div key={i.id} className={cx("rounded border bg-surface px-4 py-3 shadow-pop", i.tone === "error" ? "border-down" : "border-line-strong")}>{i.message}</div>
        ))}
      </div>
    </ToastContext>
  );
}
