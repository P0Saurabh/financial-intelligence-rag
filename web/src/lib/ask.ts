import type { Answer } from "../../shared/types.ts";
import { corpus } from "./data.ts";

const loadEngine = () => import("../../shared/engine/index.ts");

/** Fetch the planner and the company list before the first question is asked. */
export function warm() {
  loadEngine().catch(() => {});
  corpus.index().catch(() => {});
}

/** Questions are answered in the browser, by the same engine the API uses. */
export async function ask(question: string): Promise<Answer> {
  const { answerQuestion } = await loadEngine();
  return answerQuestion(question, corpus);
}

/**
 * Rewordings for a declined question, proposed by an AI model on the server. Optional: any failure,
 * including a missing endpoint or a used-up limit, gives an empty list.
 */
export async function suggest(question: string, signal: AbortSignal): Promise<string[]> {
  try {
    const r = await fetch("/api/suggest", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ question }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(6000)]),
    });
    if (!r.ok) return [];
    const list = ((await r.json()) as { suggestions?: unknown }).suggestions;
    if (!Array.isArray(list)) return [];
    return [...new Set(list.filter((s): s is string => typeof s === "string" && s.length >= 3 && s.length <= 300))].slice(0, 5);
  } catch {
    return [];
  }
}
