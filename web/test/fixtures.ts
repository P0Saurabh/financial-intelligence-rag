import type { Corpus } from "../shared/engine/contract.ts";
import type { CompanyFile, CorpusIndex, MetricKey, Reported, Snapshot } from "../shared/types.ts";

const filing = (year: number) => ({ accn: `0000000001-${String(year).slice(2)}-000001`, form: "10-K", filed: `${year}-02-01` });
const period = (year: number) => ({ start: `${year}-01-01`, end: `${year}-12-31` });

/** Filings 0, 1, 2 are filed in 2022, 2023, 2024 and report FY2021, FY2022, FY2023 with comparatives. */
export const alpha: CompanyFile = {
  ticker: "ALFA", name: "Alpha Inc.", cik: "0000000001", sector: "Software & Internet", currency: "USD",
  filings: [filing(2022), filing(2023), filing(2024)],
  tags: ["us-gaap:Revenues", "us-gaap:LongTermDebt"],
  years: { FY2020: period(2020), FY2021: period(2021), FY2022: period(2022), FY2023: period(2023) },
  splits: [{ factor: "10", before: "2023-02-01", after: "2024-02-01" }],
  facts: {
    revenue: {
      FY2020: [[0, "800", 0]],
      FY2021: [[0, "1000", 0], [1, "900", 0]],
      FY2022: [[1, "1100", 0], [2, "1100", 0]],
      FY2023: [[2, "1210", 0]],
    },
    net_profit: {
      FY2020: [[0, "80", 0]], FY2021: [[0, "100", 0], [1, "90", 0]], FY2022: [[1, "-50", 0]], FY2023: [[2, "121", 0]],
    },
    cost_of_revenue: { FY2023: [[2, "605", 0]] },
    equity: { FY2022: [[1, "500", 0]], FY2023: [[2, "-20", 0]] },
    long_term_debt: { FY2022: [[1, "250", 1]], FY2023: [[2, "300", 1]] },
    operating_cash_flow: { FY2023: [[2, "200", 0]] },
    capex: { FY2023: [[2, "50", 0]] },
    eps_diluted: {
      FY2020: [[0, "8.00", 0]], FY2021: [[0, "10.00", 0], [1, "10.00", 0]], FY2022: [[1, "11.93", 0], [2, "1.19", 0]], FY2023: [[2, "1.50", 0]],
    },
    diluted_shares: { FY2022: [[1, "100", 0], [2, "1000", 0]], FY2023: [[2, "1010", 0]] },
  },
};

export const beta: CompanyFile = {
  ticker: "BETA", name: "Beta Corp", cik: "0000000002", sector: "IT Services", currency: "INR",
  filings: [filing(2023), filing(2024)],
  tags: ["ifrs-full:Revenue", "ifrs-full:LongtermBorrowings"],
  years: { FY2022: period(2022), FY2023: period(2023) },
  facts: {
    revenue: { FY2022: [[0, "5000", 0]], FY2023: [[1, "6000", 0]] },
    net_profit: { FY2022: [[0, "500", 0]], FY2023: [[1, "900", 0]] },
    equity: { FY2023: [[1, "3000", 0]] },
    long_term_debt: { FY2023: [[1, "300", 1]] },
  },
};
beta.tags = ["ifrs-full:Revenue", "ifrs-full:LongtermBorrowings"];

export const files: Record<string, CompanyFile> = { ALFA: alpha, BETA: beta };

export const index: CorpusIndex = {
  generatedFrom: "SEC EDGAR companyfacts",
  dataThrough: "2024-02-01",
  companies: [alpha, beta].map((c) => ({
    ticker: c.ticker, name: c.name, aliases: [c.name.split(" ")[0]!.toLowerCase()], sector: c.sector, currency: c.currency,
    latestYear: "FY2023", latestEnd: "2023-12-31", firstYear: Object.keys(c.years)[0]!,
  })),
  stats: { companies: 2, facts: 0, reportedValues: 0, filings: 5, restatedFacts: 0, checks: [] },
};

const latest = (reports: Reported[]) => reports.at(-1)![1];

export const snapshot: Snapshot = {
  companies: Object.fromEntries(Object.values(files).map((c) => [c.ticker, {
    years: Object.fromEntries(Object.entries(c.years).map(([year, p]) => [year, {
      end: p.end,
      values: Object.fromEntries(Object.entries(c.facts).filter(([, byYear]) => byYear![year])
        .map(([metric, byYear]) => [metric as MetricKey, latest(byYear![year]!)])),
    }])),
  }])),
};

export const corpus: Corpus = {
  index: async () => index,
  snapshot: async () => snapshot,
  company: async (ticker) => files[ticker] ?? null,
};

/** An ASSETS binding that serves the fixtures and records what was requested. */
export function assets(requested: string[] = []): Fetcher {
  return {
    async fetch(request: Request) {
      const path = new URL(request.url).pathname;
      requested.push(path);
      const company = /^\/data\/companies\/([A-Z]+)\.json$/.exec(path)?.[1];
      const body = path === "/data/index.json" ? index : path === "/data/snapshot.json" ? snapshot : company ? files[company] : undefined;
      return body ? Response.json(body) : new Response("not found", { status: 404 });
    },
  } as unknown as Fetcher;
}
