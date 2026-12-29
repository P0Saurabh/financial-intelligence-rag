import type { CorpusIndex, Operation, Plan } from "../types.ts";
import { isMeasure } from "./measures.ts";
import { groupInfo, inGroup } from "./lexicon.ts";

const OPERATIONS: Operation[] = ["value", "trend", "growth", "cagr", "change", "compare", "rank", "restatement"];
const KEYS = ["op", "measure", "rankBy", "direction", "tickers", "years", "sector", "limit"];

function strings(value: unknown, max: number): string[] | null {
  if (!Array.isArray(value) || value.length > max) return null;
  if (!value.every((v) => typeof v === "string")) return null;
  return [...new Set(value as string[])];
}

export function validatePlan(input: unknown, index: CorpusIndex): Plan | null {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return null;
  const raw = input as Record<string, unknown>;
  if (Object.keys(raw).some((k) => !KEYS.includes(k))) return null;
  const absent = (v: unknown) => v === undefined || v === null || v === "";
  const op = raw.op as Operation;
  if (!OPERATIONS.includes(op) || !isMeasure(raw.measure)) return null;

  const tickers = strings(raw.tickers ?? [], 6);
  const years = strings(raw.years ?? [], 30);
  if (!tickers || !years) return null;
  if (!tickers.every((t) => index.companies.some((c) => c.ticker === t))) return null;
  const min = Math.min(...index.companies.map((c) => Number(c.firstYear.slice(2))));
  const max = Math.max(...index.companies.map((c) => Number(c.latestYear.slice(2))));
  if (!years.every((y) => /^FY\d{4}$/.test(y) && Number(y.slice(2)) >= min && Number(y.slice(2)) <= max)) return null;
  if (op === "rank" ? tickers.length !== 0 : tickers.length === 0) return null;
  if (op === "compare" && tickers.length < 2) return null;

  const plan: Plan = { op, measure: raw.measure, tickers, years: years.sort() };
  if (!absent(raw.rankBy)) {
    if (raw.rankBy !== "value" && raw.rankBy !== "growth") return null;
    plan.rankBy = raw.rankBy;
  }
  if (!absent(raw.direction)) {
    if (raw.direction !== "asc" && raw.direction !== "desc") return null;
    plan.direction = raw.direction;
  }
  if (!absent(raw.sector)) {
    if (typeof raw.sector !== "string") return null;
    const group = groupInfo(raw.sector);
    if (!index.companies.some((c) => inGroup(group, c))) return null;
    plan.sector = raw.sector;
  }
  if (!absent(raw.limit)) {
    const limit = raw.limit;
    if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > 20) return null;
    plan.limit = limit;
  }
  return plan;
}
