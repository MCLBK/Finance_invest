import { useQuery, type UseQueryOptions } from "@tanstack/react-query";
import { tr } from "@/lib/i18n";

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly fields: Record<string, string> = {}) {
    super(message);
  }
}

export async function api<T>(path: string, init: { method?: string; body?: unknown; form?: FormData } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: init.method ?? (init.body || init.form ? "POST" : "GET"),
      headers: init.body ? { "Content-Type": "application/json" } : undefined,
      body: init.form ?? (init.body ? JSON.stringify(init.body) : undefined),
    });
  } catch {
    throw new ApiError(tr("The server could not be reached. Check your connection and try again."), 0);
  }
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 401 && !path.startsWith("/auth/")) window.location.assign("/login");
    throw new ApiError(typeof data?.detail === "string" ? data.detail : tr("The server could not complete this request. Try again shortly."), res.status, data?.fields);
  }
  return data as T;
}

/** The path doubles as the cache key, so invalidating "/portfolios" refreshes everything below it. */
export function useApi<T>(path: string | null, options: Partial<UseQueryOptions<T, ApiError>> = {}) {
  return useQuery<T, ApiError>({
    queryKey: [path?.split("?")[0], path],
    queryFn: () => api<T>(path!),
    enabled: path !== null,
    ...options,
  });
}

export function query(params: Record<string, string | number | boolean | null | undefined | string[]>) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (Array.isArray(v)) v.forEach((x) => q.append(k, x));
    else if (v !== "" && v !== null && v !== undefined && v !== false) q.set(k, String(v));
  }
  const s = q.toString();
  return s ? `?${s}` : "";
}
