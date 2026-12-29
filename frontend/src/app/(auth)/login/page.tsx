import type { Metadata } from "next";
import { serverLang } from "@/lib/server-lang";
import { AuthForm } from "../form";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await serverLang()) === "fr" ? "Se connecter" : "Sign in" };
}

export default function Page() {
  return <AuthForm mode="login" />;
}
