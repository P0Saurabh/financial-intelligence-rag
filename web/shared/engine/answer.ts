import type { Answer, CalcTrace, Citation, CompanyFile, CorpusIndex, MetricKey, Plan, ResultRow, Snapshot } from "../types.ts";
import type { Break, Corpus, Measure, Point } from "./contract.ts";
import { MEASURES, inSentence } from "./measures.ts";
import { D, fixed2, formatClose, formatCount, formatDate, formatValue, monthName } from "./format.ts";
import { breakBetween, breaksAcross, breaksFor, gapNotes, unseenFirstFilings, yearsBetween, yearsText } from "./breaks.ts";
import { questionFor } from "./question.ts";
import { BANKS, BANK_CASH_FLOW, growthOf, isFreeCash, isPerShare, outdated, pointOf, restatements, series, shortName, yearNumber } from "./calc.ts";
import { companySuggestions, genericSuggestions } from "./analyze.ts";
import { groupInfo, inGroup, type GroupInfo } from "./lexicon.ts";

const PLURAL = new Set<Measure>(["dividends_paid", "buybacks", "assets", "liabilities", "current_assets", "current_liabilities", "diluted_shares"]);
const PROFITS = new Set<Measure>(["net_profit", "operating_profit", "gross_profit", "eps_diluted"]);
const newestYear = (company: CompanyFile) => Object.keys(company.years).sort((a, b) => n(a) - n(b)).at(-1)!;

const possessive = (name: string) => (name.endsWith("'s") ? name : name.endsWith("s") ? `${name}'` : `${name}'s`);
const join = (parts: string[]) =>
  parts.length < 2 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const n = (year: string) => yearNumber(year);
const fy = (value: number) => `FY${value}`;

function say(value: string, measure: Measure, currency: string, digits = 1): string {
  const unit = MEASURES[measure].unit;
  if (digits > 1 && unit === "money") return formatClose(value, currency, digits);
  if (digits > 1 && unit === "shares") return `${formatCount(value, digits)} shares`;
  const text = formatValue(value, unit, currency, !(digits > 1 && unit === "percent"));
  return unit === "shares" ? `${text} shares` : text;
}
/** Decimals needed so that different values are not written as the same figure. */
function digitsFor(values: string[], measure: Measure): number {
  const clash = (digits: number) => values.some((a, i) => values.some((b, j) => j > i && !new D(a).eq(b) && say(a, measure, "USD", digits) === say(b, measure, "USD", digits)));
  return [1, 2, 3].find((digits) => !clash(digits)) ?? 3;
}

const percent = (value: Num | string, full = false) => formatValue(new D(value).toFixed(), "percent", undefined, !full);
const pointsOf = (value: Num | string, full = false) => `${percent(value, full).slice(0, -1)} points`;

/** Two different percentages that round to the same tenth are written in full. */
const needsFull = (values: string[]) =>
  values.some((a, i) => values.some((b, j) => j > i && !new D(a).eq(b) && percent(a) === percent(b)));

/** citation.restated already excludes pure stock splits; ignore differences under 0.05%. */
function meaningfulDifference(c: Citation): boolean {
  return Boolean(c.restated?.some((r) => {
    const base = new D(r.value);
    return base.isZero() || new D(c.value).minus(base).div(base).abs().gte("0.0005");
  }));
}

class Refusal extends Error {
  readonly suggestions: string[];
  constructor(reason: string, suggestions: string[]) {
    super(reason);
    this.suggestions = suggestions;
  }
}

class Sheet {
  rows: ResultRow[] = [];
  calculations: CalcTrace[] = [];
  private cites = new Map<string, Citation>();
  private warned = new Set<string>();
  /** Cautions that repeat for many years of one figure are written once, naming the years. */
  private yearly = new Map<string, { text: (years: string) => string; years: string[] }>();
  /** Said beside how the question was read, because they are not cautions about the figures. */
  notes: string[] = [];
  headline = "";
  suggestions: string[] = [];
  readonly companies = new Map<string, CompanyFile>();

  /** Net profit includes discontinued operations; revenue does not. Say so wherever it matters. */
  noteDiscontinued(measure: Measure) {
    const found = new Map<string, { company: CompanyFile; measure: Measure; years: Set<string> }>();
    for (const c of this.cites.values()) {
      if (c.measure !== "net_profit" && c.measure !== "eps_diluted") continue;
      const company = this.companies.get(c.ticker);
      if (!company?.discontinued?.[c.year]) continue;
      const key = `${c.ticker} ${c.measure}`;
      found.set(key, found.get(key) ?? { company, measure: c.measure, years: new Set() }).get(key)!.years.add(c.year);
    }
    const against = measure === "net_margin" ? ", which revenue leaves out" : "";
    for (const { company, measure: figure, years } of found.values()) {
      const start = `${shortName(company.name)} ${yearsText([...years])} ${inSentence(figure)} includes`;
      const amounts = [...years].map((y) => new D(company.discontinued![y]!.value));
      const losses = amounts.every((a) => a.isNegative());
      const only = amounts.length === 1 && figure === "net_profit" ? formatValue(amounts[0]!.abs().toFixed(), "money", company.currency) : "";
      const what = only ? (losses ? `a ${only} loss` : only) : losses ? "losses" : amounts.some((a) => a.isNegative()) ? "gains and losses" : "gains";
      this.warn(`${start} ${what} from discontinued operations${against}.`);
    }
  }

  get citations() { return [...this.cites.values()]; }
  get warnings() { return [...new Set([...this.warned, ...[...this.yearly.values()].map((w) => w.text(yearsText(w.years)))])]; }
  warnYear(key: string, year: string, text: (years: string) => string) {
    const entry = this.yearly.get(key) ?? { text, years: [] };
    entry.years.push(year);
    this.yearly.set(key, entry);
  }
  /** Later filings can recast some years and not others. A change across that is partly a change in what is counted. */
  noteBreaks(company: CompanyFile, measure: Measure, breaks: Break[]): boolean {
    const name = shortName(company.name);
    const pairs = (some: Break[], word: string) => {
      // A fourth is as short to name as to count.
      const more = some.length > 4 ? [`${some.length - 3} more times`] : [];
      return join([...some.slice(0, some.length > 4 ? 3 : 4).map((b) => `${word} ${b.from} and ${b.to}`), ...more]);
    };
    const unproven = breaks.filter((b) => !b.proven);
    const proven = breaks.filter((b) => b.proven);
    if (unproven.length) this.warnFirst(`No filing in the data reports ${name} ${inSentence(measure)} for ${pairs(unproven, "both")}, so it cannot be confirmed that these years count the same things.`);
    if (proven.length) this.warnFirst(`${name} ${inSentence(measure)} figures are not like for like across this period. Later filings changed some years and not others, ${pairs(proven, "between")}, so part of the difference may be a change in what is counted.`);
    return proven.length > 0;
  }
  /** Say which years inside a period have no figure, and why, so that a line across them is not read as data. */
  noteGaps(company: CompanyFile, measure: Measure, shown: string[], last: string) {
    const to = n(last) < n(newestYear(company)) ? last : newestYear(company);
    const gaps = gapNotes(company, measure, yearsBetween(shown[0]!, to));
    for (const gap of [...gaps].reverse()) this.warnFirst(gap);
    return gaps.length > 0;
  }
  note(text: string) {
    this.notes.push(text);
    this.warn(text);
  }
  warn(text: string) { this.warned.add(text); }
  /** For a caution that bears on the headline itself. */
  warnFirst(text: string) { this.warned = new Set([text, ...this.warned]); }

  /** Register a citation and return the id under which it is stored. */
  cite(citation: Citation): string {
    let id = citation.id;
    const existing = this.cites.get(id);
    if (existing && (existing.accn !== citation.accn || existing.value !== citation.value)) id = `${id}:${citation.accn}`;
    this.cites.set(id, id === citation.id ? citation : { ...citation, id });
    return id;
  }

  trace(trace: CalcTrace, ids: string[]) {
    this.calculations.push({ ...trace, inputs: ids });
  }

  add(point: Point): string[] {
    const ids = point.citations.map((c) => this.cite(c));
    if (point.trace) this.trace(point.trace, ids);
    for (const c of point.citations) {
      if (meaningfulDifference(c)) {
        this.warnYear(`${c.ticker} ${c.measure}`, c.year, (years) => `${shortName(c.company)} ${years} ${inSentence(c.measure)} appears with different values in different filings. The citation lists each one.`);
      }
    }
    if (point.note) {
      const company = point.citations[0] ? shortName(point.citations[0].company) : "";
      if (point.note.startsWith("Adjusted for")) {
        this.warn(`${company} per share figures are adjusted for stock splits. Citations show the values as filed.`);
      } else if (company) this.warnYear(`${company} ${point.note}`, point.year, (years) => `${company} ${years}: ${point.note}`);
      else this.warn(point.note);
    }
    return ids;
  }

  row(company: CompanyFile, measure: Measure, point: Point, ids: string[], extra: Partial<ResultRow> = {}) {
    const unit = MEASURES[measure].unit;
    this.rows.push({
      ticker: company.ticker, company: company.name, year: point.year, periodEnd: point.end, value: point.value,
      unit, currency: unit === "money" || unit === "per_share" ? company.currency : undefined,
      citationIds: ids, ...(point.note ? { note: point.note } : {}), ...extra,
    });
  }
}

/** Years behind the company's newest filing after which a figure no longer describes the company today. */
const OLD = 2;
function refuseOld(company: CompanyFile, measure: Measure, year: string, index: CorpusIndex) {
  if (n(newestYear(company)) - n(year) <= OLD) return;
  const name = shortName(company.name);
  const asked = questionFor({ op: "value", measure, tickers: [company.ticker], years: [year] }, index);
  throw new Refusal(`The data has no ${name} ${inSentence(measure)} after ${year}, so there is no current figure to give. Name the year to see it.`, [asked, ...fallbackSuggestions(company)]);
}

/** Suggestions are offered only when this company's figures can actually answer them. */
function available(company: CompanyFile, options: [Measure, "value" | "trend" | "growth", string][]): string[] {
  const name = shortName(company.name);
  return options.filter(([measure, kind]) => {
    const latest = latestYear(company, measure);
    if (!latest || n(newestYear(company)) - n(latest) > OLD || pointOf(company, measure, latest).value === null) return false;
    if (kind === "value") return true;
    if (kind === "trend") return recentYears(company, measure, 2).length === 2;
    const before = fy(n(latest) - 1);
    return Boolean(company.years[before]) && growthOf(company, measure, before, latest).percent !== null;
  }).map(([, , text]) => `${name} ${text}`);
}

function fallbackSuggestions(company: CompanyFile): string[] {
  return available(company, [
    ["revenue", "value", "revenue"], ["net_margin", "value", "net margin"],
    ["net_profit", "trend", "net profit over the last 5 years"], ["return_on_equity", "value", "return on equity"],
  ]).slice(0, 3);
}

function missingReason(company: CompanyFile, measure: Measure, year?: string): string {
  const name = shortName(company.name);
  const label = inSentence(measure);
  if (BANKS.has(company.ticker) && (measure === "gross_margin" || measure === "gross_profit" || measure === "cost_of_revenue")) {
    return `${name} is a bank. Banks do not report cost of revenue, so ${label} does not exist for them.`;
  }
  if (BANKS.has(company.ticker) && isFreeCash(measure)) return `${name} is a bank. ${BANK_CASH_FLOW}`;
  const inputs = MEASURES[measure].inputs ?? [measure as MetricKey];
  const has = (metric: MetricKey) => year ? Boolean(company.facts[metric]?.[year]) : Object.keys(company.facts[metric] ?? {}).length > 0;
  const missing = inputs.filter((m) => !has(m) && !(m === "gross_profit" && has("cost_of_revenue")));
  const when = year ? ` for ${year}` : " in the filings covered";
  if (missing.length) return `${name} does not report ${join(missing.map(inSentence))}${when}, so ${label} is not available.`;
  const note = year ? pointOf(company, measure, year).note : undefined;
  if (note && /equity is negative/.test(note)) return `${name} ${label}${when} is not meaningful, because equity was zero or negative.`;
  return note ? `${name} ${label}${when} is not meaningful. ${note}` : `${sentence(label)} is not available for ${name}${when}.`;
}

function refuseMissing(company: CompanyFile, measure: Measure, year?: string): never {
  throw new Refusal(missingReason(company, measure, year), fallbackSuggestions(company));
}

function coverage(company: CompanyFile, year: string) {
  if (company.years[year]) return;
  const years = Object.keys(company.years).sort((a, b) => n(a) - n(b));
  const name = shortName(company.name);
  throw new Refusal(`${name} figures cover ${years[0]} to ${years.at(-1)}. ${year} is not available.`, fallbackSuggestions(company));
}

function availableYears(company: CompanyFile, measure: Measure): string[] {
  const years = series(company, measure).map((p) => p.year);
  if (!years.length) refuseMissing(company, measure);
  return years;
}

/** The latest year to show. A newest year with a meaningless ratio is reported as such, not skipped. */
function latestYear(company: CompanyFile, measure: Measure): string | undefined {
  const newest = Object.keys(company.years).sort((a, b) => n(a) - n(b)).at(-1);
  if (newest && pointOf(company, measure, newest).note?.includes("negative")) return newest;
  return recentYears(company, measure, 1)[0];
}

/** Up to `count` of the newest years with a value, without computing the whole series. */
function recentYears(company: CompanyFile, measure: Measure, count: number): string[] {
  const out: string[] = [];
  const years = Object.keys(company.years).sort((a, b) => n(b) - n(a));
  for (let i = 0; i < years.length && out.length < count; i++) {
    if (pointOf(company, measure, years[i]!).value !== null) out.push(years[i]!);
  }
  return out;
}

function valueAnswer(sheet: Sheet, plan: Plan, company: CompanyFile, index: CorpusIndex) {
  const name = shortName(company.name);
  const measure = plan.measure;
  let year = plan.years.at(-1);
  if (year) coverage(company, year);
  else {
    year = latestYear(company, measure) ?? refuseMissing(company, measure);
    const newest = Object.keys(company.years).sort((a, b) => n(a) - n(b)).at(-1)!;
    refuseOld(company, measure, year, index);
    if (year !== newest) sheet.warnFirst(`The data has no ${name} ${inSentence(measure)} after ${year}, although ${newest} has been filed.`);
  }
  const point = pointOf(company, measure, year);
  if (point.value === null) refuseMissing(company, measure, year);
  sheet.row(company, measure, point, sheet.add(point));
  const verb = PLURAL.has(measure) ? "were" : "was";
  const before = fy(n(year) - 1);
  const start = (digits = 1) => `${possessive(name)} ${inSentence(measure)} ${verb} ${say(point.value!, measure, company.currency, digits)} in ${year}`;
  let headline = start();
  const broken = company.years[before] ? breakBetween(company, measure, before, year) : null;
  if (broken) {
    // The two latest values count different things, so no "up" or "down" is taken from them.
    const pair = growthOf(company, measure, before, year);
    if (pair.likeForLike && pair.from.value !== null && pair.to.value !== null) {
      const ids = [...pair.from.citations, ...pair.to.citations].map((c) => sheet.cite(c));
      const filing = pair.to.citations[0]!;
      const unit = MEASURES[measure].unit;
      if (pair.trace && unit !== "percent" && unit !== "ratio") sheet.trace(pair.trace, ids);
      const digits = digitsFor([pair.from.value, pair.to.value], measure);
      const [a, b] = [pair.from.value, pair.to.value].map((v) => say(v, measure, company.currency, digits));
      const moved = new D(pair.to.value).cmp(pair.from.value);
      headline += `, as last reported. The ${filing.form} that reports both years shows ${moved > 0 ? "a rise" : moved < 0 ? "a fall" : "no change"} from ${a} in ${before} to ${b} in ${year}`;
      sheet.warnFirst(`${year} was reported on more than one basis. ${say(point.value, measure, company.currency)} is the latest, and it cannot be set against the ${before} figure. The ${filing.form} filed ${formatDate(filing.filed)} reports both years on one basis.`);
    } else sheet.warnFirst(`No change from ${before} is given. ${broken.reason}`);
  } else if (company.years[before]) {
    const pair = growthOf(company, measure, before, year);
    const previous = pair.to.value === point.value && pair.from.value !== null ? pair.from : pointOf(company, measure, before);
    if (previous.value !== null) {
      const ids = previous.citations.map((c) => sheet.cite(c));
      if (previous === pair.from && pair.trace) {
        const unit = MEASURES[measure].unit;
        if (unit !== "percent" && unit !== "ratio") sheet.trace(pair.trace, [...ids, ...pair.to.citations.map((c) => sheet.cite(c))]);
      }
      const order = new D(point.value).cmp(previous.value);
      const digits = digitsFor([point.value, previous.value], measure);
      headline = `${start(digits)}, ${order > 0 ? "up from" : order < 0 ? "down from" : "unchanged from"} ${say(previous.value, measure, company.currency, digits)} in ${before}`;
    }
  }
  sheet.headline = `${headline}.`;
}

function debtTagWarning(sheet: Sheet, measure: Measure) {
  if (!(MEASURES[measure].inputs ?? [measure]).includes("long_term_debt")) return;
  const debt = sheet.citations.filter((c) => c.measure === "long_term_debt");
  if (new Set(debt.map((c) => c.ticker)).size > 1 && new Set(debt.map((c) => c.tag)).size > 1) {
    sheet.warn("These debt figures come from different XBRL tags. Some include the current portion of long-term debt and others do not, so compare with care.");
  }
}

function trendAnswer(sheet: Sheet, plan: Plan, companies: CompanyFile[]) {
  const measure = plan.measure;
  const extreme = plan.direction === "desc" ? "highest" : plan.direction === "asc" ? "lowest" : undefined;
  const parts: { name: string; company: CompanyFile; points: Point[]; from: Point; to: Point; high: Point; low: Point; currency: string; broken: boolean }[] = [];
  // Several companies are shown over the same years, up to the latest one they have all filed.
  const ends = companies.filter((c) => series(c, measure).length).map((c) => n(newestYear(c)));
  const shared = companies.length > 1 && !plan.years.length && !extreme && ends.length
    ? Math.min(...ends.filter((y) => y >= Math.max(...ends) - 2)) : undefined;
  if (shared !== undefined) {
    const ahead = companies.filter((c) => c.years[fy(shared + 1)]).map((c) => shortName(c.name));
    if (ahead.length) sheet.warn(`Every company is shown up to FY${shared}, the latest year they have all filed. ${join(ahead)} ${ahead.length === 1 ? "has" : "have"} also filed FY${shared + 1}.`);
  }
  for (const company of companies) {
    let points = series(company, measure);
    if (shared !== undefined) points = points.filter((p) => n(p.year) <= shared);
    if (!points.length) {
      if (companies.length === 1) refuseMissing(company, measure);
      sheet.warn(missingReason(company, measure));
      continue;
    }
    const name = shortName(company.name);
    const newest = shared === undefined ? newestYear(company) : fy(shared);
    const latest = points.at(-1)!.year;
    // "The last N years" are the N fiscal years up to the latest one, gaps and all.
    if (plan.years.length) points = points.filter((p) => plan.years.includes(p.year));
    else if (plan.limit) points = points.filter((p) => n(p.year) > n(newest) - plan.limit!);
    else if (!extreme) points = points.slice(-10);
    if (!points.length) {
      if (plan.years.length) coverage(company, plan.years[0]!);
      const reason = plan.years.length ? missingReason(company, measure, plan.years[0])
        : `${name} has no ${inSentence(measure)} in the last ${plan.limit} years. The latest is ${latest}.`;
      if (companies.length === 1) throw new Refusal(reason, fallbackSuggestions(company));
      sheet.warn(reason);
      continue;
    }
    if (plan.years.length && n(points[0]!.year) > n(plan.years[0]!)) {
      sheet.warn(`${name} figures for this measure start at ${points[0]!.year}.`);
    }
    if (plan.limit && points.length < plan.limit && !plan.years.length && n(points[0]!.year) > n(newest) - plan.limit + 1) {
      sheet.warn(`Only ${points.length} of the last ${plan.limit} years are available for ${name}.`);
    }
    const wantedEnd = plan.years.at(-1) ?? newest;
    const explained = sheet.noteGaps(company, measure, points.map((p) => p.year), wantedEnd);
    if (!explained && points.at(-1)!.year === latest && n(latest) < Math.min(n(wantedEnd), n(newest))) {
      sheet.warn(`The latest ${inSentence(measure)} available for ${name} is ${latest}.`);
    }
    for (const point of points) sheet.row(company, measure, point, sheet.add(point));
    const furthest = (sign: number) => points.reduce((a, b) => (new D(b.value!).cmp(a.value!) === sign ? b : a));
    const [high, low] = [furthest(1), furthest(-1)];
    const broken = sheet.noteBreaks(company, measure, Object.values(breaksFor(company, measure, points.map((p) => p.year))));
    parts.push({ name, company, points, from: points[0]!, to: points.at(-1)!, high, low, currency: company.currency, broken });
  }
  if (!parts.length) throw new Refusal(`None of these companies report ${inSentence(measure)}.`, []);
  if (MEASURES[measure].unit === "money" && new Set(parts.map((p) => p.currency)).size > 1) {
    sheet.warn("These companies report in different currencies. No conversion is done, so the amounts are not comparable.");
  }
  debtTagWarning(sheet, measure);
  if (parts.length > 1) {
    const last = parts[0]!.points.filter((p) => parts.every((other) => other.points.some((q) => q.year === p.year))).at(-1)?.year;
    periodWarnings(sheet, parts.map((p) => ({ company: p.company, point: p.points.find((q) => q.year === last) ?? p.to })), 100);
  }
  const text = (p: (typeof parts)[number], point: Point) =>
    say(point.value!, measure, p.currency, digitsFor((parts.length > 1 ? [p.from, p.to] : [p.from, p.to, p.high, p.low]).map((x) => x.value!), measure));
  if (parts.length === 1) {
    const p = parts[0]!;
    if (p.from.year === p.to.year) {
      sheet.headline = `${possessive(p.name)} ${inSentence(measure)} ${PLURAL.has(measure) ? "were" : "was"} ${text(p, p.from)} in ${p.from.year}.`;
      return;
    }
    if (extreme) {
      sheet.headline = `${possessive(p.name)} ${extreme} ${inSentence(measure)} from ${p.from.year} to ${p.to.year} was ${text(p, extreme === "lowest" ? p.low : p.high)}, in ${(extreme === "lowest" ? p.low : p.high).year}.`;
      return;
    }
    // A figure that reads the same as either end adds nothing.
    const between = (["high", "low"] as const).filter((k) => text(p, p[k]) !== text(p, p.from) && text(p, p[k]) !== text(p, p.to));
    const peak = between.length ? `, with ${join(between.map((k) => `a ${k} of ${text(p, p[k])} in ${p[k].year}`))}` : "";
    sheet.headline = `${possessive(p.name)} ${inSentence(measure)} went from ${text(p, p.from)} in ${p.from.year} to ${text(p, p.to)} in ${p.to.year}${peak}.${p.broken ? NOT_ALIKE : ""}`;
  } else {
    // The span goes first, and only a company that covers a different one repeats its own.
    const [from, to] = [parts.map((p) => p.from.year).sort()[0]!, parts.map((p) => p.to.year).sort().at(-1)!];
    const each = parts.map((p) => {
      const own = p.from.year === from && p.to.year === to ? "" : p.from.year === p.to.year ? ` (${p.to.year} only)` : ` (${p.from.year} to ${p.to.year})`;
      return `${p.name} ${p.from.year === p.to.year ? text(p, p.to) : `${text(p, p.from)} to ${text(p, p.to)}`}${own}`;
    });
    sheet.headline = `${sentence(inSentence(measure))}, ${from === to ? from : `${from} to ${to}`}: ${each.join(", ")}.${notAlike(parts.filter((p) => p.broken).map((p) => p.name))}`;
  }
}

const NOT_ALIKE = " These years are not like for like.";
const notAlike = (names: string[]) => (names.length ? ` The years are not like for like for ${join(names)}.` : "");

/** Of two, one is higher; only of three or more is one the highest. */
const extreme = (low: boolean, count: number) => (count > 2 ? (low ? "lowest" : "highest") : low ? "lower" : "higher");

interface Movement {
  company: CompanyFile;
  from: Point;
  to: Point;
  /** The number reported for this operation. Null when a percentage is not meaningful. */
  result: string | null;
  unit: CalcTrace["unit"];
  ids: string[];
  percent: string | null;
  /** The years at each end count different things. */
  broken?: boolean;
}

function resolveSpan(sheet: Sheet, plan: Plan, company: CompanyFile): [string, string] {
  const name = shortName(company.name);
  const years = availableYears(company, plan.measure);
  const newest = years.at(-1)!;
  /** The first year with a figure on or after the one asked for, never an earlier one. */
  const startAt = (wanted: string) => {
    if (years.includes(wanted)) return wanted;
    const later = years.find((y) => n(y) > n(wanted)) ?? newest;
    sheet.warn(`${name} has no ${inSentence(plan.measure)} for ${wanted}, so the period starts at ${later} and is shorter than asked.`);
    return later;
  };
  let from: string;
  let to: string;
  if (plan.years.length >= 2) {
    from = plan.years[0]!;
    to = plan.years.at(-1)!;
    if (n(to) > n(newest)) {
      if (n(to) - n(newest) === 1) sheet.warn(`The latest year available for ${name} is ${newest}.`);
      to = newest;
    }
    if (plan.years.length > 2) from = startAt(from);
  } else if (plan.years.length === 1) {
    to = plan.years[0]!;
    from = fy(n(to) - 1);
  } else {
    to = newest;
    const companyNewest = newestYear(company);
    if (n(newest) < n(companyNewest)) sheet.warn(`The latest ${inSentence(plan.measure)} available for ${name} is ${newest}.`);
    if (plan.limit !== undefined) from = startAt(fy(n(companyNewest) - plan.limit));
    else from = plan.op === "cagr" ? startAt(fy(n(to) - 5)) : fy(n(to) - 1);
  }
  for (const year of [from, to]) {
    coverage(company, year);
    if (!years.includes(year)) refuseMissing(company, plan.measure, year);
  }
  if (from === to) throw new Refusal(`A change needs two different years, and only ${to} is available for ${name}.`, fallbackSuggestions(company));
  return [from, to];
}

function movement(sheet: Sheet, plan: Plan, company: CompanyFile, index: CorpusIndex): Movement {
  const measure = plan.measure;
  const info = MEASURES[measure];
  const name = shortName(company.name);
  const [from, to] = resolveSpan(sheet, plan, company);
  const stale = !plan.years.length && n(to) < n(newestYear(company)) - 1;
  if (stale && plan.tickers.length > 1) {
    throw new Refusal(`${name} ${inSentence(measure)} was last reported for ${to}, more than a year behind its latest report, so it is left out.`, fallbackSuggestions(company));
  }
  if (!plan.years.length) refuseOld(company, measure, to, index);
  const refuse = (reason: string): never => {
    throw new Refusal(reason, fallbackSuggestions(company));
  };

  if (plan.op === "cagr") {
    const start = pointOf(company, measure, from);
    const end = pointOf(company, measure, to);
    const a = new D(start.value!);
    const b = new D(end.value!);
    if (a.lte(0) || b.lte(0)) refuse(`${name} ${inSentence(measure)} is zero or negative in ${a.lte(0) ? from : to}, so a compound growth rate is not meaningful.`);
    const periods = n(to) - n(from);
    const percent = fixed2(b.div(a).pow(new D(1).div(periods)).minus(1).times(100));
    const ids = [...sheet.add(start), ...sheet.add(end)];
    sheet.trace({
      label: `${name} ${inSentence(measure)} compound annual growth, ${from} to ${to}`,
      formula: "((later ÷ earlier) ^ (1 ÷ years) − 1) × 100",
      substituted: `((${formatValue(end.value!, info.unit, company.currency, false)} ÷ ${formatValue(start.value!, info.unit, company.currency, false)}) ^ (1 ÷ ${periods}) − 1) × 100`,
      result: percent, unit: "percent", inputs: [],
    }, ids);
    if ([...start.citations, ...end.citations].some(meaningfulDifference)) {
      sheet.warn(`Filings disagree on an endpoint of the ${name} period. The latest filed figures are used.`);
    }
    const breaks = breaksAcross(company, measure, from, to);
    const broken = sheet.noteBreaks(company, measure, breaks);
    if (breaks.length) {
      // The longest stretch that does count the same thing is worth offering.
      const cuts = [n(from), ...breaks.map((b) => n(b.to)), n(to) + 1];
      const runs = cuts.slice(1).map((next, i) => [cuts[i]!, next - 1] as const).sort((x, y) => (y[1] - y[0]) - (x[1] - x[0]));
      const [first, last] = runs[0]!;
      if (last - first >= 2 && plan.tickers.length === 1) {
        sheet.suggestions.push(questionFor({ op: "cagr", measure, tickers: [company.ticker], years: Array.from({ length: last - first + 1 }, (_, i) => fy(first + i)) }, index));
      }
    }
    return { company, from: start, to: end, result: percent, unit: "percent", ids, percent, broken };
  }

  const pair = growthOf(company, measure, from, to);
  if (pair.from.value === null || pair.to.value === null) refuseMissing(company, measure, pair.from.value === null ? from : to);
  const isRatio = info.unit === "percent" || info.unit === "ratio";
  // From or to a loss, a percentage would mislead. The two amounts still answer the question.
  const loss = new D(pair.from.value).lt(0) || new D(pair.to.value).lt(0);
  if (!isRatio && plan.op !== "change" && pair.percent === null && !loss) refuse(`${name}: ${pair.note}`);
  const fromValue = pair.from.value!;
  const toValue = pair.to.value!;
  const ids = [...sheet.add(pair.from), ...sheet.add(pair.to)];
  const across = breaksAcross(company, measure, from, to);
  const broken = sheet.noteBreaks(company, measure, across);
  if (pair.note && pair.percent !== null && !across.length) sheet.warn(`${name}: ${pair.note}`);
  const difference = new D(toValue).minus(fromValue);
  const differenceText = isRatio ? fixed2(difference) : difference.toFixed();
  const show = (v: string) => formatValue(v, info.unit, company.currency, false);
  if (isRatio || plan.op === "change") {
    sheet.trace({
      label: `${name} change in ${inSentence(measure)}, ${from} to ${to}`,
      formula: info.unit === "percent" ? "later − earlier, in percentage points" : "later − earlier",
      substituted: `${show(toValue)} − ${show(fromValue)}`,
      result: differenceText, unit: info.unit === "percent" ? "points" : info.unit,
      currency: info.unit === "money" || info.unit === "per_share" ? company.currency : undefined,
      inputs: [],
    }, ids);
  }
  if (!isRatio && pair.trace) sheet.trace(pair.trace, ids);
  const usePercent = !isRatio && plan.op !== "change";
  return {
    company, from: pair.from, to: pair.to, ids, broken, percent: isRatio ? null : pair.percent,
    result: usePercent ? pair.percent : differenceText,
    unit: usePercent || info.unit === "percent" ? (isRatio ? "points" : "percent") : info.unit,
  };
}

/** "a profit of $3.0B" or "a loss of $1.2B", for a figure that changed sign. */
function swing(measure: Measure, m: Movement): string {
  const currency = m.company.currency;
  if (PROFITS.has(measure) && new D(m.from.value!).lt(0) && new D(m.to.value!).lt(0)) {
    const [a, b] = [new D(m.from.value!).abs(), new D(m.to.value!).abs()];
    const what = measure === "eps_diluted" ? "diluted loss per share" : inSentence(measure).replace("profit", "loss");
    const digits = digitsFor([m.from.value!, m.to.value!], measure);
    return `${possessive(shortName(m.company.name))} ${what} ${b.lt(a) ? "narrowed" : b.gt(a) ? "widened" : "held"} from ${say(a.toFixed(), measure, currency, digits)} in ${m.from.year} to ${say(b.toFixed(), measure, currency, digits)} in ${m.to.year}`;
  }
  const side = (value: string) => {
    if (!PROFITS.has(measure)) return say(value, measure, currency);
    const amount = new D(value);
    return `${amount.isNegative() ? "a loss" : "a profit"} of ${say(amount.abs().toFixed(), measure, currency)}`;
  };
  return `${possessive(shortName(m.company.name))} ${inSentence(measure)} went from ${side(m.from.value!)} in ${m.from.year} to ${side(m.to.value!)} in ${m.to.year}`;
}

function movementHeadline(plan: Plan, m: Movement): string {
  if (m.result === null) return `${swing(plan.measure, m)}, so a percentage is not meaningful.`;
  const measure = plan.measure;
  const info = MEASURES[measure];
  const name = possessive(shortName(m.company.name));
  const currency = m.company.currency;
  const label = inSentence(measure);
  const digits = digitsFor([m.from.value!, m.to.value!], measure);
  const span = `from ${say(m.from.value!, measure, currency, digits)} in ${m.from.year} to ${say(m.to.value!, measure, currency, digits)} in ${m.to.year}`;
  const direction = new D(m.result).cmp(0);
  const magnitude = new D(m.result).abs();
  if (plan.op === "cagr") {
    return `${name} ${label} ${direction < 0 ? "shrank" : "grew"} at a compound annual rate of ${percent(magnitude)} from ${m.from.year} to ${m.to.year}.`;
  }
  if (info.unit === "percent" || info.unit === "ratio") {
    if (direction === 0) return `${name} ${label} was unchanged ${span}.`;
    const by = info.unit === "percent" ? pointsOf(magnitude) : magnitude.toFixed(2);
    return `${name} ${label} ${direction > 0 ? "rose" : "fell"} ${by}, ${span}.`;
  }
  const verb = direction > 0 ? (plan.op === "change" ? "rose" : "grew") : "fell";
  if (direction === 0) return `${name} ${label} did not change, ${span}.`;
  if (plan.op === "change") {
    const share = m.percent === null ? "" : ` (${percent(new D(m.percent).abs())})`;
    return `${name} ${label} ${verb} by ${say(magnitude.toFixed(), measure, currency)}${share}, ${span}.`;
  }
  return `${name} ${label} ${verb} ${percent(magnitude)} ${span}.`;
}

function periodWarnings(sheet: Sheet, entries: { company: CompanyFile; point: Point }[], from = 10) {
  const times = entries.map((e) => Date.parse(e.point.end)).filter((t) => !Number.isNaN(t));
  if (times.length < 2) return;
  const days = (Math.max(...times) - Math.min(...times)) / 86_400_000;
  if (days <= from) return;
  const ends = entries.map((e) => `${shortName(e.company.name)} ${e.point.year} ended ${formatDate(e.point.end)}`).join(", ");
  sheet.warn(days > 100
    ? `The periods compared end more than three months apart: ${ends}.`
    : `The periods compared end on different dates: ${ends}.`);
}

function movementAnswer(sheet: Sheet, plan: Plan, companies: CompanyFile[], index: CorpusIndex) {
  const measure = plan.measure;
  const info = MEASURES[measure];
  const moves: Movement[] = [];
  for (const company of companies) {
    try {
      moves.push(movement(sheet, plan, company, index));
    } catch (error) {
      if (!(error instanceof Refusal) || companies.length === 1) throw error;
      sheet.warn(error.message);
    }
  }
  if (companies.length === 1) {
    const m = moves[0]!;
    sheet.row(m.company, measure, m.from, m.from.citations.map((c) => c.id));
    sheet.row(m.company, measure, m.to, m.to.citations.map((c) => c.id));
    sheet.headline = `${movementHeadline(plan, m)}${m.broken ? NOT_ALIKE : ""}`;
    return;
  }
  if (moves.length < 2) throw new Refusal(`Fewer than two of these companies have the figures needed to compare ${inSentence(measure)}. ${sheet.warnings.join(" ")}`, []);
  const isRatio = info.unit === "percent" || info.unit === "ratio";
  if (plan.op === "change" && (info.unit === "money" || info.unit === "per_share") && new Set(moves.map((m) => m.company.currency)).size > 1) {
    throw new Refusal("These companies report in different currencies, so amounts of change cannot be compared. Compare growth percentages instead.", []);
  }
  const low = plan.direction === "asc";
  const rank = (a: Movement, b: Movement) => a.result === null ? (b.result === null ? 0 : 1) : b.result === null ? -1
    : (low ? new D(a.result).cmp(b.result) : new D(b.result).cmp(a.result));
  moves.sort(rank);
  for (const m of moves) {
    sheet.rows.push({
      ticker: m.company.ticker, company: m.company.name, fromYear: m.from.year, year: m.to.year, periodEnd: m.to.end, value: m.result, unit: m.unit,
      currency: m.unit === "money" || m.unit === "per_share" ? m.company.currency : undefined,
      citationIds: m.ids,
      note: `${m.from.year}: ${say(m.from.value!, measure, m.company.currency)}, ${m.to.year}: ${say(m.to.value!, measure, m.company.currency)}`,
    });
  }
  const what = plan.op === "cagr" ? `compound annual growth in ${inSentence(measure)}`
    : isRatio || plan.op === "change" ? `change in ${inSentence(measure)}` : `${inSentence(measure)} growth`;
  const full = /^(percent|points)$/.test(moves[0]!.unit) && needsFull(moves.flatMap((m) => m.result ?? []));
  const amount = (m: Movement) => {
    if (m.result === null) return "no percentage";
    if (plan.op !== "cagr" && info.unit === "percent") return pointsOf(m.result, full);
    if (m.unit === "percent") return percent(m.result, full);
    return say(m.result, measure, m.company.currency);
  };
  const measured = moves.filter((m) => m.result !== null);
  const swung = moves.filter((m) => m.result === null).map((m) => `${swing(measure, m)}.`);
  const periods = new Set(measured.map((m) => `${m.from.year} to ${m.to.year}`));
  const when = (m: Movement) => (periods.size > 1 ? ` (${m.from.year} to ${m.to.year})` : "");
  const [first, ...rest] = measured;
  const span = periods.size === 1 ? `, ${[...periods][0]}` : "";
  let lead = "";
  if (first && rest.length) {
    lead = `${shortName(first.company.name)} had the ${extreme(low, measured.length)} ${what} at ${amount(first)}${when(first)}, ${low ? "below" : "ahead of"} ${join(rest.map((m) => `${shortName(m.company.name)} at ${amount(m)}${when(m)}`))}${span}.`;
  } else if (first) lead = `${possessive(shortName(first.company.name))} ${what} was ${amount(first)}${span}.`;
  sheet.headline = `${[lead, ...swung].filter(Boolean).join(" ")}${notAlike(moves.filter((m) => m.broken).map((m) => shortName(m.company.name)))}`;
  periodWarnings(sheet, moves.map((m) => ({ company: m.company, point: m.to })));
  debtTagWarning(sheet, measure);
}

function compareAnswer(sheet: Sheet, plan: Plan, companies: CompanyFile[], suggest: string[]) {
  const measure = plan.measure;
  const info = MEASURES[measure];
  if ((info.unit === "money" || info.unit === "per_share") && new Set(companies.map((c) => c.currency)).size > 1) {
    const names = companies.map((c) => `${shortName(c.name)} reports in ${c.currency}`);
    throw new Refusal(`${join(names)}. Amounts in different currencies are not compared because no conversion is done. Ratios and growth rates can be compared.`, suggest);
  }
  const entries = companies.map((company) => {
    const year = plan.years.at(-1) ?? latestYear(company, measure);
    const point: Point = year ? pointOf(company, measure, year) : { year: "", end: "", value: null, citations: [] };
    if (point.value === null) sheet.warn(missingReason(company, measure, year));
    else if (!plan.years.length && n(point.year) < n(newestYear(company)) - 1) {
      sheet.warn(`${shortName(company.name)} ${inSentence(measure)} was last reported for ${point.year}, more than a year behind its latest report, so it is left out.`);
      return { company, point: { ...point, value: null, citations: [], trace: undefined, note: undefined } };
    }
    return { company, point };
  });
  const usable = entries.filter((e) => e.point.value !== null);
  if (usable.length < 2) {
    throw new Refusal(`Fewer than two of these companies can be compared on ${inSentence(measure)}. ${sheet.warnings.join(" ")}`,
      companies.flatMap((c) => fallbackSuggestions(c).slice(0, 1)).slice(0, 3));
  }
  const low = plan.direction === "asc";
  usable.sort((a, b) => (low ? new D(a.point.value!).cmp(b.point.value!) : new D(b.point.value!).cmp(a.point.value!)));
  for (const e of [...usable, ...entries.filter((e) => e.point.value === null)]) {
    sheet.row(e.company, measure, e.point, sheet.add(e.point));
  }
  periodWarnings(sheet, usable);
  debtTagWarning(sheet, measure);
  const years = new Set(usable.map((e) => e.point.year));
  const when = (e: (typeof usable)[number]) => (years.size > 1 ? ` (${e.point.year})` : "");
  const digits = digitsFor(usable.map((e) => e.point.value!), measure);
  const amount = (e: (typeof usable)[number]) => say(e.point.value!, measure, e.company.currency, digits);
  const [first, ...rest] = usable;
  sheet.headline = `${shortName(first!.company.name)} had the ${extreme(low, usable.length)} ${inSentence(measure)} at ${amount(first!)}${years.size === 1 ? ` in ${first!.point.year}` : when(first!)}, ${low ? "below" : "ahead of"} ${join(rest.map((e) => `${shortName(e.company.name)} at ${amount(e)}${when(e)}`))}.`;
}

type Num = InstanceType<typeof D>;

function snapshotValue(ticker: string, values: Partial<Record<MetricKey, string>>, measure: Measure): Num | null {
  if (isFreeCash(measure) && BANKS.has(ticker)) return null;
  const get = (m: MetricKey) => {
    if (values[m] !== undefined) return new D(values[m]!);
    if (m === "gross_profit" && values.revenue !== undefined && values.cost_of_revenue !== undefined) {
      return new D(values.revenue).minus(values.cost_of_revenue);
    }
    return null;
  };
  const info = MEASURES[measure];
  if (!info.inputs) return get(measure as MetricKey);
  const parts = info.inputs.map(get);
  if (parts.some((p) => p === null)) return null;
  const [a, b, c] = parts as Num[];
  if (measure === "free_cash_flow") return a!.minus(b!.abs());
  if (measure === "fcf_margin") return c!.gt(0) ? a!.minus(b!.abs()).div(c!).times(100) : null;
  if (b!.lte(0)) return null;
  return info.unit === "percent" ? a!.div(b!).times(100) : a!.div(b!);
}

interface Candidate { ticker: string; score: Num; from?: string; to: string }

/** The figures of one company that a ranking reads. */
interface Source {
  ticker: string;
  years: string[];
  /** The date a fiscal year ended. */
  end(year: string): string;
  value(year: string): Num | null;
  /** Percentage change, or change in points for a ratio. "none" when a percentage means nothing. */
  growth(from: string, to: string): Num | "none" | null;
  negativeEquity(year: string): boolean;
}

function snapshotSource(ticker: string, snapshot: Snapshot, measure: Measure): Source | null {
  const years = snapshot.companies[ticker]?.years;
  if (!years) return null;
  const ordered = Object.keys(years).sort((a, b) => n(a) - n(b));
  return {
    ticker, years: ordered,
    end: (year) => years[year]?.end ?? "",
    value: (year) => years[year] ? snapshotValue(ticker, years[year]!.values, measure) : null,
    growth: () => null,
    negativeEquity(year) {
      const equity = years[year]?.values.equity;
      return equity !== undefined && new D(equity).lte(0);
    },
  };
}

function fileSource(company: CompanyFile, measure: Measure): Source {
  const ordered = Object.keys(company.years).sort((a, b) => n(a) - n(b));
  const unit = MEASURES[measure].unit;
  return {
    ticker: company.ticker, years: ordered,
    end: (year) => company.years[year]?.end ?? "",
    value(year) {
      const value = company.years[year] ? pointOf(company, measure, year).value : null;
      return value === null ? null : new D(value);
    },
    growth(from, to) {
      if (!company.years[from] || !company.years[to]) return null;
      const pair = growthOf(company, measure, from, to);
      if (pair.from.value === null || pair.to.value === null) return null;
      if (unit === "percent" || unit === "ratio") return new D(pair.to.value).minus(pair.from.value);
      return pair.percent === null ? "none" : new D(pair.percent);
    },
    negativeEquity(year) {
      const equity = company.years[year] ? pointOf(company, "equity", year).value : null;
      return equity !== null && new D(equity).lte(0);
    },
  };
}

function screen(sources: Source[], plan: Plan) {
  const out: Candidate[] = [];
  const negative: string[] = [];
  let stale = 0;
  let noPercent = 0;
  const growth = plan.rankBy === "growth";
  const span = growth && plan.years.length > 1;
  for (const source of sources) {
    const wanted = plan.years.at(-1);
    if ((plan.measure === "return_on_equity" || plan.measure === "debt_to_equity") && source.negativeEquity(wanted ?? source.years.at(-1)!)) {
      negative.push(source.ticker);
      continue;
    }
    const to = wanted && !span
      ? (source.years.includes(wanted) ? wanted : undefined)
      : [...source.years].reverse().find((y) => (!wanted || n(y) <= n(wanted)) && source.value(y) !== null);
    if (!to) continue;
    if (n(to) < n(wanted ?? source.years.at(-1)!) - 1) {
      stale++;
      continue;
    }
    const value = source.value(to);
    if (value === null) continue;
    if (!growth) {
      out.push({ ticker: source.ticker, score: value, to });
      continue;
    }
    const from = span ? plan.years[0]! : fy(n(to) - 1);
    const score = from === to ? null : source.growth(from, to);
    if (score === "none") noPercent++;
    else if (score) out.push({ ticker: source.ticker, from, to, score });
  }
  return { candidates: out, negative, stale, noPercent };
}

const RANK_FALLBACK = ["Which companies have the highest net margin?", "Which companies have the highest revenue?"];

async function rankAnswer(sheet: Sheet, plan: Plan, corpus: Corpus, index: CorpusIndex, group: GroupInfo | undefined, losses: boolean) {
  const measure = plan.measure;
  const info = MEASURES[measure];
  const growth = plan.rankBy === "growth";
  const points = info.unit === "percent" || info.unit === "ratio";
  const asc = plan.direction === "asc";
  if (growth && isPerShare(measure) && plan.years.length > 2) {
    throw new Refusal("Per share figures can be ranked by one year of growth only, because older years may be on a different share basis.", RANK_FALLBACK);
  }
  let members = index.companies.filter((c) => !group || inGroup(group, c));
  if (group?.about) sheet.warn(group.about(members.map((c) => shortName(c.name))));
  if (isFreeCash(measure)) {
    const banks = members.filter((c) => BANKS.has(c.ticker));
    if (banks.length === members.length) throw new Refusal(BANK_CASH_FLOW, RANK_FALLBACK);
    if (banks.length) sheet.warn(`${banks.length} banks are left out. ${BANK_CASH_FLOW}`);
    members = members.filter((c) => !BANKS.has(c.ticker));
  }
  const groupSize = members.length;
  if (!growth && (info.unit === "money" || info.unit === "per_share")) {
    const usd = members.filter((c) => c.currency === "USD");
    if (usd.length < members.length) {
      const left = members.length - usd.length;
      sheet.warn(`Only companies reporting in USD are ranked. ${left} ${left === 1 ? "company that reports" : "companies that report"} in another currency ${left === 1 ? "is" : "are"} left out.`);
    }
    members = usd;
  }
  // The snapshot holds the latest filed value of recent years. That is enough to rank the latest
  // year. Growth, earlier years and per share figures need the filings: a base can be restated, a
  // year can lie outside the snapshot, and a share count can predate a split.
  const fromSnapshot = !growth && !plan.years.length && !isPerShare(measure);
  const snapshot = fromSnapshot ? await corpus.snapshot() : undefined;
  if (!snapshot) await corpus.preload?.(members.map((c) => c.ticker));
  const sources = (await Promise.all(members.map(async ({ ticker }) => {
    if (snapshot) return snapshotSource(ticker, snapshot, measure);
    const company = await corpus.company(ticker);
    return company && fileSource(company, measure);
  }))).filter((source) => source !== null);
  const { candidates: found, negative, stale, noPercent } = screen(sources, plan);
  // "Who lost the most" is about losses, so profitable companies do not belong under the answer.
  const candidates = losses ? found.filter((c) => c.score.lt(0)) : found;
  const audience = group?.say ?? "covered companies";
  if (losses && found.length && !candidates.length) {
    throw new Refusal(`None of the ${audience} reported a loss${plan.years.length ? ` for ${plan.years[0]}` : " in the latest year filed"}.`, RANK_FALLBACK);
  }
  if (!candidates.length) {
    throw new Refusal(
      `No ${audience} have the figures needed to rank by ${inSentence(measure)}${plan.years.length ? ` for ${plan.years.length > 1 ? `${plan.years[0]} to ${plan.years.at(-1)}` : plan.years[0]}` : ""}.`,
      RANK_FALLBACK,
    );
  }
  const dropped = members.length - found.length - negative.length - stale - noPercent;
  if (negative.length) {
    const names = negative.map((t) => shortName(index.companies.find((c) => c.ticker === t)!.name));
    sheet.warn(`${join(names)} ${names.length === 1 ? "has" : "have"} zero or negative equity, so the ratio is not meaningful and ${names.length === 1 ? "it is" : "they are"} not ranked.`);
  }
  if (dropped > 0) sheet.warn(`${dropped} of ${groupSize} ${audience} ${dropped === 1 ? "lacks the figures needed and is" : "lack the figures needed and are"} left out.`);
  if (stale) sheet.warn(`${stale} of ${groupSize} ${audience} last reported this figure more than a year before their latest report and ${stale === 1 ? "is" : "are"} left out.`);
  if (noPercent) sheet.warn(`${noPercent} of ${groupSize} ${audience} had a loss or negative figure at one end, so there is no percentage and ${noPercent === 1 ? "it is" : "they are"} left out.`);
  if (growth && !points) sheet.note("Ranked by percentage change.");
  const order = (a: Num, b: Num) => (asc ? a.cmp(b) : b.cmp(a));
  candidates.sort((a, b) => order(a.score, b.score) || a.ticker.localeCompare(b.ticker));
  const limit = Math.min(plan.limit ?? 10, 15);
  const loaded = await Promise.all(candidates.slice(0, limit).map(async (c) => ({ c, company: await corpus.company(c.ticker) })));

  const results: { company: CompanyFile; value: string; point: Point; from?: Point; ids: string[]; trace?: CalcTrace }[] = [];
  const unlike: CompanyFile[] = [];
  const unsure: CompanyFile[] = [];
  for (const { c, company } of loaded) {
    if (!company) continue;
    sheet.companies.set(company.ticker, company);
    let value: string;
    let point: Point;
    let from: Point | undefined;
    let ids: string[];
    let trace: CalcTrace | undefined;
    if (growth) {
      const pair = growthOf(company, measure, c.from!, c.to);
      if (pair.from.value === null || pair.to.value === null || (!points && pair.percent === null)) continue;
      value = points ? fixed2(new D(pair.to.value).minus(pair.from.value)) : pair.percent!;
      ids = [...pair.from.citations, ...pair.to.citations].map((x) => sheet.cite(x));
      const breaks = breaksAcross(company, measure, c.from!, c.to);
      if (breaks.length) (breaks.some((b) => b.proven) ? unlike : unsure).push(company);
      else if (pair.note && !points) sheet.warn(`${shortName(company.name)}: ${pair.note}`);
      trace = points ? {
        label: `${shortName(company.name)} change in ${inSentence(measure)}, ${c.from} to ${c.to}`,
        formula: "later − earlier",
        substituted: `${pair.to.value} − ${pair.from.value}`,
        result: value, unit: info.unit === "percent" ? "points" : info.unit, inputs: ids,
      } : { ...pair.trace!, inputs: ids };
      point = pair.to;
      from = pair.from;
    } else {
      point = pointOf(company, measure, c.to);
      if (point.value === null) continue;
      value = point.value;
      ids = point.citations.map((x) => sheet.cite(x));
      if (point.trace) trace = { ...point.trace, inputs: ids };
      if (point.citations.some(meaningfulDifference)) {
        sheet.warn("Some ranked figures appear with different values in other filings. See the citations.");
      }
    }
    results.push({ company, value, point, from, ids, trace });
  }
  if (!results.length) throw new Refusal(`No ${audience} could be ranked by ${inSentence(measure)}.`, RANK_FALLBACK);
  results.sort((a, b) => order(new D(a.value), new D(b.value)));
  const unit: CalcTrace["unit"] = !growth ? info.unit : !points ? "percent" : info.unit === "percent" ? "points" : info.unit;
  for (const r of results) {
    if (r.trace) sheet.calculations.push(r.trace);
    sheet.rows.push({
      ticker: r.company.ticker, company: r.company.name, ...(r.from ? { fromYear: r.from.year } : {}), year: r.point.year, periodEnd: r.point.end, value: r.value, unit,
      currency: unit === "money" || unit === "per_share" ? r.company.currency : undefined,
      citationIds: r.ids,
      ...(r.from ? { note: `${r.from.year}: ${say(r.from.value!, measure, r.company.currency)}, ${r.point.year}: ${say(r.point.value!, measure, r.company.currency)}` } : {}),
    });
  }
  debtTagWarning(sheet, measure);
  if (new Set(results.map((r) => r.point.year)).size > 1 || new Set(results.map((r) => r.point.end.slice(0, 7))).size > 1) {
    sheet.warn("Each company is shown for its own fiscal year, and year ends differ.");
  }
  if (measure === "cash" && results.some((r) => BANKS.has(r.company.ticker)) && results.some((r) => !BANKS.has(r.company.ticker))) {
    sheet.warnFirst("Banks hold cash against their customers' deposits, so their cash is not comparable with that of other companies.");
  }
  if (unsure.length) {
    sheet.warn(`No filing in the data reports both years for ${join(unsure.map((c) => shortName(c.name)))}, so it cannot be confirmed that they count the same things.`);
  }
  if (unlike.length) {
    const text = `The years compared are not like for like for ${join(unlike.map((c) => shortName(c.name)))}. Later filings changed some of the years and not others, so part of the difference may be a change in what is counted.`;
    if (unlike.includes(results[0]!.company)) sheet.warnFirst(text);
    else sheet.warn(text);
  }
  const top = results[0]!;
  const name = shortName(top.company.name);
  // FY2024 can end in January 2024. Someone asking about 2024 needs to know when that decides the ranking.
  if (plan.years.length === 1) {
    const year = n(plan.years[0]!);
    const early = (source: Source) => source.end(fy(year)) !== "" && source.end(fy(year)) <= `${year}-06-15`;
    const mostly = (source: Source) => `FY${year} ended ${formatDate(source.end(fy(year)))}, so it mostly covers ${year - 1}`;
    const leader = sources.find((s) => s.ticker === top.company.ticker)!;
    if (early(leader)) sheet.warnFirst(`${possessive(name)} ${mostly(leader)}.`);
    const overtaking = sources.flatMap((source) => {
      if (!early(source) || source === leader) return [];
      const next = growth ? source.growth(fy(year), fy(year + 1)) : source.value(fy(year + 1));
      return next instanceof D && order(next, new D(top.value)) < 0 ? [{ source, next }] : [];
    }).sort((a, b) => order(a.next, b.next)).slice(0, 3);
    for (const { source, next } of overtaking.reverse()) {
      const other = shortName(index.companies.find((c) => c.ticker === source.ticker)!.name);
      const figure = growth ? (points ? pointsOf(next) : percent(next)) : say(next.toFixed(), measure, "USD");
      sheet.warnFirst(`${possessive(other)} ${mostly(source)}. Its next year, ended ${formatDate(source.end(fy(year + 1)))}, would rank first at ${figure}.`);
    }
  }
  const when = top.from ? `${top.from.year} to ${top.point.year}` : top.point.year;
  if (growth && points) {
    const rise = new D(top.value);
    sheet.headline = `${name} had the ${asc ? "weakest" : "strongest"} change in ${inSentence(measure)} among ${audience}, at ${rise.gt(0) ? "+" : ""}${info.unit === "percent" ? pointsOf(rise) : rise.toFixed(2)} (${when}).`;
  } else if (growth) {
    sheet.headline = `${name} had the ${asc ? "slowest" : "fastest"} ${inSentence(measure)} growth among ${audience}, at ${percent(top.value)} (${when}).${unlike.includes(top.company) ? " Its years are not like for like." : ""}`;
  } else if (losses) {
    const figure = `${say(top.value, measure, top.company.currency)} (${when})`;
    sheet.headline = candidates.length === 1
      ? `${name} is the only one of the ${audience} with a loss. Its ${inSentence(measure)} was ${figure}.`
      : `${candidates.length} ${audience} reported a loss. The largest was ${possessive(name)}, with ${inSentence(measure)} of ${figure}.`;
  } else {
    sheet.headline = `${name} had the ${asc ? "lowest" : "highest"} ${inSentence(measure)} among ${audience}, at ${say(top.value, measure, top.company.currency)} (${when}).`;
  }
}

function restatementAnswer(sheet: Sheet, plan: Plan, companies: CompanyFile[], allMeasures: boolean) {
  const summaries: string[] = [];
  for (const company of companies) {
    const name = shortName(company.name);
    if (plan.years.length === 1) coverage(company, plan.years[0]!);
    const list = restatements(company).filter((r) =>
      (allMeasures || (MEASURES[plan.measure].inputs ?? [plan.measure as MetricKey]).includes(r.measure)) &&
      (!plan.years.length || plan.years.includes(r.year)));
    const span = plan.years.length === 0 ? "" : plan.years.length === 1 ? ` for ${plan.years[0]}` : ` from ${plan.years[0]} to ${plan.years.at(-1)}`;
    const unseen = allMeasures ? [] : unseenFirstFilings(company, plan.measure, plan.years.length ? plan.years : Object.keys(company.years));
    const unseenYears = unseen.flatMap((u) => u.years);
    if (unseen.length) {
      const text = join(unseen.map((u) => `${inSentence(u.metric)} first filed for ${yearsText(u.years)}`));
      if (!list.length && plan.years.length && plan.years.every((y) => unseenYears.includes(y))) {
        throw new Refusal(`The data does not hold the ${name} ${text}, so whether it changed later cannot be checked.`, fallbackSuggestions(company));
      }
      sheet.warnFirst(`The data does not hold the ${name} ${text}, so a later change to ${unseenYears.length === 1 ? "it" : "them"} cannot be seen here.`);
    }
    if (!list.length) {
      const what = allMeasures ? "figure" : inSentence(plan.measure);
      summaries.push(`no later filing reported a different ${what} for ${name}${span} in the data${unseenYears.length ? `, leaving out ${yearsText(unseenYears)}, which cannot be checked` : ""}`);
      const year = plan.years.at(-1) ?? recentYears(company, plan.measure, 1)[0];
      if (year && company.years[year]) {
        const point = pointOf(company, plan.measure, year);
        if (point.value !== null) sheet.row(company, plan.measure, point, sheet.add(point));
      }
      continue;
    }
    for (const item of list.slice(0, 10)) {
      const ids = [sheet.cite(item.original), sheet.cite(item.current)];
      const unit = MEASURES[item.measure].unit;
      sheet.rows.push({
        ticker: company.ticker, company: company.name, year: item.year, periodEnd: item.end, value: item.after, unit,
        currency: unit === "money" || unit === "per_share" ? company.currency : undefined, citationIds: ids,
        note: `First filed as ${say(item.before, item.measure, company.currency)} (${formatDate(item.original.filed)}); a later filing reported ${say(item.after, item.measure, company.currency)} (${formatDate(item.current.filed)}).`,
      });
      if (item.splitAdjusted) sheet.warn(`${name} per share figures are adjusted for stock splits. Citations show the values as filed.`);
      if (item.changePercent !== null) {
        const show = (v: string) => formatValue(v, unit, company.currency, false);
        sheet.trace({
          label: `${name} ${inSentence(item.measure)}, ${item.year}: difference between filings`,
          formula: "(later − first) ÷ |first| × 100",
          substituted: `(${show(item.after)} − ${show(item.before)}) ÷ |${show(item.before)}| × 100`,
          result: item.changePercent, unit: "percent", inputs: [],
        }, ids);
      }
    }
    if (list.length > 10) sheet.warn(`${list.length - 10} smaller differences for ${name} are not listed here.`);
    sheet.warn("A difference between filings can be a recast, a reclassification or a correction by the filer. The data does not say which.");
    const top = list[0]!;
    const change = top.changePercent === null ? "" : ` (${percent(top.changePercent)})`;
    const others = list.length === 1 ? "" : `, the largest of ${list.length} such differences`;
    summaries.push(`a later filing reported ${possessive(name)} ${top.year} ${inSentence(top.measure)} as ${say(top.after, top.measure, company.currency)}, against ${say(top.before, top.measure, company.currency)} first filed${change}${others}`);
  }
  sheet.headline = `${sentence(summaries.join("; "))}.`;
}

export function declined(
  question: string, reason: string, suggestions: string[], started: number, plan?: Plan, rephrasable = false,
): Answer {
  return {
    status: "declined", question, headline: "This question cannot be answered from the filings.", reason, plan,
    ...(rephrasable ? { rephrasable } : {}),
    rows: [], calculations: [], citations: [], warnings: [], suggestions: [...new Set(suggestions)].slice(0, 3),
    elapsedMs: Date.now() - started,
  };
}

function interpretation(plan: Plan, companies: CompanyFile[], rows: ResultRow[], audience?: string, allMeasures = false): string {
  const operation: Partial<Record<Plan["op"], string>> = {
    trend: "trend", growth: "growth", cagr: "compound annual growth", change: "change", restatement: "differences between filings",
    rank: plan.rankBy === "growth" ? (plan.direction === "asc" ? "ranked by growth, lowest first" : "ranked by growth") : plan.direction === "asc" ? "ranked lowest first" : "ranked highest first",
  };
  if (plan.op === "compare" && plan.rankBy === "growth") operation.compare = "growth compared";
  // A margin does not grow by a percentage, it changes by points.
  if (["percent", "ratio"].includes(MEASURES[plan.measure].unit)) {
    for (const op of ["rank", "growth", "compare"] as const) operation[op] = operation[op]?.replace("growth", "change");
  }
  const who = plan.op === "rank" ? sentence(audience ?? "all companies") : companies.map((c) => shortName(c.name)).join(", ");
  const years = [...new Set(rows.map((r) => r.year).filter(Boolean))].sort((a, b) => n(a) - n(b));
  let when = plan.years.join(", ");
  const spans = [...new Set(rows.map((r) => (r.fromYear ? `${r.fromYear} to ${r.year}` : "")))];
  if (spans.length === 1 && spans[0]) when = spans[0];
  else if (years.length === 1) when = years[0]!;
  else if (plan.op === "trend" && plan.years.length > 1 && rows.length === plan.years.length && n(years.at(-1)!) - n(years[0]!) >= years.length) when = years.join(", ");
  else if (years.length) when = plan.op === "rank" ? "latest years" : `${years[0]} to ${years.at(-1)}`;
  return [allMeasures ? "All figures" : MEASURES[plan.measure].label, operation[plan.op], who, when].filter(Boolean).join(" · ");
}

function followUps(plan: Plan, companies: CompanyFile[], index: CorpusIndex): string[] {
  const company = companies[0];
  if (!company) return genericSuggestions(index).filter((s) => s.startsWith("Which"));
  const all = available(company, [
    ["revenue", "trend", "revenue over the last 5 years"], ["net_margin", "value", "net margin"],
    ["net_profit", "growth", "net profit growth"], ["free_cash_flow", "value", "free cash flow"],
  ]);
  return all.filter((s) => !s.toLowerCase().includes(MEASURES[plan.measure].label.toLowerCase())).slice(0, 2);
}

function noteOutdated(sheet: Sheet, index: CorpusIndex) {
  const old = [...new Set(sheet.rows.map((r) => r.ticker))].flatMap((ticker) => {
    const end = outdated(index, ticker);
    return end ? [`${shortName(index.companies.find((c) => c.ticker === ticker)!.name)} (${formatDate(end)})`] : [];
  });
  if (old.length) sheet.warn(`The latest year in the data ended more than 15 months ago for ${join(old)}. A newer annual report may exist.`);
}

/** What the question said beyond the plan itself. */
export interface Context {
  notes: string[]; allMeasures: boolean; losses?: boolean;
  /** Questions worth offering whatever the answer says. */
  also?: string[];
  /** The month a fiscal year was said to have ended in. */
  ended?: { month: number; year: number };
}

/** A year asked for by its end date may be the nearest one the company has. */
function noteEnd(sheet: Sheet, company: CompanyFile, year: string, ended: { month: number; year: number }) {
  const [y, m] = (company.years[year]?.end ?? "").split("-").map(Number);
  if (!y || (y === ended.year && m === ended.month)) return;
  sheet.warnFirst(`${shortName(company.name)} has no year that ended in ${monthName(ended.month)} ${ended.year}. This is ${year}, which ended ${formatDate(company.years[year]!.end)}.`);
}

export async function runPlan(plan: Plan, corpus: Corpus, question: string, context: Context): Promise<Answer> {
  const started = Date.now();
  const index = await corpus.index();
  const sheet = new Sheet();
  const group = plan.sector ? groupInfo(plan.sector) : undefined;
  context.notes.forEach((note) => sheet.warn(note));
  try {
    const companies: CompanyFile[] = [];
    if (plan.op === "rank") {
      await rankAnswer(sheet, plan, corpus, index, group, Boolean(context.losses));
      if (plan.sector === "banks") sheet.note("Banks here means the large US banks in the data.");
    } else {
      const loaded = await Promise.all(plan.tickers.map((t) => corpus.company(t)));
      for (const company of loaded) {
        if (!company) throw new Refusal("The figures for that company could not be loaded. Try again shortly.", genericSuggestions(index));
        companies.push(company);
        sheet.companies.set(company.ticker, company);
      }
      if (!companies.length) throw new Refusal("Name a company that is covered.", genericSuggestions(index));
      const [a, b] = companies.map((c) => shortName(c.name));
      const alternatives = b ? [`Compare ${a} and ${b} net margin`, `Compare ${a} and ${b} revenue growth`] : [];
      if (plan.op === "value") {
        if (companies.length > 1) compareAnswer(sheet, plan, companies, alternatives);
        else valueAnswer(sheet, plan, companies[0]!, index);
      } else if (plan.op === "trend") trendAnswer(sheet, plan, companies);
      else if (plan.op === "restatement") restatementAnswer(sheet, plan, companies, context.allMeasures);
      else if (plan.op === "compare" && plan.rankBy !== "growth") compareAnswer(sheet, plan, companies, alternatives);
      else movementAnswer(sheet, plan, companies, index);
    }
    if (context.ended) for (const company of companies) noteEnd(sheet, company, plan.years[0]!, context.ended);
    sheet.noteDiscontinued(plan.measure);
    if (!plan.years.length && plan.op !== "restatement") noteOutdated(sheet, index);
    return {
      status: "verified", question, headline: sheet.headline, plan,
      interpretation: interpretation(plan, companies, sheet.rows, group?.label, context.allMeasures),
      rows: sheet.rows, calculations: sheet.calculations, citations: sheet.citations, warnings: sheet.warnings,
      suggestions: [...new Set([...(context.also ?? []), ...sheet.suggestions, ...followUps(plan, companies, index)])], notes: [...context.notes, ...sheet.notes], elapsedMs: Date.now() - started,
    };
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
    const suggestions = error.suggestions.length ? error.suggestions
      : plan.tickers[0] ? companySuggestions(index, plan.tickers[0]) : genericSuggestions(index);
    return declined(question, error.message, suggestions, started, plan);
  }
}

export const executePlan = (plan: Plan, corpus: Corpus, question: string): Promise<Answer> =>
  runPlan(plan, corpus, question, { notes: [], allMeasures: false });
