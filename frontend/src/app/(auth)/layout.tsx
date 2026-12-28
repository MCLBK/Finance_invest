import { Suspense, type ReactNode } from "react";

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <main className="grid place-items-center px-6 py-12"><div className="w-full max-w-sm"><Suspense>{children}</Suspense></div></main>
      <aside className="flex flex-col justify-center bg-rail px-10 py-14 text-rail-ink max-lg:hidden xl:px-20">
        <p className="max-w-lg font-serif text-[34px] leading-[1.2] text-white">Read the economy, a company or your own accounts from the same desk.</p>
        <dl className="mt-10 max-w-lg divide-y divide-rail-line border-y border-rail-line">
          {[
            ["Company filings", "Statements and ratios built from SEC filings, each figure linked to its document."],
            ["African economies", "UEMOA indicators, the CFA franc and BCEAO announcements beside the major economies."],
            ["Your own figures", "A private workspace that explains variances, budgets and cash scenarios."],
          ].map(([t, d]) => <div key={t} className="grid grid-cols-[9rem_1fr] gap-6 py-4"><dt className="font-medium text-white">{t}</dt><dd className="leading-6">{d}</dd></div>)}
        </dl>
      </aside>
    </div>
  );
}
