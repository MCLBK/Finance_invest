export type Role = "owner" | "admin" | "analyst" | "viewer";
export type Workspace = { id: string; name: string; role: Role; currency: string };
export type Me = { id: string; email: string; name: string; preferences: { countries?: string[]; sectors?: string[]; topics?: string[] }; workspaces: Workspace[] };

export type Quote = { price: number; currency: string; day: string; source: string; quality: string; retrieved_at: string; volume: number | null; change_pct: number | null };
export type Company = {
  id: number; ticker: string; name: string; exchange: string; country: string; sector: string; industry: string;
  coverage: "full" | "directory" | "demo"; basis?: string; period_end?: string; currency?: string;
  values: Record<string, number>; ratios: Record<string, number>; risk_count: number | null; stale?: boolean; quote: Quote | null;
};
export type Risk = { level: "high" | "medium"; title: string; detail: string; rule: string };
export type Valuation = {
  available: boolean; reason?: string; price?: number; currency?: string; market_cap?: number; enterprise_value?: number;
  multiples?: Record<string, number | null>; basis?: string;
};
export type CompanyDetail = Company & {
  headquarters: string; description: string; source: string; source_url: string; refreshed_at: string | null; foreign_issuer: boolean;
  risks: Risk[]; watched: boolean; peers: Company[]; price_provider: string | null; valuation: Valuation | null;
};
export type Facets = {
  sectors: { value: string; count: number }[]; exchanges: { value: string; count: number }[];
  metrics: Record<string, { label: string; help: string }>; ratios: Record<string, { label: string; unit: string; help: string }>;
};

export type ClaimKind = "fact" | "calculation" | "interpretation" | "projection" | "gap";
export type Series = { name: string; points: [string, number | null][] };
export type Block =
  | { type: "text"; text: string }
  | { type: "claims"; items: { kind: ClaimKind; text: string; sources: number[] }[] }
  | { type: "table"; title: string; columns: string[]; rows: string[][]; sources: number[]; note?: string }
  | { type: "chart"; title: string; kind: "line" | "bar"; unit: string; series: Series[]; sources: number[]; note?: string };
export type Source = { id: number; publisher: string; title: string; url: string; date: string | null; quality: string };
export type Doc = {
  title: string; subtitle: string; period: string; generated_on: string; disclaimer: string;
  sections: { id: string; title: string; blocks: Block[] }[]; sources: Source[];
};
export type ReportRow = {
  id: string; kind: "market" | "company" | "corporate"; title: string; status: "queued" | "running" | "ready" | "failed";
  progress: string; engine: string; org_id: string | null; created_at: string; completed_at: string | null; sources: number | null;
};

export type News = { id: number; title: string; summary: string; url: string; source: string; region: string; topics: string[]; published_at: string };
export type Fx = {
  pair: string; label: string; value: number; unit: string; day: string; source: string; source_url: string; quality: string;
  change_1d: number; change_1w: number; change_1m: number; trend: number[];
};
export type EconomyMeta = {
  indicators: { key: string; label: string; unit: string; help: string; decimals: number }[]; areas: Record<string, string>;
  regions: Record<string, string[]>; pairs: Record<string, string>; topics: Record<string, string>; news_regions: string[];
  commodities_connected: boolean; market_series: { key: string; label: string; unit: string; help: string }[];
};
export type Observation = { period: string; value: number; source: string; source_url: string; retrieved_at: string; unit: string; quality: string };
export type Notice = { id: number; title: string; body: string; href: string; read: boolean; created_at: string };

export type Pnl = Record<"revenue" | "cost_of_sales" | "gross_profit" | "operating_expense" | "operating_income" | "financial_cost" | "tax" | "net_income", number>;
export type Variance = {
  label: string; from: string; to: string; before: number; after: number; change: number; change_pct: number | null;
  drivers: { name: string; before: number; after: number; change: number; share: number | null }[];
};
export type Analysis = {
  has_data: boolean; sample: boolean; currency: string; from: string; to: string;
  monthly: ({ month: string } & Pnl)[]; quarters: ({ label: string } & Pnl)[];
  trailing: { months: number } & Pnl; prior: Pnl | null; cash: { month: string; value: number }[]; missing_months: string[];
  activities: { rows: { name: string; revenue: number; direct_costs: number; contribution: number; margin: number | null }[]; shared_costs: number };
  budget: { from: string; to: string; rows: { key: string; label: string; actual: number; budget: number; gap: number; execution: number | null; favourable: boolean }[] } | null;
  anomalies: { month: string; account: string; category: string; amount: number; typical: number; deviation_pct: number }[];
  forecast: { basis: string; assumptions: string[]; series: Record<"revenue" | "operating_expense", { month: string; value: number; low: number; high: number }[]> } | null;
  variance: Record<"revenue" | "cost_of_sales" | "operating_expense", Variance | null>;
};
export type Scenario = {
  currency: string; months: number; opening_cash: number | null; opening_month: string | null; base_monthly: Record<string, number>; scenario_monthly: Record<string, number>;
  path: { month: string; base: number; scenario: number }[]; impact: number; runway_months: number | null; basis: string; assumptions: string[];
};
export type WorkspaceDoc = { id: string; filename: string; kind: "csv" | "xlsx" | "pdf"; size: number; status: string; detail: string; is_sample: boolean; created_at: string };

export type Portfolio = {
  id: string; name: string; kind: "virtual" | "tracked"; currency: string; value: number; cost: number; gain: number; gain_pct: number | null; notes: string[];
  sectors: { name: string; value: number; weight: number }[];
  positions: {
    id: string; company_id: number; ticker: string; name: string; quantity: number; cost_price: number; currency: string; price: number | null;
    price_basis: "entered" | "end_of_day" | "simulated" | "missing"; price_day: string | null; value: number | null; gain: number | null; gain_pct: number | null; weight?: number | null;
  }[];
};
export type Status = {
  demo_mode: boolean; ai_model: string | null;
  sources: { key: string; name: string; provides: string; needs: string | null; ok: boolean | null; message: string; succeeded_at: string | null }[];
};
