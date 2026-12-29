import { LOCALE, lang, tr } from "@/lib/i18n";

const FR = lang === "fr";
const SIZES: [number, string, number][] = FR
  ? [[1e9, "\u00a0Md", 1e9], [1e6, "\u00a0M", 1e6], [1e4, "\u00a0k", 1e3]]
  : [[1e12, "tn", 1e12], [1e9, "bn", 1e9], [1e6, "m", 1e6], [1e4, "k", 1e3]];

export function compact(value: number | null | undefined, digits = 1): string {
  if (value === null || value === undefined) return "–";
  const n = Math.abs(value);
  const sign = value < 0 ? "−" : "";
  for (const [size, suffix, unit] of SIZES) {
    if (n >= size) {
      const scaled = n / unit;
      // 1.02tn, not "1tn": small leading figures need a second decimal.
      return `${sign}${scaled.toLocaleString(LOCALE, { maximumFractionDigits: scaled < 10 ? Math.max(digits, 2) : digits })}${suffix}`;
    }
  }
  return `${sign}${n.toLocaleString(LOCALE, { maximumFractionDigits: n < 100 ? 2 : 0 })}`;
}

export function money(value: number | null | undefined, currency = "", digits = 1): string {
  if (value === null || value === undefined) return "–";
  if (!currency) return compact(value, digits);
  return FR ? `${compact(value, digits)}\u00a0${currency}` : `${currency} ${compact(value, digits)}`;
}

export function number(value: number | null | undefined, digits = 2): string {
  if (value === null || value === undefined) return "–";
  return value.toLocaleString(LOCALE, { minimumFractionDigits: digits, maximumFractionDigits: digits }).replace("-", "−").replace(/\u202f/g, "\u00a0");
}

export function percent(value: number | null | undefined, { signed = false, digits = 1 } = {}): string {
  if (value === null || value === undefined) return "–";
  const sign = value < 0 ? "−" : signed && value > 0 ? "+" : "";
  return `${sign}${Math.abs(value).toLocaleString(LOCALE, { minimumFractionDigits: digits, maximumFractionDigits: digits })}${FR ? "\u00a0" : ""}%`;
}

export const ratio = (value: number | null | undefined, unit: string) => (unit === "%" ? percent(value) : value === null || value === undefined ? "–" : `${number(value)}×`);

export function day(value: string | null | undefined): string {
  if (!value) return "–";
  return new Date(value).toLocaleDateString(LOCALE, { day: "numeric", month: "short", year: "numeric", timeZone: value.length === 10 ? "UTC" : undefined });
}

export function month(value: string): string {
  return new Date(value).toLocaleDateString(LOCALE, { month: "short", year: "numeric", timeZone: "UTC" });
}

export function ago(value: string): string {
  const minutes = Math.round((Date.now() - new Date(value).getTime()) / 60000);
  if (minutes < 1) return tr("just now");
  if (minutes < 60) return tr("{0} min ago", minutes);
  if (minutes < 1440) return tr("{0} h ago", Math.floor(minutes / 60));
  return day(value);
}

export const tone = (value: number | null | undefined) => (!value ? "" : value > 0 ? "text-up" : "text-down");
