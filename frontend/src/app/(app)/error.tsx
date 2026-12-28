"use client";

import { Button } from "@/components/ui";

export default function PageError({ reset }: { error: Error; reset: () => void }) {
  return (
    <div role="alert" className="max-w-lg py-10">
      <h1 className="text-[26px]">This page could not be displayed</h1>
      <p className="mt-2 mb-6 text-muted">Your data is safe. Try again, or open another page from the menu.</p>
      <Button variant="primary" onClick={reset}>Try again</Button>
    </div>
  );
}
