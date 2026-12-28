import type { Answer, CorpusIndex, Plan } from "../types.ts";
import type { Corpus, EngineExports } from "./contract.ts";
import { MEASURES, inSentence } from "./measures.ts";
import { breaksFor } from "./breaks.ts";
import { formatValue } from "./format.ts";
import { growthOf, outdated, pointOf, restatements, secUrl, series } from "./calc.ts";
import { analyze, companySuggestions, genericSuggestions } from "./analyze.ts";
import { validatePlan } from "./validate.ts";
import { questionFor } from "./question.ts";
import { declined, executePlan, runPlan } from "./answer.ts";

export type * from "./contract.ts";
export { MEASURES, inSentence, breaksFor, outdated, formatValue, growthOf, pointOf, restatements, secUrl, series, validatePlan, executePlan, questionFor };

export function planQuestion(question: string, index: CorpusIndex):
  { plan: Plan; notes: string[] } | { decline: string; suggestions: string[]; rephrasable: boolean } {
  const result = analyze(question, index);
  return result.plan
    ? { plan: result.plan, notes: result.notes }
    : { decline: result.decline!, suggestions: result.suggestions, rephrasable: result.rephrasable };
}

/** Whether a suggestion made without looking at the filings can really be answered. */
async function answerable(question: string, corpus: Corpus, index: CorpusIndex): Promise<boolean> {
  const { plan } = analyze(question, index);
  if (!plan) return false;
  if (plan.op === "rank") return true;
  return (await executePlan(plan, corpus, question)).status === "verified";
}

export async function answerQuestion(question: string, corpus: Corpus): Promise<Answer> {
  const started = Date.now();
  const index = await corpus.index();
  const result = analyze(question, index);
  if (result.plan) return runPlan(result.plan, corpus, question, result);
  const offered = result.suggestions.length ? result.suggestions : genericSuggestions(index);
  const usual = result.tickers[0] ? companySuggestions(index, result.tickers[0]) : genericSuggestions(index);
  const checked = await Promise.all(offered.map((s) => answerable(s, corpus, index).catch(() => true)));
  const working = offered.filter((_, i) => checked[i]);
  return declined(
    question, result.decline!, working.length === offered.length ? offered : [...working, ...usual],
    started, undefined, result.rephrasable,
  );
}

// Fails to compile if the exports drift from the contract.
export const engine: EngineExports = {
  MEASURES, secUrl, pointOf, series, growthOf, restatements, formatValue, planQuestion, validatePlan, executePlan, answerQuestion, questionFor,
};
