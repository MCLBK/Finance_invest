"use client";

import Link from "next/link";
import { tr } from "@/lib/i18n";

export default function NotFound() {
  return (
    <main className="mx-auto max-w-lg px-6 py-24">
      <h1 className="text-[26px]">{tr("This page does not exist")}</h1>
      <p className="mt-2 text-muted">{tr("The link may be old, or the item may have been deleted.")}</p>
      <Link href="/" className="mt-6 inline-block text-link underline underline-offset-3">{tr("Go to the overview")}</Link>
    </main>
  );
}
