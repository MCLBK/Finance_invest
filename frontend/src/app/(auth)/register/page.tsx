import type { Metadata } from "next";
import { serverLang } from "@/lib/server-lang";
import { AuthForm } from "../form";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await serverLang()) === "fr" ? "Créer un compte" : "Create account" };
}

export default function Page() {
  return <AuthForm mode="register" />;
}
