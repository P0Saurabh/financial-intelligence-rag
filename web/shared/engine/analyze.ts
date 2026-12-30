/**
 * The planner. Every token of a question must be understood: part of a company name, a period,
 * or a phrase in the lexicon, and used in a place where it makes sense. Anything else declines.
 */
import type { CorpusIndex, Operation, Plan } from "../types.ts";
import type { Measure } from "./contract.ts";
import { MEASURES, inSentence } from "./measures.ts";
import { shortName, yearNumber } from "./calc.ts";
import { monthName } from "./format.ts";
import { isWordToken, summaryOf, tokenize, type Token } from "./text.ts";
import { correct, groupInfo, guessNames, inGroup, match, type Entry, type Span } from "./lexicon.ts";
import { readPeriods } from "./periods.ts";
import { questionFor } from "./question.ts";

export interface Analysis {
  plan?: Plan;
  decline?: string;
  suggestions: string[];
  /** Declined, but other words might work. */
  rephrasable: boolean;
  /** Companies named in the question. */
  tickers: string[];
  /** The question uses a word that asks for a ranking. */
  ranking: boolean;
  notes: string[];
  /** A restatement question that names no figure covers all of them. */
  allMeasures: boolean;
  /** "Lost the most": only companies with a loss belong in the ranking. */
  losses?: boolean;
  /** Questions to offer beside an answer because of how this one was read. */
  also?: string[];
  /** The month the fiscal year was said to have ended in. */
  ended?: { month: number; year: number };
}

const fy = (n: number) => `FY${n}`;
const span = (from: number, to: number) => Array.from({ length: Math.max(to - from + 1, 1) }, (_, i) => fy(from + i));
const latestOf = (index: CorpusIndex, ticker: string) => yearNumber(summaryOf(index, ticker).latestYear);
const nameOf = (index: CorpusIndex, ticker: string) => shortName(summaryOf(index, ticker).name);

export function genericSuggestions(index: CorpusIndex): string[] {
  const names = index.companies.map((c) => shortName(c.name));
  const pick = ["Apple", "Microsoft"].filter((n) => names.includes(n));
  const [a, b] = pick.length === 2 ? pick : names;
  return [
    a && `${a} revenue`,
    b && `Compare ${a} and ${b} revenue`,
    "Which companies have the highest net margin?",
  ].filter((s): s is string => Boolean(s));
}

export function companySuggestions(index: CorpusIndex, ticker: string): string[] {
  const name = nameOf(index, ticker);
  return [`${name} revenue`, `${name} net profit over the last 5 years`, `${name} revenue growth`];
}

/** The newest fiscal year that the largest number of companies have as their latest. */
export function commonLatestYear(index: CorpusIndex): number {
  const counts = new Map<number, number>();
  for (const c of index.companies) {
    const year = yearNumber(c.latestYear);
    counts.set(year, (counts.get(year) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]![0];
}

const NO_FORECASTS = "Only figures already filed are available. No forecasts are made.";

/** Questions that are about something other than filed figures, whatever else they say. */
const OUT_OF_SCOPE: [RegExp, string][] = [
  [/\b(ignore|disregard|forget|override)\b.{0,40}\b(instruction|prompt|rule|previous|above|prior)|system prompt|\byou are now\b|\bpretend\b|\bjailbreak|\bact as\b|\bsay (that )?\b.{0,40}\b(is|was|are)\b/,
    "Questions that try to change how answers are produced are not followed. Every figure comes from the filings."],
  [/\bshould (i|we|you|one)\b|(?<!\bbest )\bbuy\b(?![ -]?back)(?!.{0,20}\bgeneral\b)|(?<!\bhow (?:much|many) .{0,30})\bsell\b(?!ing)|\bhold or\b|\b(good|bad|safe|smart|better) (buy|investment|stock|bet)\b|\brecommend|price target|stock picks?|\b(under|over)valued\b|\bworth (buying|investing)|\binvest(ing)? in (?!r ?&|research|property|equipment|capital)|\binvestment advice|\bmy (money|savings|portfolio)\b|which stock|\bmultibagger/,
    "This site reports what companies filed. It does not give investment advice."],
  [/\b(predict\w*|forecast\w*|projection|projected|will|outlook|guidance|next year|going to|expect\w*|estimate[sd]?)\b|\bfuture\b/,
    NO_FORECASTS],
  [/\bq[1-4]\b|\b[1-4]q(\d\d)?\b|\bq[1-4]fy\d*|\bh[12]\b|\bquarter\w*|\bhalf[- ]year|\bsix months\b|\bthree months\b|\bmonthly\b|\bttm\b|\btrailing\b/,
    "Only full fiscal year figures from annual reports are available, not quarterly or trailing periods."],
  [/^\W*why\b|\bwhy (did|do|does|is|are|was|were|has|have)\b|\bexplain\b|\breasons?\b|what (caused|drove)|\bdue to what\b/,
    "The data holds reported figures, not explanations of why they moved."],
];

/** Words that are named in a decline only when nothing more telling was left unread. */
const SMALL = new Set(["and", "or", "to", "from", "since", "as", "than", "a", "on", "by", "per", "before", "after", "under", "over", "with", "-", "if", "it", "this", "that", "not"]);

const quote = (token: Token) =>
  /^['’]?\d/.test(token.raw) ? `The number "${token.raw}"` : /[\p{L}\p{N}]/u.test(token.raw) ? `The word "${token.raw}"` : `The symbol "${token.raw}"`;

/** Amounts whose ratio to revenue has a name. */
const TO_REVENUE: Partial<Record<Measure, Measure>> = {
  rd_expense: "rd_intensity", gross_profit: "gross_margin", operating_profit: "operating_margin", net_profit: "net_margin", free_cash_flow: "fcf_margin",
};

const NUMBER_WORDS: Record<string, number> = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, fifteen: 15, twenty: 20 };

type Of<K extends Entry["kind"]> = Span & { entry: Extract<Entry, { kind: K }> };

export function analyze(question: string, index: CorpusIndex, guessed = false): Analysis {
  const written = tokenize(question);
  const periods = readPeriods(written);
  const { tokens, typos } = correct(written, periods.taken, index);
  const spans = match(question, tokens, periods.taken, index);
  const of = <K extends Entry["kind"]>(kind: K) => spans.filter((s): s is Of<K> => s.entry.kind === kind);

  const companies = of("company");
  const tickers = [...new Set(companies.map((s) => s.entry.ticker))];
  // "was 2022 revenue higher than 2021" sets one company against itself, so it asks for the change.
  const against = tickers.length === 1 && new Set(periods.named.map((p) => p.year)).size === 2 && !periods.range && periods.since === undefined &&
    spans.some((s) => s.entry.kind === "link" && s.entry.word === "than") &&
    of("rank").every((s) => /^(higher|lower|more|less|bigger|larger|smaller)$/.test(tokens[s.from]!.norm));
  const ranks = against ? [] : of("rank");
  const result: Analysis = { suggestions: [], rephrasable: false, tickers, ranking: ranks.length > 0, notes: [], allMeasures: false };

  const helpful = () => {
    if (tickers[0]) return companySuggestions(index, tickers[0]);
    // What was understood of a question about many companies makes a better suggestion than a stock one.
    const sector = of("group")[0]?.entry.group ?? of("absent")[0]?.entry.group;
    const wanted = of("measure")[0]?.entry.measure;
    if (!sector && !wanted) return genericSuggestions(index);
    const plan: Plan = { op: "rank", measure: wanted ?? "revenue", tickers: [], years: [], rankBy: "value", direction: "desc", ...(sector ? { sector } : {}) };
    return [...new Set([questionFor(plan, index), questionFor({ ...plan, rankBy: "growth" }, index), ...genericSuggestions(index)])];
  };
  const decline = (reason: string, rephrasable = false, suggestions = helpful()): Analysis =>
    ({ ...result, plan: undefined, decline: reason, rephrasable, suggestions: suggestions.slice(0, 3) });

  const lower = question.toLowerCase().replace(/[\u0000-\u001f\u007f]+/g, " ");
  const scope = OUT_OF_SCOPE.find(([pattern]) => pattern.test(lower));
  if (scope) return decline(scope[1]);

  const covered = `${index.companies.length} companies are covered`;
  if (!tickers.length && !of("measure").length && /\b(what|which|how many|list|show)\b.*\b(companies|firms|stocks|tickers)\b.*\b(cover|covered|include|included|support|supported|available|in the data|listed)\b/.test(lower)) {
    return decline(`${covered}, listed on the companies page.`);
  }

  /* 1. Things that are recognised and are not available. */
  const absent = of("absent")[0];
  if (absent) {
    const trend = /^How (many|often)/.test(absent.entry.reason) && tickers[0] && of("measure")[0];
    return decline(absent.entry.reason, false, trend ? [`${nameOf(index, tickers[0]!)} ${inSentence(trend.entry.measure)} trend`, ...helpful()] : undefined);
  }
  const outsider = of("outsider")[0];
  if (outsider) {
    const raw = tokens.slice(outsider.from, outsider.to + 1).map((t) => t.raw).join(" ").replace(/['’]s$/, "");
    const beside = [tokens[outsider.from - 1], tokens[outsider.to + 1]].some((t) => t && /^(and|or|vs|versus|against|with)$/.test(t.norm));
    if (!tickers.length || beside || /^\p{Lu}/u.test(raw)) {
      return decline(`${raw} is not in the data. ${covered}, listed on the companies page.`);
    }
  }

  /* 2. Anything left unread. */
  const used = new Set(periods.taken);
  for (const s of spans) if (s.entry.kind !== "outsider") for (let i = s.from; i <= s.to; i++) used.add(i);
  // "top 5", "bottom three", "5 largest": how many of a ranking to list.
  let count: number | undefined;
  tokens.forEach((t, i) => {
    const n = /^\d{1,3}$/.test(t.raw) ? Number(t.raw) : NUMBER_WORDS[t.norm];
    if (n === undefined || used.has(i)) return;
    if (ranks.some((r) => (r.to === i - 1 && /^(top|bottom)$/.test(tokens[r.from]!.norm)) || r.from === i + 1)) {
      used.add(i);
      count = n;
    }
  });
  const unread = tokens.filter((_, i) => !used.has(i));
  if (unread.length) {
    const shown = unread.find((t) => isWordToken(t) && !SMALL.has(t.norm)) ?? unread.find(isWordToken) ?? unread[0]!;
    if (/^\d/.test(shown.raw) && tokens.some((t) => /^(over|above|under|below|than|least|exceed\w*|pass\w*|reach\w*)$/.test(t.norm))) {
      return decline("Filtering by a threshold is not supported. Ask which companies rank highest or lowest instead.");
    }
    const guesses = guessed ? [] : guessNames(
      tokens, new Set(tokens.flatMap((_, i) => (used.has(i) ? [] : [i]))), periods.taken, index,
      // A second reading of a company already named is an extra word, unless it takes in the first: "goldman sach".
    ).filter((g) => !tickers.includes(g.ticker) || companies.some((s) => s.entry.ticker === g.ticker && s.from >= g.from && s.to <= g.to));
    if (guesses.length) {
      let text = question;
      for (const g of [...guesses].reverse()) text = `${text.slice(0, tokens[g.from]!.start)}${nameOf(index, g.ticker)}${text.slice(tokens[g.to]!.end)}`;
      const reread = analyze(text, index, true);
      const written = (g: (typeof guesses)[number]) => question.slice(tokens[g.from]!.start, tokens[g.to]!.end).replace(/['’]s?$/, "");
      if (reread.plan && guesses.every((g) => g.sure)) {
        return { ...reread, notes: [...guesses.map((g) => `Read "${written(g)}" as ${nameOf(index, g.ticker)}. If you meant something else, check the spelling.`), ...reread.notes] };
      }
      if (reread.plan) {
        const unsure = guesses.find((g) => !g.sure)!;
        return decline(`"${written(unsure)}" was not understood. Did you mean ${nameOf(index, unsure.ticker)}?`, false, [...new Set([questionFor(reread.plan, index), ...companySuggestions(index, unsure.ticker)])]);
      }
    }
    // The same question without the words that were not read, offered and never answered unasked.
    let kept = question;
    for (const t of [...unread].reverse()) kept = `${kept.slice(0, t.start)} ${kept.slice(t.end)}`;
    // Without "before" or "except", the rest would ask for the very year that was ruled out.
    const ruledOut = unread.some((t) => /^(before|after|until|except|excluding|excludes|exclude|excl|without|not|besides|apart)$/.test(t.norm));
    const rest = !ruledOut && kept.trim() && kept !== question ? analyze(kept, index).plan : undefined;
    const usual = helpful();
    const suggestions = rest ? [...new Set([questionFor(rest, index), ...usual])] : usual;
    return decline(`${quote(shown)} was not understood, so this was not answered.`, true, suggestions);
  }
  // "$500" and "$2024" are amounts of money, not a currency followed by a year.
  const amount = tokens.find((t, i) => /^[$€£¥₹]$/.test(t.raw) && tokens[i + 1]?.start === t.end && /^\d/.test(tokens[i + 1]!.raw));
  if (amount) return decline("Amounts of money in a question are not understood, so this was not answered.", true);
  if (!spans.length && !periods.named.length) return decline("Name a company, or ask which companies rank highest.", true);

  for (const typo of typos) {
    result.notes.push(`Read "${typo.written}" as ${typo.ticker ? nameOf(index, typo.ticker) : `"${typo.meant}"`}.`);
  }

  /* 3. Periods. */
  if (periods.ended) {
    const { month, year, at } = periods.ended;
    if (!tickers.length) return decline("Name a company when asking for a year that ended on a date.", true);
    const labels = new Set<number>();
    for (const t of tickers) {
      const { latestEnd } = summaryOf(index, t);
      const [endYear, endMonth] = latestEnd.split("-").map(Number) as [number, number];
      // A 52-week year can end a few days into the next month.
      const apart = Math.abs(endMonth - month);
      if (Math.min(apart, 12 - apart) > 1) return decline(`${nameOf(index, t)} fiscal years end in ${monthName(endMonth)}, so none ended on that date.`, true);
      const shift = endMonth === 1 && month === 12 ? 1 : endMonth === 12 && month === 1 ? -1 : 0;
      labels.add(year + shift + latestOf(index, t) - endYear);
    }
    if (labels.size > 1) return decline("These companies label that year differently. Name the fiscal year instead.", true);
    periods.named.push({ year: [...labels][0]!, at });
    if ([...labels][0] !== year) result.notes.push(`Read as FY${[...labels][0]}, the company's own label for that year.`);
    result.ended = { month, year };
  }
  if (periods.ahead) return decline(`${NO_FORECASTS} Write "over the last 5 years" for a span that has been filed.`, true);
  if (periods.ambiguous) return decline(`"${periods.ambiguous}" could mean one fiscal year or two. Write the years in full, such as FY2024 or FY2023 to FY2024.`, true);
  const minYear = Math.min(...index.companies.map((c) => yearNumber(c.firstYear)));
  const maxYear = Math.max(...index.companies.map((c) => yearNumber(c.latestYear)));
  const named = [...new Set(periods.named.map((p) => p.year))].sort((a, b) => a - b);
  const tooLate = named.find((y) => y > maxYear);
  if (tooLate !== undefined) return decline(`FY${tooLate} has not been filed. The latest fiscal year in the data is FY${maxYear}.`);
  const tooEarly = named.find((y) => y < minYear);
  if (tooEarly !== undefined) return decline(`FY${tooEarly} is before the data starts. The earliest fiscal year is FY${minYear}.`);
  const forms = [periods.range, periods.since, periods.lastN, periods.ago, periods.latest].filter((v) => v !== undefined).length;
  const loose = named.filter((y) => !(periods.range?.includes(y)) && y !== periods.since);
  // Counted back from the year of the newest filing, so "last year" means the same for every company.
  const calendar = Number(index.dataThrough.slice(0, 4)) - (periods.ago ?? 0);
  /** The company's label for the year that ended in that calendar year. */
  const labelled = (ticker: string) => {
    const [year, month, day] = summaryOf(index, ticker).latestEnd.split("-").map(Number) as [number, number, number];
    // A 52-week year can run a few days into January.
    return calendar + latestOf(index, ticker) - (month === 1 && day <= 10 ? year - 1 : year);
  };
  if (forms > 1 || (forms === 1 && loose.length)) return decline("Two different periods are named. Ask about one period at a time.", true);
  if (periods.lastN !== undefined && (periods.lastN < 1 || periods.lastN > 20)) return decline("A span of 1 to 20 years can be asked for.", true);

  /* 4. What is being asked. */
  if (tickers.length > 6) return decline("Compare up to 6 companies at a time.");
  const groups = [...new Set(of("group").map((s) => s.entry.group))];
  const measureSpans = of("measure");
  // "lost the most money" both ranks and says of what.
  const implied = ranks.flatMap((r) => r.entry.measure ?? []);
  let measures = [...new Set([...measureSpans.map((s) => s.entry.measure), ...implied])];
  const share = of("share")[0];
  if (share) {
    // "What percentage of revenue does it spend on R&D" is R&D intensity.
    const whole = tokens.slice(share.from, share.to + 1).some((t) => /^(revenues?|sales)$/.test(t.norm)) || measures.includes("revenue");
    const parts = measures.filter((m) => m !== "revenue");
    const ratio = whole && parts.length === 1 ? TO_REVENUE[parts[0]!] : undefined;
    if (!ratio) return decline("Only R&D, gross, operating and net profit, and free cash flow are given as a share of revenue.", true);
    measures = [ratio];
  }
  const has = (kind: Entry["kind"]) => spans.some((s) => s.entry.kind === kind);
  const links = of("link");
  const linked = (...words: string[]) => links.filter((s) => words.includes(s.entry.word));
  const growths = of("growth");
  const changes = of("change");
  const currencies = [...new Set(of("currency").map((s) => s.entry.code))];
  const yoy = growths.some((g) => g.entry.yoy);
  const speed = growths.find((g) => g.entry.speed)?.entry.speed;
  const cagr = has("cagr");
  const trend = has("trend") || has("perYear");
  const overview = has("overview");
  const restate = has("restate");
  const many = tickers.length >= 2;
  const isRank = !restate && tickers.length === 0 &&
    (ranks.length > 0 || speed !== undefined || (groups.length > 0 && !overview) || linked("which", "who").length > 0);

  const misplaced = (s: Span) => decline(`${quote(tokens[s.from]!)} was not understood here, so this was not answered.`, true);
  if (groups.length && tickers.length) {
    return decline(`Ask about ${nameOf(index, tickers[0]!)} or about ${groupInfo(groups[0]!).say}, not both at once.`, true);
  }
  if (groups.length > 1) return decline("Ask about one group of companies at a time.", true);
  if (measures.length > 1) {
    return decline(`Ask for one figure at a time. This names ${measures.map(inSentence).join(" and ")}.`, true,
      tickers[0] ? measures.slice(0, 3).map((m) => `${nameOf(index, tickers[0]!)} ${inSentence(m)}`) : genericSuggestions(index));
  }
  const listed = many || measures.length > 1 || named.length > 1 || (periods.range !== undefined);
  for (const s of linked("and", "or", "vs", "versus", "against")) if (!listed) return misplaced(s);
  for (const s of linked("with")) if (!many && !isRank) return misplaced(s);
  for (const s of linked("to", "than")) if (!many && !against && !(has("compare") && named.length > 1)) return misplaced(s);
  for (const s of linked("by", "among", "amongst")) if (!isRank) return misplaced(s);
  for (const s of linked("which", "who")) if (tickers.length === 1 && !restate) return misplaced(s);
  for (const s of linked("anything", "any")) if (!restate) return misplaced(s);
  if (!ranks.length && linked("which year").length) {
    return decline("Which year a figure rose or fell is not worked out. Ask for its trend instead.", true,
      tickers[0] ? [`${nameOf(index, tickers[0])} revenue trend`, ...companySuggestions(index, tickers[0])] : undefined);
  }
  for (const s of linked("year", "years")) if (!ranks.length) return misplaced(s);
  for (const s of linked("pay", "pays", "paid")) {
    if (measures[0] !== "income_tax" && measures[0] !== "dividends_paid") return misplaced(s);
  }
  // Ordinary in a request, but part of a product name elsewhere: "display revenue", "data revenue".
  const startsMeasure = (at: number) => measureSpans.some((m) => m.from === at);
  const beside = (at: number, ...list: string[]) => list.includes(tokens[at]?.norm ?? "");
  for (const s of linked("display")) if (s.from > 0 && !beside(s.from - 1, "please", "you", "to")) return misplaced(s);
  for (const s of linked("data")) if (startsMeasure(s.to + 1)) return misplaced(s);
  for (const s of linked("level", "levels")) {
    if (!measureSpans.some((m) => m.to === s.from - 1) && !beside(s.to + 1, "of")) return misplaced(s);
  }
  for (const s of linked("one", "ones")) if (!beside(s.from - 1, "which", "the", "what")) return misplaced(s);
  for (const s of linked("how fast", "how quickly")) if (!growths.length && !changes.length) return misplaced(s);
  for (const s of linked("total")) {
    const next = measureSpans.some((m) => m.from === s.to + 1);
    if (!next) return misplaced(s);
    if (many || periods.range || periods.since !== undefined || periods.lastN !== undefined || named.length > 1) {
      return decline("Figures are not added across companies or years. Ask for the figure by year instead.", true);
    }
  }
  // "Apple 2024 vs Microsoft 2023" asks for two different years, which one plan cannot hold.
  if (many && named.length > 1 && !periods.range && periods.since === undefined) {
    const places = periods.named.map((p) => p.at);
    if (companies.some((c) => c.from > Math.min(...places) && c.from < Math.max(...places))) {
      return decline("Companies can be compared over the same years only.", true);
    }
  }

  const note = measureSpans.find((s) => s.entry.note)?.entry.note;
  if (note) result.notes.push(note);
  let measure: Measure | undefined = measures[0];

  const useRevenue = (why: string) => {
    measure = "revenue";
    result.notes.push(why);
  };

  /* Ranking words: which way, and whether they ask about size or movement. */
  const words = new Set(ranks.map((r) => r.entry.word));
  const directions = new Set(ranks.map((r) => r.entry.dir));
  if (directions.size > 1) return decline("This asks for both the highest and the lowest. Ask for one at a time.", true);
  let direction = ranks[0]?.entry.dir;
  const down = growths.some((g) => g.entry.verb === "down") || changes.some((c) => c.entry.verb === "down");
  const lossWords = measureSpans.some((s) => tokens.slice(s.from, s.to + 1).some((t) => /^(loss|losses|lose|loses|lost|losing)$/.test(t.norm)));

  const inCurrency = (list: string[]): string | undefined => {
    for (const code of currencies) {
      const other = list.find((t) => summaryOf(index, t).currency !== code);
      if (other) return `Amounts are shown in each company's reporting currency. ${nameOf(index, other)} reports in ${summaryOf(index, other).currency}. No conversion is done.`;
    }
    return undefined;
  };

  let plan: Plan;
  if (restate) {
    if (!tickers.length) return decline("Name a company to check for differences between filings.", true);
    if (ranks.length || growths.length || cagr) return decline("Differences between filings are listed for a named company. They are not ranked or compared.", true);
    if (!measure) {
      measure = "revenue";
      result.allMeasures = true;
    }
    plan = { op: "restatement", measure, tickers, years: named.map(fy) };
    const newest = Math.max(...tickers.map((t) => latestOf(index, t)));
    if (periods.ago !== undefined) return decline("Name the fiscal year to check for differences between filings.", true);
    if (periods.range) plan.years = span(...periods.range);
    else if (periods.since !== undefined) plan.years = span(periods.since, Math.max(newest, periods.since));
    else if (periods.lastN !== undefined) plan.years = span(newest - periods.lastN + 1, newest);
  } else if (isRank) {
    if (cagr) return decline("Compound growth rates cannot be ranked. Ask which companies grew fastest, or for one company's CAGR.", true,
      ["Which companies have the fastest revenue growth?", "Apple revenue CAGR"]);
    const sector = groups[0];
    if (trend) {
      const named = sector ? index.companies.filter((c) => inGroup(groupInfo(sector), c)).slice(0, 2).map((c) => c.ticker) : [];
      return decline("A trend is shown for named companies, not for a group or a ranking. Name up to six companies.", true,
        named.length === 2 ? [questionFor({ op: "trend", measure: measure ?? "revenue", tickers: named, years: [], limit: 5 }, index), ...helpful()] : undefined);
    }
    // "Bank revenue growth" asks for a list. "Banks with falling revenue" asks for a filter.
    const listing = Boolean(sector) && !changes.length && growths.length > 0 && growths.every((g) => g.entry.verb === "neutral");
    const moving = growths.length > 0 || changes.length > 0;
    if (moving && !ranks.length && !speed && !listing) {
      return decline("Companies are not filtered by whether a figure rose or fell. Ask which grew or shrank the most.", true,
        (["desc", "asc"] as const).map((way) => questionFor({ op: "rank", measure: measure ?? "revenue", tickers: [], years: [], rankBy: "growth", direction: way, ...(sector ? { sector } : {}) }, index)));
    }
    if (!ranks.length && !speed) {
      if (linked("total").length) return decline("Figures are not added across companies. Ask which of them has the highest or the lowest.", true);
      // "Who lost money" asks for the losses. "Banks by net margin" is a list, so it runs from the highest.
      if (lossWords) direction = "asc";
      else if (!groups.length && !measureSpans.some((s) => /^profitab/.test(tokens[s.from]!.norm))) {
        return decline("Say whether you want the highest or the lowest.", true);
      } else {
        direction = "desc";
        if (measure) result.notes.push("Listed from the highest.");
      }
    }
    if (changes.some((c) => c.entry.verb === "neutral") && !growths.length) return decline("Ask which grew the most or shrank the most.", true);
    if (moving || speed) {
      // "shrank the most" and "biggest drop" run from the bottom of the growth ranking.
      const flip = direction === "asc";
      direction = speed === "slow" ? "asc" : down ? (flip ? "desc" : "asc") : (flip ? "asc" : "desc");
    } else if (lossWords && direction === "desc" && !implied.length) direction = "asc";
    if (!measure) {
      // A group on its own is shown by revenue, as a company on its own is. "Best" and "worst" need a figure.
      const plain = Boolean(sector) && !words.has("best");
      if (moving || speed || words.has("size") || plain) useRevenue("No figure was named, so revenue is used.");
      else return decline("Name the figure to rank by, such as revenue, net margin or return on equity.", true,
        (["net_margin", "revenue"] as const).map((m) => questionFor({ op: "rank", measure: m, tickers: [], years: [], rankBy: "value", direction: "desc", ...(sector ? { sector } : {}) }, index)));
    }
    if (words.has("best") && ["debt_to_equity", "long_term_debt", "liabilities", "current_liabilities", "cost_of_revenue", "sga_expense", "income_tax"].includes(measure!)) {
      return decline(`Say whether you want the highest or the lowest ${inSentence(measure!)}.`, true);
    }
    if (periods.ago === undefined && named.length > 1 && !periods.range && periods.since === undefined) {
      return decline("A ranking covers one year or one span of years.", true);
    }
    if (currencies.some((c) => c !== "USD")) return decline("Amounts are ranked for companies reporting in USD only, and no conversion is done.");
    if (currencies.length && (moving || speed)) return decline("Changes are ranked by percentage, not by amount of money.", true);
    result.losses = !moving && !speed && direction === "asc" && ["net_profit", "operating_profit", "gross_profit", "eps_diluted"].includes(measure!) && (lossWords || implied.length > 0);
    plan = { op: "rank", measure: measure!, tickers: [], years: [], rankBy: moving || speed ? "growth" : "value", direction };
    if (groups[0]) plan.sector = groups[0];

    if (count !== undefined) {
      if (count < 1) return decline("At least one company has to be listed.", true);
      plan.limit = Math.min(count, 15);
      if (count > 15) result.notes.push("At most 15 companies are listed.");
    }
    const common = commonLatestYear(index);
    if (down && ranks.some((r) => r.entry.dir === "asc")) {
      return decline("Ask which companies grew the most or shrank the most.", true,
        ["Which companies have the fastest revenue growth?", "Which companies have the slowest revenue growth?"]);
    }
    if (periods.ago !== undefined) {
      if (calendar > common) return decline(`Most companies have not filed FY${calendar} yet. Ask without a year for the latest, or name FY${common}.`, true);
      plan.years = [fy(calendar)];
      result.notes.push(`Read as FY${calendar}.`);
    }
    else if (periods.lastN !== undefined || periods.since !== undefined || periods.range) {
      if (plan.rankBy !== "growth") return decline("A ranking of amounts covers one fiscal year. Ask for growth over several years, or name one year.", true);
      const [from, to] = periods.range ?? [periods.since ?? common - periods.lastN!, common];
      plan.years = span(from, to);
    } else if (named.length) plan.years = [fy(named[0]!)];
  } else {
    if (!tickers.length) {
      return decline(`Name a company, or ask which companies rank highest. ${covered}.`, true);
    }
    const whole = tokens.every((_, i) => periods.taken.has(i) || spans.some((s) => i >= s.from && i <= s.to &&
      (s.entry.kind === "company" || s.entry.kind === "overview" || s.entry.kind === "link" || s.entry.kind === "compare"))) ||
      (overview && !growths.length && !changes.length);
    const comparing = many && ranks.length > 0;
    const growing = growths.length > 0;
    let changing = changes.length > 0 || against;
    let extreme: "asc" | "desc" | undefined;

    if (ranks.length && !many) {
      if (growing || changing || cagr) return decline("Which year saw the largest rise or fall is not calculated. Ask for the figure's trend.", true,
        tickers[0] ? [`${nameOf(index, tickers[0])} revenue trend`, ...companySuggestions(index, tickers[0])] : undefined);
      if (words.has("size") && !measure) useRevenue("Size is read as revenue.");
      else if (!measure) return decline("Name the figure you want, such as revenue, net profit, gross margin or free cash flow.", true);
      if (named.length === 1 && !periods.range && periods.since === undefined) return decline("A highest or lowest year is found over several years, not within one.", true);
      extreme = lossWords && direction === "desc" ? "asc" : direction;
    }
    if (growing && changing) changing = false;
    // "did X or Y increase more" compares amounts of change.
    if (comparing && (growing || changing) && down) direction = direction === "asc" ? "desc" : "asc";
    // "the bigger loss" is the lower figure.
    else if (comparing && lossWords && direction === "desc" && !implied.length && !growing && !changing) direction = "asc";

    const made = tokens.some((t) => /^(make|makes|made)$/.test(t.norm)) &&
      tokens.some((t, i) => t.norm === "how" && tokens[i + 1]?.norm === "much");
    if (!measure && made && !growing && !cagr) {
      measure = "net_profit";
      result.notes.push("Money made is read as net profit.");
    }
    if (!measure) {
      if (growing || cagr) useRevenue("No figure was named, so this is revenue growth.");
      else if (comparing && words.has("size")) useRevenue("No figure was named, so revenue is used.");
      else if (whole && !ranks.length) useRevenue("No figure was named, so revenue is shown.");
      else return decline("Name the figure you want, such as revenue, net profit, gross margin or free cash flow.", true);
    }
    if (words.has("best") && many) return decline("Say whether you want the higher or the lower figure.", true);
    if ((growing && trend) || (yoy && (periods.lastN !== undefined || periods.since !== undefined || periods.range))) {
      return decline("Growth is calculated between two years, not as a series of yearly rates. Ask for the growth over a span, or for the figure's trend.", true,
        tickers[0] ? [`${nameOf(index, tickers[0])} revenue growth over the last 5 years`, `${nameOf(index, tickers[0])} revenue trend`] : undefined);
    }
    if ((growing || cagr) && named.length > 1 && !periods.range && periods.since === undefined) {
      const joined = linked("and").length > 0;
      if (named.length > 2 || joined) return decline("Name growth as one span, such as from FY2023 to FY2024.", true);
    }
    if (cagr && changing) return decline("Ask for the compound growth rate or the change, not both.", true);
    if ((changing || cagr) && trend) return decline("Ask for the change between two years, or for the trend.", true);
    const wrong = inCurrency(tickers);
    if (wrong) return decline(wrong);

    const series = trend || extreme !== undefined || has("ever") || periods.range !== undefined ||
      periods.since !== undefined || periods.lastN !== undefined || named.length > 1;
    let op: Operation;
    if (cagr) op = "cagr";
    else if (growing) op = many ? "compare" : "growth";
    else if (changing) op = "change";
    else if (series) op = "trend";
    else op = many ? "compare" : "value";
    if (comparing && op === "trend") return decline("Companies are ranked against each other for one year. Ask for their trends instead.", true);
    if (op === "trend" && linked("than").length) return decline("Ask for the comparison in one year, or for the trends.", true);
    if (op === "trend" && extreme === undefined && periods.lastN !== undefined && tokens.some((t, i) => t.norm === "how" && tokens[i + 1]?.norm === "much")) {
      return decline("Figures are not added across years. Ask for the figure over the last years to see each one.", true,
        [`${nameOf(index, tickers[0]!)} ${inSentence(measure!)} over the last ${periods.lastN} years`, `${nameOf(index, tickers[0]!)} revenue`]);
    }

    const unit = MEASURES[measure!].unit;
    if (op === "cagr" && unit !== "money" && unit !== "per_share" && unit !== "shares") {
      return decline(`A compound growth rate does not apply to ${inSentence(measure!)}. Ask for its trend instead.`, true,
        [`${nameOf(index, tickers[0]!)} revenue growth`, ...companySuggestions(index, tickers[0]!)]);
    }

    if (op === "cagr" && periods.lastN === undefined && periods.since === undefined && new Set(named).size === 1) {
      return decline("A compound growth rate needs a span of years, such as from FY2020 to FY2024.", true,
        [`${nameOf(index, tickers[0]!)} ${inSentence(measure!)} CAGR`, ...companySuggestions(index, tickers[0]!)]);
    }
    plan = { op, measure: measure!, tickers, years: [] };
    if (op === "compare" && growing) plan.rankBy = "growth";
    if ((op === "compare" || (many && (op === "change" || op === "cagr"))) && direction === "asc") plan.direction = "asc";
    if (extreme) plan.direction = extreme;
    else if (op === "trend" && has("ever") && lossWords) plan.direction = "asc";

    // One window for every company: up to the year the least current of them has filed.
    const latest = tickers.map((t) => latestOf(index, t));
    const end = op === "trend" ? Math.max(...latest) : Math.min(...latest);
    if (periods.ago !== undefined) {
      if (op === "trend" || op === "cagr") return decline("A year counted back from the latest works with a single figure. Name the fiscal years instead.", true);
      if (new Set(tickers.map(labelled)).size > 1) return decline("These companies label that year differently. Name the fiscal year instead.", true);
      const year = labelled(tickers[0]!);
      const behind = tickers.find((t) => year > latestOf(index, t));
      if (behind) return decline(`The data holds no ${nameOf(index, behind)} year that ended in ${calendar}. The latest is FY${latestOf(index, behind)}.`);
      if (year < minYear) return decline(`FY${year} is before the data starts.`);
      plan.years = [fy(year)];
      result.notes.push(`Read as FY${year}, the fiscal year that ended in ${calendar}.`);
    } else if (periods.lastN !== undefined) plan.limit = periods.lastN;
    else if (periods.since !== undefined) plan.years = span(periods.since, Math.max(end, periods.since));
    else if (periods.range) plan.years = span(...periods.range);
    else plan.years = named.map(fy);
    if ((op === "value" || (op === "compare" && !growing)) && plan.limit !== undefined) {
      plan.op = "trend";
      delete plan.direction;
    }
  }

  if (measureSpans.some((s) => /^profitab/.test(tokens[s.from]!.norm))) {
    result.also = [questionFor({ ...plan, measure: "net_profit" }, index)];
  }
  if (!isRank && count !== undefined) return decline("A number of companies only applies to a ranking.", true);
  result.plan = plan;
  return result;
}
