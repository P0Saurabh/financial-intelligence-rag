import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MEASURES, answerQuestion, planQuestion, questionFor, validatePlan } from "../shared/engine/index.ts";
import type { Measure } from "../shared/engine/contract.ts";
import { GROUPS } from "../shared/engine/lexicon.ts";
import type { Answer, CorpusIndex, Plan } from "../shared/types.ts";
import { hasRealData, readData, realCorpus } from "./corpus.ts";
import { CASES } from "./questions.ts";

/** "question <tab> op measure tickers years [growth] [asc|desc] [n=] [in=]", or "decline". Reviewed by eye. */
const REVIEWED = readFileSync(new URL("reviewed.tsv", import.meta.url), "utf8").split(/\r?\n/).filter(Boolean)
  .map((line) => line.split("\t") as [string, string]);

function outcome(answer: Answer): string {
  if (answer.status !== "verified") return "decline";
  const p = answer.plan!;
  const year = (y: string) => Number(y.slice(2));
  const run = p.years.length > 2 && p.years.every((y, i) => !i || year(y) === year(p.years[i - 1]!) + 1);
  const years = !p.years.length ? "-" : run ? `${year(p.years[0]!)}..${year(p.years.at(-1)!)}` : p.years.map(year).join(",");
  return [p.op, p.measure, p.tickers.join(",") || "-", years, p.rankBy === "growth" ? "growth" : "", p.direction ?? "",
    p.limit ? `n=${p.limit}` : "", p.sector ? `in=${p.sector.replaceAll(" ", "_")}` : ""].filter(Boolean).join(" ");
}

describe.skipIf(!hasRealData)("reviewed questions", () => {
  it.each(REVIEWED)("%s", async (q, expected) => {
    expect(outcome(await answerQuestion(q, realCorpus))).toBe(expected);
  });
});

/** A repeatable stream of made-up words. */
function words(seed: number) {
  const next = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  const pick = (letters: string) => letters[next(letters.length)]!;
  return () => Array.from({ length: 3 + next(2) }, () => pick("bcdfghjklmnpqrstvwxz") + pick("aeiou")).join("");
}

describe.skipIf(!hasRealData)("one unread word", () => {
  it("is never answered, wherever it is put", () => {
    const index = readData<CorpusIndex>("index.json");
    const word = words(20261225);
    const golden = [...CASES.filter((c) => !c.declined).map((c) => c.q), ...REVIEWED.filter(([, o]) => o !== "decline").map(([q]) => q)];
    const answered: string[] = [];
    for (const q of golden) {
      const parts = q.split(" ");
      for (let at = 0; at <= parts.length; at++) {
        const made = word();
        const spoiled = [...parts.slice(0, at), at % 2 ? made : made[0]!.toUpperCase() + made.slice(1), ...parts.slice(at)].join(" ");
        if ("plan" in planQuestion(spoiled, index)) answered.push(spoiled);
      }
    }
    expect(answered).toEqual([]);
  });
});

describe.skipIf(!hasRealData)("questionFor", () => {
  const index = () => readData<CorpusIndex>("index.json");
  const back = (plan: Plan) => {
    const text = questionFor(plan, index());
    const read = planQuestion(text, index());
    return { text, plan: "plan" in read ? read.plan : read.decline };
  };
  const check = (plans: Plan[]) => {
    const wrong = plans.map((plan) => ({ want: plan, ...back(plan) })).filter((r) => JSON.stringify(sorted(r.plan)) !== JSON.stringify(sorted(r.want)));
    expect(wrong.slice(0, 5)).toEqual([]);
  };
  const sorted = (value: unknown) => typeof value === "object" && value ? Object.entries(value).sort(([a], [b]) => a.localeCompare(b)) : value;
  const span = ["FY2020", "FY2021", "FY2022", "FY2023", "FY2024"];

  it("reads back every company with every operation", () => {
    const plans: Plan[] = [];
    for (const { ticker } of index().companies) {
      const base = { measure: "revenue" as const, tickers: [ticker] };
      plans.push({ op: "value", ...base, years: [] }, { op: "value", ...base, years: ["FY2023"] });
      for (const op of ["trend", "growth", "cagr", "change", "restatement"] as const) plans.push({ op, ...base, years: span });
    }
    check(plans);
  });

  it("reads back every measure", () => {
    const plans: Plan[] = [];
    for (const measure of Object.keys(MEASURES) as Measure[]) {
      const base = { measure, tickers: ["AAPL"] };
      plans.push({ op: "value", ...base, years: [] }, { op: "trend", ...base, years: [] }, { op: "trend", ...base, years: [], limit: 5 });
      plans.push({ op: "trend", ...base, years: [], direction: "desc" }, { op: "trend", ...base, years: span, direction: "asc" });
      plans.push({ op: "growth", ...base, years: [] }, { op: "growth", ...base, years: ["FY2024"] }, { op: "change", ...base, years: [], limit: 3 });
      plans.push({ op: "restatement", ...base, years: [] }, { op: "restatement", ...base, years: ["FY2021"] });
      if (!["percent", "ratio"].includes(MEASURES[measure].unit)) plans.push({ op: "cagr", ...base, years: [] }, { op: "cagr", ...base, years: [], limit: 5 });
      const pair = { measure, tickers: ["MSFT", "AAPL"] };
      plans.push({ op: "compare", ...pair, years: [] }, { op: "compare", ...pair, years: ["FY2024"], direction: "asc" });
      plans.push({ op: "compare", ...pair, years: [], rankBy: "growth" }, { op: "trend", ...pair, years: span });
      for (const direction of ["asc", "desc"] as const) {
        const rank = { op: "rank" as const, measure, tickers: [] };
        plans.push({ ...rank, years: [], rankBy: "value", direction }, { ...rank, years: ["FY2023"], rankBy: "value", direction, limit: 5 });
        plans.push({ ...rank, years: [], rankBy: "growth", direction }, { ...rank, years: span, rankBy: "growth", direction });
      }
    }
    check(plans);
  });

  it("reads back every group of companies", () => {
    const sectors = [...new Set(index().companies.map((c) => c.sector)), ...Object.keys(GROUPS)];
    const plans = sectors.map((sector): Plan => ({ op: "rank", measure: "net_margin", tickers: [], years: [], rankBy: "value", direction: "desc", sector }));
    for (const plan of plans) expect(validatePlan(plan, index()), plan.sector).not.toBeNull();
    check(plans);
  });

  it("reads back the plan of every reviewed question", () => {
    const plans = REVIEWED.flatMap(([q, o]) => {
      const read = o === "decline" ? undefined : planQuestion(q, index());
      // Separately named years are a list the canonical form keeps only for trends.
      return read && "plan" in read ? [read.plan] : [];
    });
    check(plans);
  });
});
