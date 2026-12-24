import type { CompanySummary, CorpusIndex } from "../types.ts";

export interface Token { raw: string; norm: string; start: number; end: number }

/** Punctuation that carries no meaning. Every other symbol has to be understood like a word. */
const HARMLESS = /^[?.!,;:"'’‘“”()[\]…]$/;
const DASH = /^[-‐‑–—]$/;

/**
 * The whole question as tokens: words, numbers and symbols. Nothing is skipped except harmless
 * punctuation and hyphens inside compounds ("year-over-year"). A dash between two figures is
 * kept, because it makes a range.
 */
export function tokenize(text: string): Token[] {
  const clean = text.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\b([a-z]) ?& ?([a-z])\b/gi, "$1&$2");
  const all = [...clean.matchAll(/['’]\d\d(?![\p{L}\p{N}])|[\p{L}\p{N}\p{M}]+(?:[&.'’][\p{L}\p{N}\p{M}]+)*|\S/gu)];
  const out: Token[] = [];
  all.forEach((m, i) => {
    const raw = m[0];
    const start = m.index;
    const end = start + raw.length;
    if (HARMLESS.test(raw)) return;
    if (DASH.test(raw)) {
      const before = all[i - 1];
      const after = all[i + 1];
      const figures = /\d/.test(before?.[0] ?? "") && /\d/.test(after?.[0] ?? "");
      const tight = before && after && before.index + before[0].length === start && after.index === end;
      if (tight && !figures) return;
      out.push({ raw, norm: "-", start, end });
      return;
    }
    let norm = raw.toLowerCase().replace(/’/g, "'");
    if (/^'\d\d$/.test(norm)) norm = norm.slice(0);
    else {
      norm = norm.replace(/'s$/, "").replace(/'/g, "");
      if (!/^\d/.test(norm)) norm = norm.replace(/\./g, "");
    }
    out.push({ raw, norm, start, end });
  });
  return out;
}

export const isWordToken = (token: Token) => /[\p{L}\p{N}]/u.test(token.raw);

/** Edit distance counting a swap of neighbours as one, stopping early above `max`. */
export function distance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let before: number[] = [];
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      let best = Math.min(previous[j]! + 1, current[j - 1]! + 1, previous[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) best = Math.min(best, before[j - 2]! + 1);
      current.push(best);
    }
    before = previous;
    previous = current;
  }
  return previous[b.length]!;
}

export function summaryOf(index: CorpusIndex, ticker: string): CompanySummary {
  return index.companies.find((c) => c.ticker === ticker)!;
}
