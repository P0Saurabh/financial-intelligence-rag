/** Canonical question text for a plan. The planner reads each one back as the same plan. */
import type { CorpusIndex, Plan } from "../types.ts";
import { inSentence } from "./measures.ts";
import { shortName, yearNumber } from "./calc.ts";
import { summaryOf } from "./text.ts";
import { groupInfo } from "./lexicon.ts";

const list = (parts: string[], last: string) =>
  parts.length < 2 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")} ${last} ${parts.at(-1)}`;

function period(plan: Plan): string {
  const { years, limit } = plan;
  if (limit !== undefined && plan.op !== "rank") return ` over the last ${limit} years`;
  if (!years.length) return "";
  if (years.length === 2 && ["growth", "cagr", "change"].includes(plan.op)) return ` from ${years[0]} to ${years[1]}`;
  if (years.length === 1) return ` in ${years[0]}`;
  const contiguous = years.every((y, i) => i === 0 || yearNumber(y) === yearNumber(years[i - 1]!) + 1);
  // Two named years mean one growth or change; a longer run is written as a range.
  return contiguous ? ` from ${years[0]} to ${years.at(-1)}` : ` in ${list(years, "and")}`;
}

export function questionFor(plan: Plan, index: CorpusIndex): string {
  const label = inSentence(plan.measure);
  const names = plan.tickers.map((t) => shortName(summaryOf(index, t).name));
  const who = list(names, "and");
  const low = plan.direction === "asc";
  const growth = plan.rankBy === "growth";
  if (plan.op === "rank") {
    const audience = plan.sector ? groupInfo(plan.sector).say : "companies";
    const what = growth ? `${label} growth` : label;
    if (plan.limit !== undefined) return `${low ? "Bottom" : "Top"} ${plan.limit} ${audience} by ${what}${period(plan)}`;
    const word = growth ? (low ? "slowest" : "fastest") : (low ? "lowest" : "highest");
    return `Which ${audience} have the ${word} ${what}${period(plan)}?`;
  }
  switch (plan.op) {
    case "restatement":
      return `Did ${who} restate ${label}${period(plan)}?`;
    case "growth":
      return `${who} ${label} growth${period(plan)}`;
    case "cagr":
      return `${who} ${label} CAGR${period(plan)}${low ? ", lowest first" : ""}`;
    case "change":
      return `${who} ${label} change${period(plan)}${low ? ", lowest first" : ""}`;
    case "compare":
      return `Compare ${who} ${label}${growth ? " growth" : ""}${period(plan)}${low ? ", lowest first" : ""}`;
    case "trend": {
      const extreme = plan.direction ? (low ? "lowest " : "highest ") : "";
      const needsWord = !extreme && plan.limit === undefined && plan.years.length < 2;
      return `${who} ${extreme}${label}${needsWord ? " trend" : ""}${period(plan)}`;
    }
    default:
      return `${who} ${label}${period(plan)}`;
  }
}
