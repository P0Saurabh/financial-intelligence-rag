import { describe, expect, it } from "vitest";
import {
  MEASURES, answerQuestion, executePlan, formatValue, growthOf, planQuestion, pointOf, restatements, secUrl, series, validatePlan,
} from "../shared/engine/index.ts";
import { alpha, corpus, index } from "./fixtures.ts";

describe("calculations", () => {
  it("rounds percentages half up to two places", () => {
    expect(pointOf(alpha, "net_margin", "FY2023").value).toBe("10.00");
    expect(pointOf(alpha, "gross_margin", "FY2023").value).toBe("50.00");
    expect(pointOf(alpha, "free_cash_flow", "FY2023").value).toBe("150");
    expect(pointOf(alpha, "fcf_margin", "FY2023").value).toBe("12.40"); // 150 / 1210 = 12.3966...
  });

  it("derives gross profit and says so", () => {
    const point = pointOf(alpha, "gross_profit", "FY2023");
    expect(point.value).toBe("605");
    expect(point.note).toMatch(/revenue minus cost/);
    expect(point.citations.map((c) => c.measure)).toEqual(["revenue", "cost_of_revenue"]);
  });

  it("will not print a ratio over negative equity", () => {
    for (const measure of ["return_on_equity", "debt_to_equity"] as const) {
      const point = pointOf(alpha, measure, "FY2023");
      expect(point.value).toBeNull();
      expect(point.note).toMatch(/negative/);
    }
  });

  it("measures growth inside one filing when one reports both years", () => {
    const growth = growthOf(alpha, "revenue", "FY2021", "FY2022");
    expect(growth.likeForLike).toBe(true);
    expect(growth.percent).toBe("22.22"); // 900 -> 1100, both from the 2023 filing
    expect(growth.from.citations[0]!.accn).toBe(growth.to.citations[0]!.accn);
  });

  it("flags a span no filing covers when a value was revised", () => {
    const growth = growthOf(alpha, "revenue", "FY2021", "FY2023");
    expect(growth.likeForLike).toBe(false);
    expect(growth.note).toMatch(/like for like/);
  });

  it("declines growth from a negative base", () => {
    const growth = growthOf(alpha, "net_profit", "FY2022", "FY2023");
    expect(growth.percent).toBeNull();
    expect(growth.note).toMatch(/zero or negative/);
  });

  it("puts per share figures on today's share basis and keeps the citation as filed", () => {
    const old = pointOf(alpha, "eps_diluted", "FY2021");
    expect(old.value).toBe("1");
    expect(old.citations[0]!.value).toBe("10.00");
    expect(old.note).toBe("Adjusted for the 10-for-1 split; filed as $10.00.");
    expect(old.trace!.substituted).toBe("$10.00 ÷ 10");
    // A filing after the split is used as it stands, and the split is not a revision.
    expect(pointOf(alpha, "eps_diluted", "FY2022").value).toBe("1.19");
    expect(pointOf(alpha, "eps_diluted", "FY2022").citations[0]!.restated).toBeUndefined();
    expect(series(alpha, "diluted_shares").map((p) => p.value)).toEqual(["1000", "1010"]);
    expect(growthOf(alpha, "eps_diluted", "FY2021", "FY2023").percent).toBe("50.00");
  });

  it("lists real differences between filings, largest first, and no split effects", () => {
    const list = restatements(alpha);
    expect(list.map((r) => `${r.measure} ${r.year} ${r.changePercent}`)).toEqual([
      "revenue FY2021 -10.00", "net_profit FY2021 -10.00",
    ]);
    expect(list[0]!.original.id).not.toBe(list[0]!.current.id);
  });

  it("formats values", () => {
    expect(formatValue("416161000000", "money")).toBe("$416.2B");
    expect(formatValue("416161000000", "money", "USD", false)).toBe("$416,161,000,000");
    expect(formatValue("-999960000000", "money")).toBe("-$1.0T");
    expect(formatValue("2894307700000", "money", "TWD")).toBe("TWD 2.9T");
    expect(formatValue("26.92", "percent")).toBe("26.9%");
    expect(formatValue("7.46", "per_share")).toBe("$7.46");
    expect(secUrl("0000320193", "0000320193-24-000123")).toBe(
      "https://www.sec.gov/Archives/edgar/data/320193/000032019324000123/0000320193-24-000123-index.htm",
    );
  });

  it("describes every measure without long dashes", () => {
    for (const info of Object.values(MEASURES)) expect(`${info.label} ${info.description}`).not.toMatch(/—/);
  });
});

describe("answers", () => {
  it("keeps every calculation tied to a citation that exists", async () => {
    const answer = await answerQuestion("Alpha net margin FY2023", corpus);
    expect(answer.status).toBe("verified");
    const ids = new Set(answer.citations.map((c) => c.id));
    for (const calc of answer.calculations) for (const id of calc.inputs) expect(ids).toContain(id);
    for (const row of answer.rows) for (const id of row.citationIds) expect(ids).toContain(id);
  });

  it("does not compare amounts across currencies", async () => {
    const amounts = await answerQuestion("compare Alpha and Beta revenue", corpus);
    expect(amounts.status).toBe("declined");
    expect(amounts.reason).toMatch(/currencies/);
    const ratios = await answerQuestion("compare Alpha and Beta net margin", corpus);
    expect(ratios.status).toBe("verified");
    expect(ratios.rows.map((r) => r.ticker)).toEqual(["BETA", "ALFA"]);
  });

  it("ranks only dollar reporters on amounts and says so", async () => {
    const answer = await answerQuestion("which companies have the highest revenue", corpus);
    expect(answer.rows.map((r) => r.ticker)).toEqual(["ALFA"]);
    expect(answer.warnings.join(" ")).toMatch(/1 company that reports in another currency/);
  });

  it("warns when debt tags differ", async () => {
    const copy = { ...corpus, company: async (t: string) => t === "BETA" ? (await corpus.company(t)) : { ...alpha, facts: { ...alpha.facts, equity: { FY2023: [[2, "600", 0]] as [number, string, number][] } } } };
    const answer = await answerQuestion("compare Alpha and Beta debt to equity", copy);
    expect(answer.status).toBe("verified");
    expect(answer.warnings.join(" ")).toMatch(/different XBRL tags/);
  });

  it("declines a compound rate for a ratio and a CAGR from a loss", async () => {
    expect((await answerQuestion("Alpha net margin CAGR", corpus)).status).toBe("declined");
    const loss = await answerQuestion("Alpha net profit CAGR FY2022 to FY2023", corpus);
    expect(loss.reason).toMatch(/zero or negative/);
  });
});

describe("data rules", () => {
  const gaps = {
    ...alpha,
    facts: { ...alpha.facts, revenue: { FY2020: [[0, "800", 0]], FY2022: [[1, "1100", 0]], FY2023: [[2, "1210", 0]] } as typeof alpha.facts.revenue & {} },
    discontinued: { FY2023: { value: "40", filing: 2, tag: "x" } },
  };
  const withGaps = { ...corpus, company: async () => gaps };

  it("counts the last N years by calendar, not by figures", async () => {
    const answer = await executePlan({ op: "trend", measure: "revenue", tickers: ["ALFA"], years: [], limit: 3 }, withGaps, "");
    expect(answer.rows.map((r) => r.year)).toEqual(["FY2022", "FY2023"]);
    expect(answer.warnings.join(" ")).toContain("Only 2 of the last 3 years");
  });

  it("starts growth on or after the year asked for", async () => {
    const answer = await executePlan({ op: "growth", measure: "revenue", tickers: ["ALFA"], years: [], limit: 2 }, withGaps, "");
    expect(answer.rows.map((r) => r.year)).toEqual(["FY2022", "FY2023"]);
  });

  it("warns that net profit includes discontinued operations", async () => {
    for (const measure of ["net_profit", "net_margin"] as const) {
      const answer = await executePlan({ op: "value", measure, tickers: ["ALFA"], years: ["FY2023"] }, withGaps, "");
      expect(answer.warnings.join(" ")).toContain(`Alpha FY2023 net profit includes $40 from discontinued operations${measure === "net_margin" ? ", which revenue leaves out" : ""}.`);
    }
    const revenue = await executePlan({ op: "value", measure: "revenue", tickers: ["ALFA"], years: ["FY2023"] }, withGaps, "");
    expect(revenue.warnings.join(" ")).not.toContain("discontinued");
  });

  it("describes a swing to a loss without a percentage", async () => {
    const answer = await executePlan({ op: "growth", measure: "net_profit", tickers: ["ALFA"], years: ["FY2021", "FY2022"] }, corpus, "");
    expect(answer.headline).toContain("went from a profit of $90 in FY2021 to a loss of $50 in FY2022");
    expect(growthOf(alpha, "net_profit", "FY2021", "FY2022").percent).toBeNull();
    const back = await executePlan({ op: "growth", measure: "net_profit", tickers: ["ALFA"], years: ["FY2022", "FY2023"] }, corpus, "");
    expect(back.headline).toContain("went from a loss of $50 in FY2022 to a profit of $121 in FY2023");
  });

  it("leaves a figure more than a year old out of a comparison", async () => {
    const stale = { ...alpha, facts: { ...alpha.facts, revenue: { FY2021: [[1, "900", 0]] } as typeof alpha.facts.revenue & {} } };
    const copy = { ...corpus, company: async (t: string) => (t === "ALFA" ? stale : corpus.company(t)) };
    const answer = await executePlan({ op: "compare", measure: "revenue", tickers: ["ALFA", "BETA"], years: [] }, { ...copy, company: async (t) => ({ ...(await copy.company(t))!, currency: "USD" }) }, "");
    expect(answer.status).toBe("declined");
    expect(answer.reason).toContain("more than a year behind");
  });

  it("prints calculation inputs in full", () => {
    const fine = { ...alpha, splits: [{ factor: "8", before: "2023-02-01", after: "2024-02-01" }] };
    const growth = growthOf(fine, "eps_diluted", "FY2021", "FY2023");
    expect(growth.trace!.substituted).toContain("$1.25");
  });
});

describe("validatePlan", () => {
  const good = { op: "value", measure: "revenue", tickers: ["ALFA"], years: ["FY2023"] };
  it("accepts a whitelisted plan", () => {
    expect(validatePlan(good, index)).toEqual(good);
    expect(validatePlan({ ...good, sector: null, limit: null }, index)).toEqual(good);
  });
  it.each([
    ["not an object", "value"],
    ["an array", [good]],
    ["an unknown key", { ...good, answer: "5" }],
    ["an unknown operation", { ...good, op: "drop" }],
    ["an unknown measure", { ...good, measure: "constructor" }],
    ["an unknown company", { ...good, tickers: ["EVIL"] }],
    ["too many companies", { ...good, tickers: Array(7).fill("ALFA") }],
    ["a year outside the data", { ...good, years: ["FY2031"] }],
    ["a malformed year", { ...good, years: ["2023"] }],
    ["too many years", { ...good, years: Array(40).fill("FY2023") }],
    ["an unknown sector", { ...good, sector: "Crypto" }],
    ["a huge limit", { ...good, limit: 10_000 }],
    ["a fractional limit", { ...good, limit: 2.5 }],
    ["a bad direction", { ...good, direction: "sideways" }],
    ["rank with a company", { ...good, op: "rank" }],
    ["compare with one company", { ...good, op: "compare" }],
  ])("rejects %s", (_name, input) => {
    expect(validatePlan(input, index)).toBeNull();
  });
});

describe("planQuestion", () => {
  it("returns either a plan or a decline with suggestions", () => {
    expect(planQuestion("Alpha sales FY23", index)).toEqual({ plan: { op: "value", measure: "revenue", tickers: ["ALFA"], years: ["FY2023"] }, notes: [] });
    const out = planQuestion("should I buy Alpha", index);
    expect("decline" in out && out.suggestions.length).toBeGreaterThan(0);
  });

  it("runs a hand built plan", async () => {
    const answer = await executePlan({ op: "trend", measure: "revenue", tickers: ["ALFA"], years: [] }, corpus, "");
    expect(answer.rows).toHaveLength(4);
  });
});
