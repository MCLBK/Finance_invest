"use client";

import { Suspense, type ReactNode } from "react";
import { MarketDial } from "@/components/dial";
import { LanguageSwitch } from "@/components/language";
import { Mark } from "@/components/mark";
import { PRODUCT } from "@/components/session";
import { tr } from "@/lib/i18n";

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="flex flex-col px-6 py-6 sm:px-12">
        <div className="flex items-center justify-between"><span className="flex items-center gap-2.5 text-xl font-bold tracking-tight"><Mark />{PRODUCT}</span><LanguageSwitch /></div>
        <main className="flex flex-1 items-center py-12"><div className="w-full max-w-[25rem] lg:mx-auto"><Suspense>{children}</Suspense></div></main>
      </div>
      <aside className="flex flex-col justify-center bg-[#1b44c8] px-12 py-12 text-white max-lg:hidden xl:px-20">
        <p className="mb-10 max-w-[29rem] text-[27px] leading-[1.25] font-semibold tracking-tight text-balance">{tr("Read the economy, a company or your own accounts from the same desk.")}</p>
        <MarketDial />
      </aside>
    </div>
  );
}
