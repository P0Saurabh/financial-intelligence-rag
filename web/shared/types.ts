/** Contract shared by the data pipeline, Worker, and browser. Money is always a decimal string. */

export type MetricKey =
  | "revenue" | "cost_of_revenue" | "gross_profit" | "operating_profit" | "net_profit"
  | "rd_expense" | "sga_expense" | "income_tax" | "eps_diluted" | "diluted_shares"
  | "assets" | "liabilities" | "equity" | "cash" | "current_assets" | "current_liabilities"
  | "long_term_debt" | "inventory" | "operating_cash_flow" | "capex" | "dividends_paid"
  | "buybacks" | "stock_comp";

export type RatioKey =
  | "gross_margin" | "operating_margin" | "net_margin" | "rd_intensity" | "fcf_margin"
  | "return_on_equity" | "return_on_assets" | "debt_to_equity" | "current_ratio" | "free_cash_flow";

/** [filing index, value, tag index], ordered oldest filed -> newest filed. One per filing. */
export type Reported = [filing: number, value: string, tag: number];

export interface Filing { accn: string; form: string; filed: string }

/** /data/companies/{TICKER}.json */
export interface CompanyFile {
  ticker: string;
  name: string;
  cik: string; // 10 digits, zero padded
  sector: string;
  currency: string; // reporting currency used for every monetary fact
  filings: Filing[];
  tags: string[]; // e.g. "us-gaap:Revenues"
  /** Fiscal year label -> period covered. */
  years: Record<string, { start: string; end: string }>;
  facts: Partial<Record<MetricKey, Record<string, Reported[]>>>;
  /**
   * Stock splits, oldest first. EPS and share counts in filings with filed date <= `before`
   * are on the pre-split basis; filings filed >= `after` are post-split.
   * `factor` is new shares per old share ("10" for 10-for-1, "0.125" for 1-for-8).
   */
  splits?: { factor: string; before: string; after: string }[];
  /**
   * Fiscal year -> after-tax profit or loss from discontinued operations, from the filing that
   * gives the year's latest net_profit. Present only when at least 5% of that net profit.
   * `filing` indexes `filings`; `tag` is the XBRL tag name.
   */
  discontinued?: Record<string, { value: string; filing: number; tag: string }>;
}

export interface CompanySummary {
  ticker: string; name: string; aliases: string[]; sector: string; currency: string;
  latestYear: string; latestEnd: string; firstYear: string;
}

/** /data/index.json */
export interface CorpusIndex {
  generatedFrom: string; // "SEC EDGAR companyfacts"
  dataThrough: string; // latest filed date in corpus
  companies: CompanySummary[];
  stats: {
    companies: number; facts: number; reportedValues: number; filings: number;
    restatedFacts: number; checks: { name: string; passed: number; total: number }[];
  };
}

/** /data/snapshot.json: latest-reported values for the six most recent years, for screening. */
export interface Snapshot {
  companies: Record<string, {
    years: Record<string, { end: string; values: Partial<Record<MetricKey, string>> }>;
  }>;
}

export type Operation = "value" | "trend" | "growth" | "cagr" | "change" | "compare" | "rank" | "restatement";

export interface Plan {
  op: Operation;
  measure: MetricKey | RatioKey;
  /** growth-of-measure ranking, e.g. "fastest growing revenue" */
  rankBy?: "value" | "growth";
  direction?: "desc" | "asc";
  tickers: string[];
  years: string[]; // e.g. ["FY2024"]; empty = latest available
  sector?: string;
  limit?: number;
}

export interface Citation {
  id: string; // "AAPL:revenue:FY2025"
  ticker: string; company: string; measure: MetricKey; year: string; periodEnd: string;
  value: string; currency: string; unit: "money" | "per_share" | "shares";
  tag: string; form: string; filed: string; accn: string;
  url: string; // filing index page on sec.gov
  /** Present when another filing reported a different value for the same period. */
  restated?: { value: string; filed: string; accn: string; form: string; url: string }[];
}

export interface CalcTrace {
  label: string; // "Apple net margin, FY2025"
  formula: string; // "net profit ÷ revenue × 100"
  substituted: string; // "112,010,000,000 ÷ 416,161,000,000 × 100"
  result: string; // decimal string
  /** "points" is a change between two percentages. */
  unit: "percent" | "points" | "ratio" | "money" | "per_share" | "shares";
  currency?: string;
  inputs: string[]; // citation ids
}

export interface ResultRow {
  /** The earlier year, when the value is a change between two years. */
  fromYear?: string;
  ticker: string; company: string; year: string; periodEnd: string;
  value: string | null;
  unit: CalcTrace["unit"];
  currency?: string;
  citationIds: string[];
  note?: string;
}

export interface Answer {
  status: "verified" | "declined";
  question: string;
  headline: string; // one plain sentence, built from verified values only
  reason?: string; // why it was declined, and what would work
  plan?: Plan;
  /** Declined, but a rephrasing might work, so /api/suggest is worth asking. */
  rephrasable?: boolean;
  interpretation?: string; // "Net margin · Apple, Microsoft · FY2025"
  rows: ResultRow[];
  calculations: CalcTrace[];
  citations: Citation[];
  warnings: string[];
  /** The warnings that only say how the question was read. */
  notes?: string[];
  suggestions: string[]; // runnable questions
  elapsedMs: number;
}
