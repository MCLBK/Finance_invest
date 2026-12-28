import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { Providers } from "@/components/session";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Cadran", template: "%s | Cadran" },
  description: "Financial, economic and company intelligence with every figure traced to its source.",
};
export const viewport: Viewport = { width: "device-width", initialScale: 1 };

// Applied before first paint, so the page never flashes the wrong theme.
const THEME = `try{var t=localStorage.getItem("cadran.theme")||(matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light");document.documentElement.dataset.theme=t}catch(e){}`;

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: THEME }} /></head>
      <body><Providers>{children}</Providers></body>
    </html>
  );
}
