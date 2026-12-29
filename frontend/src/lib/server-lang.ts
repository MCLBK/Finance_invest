import { cookies, headers } from "next/headers";

/** The language of a page rendered on the server: the saved choice, else the browser's. */
export async function serverLang(): Promise<"en" | "fr"> {
  const saved = (await cookies()).get("cadran_lang")?.value;
  if (saved === "fr" || saved === "en") return saved;
  return (await headers()).get("accept-language")?.toLowerCase().startsWith("fr") ? "fr" : "en";
}
