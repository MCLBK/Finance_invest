"use client";

import { Button } from "@/components/ui";
import { tr } from "@/lib/i18n";

export default function PageError({ reset }: { error: Error; reset: () => void }) {
  return (
    <div role="alert" className="max-w-lg py-10">
      <h1 className="text-[26px]">{tr("This page could not be displayed")}</h1>
      <p className="mt-2 mb-6 text-muted">{tr("Your data is safe. Try again, or open another page from the menu.")}</p>
      <Button variant="primary" onClick={reset}>{tr("Try again")}</Button>
    </div>
  );
}
