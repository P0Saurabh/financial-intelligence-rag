import { describe, expect, it } from "vitest";
import { answerQuestion, executePlan } from "../shared/engine/index.ts";
import type { Answer, CorpusIndex } from "../shared/types.ts";
import { companySuggestions, genericSuggestions } from "../shared/engine/analyze.ts";
import { MEASURES } from "../shared/engine/measures.ts";
import { shortName } from "../shared/engine/calc.ts";
import { hasRealData, readData, realCorpus } from "./corpus.ts";
import { CASES } from "./questions.ts";

const BANNED = /—|\b(amazing|incredible|powerful|robust|seamless|cutting[- ]edge|skyrocket\w*|soar\w*)\b|undefined|NaN|\[object/i;

function checkShape(answer: Answer) {
  const text = [answer.headline, answer.reason, answer.interpretation, ...answer.warnings, ...answer.suggestions, ...answer.rows.map((r) => r.note)].filter(Boolean).join(" ");
  expect(text).not.toMatch(BANNED);
  const ids = new Set(answer.citations.map((c) => c.id));
  expect(ids.size).toBe(answer.citations.length);
  for (const calc of answer.calculations) for (const id of calc.inputs) expect(ids).toContain(id);
  for (const row of answer.rows) for (const id of row.citationIds) expect(ids).toContain(id);
  if (answer.status === "verified") {
    expect(answer.headline).toMatch(/\.$/);
    expect(answer.citations.length).toBeGreaterThan(0);
  } else {
    expect(answer.reason).toBeTruthy();
    expect(answer.suggestions.length).toBeGreaterThanOrEqual(2);
    expect(answer.rows).toEqual([]);
  }
}

describe.skipIf(!hasRealData)("questions over the real data", () => {
  it("covers at least 60 questions", () => expect(CASES.length).toBeGreaterThanOrEqual(60));

  it.each(CASES)("$q", async (c) => {
    const answer = await answerQuestion(c.q, realCorpus);
    checkShape(answer);
    expect(answer.status, answer.reason).toBe(c.declined ? "declined" : "verified");
    if (c.op) expect(answer.plan!.op).toBe(c.op);
    if (c.measure) expect(answer.plan!.measure).toBe(c.measure);
    if (c.tickers) expect(answer.plan!.tickers).toEqual(c.tickers);
    if (c.years) expect(answer.plan!.years).toEqual(c.years);
    if (c.says) expect(c.declined ? answer.reason : answer.headline).toMatch(c.says);
    if (c.warns) expect(answer.warnings.join(" ")).toMatch(c.warns);
  });

  it("computes Apple's FY2024 net margin from the filed figures", async () => {
    const answer = await answerQuestion("Apple net margin FY2024", realCorpus);
    expect(answer.calculations[0]!.substituted).toBe("$93,736,000,000 ÷ $391,035,000,000 × 100");
    expect(answer.calculations[0]!.result).toBe("23.97");
  });

  it("measures J&J growth inside a single filing", async () => {
    const answer = await answerQuestion("J&J revenue growth FY2021 to FY2022", realCorpus);
    expect(new Set(answer.citations.map((c) => c.accn)).size).toBe(1);
  });

  it("shows NVIDIA and Apple EPS on one share basis", async () => {
    for (const q of ["NVDA EPS over the last 8 years", "Apple EPS over the last 15 years"]) {
      const answer = await answerQuestion(q, realCorpus);
      const values = answer.rows.map((r) => Number(r.value));
      // Unadjusted figures jump by the split factor between neighbouring years.
      for (let i = 1; i < values.length; i++) expect(values[i - 1]! / values[i]!).toBeLessThan(3.5);
    }
  });

  // Every company's own figures are the reference, so a shortcut in the ranking cannot hide a winner.
  it("ranks the same winners as working through every company", async () => {
    const { growthOf, pointOf } = await import("../shared/engine/index.ts");
    const index = readData<CorpusIndex>("index.json");
    const files = await Promise.all(index.companies.map(async (c) => (await realCorpus.company(c.ticker))!));
    for (const measure of ["revenue", "eps_diluted", "diluted_shares", "return_on_equity", "current_ratio"] as const) {
      for (const rankBy of ["value", "growth"] as const) for (const year of [2018, 2021, 2024]) {
        const { unit } = MEASURES[measure];
        const best = Math.max(...files.flatMap((f) => {
          const [from, to] = [`FY${year - 1}`, `FY${year}`];
          if (!f.years[to] || (rankBy === "value" && unit !== "ratio" && unit !== "percent" && unit !== "shares" && f.currency !== "USD")) return [];
          if (rankBy === "value") return pointOf(f, measure, to).value ?? [];
          if (!f.years[from]) return [];
          const g = growthOf(f, measure, from, to);
          if (g.from.value === null || g.to.value === null) return [];
          return unit === "ratio" || unit === "percent" ? Number(g.to.value) - Number(g.from.value) : g.percent ?? [];
        }).map(Number));
        const answer = await executePlan({ op: "rank", measure, rankBy, direction: "desc", tickers: [], years: [`FY${year}`] }, realCorpus, "test");
        expect(Number(answer.rows[0]!.value), `${measure} ${rankBy} ${year}`).toBeCloseTo(best, 1);
      }
    }
  });

  it("never reports a split as a difference between filings", async () => {
    const index = readData<CorpusIndex>("index.json");
    const { restatements } = await import("../shared/engine/index.ts");
    for (const { ticker } of index.companies) {
      const company = (await realCorpus.company(ticker))!;
      if (!company.splits?.length) continue;
      // A difference the size of a split would mean the adjustment was missed.
      for (const r of restatements(company).filter((x) => x.measure === "eps_diluted" || x.measure === "diluted_shares")) {
        const ratio = Math.abs(Number(r.current.value) / Number(r.original.value));
        for (const { factor } of company.splits) {
          for (const f of [Number(factor), 1 / Number(factor)]) {
            const filedRatioMatches = Math.abs(ratio / f - 1) < 0.02;
            const reportedChangeMatches = Math.abs((1 + Number(r.changePercent) / 100) / f - 1) < 0.02;
            expect(filedRatioMatches && reportedChangeMatches, `${ticker} ${r.measure} ${r.year}`).toBe(false);
          }
        }
      }
    }
  });

  // Every suggestion offered anywhere must itself be answerable, and so must the ones it leads to.
  it("answers every suggestion it offers", { timeout: 300_000 }, async () => {
    const index = readData<CorpusIndex>("index.json");
    const offered = new Map<string, string>();
    const offer = (list: string[], from: string) => list.forEach((s) => offered.has(s) || offered.set(s, from));
    offer(genericSuggestions(index), "generic");
    for (const c of CASES) offer((await answerQuestion(c.q, realCorpus)).suggestions, c.q);
    for (const company of index.companies) {
      offer(companySuggestions(index, company.ticker), company.ticker);
      const name = shortName(company.name);
      for (const measure of Object.values(MEASURES)) {
        const q = `${name} ${measure.label}`;
        offer((await answerQuestion(q, realCorpus)).suggestions, q);
        offer((await answerQuestion(`should I buy ${name}`, realCorpus)).suggestions, q);
      }
      for (const q of [`compare ${name} and Infosys revenue`, `${name} net profit CAGR`, `${name} revenue FY2012`]) {
        offer((await answerQuestion(q, realCorpus)).suggestions, q);
      }
    }
    const failures: string[] = [];
    const seen = new Set<string>();
    // The map grows while it is walked, which follows the chain to its end.
    for (const [suggestion, from] of offered) {
      if (seen.has(suggestion)) continue;
      seen.add(suggestion);
      const answer = await answerQuestion(suggestion, realCorpus);
      if (answer.status !== "verified") failures.push(`"${suggestion}" (from "${from}"): ${answer.reason}`);
      offer(answer.suggestions, suggestion);
    }
    expect(failures).toEqual([]);
  });

  it("answers for every company and measure without throwing", { timeout: 300_000 }, async () => {
    const index = readData<CorpusIndex>("index.json");
    for (const company of index.companies) {
      const name = shortName(company.name);
      const basic = await answerQuestion(`${name} revenue`, realCorpus);
      expect(basic.plan?.tickers, name).toEqual([company.ticker]);
      for (const suffix of ["growth over the last 3 years", "restatements", "trend"]) {
        checkShape(await answerQuestion(`${name} revenue ${suffix}`, realCorpus));
      }
    }
    for (const measure of Object.values(MEASURES)) {
      checkShape(await answerQuestion(`which companies have the highest ${measure.label}`, realCorpus));
      checkShape(await answerQuestion(`which companies are growing ${measure.label} fastest`, realCorpus));
    }
  });
});

it("does not suggest the year a question ruled out", async () => {
  for (const q of ["Google revenue before 2015", "apple revenue except 2020"]) {
    const { suggestions } = await answerQuestion(q, realCorpus);
    expect(suggestions.join(), q).not.toMatch(/2015|2020/);
  }
});
