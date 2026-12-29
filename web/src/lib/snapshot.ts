import { MEASURES, growthOf, outdated, pointOf, type Measure } from "./engine.ts";
import type { CompanyFile, CompanySummary, CorpusIndex, MetricKey, Snapshot } from "../../shared/types.ts";
import { corpus, useAsync } from "./data.ts";

export interface LatestRow {
  company: CompanySummary;
  year: string;
  /** The six snapshot years in the shape the engine's ratio calculator reads. */
  file: CompanyFile;
  /** When that year ended, if it is old enough that a newer annual report has probably been filed. */
  outdated?: string;
}

export function latestRows(index: CorpusIndex, snapshot: Snapshot): LatestRow[] {
  return index.companies.map((company) => {
    const years = snapshot.companies[company.ticker]?.years ?? {};
    const facts: CompanyFile["facts"] = {};
    const periods: CompanyFile["years"] = {};
    for (const [year, data] of Object.entries(years)) {
      periods[year] = { start: "", end: data.end };
      for (const [k, v] of Object.entries(data.values) as [MetricKey, string][])
        (facts[k] ??= {})[year] = [[0, v, 0]];
    }
    const file: CompanyFile = {
      ticker: company.ticker, name: company.name, cik: "0000000000", sector: company.sector,
      currency: company.currency, filings: [{ accn: "", form: "", filed: "" }], tags: [""], years: periods, facts,
    };
    return { company, year: company.latestYear, file, outdated: outdated(index, company.ticker) };
  });
}

export const latestValue = (row: LatestRow, measure: Measure) => pointOf(row.file, measure, row.year).value;

export const previousYear = (year: string) => year.replace(/\d{4}/, (y) => String(Number(y) - 1));

export const useLatest = () =>
  useAsync(async () => {
    const [index, snapshot] = await Promise.all([corpus.index(), corpus.snapshot()]);
    return { index, rows: latestRows(index, snapshot) };
  }, "latest");

/**
 * Revenue growth needs the filings, not the snapshot: it prefers one filing that reports both years,
 * so it matches the answers and the source panel.
 */
export type GrowthByTicker = Record<string, { percent: string | null; note?: string }>;

export const useRevenueGrowth = () =>
  useAsync(async () => {
    const index = await corpus.index();
    const entries = await Promise.all(
      index.companies.map(async (c) => {
        const file = await corpus.company(c.ticker);
        const g = file && growthOf(file, "revenue", previousYear(c.latestYear), c.latestYear);
        return [c.ticker, { percent: g?.percent ?? null, note: g?.note }] as const;
      }),
    );
    return Object.fromEntries(entries) as GrowthByTicker;
  }, "revenue-growth");

export const measureUnit = (m: Measure) => MEASURES[m].unit;
