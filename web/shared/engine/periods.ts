/** Fiscal years and periods, read from tokens before anything else. */
import type { Token } from "./text.ts";

export interface Periods {
  /** Positions of the tokens that were used. */
  taken: Set<number>;
  /** Years written in the question, in order of appearance, with their position. */
  named: { year: number; at: number }[];
  range?: [number, number];
  since?: number;
  lastN?: number;
  /** Years back from the calendar year the data runs to: "last year" is 1, "this year" is 0. */
  ago?: number;
  /** "the most recent year": the newest one filed, whichever that is. */
  latest?: boolean;
  /** "in 5 years": a span that has not happened yet. */
  ahead?: boolean;
  /** "the year ended January 31, 2025": the label depends on the company, so the caller works it out. */
  ended?: { month: number; year: number; at: number };
  /** A form that could mean two things, such as "2023-24". */
  ambiguous?: string;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const FULL = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const monthOf = (word = "") => { const at = FULL.indexOf(word); return at >= 0 ? at + 1 : MONTHS.indexOf(word === "sept" ? "sep" : word) + 1; };

const COUNTS: Record<string, number> = {
  a: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, fifteen: 15, twenty: 20,
};
const count = (word: string | undefined) =>
  word === undefined ? undefined : /^\d{1,2}$/.test(word) ? Number(word) : COUNTS[word];

export function readPeriods(tokens: Token[]): Periods {
  const out: Periods = { taken: new Set(), named: [] };
  const word = (i: number) => tokens[i]?.norm;
  const is = (i: number, ...words: string[]) => words.includes(word(i) ?? "\u0000");
  const take = (from: number, to: number) => { for (let i = from; i < to; i++) out.taken.add(i); };

  /** A year starting at token i, and how many tokens it covers. */
  const yearAt = (i: number): { year: number; size: number } | undefined => {
    const t = word(i);
    if (t === undefined || out.taken.has(i)) return undefined;
    let m = /^(?:fy)?((?:19|20)\d\d)$/.exec(t);
    if (m) return { year: Number(m[1]), size: 1 };
    m = /^(?:fy'?|')(\d\d)$/.exec(t);
    if (m) return { year: 2000 + Number(m[1]), size: 1 };
    let j = i;
    if (is(j, "fiscal", "financial")) j += 1;
    // "in the year 2024", but not the second half of "year over year 2024".
    if (is(j, "year") && (j > i || is(i - 1, "the", "in", "for", "during"))) j += 1;
    else if (is(j, "fy")) j += 1;
    if (j === i) return undefined;
    m = /^'?((?:19|20)?\d\d)$/.exec(word(j) ?? "");
    if (!m) return undefined;
    const year = m[1]!.length === 2 ? 2000 + Number(m[1]) : Number(m[1]);
    return { year, size: j + 1 - i };
  };

  for (let i = 0; i < tokens.length; i++) {
    if (out.taken.has(i)) continue;
    // "year ended January 31, 2025", "year ending 31 Jan 2025", "year ended January 2025"
    if (is(i, "year") && is(i + 1, "ended", "ending")) {
      const day = (k: number) => /^\d{1,2}(st|nd|rd|th)?$/.test(word(k) ?? "");
      const at = day(i + 2) ? i + 3 : i + 2;
      const month = monthOf(word(at));
      const last = at === i + 2 && day(at + 1) ? at + 2 : at + 1;
      if (month && /^20\d\d$/.test(word(last) ?? "")) {
        out.ended = { month, year: Number(word(last)), at: last };
        take(i, last + 1);
        continue;
      }
    }
    // "the most recent year", "latest fiscal year", "this year"
    let k = i;
    if (is(k, "in", "for", "during")) k += 1;
    if (is(k, "the")) k += 1;
    const recent = is(k, "most") && is(k + 1, "recent") ? 2 : is(k, "latest", "newest", "recent") ? 1 : 0;
    const now = recent ? 0 : is(k, "this", "current") ? 1 : 0;
    // The last fiscal year is the last one completed, which is not the same as last year.
    const finished = !recent && !now && is(k, "last") && is(k + 1, "fiscal", "financial") ? 1 : 0;
    if (recent + now + finished) {
      let end = k + recent + now + finished;
      if (is(end, "fiscal", "financial")) end += 1;
      if (is(end, "year", "yr")) {
        if (now) out.ago = 0;
        else out.latest = true;
        take(i, end + 1);
        continue;
      }
    }
    // "over the last five years", "past decade", "5-year"
    let j = i;
    if (is(j, "over", "in", "for", "during")) j += 1;
    if (is(j, "the")) j += 1;
    if (is(j, "most") && is(j + 1, "recent")) j += 1;
    if (is(j, "last", "past", "previous", "recent", "prior")) {
      const n = count(word(j + 1));
      if (n !== undefined && is(j + 2, "fiscal") && is(j + 3, "year", "years")) { out.lastN = n; take(i, j + 4); continue; }
      if (n !== undefined && is(j + 2, "year", "years", "yrs", "yr")) { out.lastN = n; take(i, j + 3); continue; }
      if (is(j + 1, "decade")) { out.lastN = 10; take(i, j + 2); continue; }
      if (is(j + 1, "year", "yr") && !yearAt(j + 1)) { out.ago = 1; take(i, j + 2); continue; }
    }
    const n = count(word(i));
    if (n !== undefined && is(i + 1, "year", "years", "yr", "yrs")) {
      if (is(i + 2, "ago")) { out.ago = n; take(i, i + 3); continue; }
      if (word(i) !== "a" && word(i) !== "one") {
        if (is(i - 1, "in", "within")) { out.ahead = true; take(i, i + 2); continue; }
        const before = is(i - 1, "over") ? i - 1 : is(i - 1, "the") && is(i - 2, "over") ? i - 2 : i;
        out.lastN = n;
        take(before, i + 2);
        continue;
      }
    }

    const since = is(i, "since");
    const opener = is(i, "from", "between");
    const first = yearAt(since || opener ? i + 1 : i);
    if (!first) continue;
    const start = since || opener ? i + 1 : i;
    let end = start + first.size;
    if (since) {
      out.since = first.year;
      out.named.push({ year: first.year, at: start });
      take(i, end);
      continue;
    }
    // "2023-24": a two digit second half.
    if (is(end, "-") && /^\d\d$/.test(word(end + 1) ?? "") && !yearAt(end + 1)) {
      const to = first.year - (first.year % 100) + Number(word(end + 1));
      if (to - first.year >= 2) out.range = [first.year, to];
      else out.ambiguous = tokens.slice(start, end + 2).map((t) => t.raw).join("");
      out.named.push({ year: first.year, at: start }, { year: to, at: end + 1 });
      take(i, end + 2);
      continue;
    }
    const between = is(i, "between");
    if (is(end, "-", "to", "through", "thru", "until") || (between && is(end, "and"))) {
      const second = yearAt(end + 1);
      if (second) {
        out.range = [Math.min(first.year, second.year), Math.max(first.year, second.year)];
        out.named.push({ year: first.year, at: start }, { year: second.year, at: end + 1 });
        take(opener ? i : start, end + 1 + second.size);
        continue;
      }
    }
    out.named.push({ year: first.year, at: start });
    // "from" and "between" are only understood as part of a range.
    take(start, end);
  }
  return out;
}
