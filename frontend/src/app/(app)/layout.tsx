import { Suspense, type ReactNode } from "react";
import { SessionProvider } from "@/components/session";
import { Shell } from "@/components/shell";

export default function AppLayout({ children }: { children: ReactNode }) {
  return <SessionProvider><Shell><Suspense>{children}</Suspense></Shell></SessionProvider>;
}
