"use client";

import { LANGS, lang, setLang, tr } from "@/lib/i18n";

export function LanguageSwitch({ className = "" }: { className?: string }) {
  return (
    <div role="group" aria-label={tr("Language")} className={`flex gap-1 text-[13px] ${className}`}>
      {LANGS.map((l) => (
        <button key={l.id} type="button" lang={l.id} aria-pressed={l.id === lang} onClick={() => l.id !== lang && setLang(l.id)}
          className={`rounded px-2 py-1 ${l.id === lang ? "bg-sunken font-medium text-ink" : "text-muted hover:bg-sunken hover:text-ink"}`}>{l.label}</button>
      ))}
    </div>
  );
}
