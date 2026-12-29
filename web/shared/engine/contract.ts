import type {
  Answer, CalcTrace, Citation, CompanyFile, CorpusIndex, MetricKey, Plan, RatioKey, Snapshot,
} from "../types.ts";

/** Engine surface. index.ts must export these names with these signatures. */
export type Measure = MetricKey | RatioKey;

export interface MeasureInfo {
  key: Measure;
  label: string; // "Net margin"
  group: "Income" | "Balance sheet" | "Cash flow" | "Per share" | "Ratios";
  unit: CalcTrace["unit"];
  description: string; // one plain sentence
  formula?: string; // ratios only
  inputs?: MetricKey[]; // ratios only
}

export interface Corpus {
  index(): Promise<CorpusIndex>;
  company(ticker: string): Promise<CompanyFile | null>;
  snapshot(): Promise<Snapshot>;
  /** Fetches many companies in one read, where the host limits reads. Optional: company() works without it. */
  preload?(tickers: string[]): Promise<void>;
}

export interface Point {
  year: string; end: string; value: string | null;
  citations: Citation[]; trace?: CalcTrace; note?: string;
}

export interface GrowthResult {
  percent: string | null; // decimal string, 2dp
  from: Point; to: Point;
  /** True when both values come from one filing, so the periods are like for like. */
  likeForLike: boolean;
  trace?: CalcTrace; note?: string;
}

/** Two neighbouring years whose latest filed values do not count the same thing. */
export interface Break {
  from: string;
  to: string;
  /** Plain sentence for chart notes and warnings. */
  reason: string;
  /** A filing shows that the two years were reported differently. False when it only cannot be ruled out. */
  proven: boolean;
}

export interface Restatement {
  measure: MetricKey; year: string; end: string;
  /** The filings, with their values as filed. */
  original: Citation; current: Citation;
  /** Both values on today's share basis. The same as filed unless a stock split came between. */
  before: string; after: string;
  splitAdjusted: boolean;
  changePercent: string | null;
}

export interface EngineExports {
  MEASURES: Record<Measure, MeasureInfo>;
  secUrl(cik: string, accn: string): string;
  /** Latest-filed value, or computed ratio. value is null when any input is missing. */
  pointOf(company: CompanyFile, measure: Measure, year: string): Point;
  series(company: CompanyFile, measure: Measure): Point[]; // oldest -> newest, skips empty years
  growthOf(company: CompanyFile, measure: Measure, from: string, to: string): GrowthResult;
  restatements(company: CompanyFile): Restatement[]; // largest change first
  /** compact: "$416.2B", "26.9%", "$7.46"; full: "$416,161,000,000". */
  formatValue(value: string, unit: CalcTrace["unit"], currency?: string, compact?: boolean): string;
  planQuestion(question: string, index: CorpusIndex): { plan: Plan; notes: string[] } | { decline: string; suggestions: string[]; rephrasable: boolean };
  /** Returns null unless every field names something in the corpus. For untrusted (AI) plans. */
  validatePlan(input: unknown, index: CorpusIndex): Plan | null;
  executePlan(plan: Plan, corpus: Corpus, question: string): Promise<Answer>;
  /** Rules only. Every word of the question must be understood, otherwise it declines. */
  answerQuestion(question: string, corpus: Corpus): Promise<Answer>;
  /** Canonical question text for a plan, e.g. "Apple net margin FY2025". Must plan back to the same plan. */
  questionFor(plan: Plan, index: CorpusIndex): string;
}
