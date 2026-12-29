import { fr } from "./fr";

export type Lang = "en" | "fr";
export const LANGS: { id: Lang; label: string }[] = [{ id: "fr", label: "Français" }, { id: "en", label: "English" }];
const COOKIE = "cadran_lang";

/** The saved choice, else the browser's language. Fixed for the life of the page: switching reloads it. */
function detect(): Lang {
  if (typeof document === "undefined") return "en";
  const saved = document.cookie.match(/(?:^|; )cadran_lang=(en|fr)/)?.[1] as Lang | undefined;
  const lang = saved ?? (navigator.language.toLowerCase().startsWith("fr") ? "fr" : "en");
  if (!saved) remember(lang);  // the API reads the same cookie
  document.documentElement.lang = lang;
  return lang;
}

function remember(lang: Lang) {
  document.cookie = `${COOKIE}=${lang}; path=/; max-age=31536000; samesite=lax${location.protocol === "https:" ? "; secure" : ""}`;
}

export const lang: Lang = detect();
export const LOCALE = lang === "fr" ? "fr-FR" : "en-GB";

export function setLang(next: Lang) {
  remember(next);
  location.reload();
}

/** Translates English source text. `{0}`, `{1}` are replaced by the arguments; unknown text is returned as is. */
export function tr(text: string, ...args: unknown[]): string {
  const found = lang === "fr" ? fr[text] ?? text : text;
  return args.length ? found.replace(/\{(\d+)\}/g, (_, i) => String(args[Number(i)] ?? "")) : found;
}
