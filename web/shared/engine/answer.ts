import type { Answer, CalcTrace, Citation, CompanyFile, CorpusIndex, MetricKey, Plan, ResultRow, Snapshot } from "../types.ts";
import type { Corpus, Measure, Point } from "./contract.ts";
import { MEASURES, inSentence } from "./measures.ts";
import { D, fixed2, formatDate, formatValue } from "./format.ts";
import { growthOf, isPerShare, pointOf, restatements, series, shortName, yearNumber } from "./calc.ts";
import { companySuggestions, genericSuggestions } from "./analyze.ts";
import { groupInfo, type GroupInfo } from "./lexicon.ts";

const PLURAL = new Set<Measure>(["dividends_paid", "buybacks", "assets", "liabilities", "current_assets", "current_liabilities", "diluted_shares"]);
const BANKS = new Set(["BAC", "C", "GS", "JPM", "MS", "WFC"]);
const PROFITS = new Set<Measure>(["net_profit", "operating_profit", "gross_profit", "eps_diluted"]);
const newestYear = (company: CompanyFile) => Object.keys(company.years).sort((a, b) => n(a) - n(b)).at(-1)!;

const possessive = (name: string) => (name.endsWith("'s") ? name : name.endsWith("s") ? `${name}'` : `${name}'s`);
const join = (parts: string[]) =>
  parts.length < 2 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const n = (year: string) => yearNumber(year);
const fy = (value: number) => `FY${value}`;

function say(value: string, measure: Measure, currency: string): string {
  const unit = MEASURES[measure].unit;
  const text = formatValue(value, unit, currency, unit !== "percent");
  return unit === "shares" ? `${text} shares` : text;
}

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
  headline = "";
  readonly companies = new Map<string, CompanyFile>();

  /** Net profit includes discontinued operations; revenue does not. Say so wherever it matters. */
  noteDiscontinued() {
    for (const c of this.cites.values()) {
      if (c.measure !== "net_profit" && c.measure !== "eps_diluted") continue;
      const company = this.companies.get(c.ticker);
      const part = company?.discontinued?.[c.year];
      if (!part) continue;
      const amount = new D(part.value);
      const text = formatValue(amount.abs().toFixed(), "money", company!.currency);
      const what = `${amount.isNegative() ? `a ${text} loss` : text} from discontinued operations, which revenue leaves out.`;
      this.warn(`${shortName(company!.name)} ${c.year} ${inSentence(c.measure)} includes ${what}`);
    }
  }

  get citations() { return [...this.cites.values()]; }
  get warnings() { return [...this.warned]; }
  warn(text: string) { this.warned.add(text); }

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
        this.warn(`${shortName(c.company)} ${c.year} ${inSentence(c.measure)} appears with different values in different filings. The citation lists each one.`);
      }
    }
    if (point.note) {
      const company = point.citations[0] ? shortName(point.citations[0].company) : "";
      if (point.note.startsWith("Adjusted for")) {
        this.warn(`${company} per share figures are adjusted for stock splits. Citations show the values as filed.`);
      } else this.warn(company ? `${company} ${point.year}: ${point.note}` : point.note);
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

/** Suggestions are offered only when this company's figures can actually answer them. */
function available(company: CompanyFile, options: [Measure, "value" | "trend" | "growth", string][]): string[] {
  const name = shortName(company.name);
  return options.filter(([measure, kind]) => {
    const latest = latestYear(company, measure);
    if (!latest || pointOf(company, measure, latest).value === null) return false;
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
  const inputs = MEASURES[measure].inputs ?? [measure as MetricKey];
  const has = (metric: MetricKey) => year ? Boolean(company.facts[metric]?.[year]) : Object.keys(company.facts[metric] ?? {}).length > 0;
  const missing = inputs.filter((m) => !has(m) && !(m === "gross_profit" && has("cost_of_revenue")));
  const when = year ? ` for ${year}` : " in the filings covered";
  if (missing.length) return `${name} does not report ${join(missing.map(inSentence))}${when}, so ${label} is not available.`;
  const note = year ? pointOf(company, measure, year).note : undefined;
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

function valueAnswer(sheet: Sheet, plan: Plan, company: CompanyFile) {
  const name = shortName(company.name);
  const measure = plan.measure;
  let year = plan.years.at(-1);
  if (year) coverage(company, year);
  else {
    year = latestYear(company, measure) ?? refuseMissing(company, measure);
    const newest = Object.keys(company.years).sort((a, b) => n(a) - n(b)).at(-1)!;
    if (year !== newest) sheet.warn(`The latest ${inSentence(measure)} available for ${name} is ${year}.`);
  }
  const point = pointOf(company, measure, year);
  if (point.value === null) refuseMissing(company, measure, year);
  sheet.row(company, measure, point, sheet.add(point));
  const verb = PLURAL.has(measure) ? "were" : "was";
  let headline = `${possessive(name)} ${inSentence(measure)} ${verb} ${say(point.value, measure, company.currency)} in ${year}`;
  const before = fy(n(year) - 1);
  if (company.years[before]) {
    const pair = growthOf(company, measure, before, year);
    const previous = pair.to.value === point.value && pair.from.value !== null ? pair.from : pointOf(company, measure, before);
    if (previous.value !== null) {
      previous.citations.forEach((c) => sheet.cite(c));
      const order = new D(point.value).cmp(previous.value);
      headline += `, ${order > 0 ? "up from" : order < 0 ? "down from" : "unchanged from"} ${say(previous.value, measure, company.currency)} in ${before}`;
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
  const parts: { name: string; from: Point; to: Point; high: Point; currency: string }[] = [];
  for (const company of companies) {
    let points = series(company, measure);
    if (!points.length) {
      if (companies.length === 1) refuseMissing(company, measure);
      sheet.warn(missingReason(company, measure));
      continue;
    }
    const name = shortName(company.name);
    const newest = newestYear(company);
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
    if (plan.limit && points.length < plan.limit) {
      sheet.warn(`Only ${points.length} of the last ${plan.limit} years are available for ${name}.`);
    }
    const wantedEnd = plan.years.at(-1) ?? newest;
    if (points.at(-1)!.year === latest && n(latest) < Math.min(n(wantedEnd), n(newest))) {
      sheet.warn(`The latest ${inSentence(measure)} available for ${name} is ${latest}.`);
    }
    for (const point of points) sheet.row(company, measure, point, sheet.add(point));
    const wanted = extreme === "lowest" ? -1 : 1;
    const high = points.reduce((a, b) => (new D(b.value!).cmp(a.value!) === wanted ? b : a));
    parts.push({ name, from: points[0]!, to: points.at(-1)!, high, currency: company.currency });
  }
  if (!parts.length) throw new Refusal(`None of these companies report ${inSentence(measure)}.`, []);
  if (MEASURES[measure].unit === "money" && new Set(parts.map((p) => p.currency)).size > 1) {
    sheet.warn("These companies report in different currencies. No conversion is done, so the amounts are not comparable.");
  }
  debtTagWarning(sheet, measure);
  const text = (p: (typeof parts)[number], point: Point) => say(point.value!, measure, p.currency);
  if (parts.length === 1) {
    const p = parts[0]!;
    if (p.from.year === p.to.year) {
      sheet.headline = `${possessive(p.name)} ${inSentence(measure)} ${PLURAL.has(measure) ? "were" : "was"} ${text(p, p.from)} in ${p.from.year}.`;
      return;
    }
    if (extreme) {
      sheet.headline = `${possessive(p.name)} ${extreme} ${inSentence(measure)} from ${p.from.year} to ${p.to.year} was ${text(p, p.high)}, in ${p.high.year}.`;
      return;
    }
    const peak = p.high.year !== p.to.year && p.high.year !== p.from.year ? `, with a high of ${text(p, p.high)} in ${p.high.year}` : "";
    sheet.headline = `${possessive(p.name)} ${inSentence(measure)} went from ${text(p, p.from)} in ${p.from.year} to ${text(p, p.to)} in ${p.to.year}${peak}.`;
  } else {
    sheet.headline = `${sentence(inSentence(measure))}: ${parts.map((p) => `${p.name} went from ${text(p, p.from)} (${p.from.year}) to ${text(p, p.to)} (${p.to.year})`).join("; ")}.`;
  }
}

interface Movement {
  company: CompanyFile;
  from: Point;
  to: Point;
  /** The number reported for this operation. Null when a percentage is not meaningful. */
  result: string | null;
  unit: CalcTrace["unit"];
  ids: string[];
  percent: string | null;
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

function movement(sheet: Sheet, plan: Plan, company: CompanyFile): Movement {
  const measure = plan.measure;
  const info = MEASURES[measure];
  const name = shortName(company.name);
  const [from, to] = resolveSpan(sheet, plan, company);
  const stale = !plan.years.length && n(to) < n(newestYear(company)) - 1;
  if (stale && plan.tickers.length > 1) {
    throw new Refusal(`${name} ${inSentence(measure)} was last reported for ${to}, more than a year behind its latest report, so it is left out.`, fallbackSuggestions(company));
  }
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
    return { company, from: start, to: end, result: percent, unit: "percent", ids, percent };
  }

  const pair = growthOf(company, measure, from, to);
  if (pair.from.value === null || pair.to.value === null) refuseMissing(company, measure, pair.from.value === null ? from : to);
  const isRatio = info.unit === "percent" || info.unit === "ratio";
  const swung = new D(pair.from.value).times(pair.to.value).lt(0);
  if (!isRatio && plan.op !== "change" && pair.percent === null && !swung) refuse(`${name}: ${pair.note}`);
  const fromValue = pair.from.value!;
  const toValue = pair.to.value!;
  const ids = [...sheet.add(pair.from), ...sheet.add(pair.to)];
  if (pair.note && pair.percent !== null) sheet.warn(`${name}: ${pair.note}`);
  const difference = new D(toValue).minus(fromValue);
  const differenceText = isRatio ? fixed2(difference) : difference.toFixed();
  const show = (v: string) => formatValue(v, info.unit, company.currency, false);
  if (isRatio || plan.op === "change") {
    sheet.trace({
      label: `${name} change in ${inSentence(measure)}, ${from} to ${to}`,
      formula: info.unit === "percent" ? "later − earlier, in percentage points" : "later − earlier",
      substituted: `${show(toValue)} − ${show(fromValue)}`,
      result: differenceText, unit: info.unit,
      currency: info.unit === "money" || info.unit === "per_share" ? company.currency : undefined,
      inputs: [],
    }, ids);
  }
  if (!isRatio && pair.trace) sheet.trace(pair.trace, ids);
  const usePercent = !isRatio && plan.op !== "change";
  return {
    company, from: pair.from, to: pair.to, ids, percent: isRatio ? null : pair.percent,
    result: usePercent ? pair.percent : differenceText,
    unit: usePercent ? "percent" : info.unit,
  };
}

/** "a profit of $3.0B" or "a loss of $1.2B", for a figure that changed sign. */
function swing(measure: Measure, m: Movement): string {
  const currency = m.company.currency;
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
  const span = `from ${say(m.from.value!, measure, currency)} in ${m.from.year} to ${say(m.to.value!, measure, currency)} in ${m.to.year}`;
  const direction = new D(m.result).cmp(0);
  const magnitude = new D(m.result).abs();
  if (plan.op === "cagr") {
    return `${name} ${label} ${direction < 0 ? "shrank" : "grew"} at a compound annual rate of ${magnitude.toFixed(2)}% from ${m.from.year} to ${m.to.year}.`;
  }
  if (info.unit === "percent" || info.unit === "ratio") {
    if (direction === 0) return `${name} ${label} was unchanged ${span}.`;
    const by = info.unit === "percent" ? `${magnitude.toFixed(2)} points` : magnitude.toFixed(2);
    return `${name} ${label} ${direction > 0 ? "rose" : "fell"} ${by}, ${span}.`;
  }
  const verb = direction > 0 ? (plan.op === "change" ? "rose" : "grew") : "fell";
  if (direction === 0) return `${name} ${label} did not change, ${span}.`;
  if (plan.op === "change") {
    const percent = m.percent === null ? "" : ` (${new D(m.percent).abs().toFixed(2)}%)`;
    return `${name} ${label} ${verb} by ${say(magnitude.toFixed(), measure, currency)}${percent}, ${span}.`;
  }
  return `${name} ${label} ${verb} ${magnitude.toFixed(2)}% ${span}.`;
}

function periodWarnings(sheet: Sheet, entries: { company: CompanyFile; point: Point }[]) {
  const times = entries.map((e) => Date.parse(e.point.end)).filter((t) => !Number.isNaN(t));
  if (times.length < 2) return;
  const days = (Math.max(...times) - Math.min(...times)) / 86_400_000;
  if (days <= 10) return;
  const ends = entries.map((e) => `${shortName(e.company.name)} ${e.point.year} ended ${formatDate(e.point.end)}`).join(", ");
  sheet.warn(days > 100
    ? `The periods compared end more than three months apart: ${ends}.`
    : `The periods compared end on different dates: ${ends}.`);
}

function movementAnswer(sheet: Sheet, plan: Plan, companies: CompanyFile[]) {
  const measure = plan.measure;
  const info = MEASURES[measure];
  const moves: Movement[] = [];
  for (const company of companies) {
    try {
      moves.push(movement(sheet, plan, company));
    } catch (error) {
      if (!(error instanceof Refusal) || companies.length === 1) throw error;
      sheet.warn(error.message);
    }
  }
  if (companies.length === 1) {
    const m = moves[0]!;
    sheet.row(m.company, measure, m.from, m.from.citations.map((c) => c.id));
    sheet.row(m.company, measure, m.to, m.to.citations.map((c) => c.id));
    sheet.headline = movementHeadline(plan, m);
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
      ticker: m.company.ticker, company: m.company.name, year: m.to.year, periodEnd: m.to.end, value: m.result, unit: m.unit,
      currency: m.unit === "money" || m.unit === "per_share" ? m.company.currency : undefined,
      citationIds: m.ids,
      note: `${m.from.year}: ${say(m.from.value!, measure, m.company.currency)}, ${m.to.year}: ${say(m.to.value!, measure, m.company.currency)}`,
    });
  }
  const what = plan.op === "cagr" ? `compound annual growth in ${inSentence(measure)}`
    : isRatio || plan.op === "change" ? `change in ${inSentence(measure)}` : `${inSentence(measure)} growth`;
  const amount = (m: Movement) => {
    if (m.result === null) return "no percentage";
    if (plan.op !== "cagr" && info.unit === "percent") return `${new D(m.result).toFixed(2)} points`;
    if (m.unit === "percent") return `${new D(m.result).toFixed(2)}%`;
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
    lead = `${shortName(first.company.name)} had the ${low ? "lowest" : "highest"} ${what} at ${amount(first)}${when(first)}, ${low ? "below" : "ahead of"} ${join(rest.map((m) => `${shortName(m.company.name)} at ${amount(m)}${when(m)}`))}${span}.`;
  } else if (first) lead = `${possessive(shortName(first.company.name))} ${what} was ${amount(first)}${span}.`;
  sheet.headline = [lead, ...swung].filter(Boolean).join(" ");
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
  const amount = (e: (typeof usable)[number]) => say(e.point.value!, measure, e.company.currency);
  const [first, ...rest] = usable;
  sheet.headline = `${shortName(first!.company.name)} had the ${low ? "lowest" : "highest"} ${inSentence(measure)} at ${amount(first!)}${years.size === 1 ? ` in ${first!.point.year}` : when(first!)}, ${low ? "below" : "ahead of"} ${join(rest.map((e) => `${shortName(e.company.name)} at ${amount(e)}${when(e)}`))}.`;
}

type Num = InstanceType<typeof D>;

function snapshotValue(values: Partial<Record<MetricKey, string>>, measure: Measure): Num | null {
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

function screen(snapshot: Snapshot, plan: Plan, tickers: string[]) {
  const out: Candidate[] = [];
  let stale = 0;
  let noPercent = 0;
  const growth = plan.rankBy === "growth";
  const unit = MEASURES[plan.measure].unit;
  const points = unit === "percent" || unit === "ratio";
  const span = growth && plan.years.length > 1;
  for (const ticker of tickers) {
    const years = snapshot.companies[ticker]?.years;
    if (!years) continue;
    const ordered = Object.keys(years).sort((a, b) => n(a) - n(b));
    const wanted = plan.years.at(-1);
    const to = wanted && !span
      ? (years[wanted] ? wanted : undefined)
      : [...ordered].reverse().find((y) => (!wanted || n(y) <= n(wanted)) && snapshotValue(years[y]!.values, plan.measure) !== null);
    if (!to) continue;
    if (n(to) < n(wanted ?? ordered.at(-1)!) - 1) {
      stale++;
      continue;
    }
    const newest = years[ordered.at(-1)!]!.values;
    if (!wanted && (plan.measure === "return_on_equity" || plan.measure === "debt_to_equity") &&
      newest.equity !== undefined && new D(newest.equity).lte(0)) continue;
    const value = snapshotValue(years[to]!.values, plan.measure);
    if (value === null) continue;
    if (!growth) {
      out.push({ ticker, score: value, to });
      continue;
    }
    const from = span ? plan.years[0]! : fy(n(to) - 1);
    const base = from !== to && years[from] ? snapshotValue(years[from]!.values, plan.measure) : null;
    if (base === null) continue;
    if (!points && (base.lte(0) || value.lt(0))) {
      noPercent++;
      continue;
    }
    out.push({ ticker, from, to, score: points ? value.minus(base) : value.minus(base).div(base).times(100) });
  }
  return { candidates: out, stale, noPercent };
}

const RANK_FALLBACK = ["Which companies have the highest net margin?", "Which companies have the highest revenue?"];

async function rankAnswer(sheet: Sheet, plan: Plan, corpus: Corpus, index: CorpusIndex, group: GroupInfo | undefined) {
  const measure = plan.measure;
  const info = MEASURES[measure];
  const growth = plan.rankBy === "growth";
  const points = info.unit === "percent" || info.unit === "ratio";
  const asc = plan.direction === "asc";
  if (growth && isPerShare(measure) && plan.years.length > 2) {
    throw new Refusal("Per share figures can be ranked by one year of growth only, because older years may be on a different share basis.", RANK_FALLBACK);
  }
  let members = index.companies.filter((c) => (!group || c.sector === group.sector) && (!group?.tickers || group.tickers.includes(c.ticker)));
  const groupSize = members.length;
  if (!growth && (info.unit === "money" || info.unit === "per_share")) {
    const usd = members.filter((c) => c.currency === "USD");
    if (usd.length < members.length) {
      const left = members.length - usd.length;
      sheet.warn(`Only companies reporting in USD are ranked. ${left} ${left === 1 ? "company that reports" : "companies that report"} in another currency ${left === 1 ? "is" : "are"} left out.`);
    }
    members = usd;
  }
  const { candidates, stale, noPercent } = screen(await corpus.snapshot(), plan, members.map((c) => c.ticker));
  const audience = group?.label ?? "covered companies";
  if (!candidates.length) {
    throw new Refusal(
      `No ${audience} have the figures needed to rank by ${inSentence(measure)}${plan.years.length ? ` for ${plan.years.join(" to ")}. Rankings cover roughly the six latest fiscal years` : ""}.`,
      RANK_FALLBACK,
    );
  }
  const dropped = members.length - candidates.length - stale - noPercent;
  if (dropped > 0) sheet.warn(`${dropped} of ${groupSize} ${audience} lack the figures needed and are left out.`);
  if (stale) sheet.warn(`${stale} of ${groupSize} ${audience} last reported this figure more than a year before their latest report and ${stale === 1 ? "is" : "are"} left out.`);
  if (noPercent) sheet.warn(`${noPercent} of ${groupSize} ${audience} had a loss or negative figure at one end, so there is no percentage and ${noPercent === 1 ? "it is" : "they are"} left out.`);
  if (growth && !points) sheet.warn("Ranked by percentage change.");
  const order = (a: Num, b: Num) => (asc ? a.cmp(b) : b.cmp(a));
  candidates.sort((a, b) => order(a.score, b.score) || a.ticker.localeCompare(b.ticker));
  const limit = Math.min(plan.limit ?? 10, 15);
  const loaded = await Promise.all(candidates.slice(0, limit).map(async (c) => ({ c, company: await corpus.company(c.ticker) })));

  const results: { company: CompanyFile; value: string; point: Point; from?: Point; ids: string[]; trace?: CalcTrace }[] = [];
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
      if (pair.note) sheet.warn(`${shortName(company.name)}: ${pair.note}`);
      trace = points ? {
        label: `${shortName(company.name)} change in ${inSentence(measure)}, ${c.from} to ${c.to}`,
        formula: "later − earlier",
        substituted: `${pair.to.value} − ${pair.from.value}`,
        result: value, unit: info.unit, inputs: ids,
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
  const unit: CalcTrace["unit"] = growth && !points ? "percent" : info.unit;
  for (const r of results) {
    if (r.trace) sheet.calculations.push(r.trace);
    sheet.rows.push({
      ticker: r.company.ticker, company: r.company.name, year: r.point.year, periodEnd: r.point.end, value: r.value, unit,
      currency: unit === "money" || unit === "per_share" ? r.company.currency : undefined,
      citationIds: r.ids,
      ...(r.from ? { note: `${r.from.year}: ${say(r.from.value!, measure, r.company.currency)}, ${r.point.year}: ${say(r.point.value!, measure, r.company.currency)}` } : {}),
    });
  }
  debtTagWarning(sheet, measure);
  if (new Set(results.map((r) => r.point.year)).size > 1 || new Set(results.map((r) => r.point.end.slice(0, 7))).size > 1) {
    sheet.warn("Each company is shown for its own fiscal year, and year ends differ.");
  }
  const top = results[0]!;
  const name = shortName(top.company.name);
  const when = top.from ? `${top.from.year} to ${top.point.year}` : top.point.year;
  if (growth && points) {
    const rise = new D(top.value);
    sheet.headline = `${name} had the ${asc ? "weakest" : "strongest"} change in ${inSentence(measure)} among ${audience}, at ${rise.gt(0) ? "+" : ""}${rise.toFixed(2)}${info.unit === "percent" ? " points" : ""} (${when}).`;
  } else if (growth) {
    sheet.headline = `${name} had the ${asc ? "slowest" : "fastest"} ${inSentence(measure)} growth among ${audience}, at ${new D(top.value).toFixed(2)}% (${when}).`;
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
    if (!list.length) {
      const what = allMeasures ? "figure" : inSentence(plan.measure);
      summaries.push(`no later filing reported a different ${what} for ${name}${span} in the data`);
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
        ticker: company.ticker, company: company.name, year: item.year, periodEnd: item.end, value: item.current.value, unit,
        currency: unit === "money" || unit === "per_share" ? company.currency : undefined, citationIds: ids,
        note: `${MEASURES[item.measure].label}: first filed as ${say(item.original.value, item.measure, company.currency)} (${formatDate(item.original.filed)}); a later filing reported ${say(item.current.value, item.measure, company.currency)} (${formatDate(item.current.filed)}).`,
      });
      if (item.changePercent !== null) {
        const show = (v: string) => formatValue(v, unit, company.currency, false);
        sheet.trace({
          label: `${name} ${inSentence(item.measure)}, ${item.year}: difference between filings`,
          formula: "(later − first) ÷ |first| × 100",
          substituted: `(${show(item.current.value)} − ${show(item.original.value)}) ÷ |${show(item.original.value)}| × 100`,
          result: item.changePercent, unit: "percent", inputs: [],
        }, ids);
      }
    }
    if (list.length > 10) sheet.warn(`${list.length - 10} smaller differences for ${name} are not listed here.`);
    sheet.warn("A difference between filings can be a recast, a reclassification or a correction by the filer. The data does not say which.");
    const top = list[0]!;
    const change = top.changePercent === null ? "" : ` (${top.changePercent}%)`;
    const others = list.length === 1 ? "" : `, the largest of ${list.length} such differences`;
    summaries.push(`a later filing reported ${possessive(name)} ${top.year} ${inSentence(top.measure)} as ${say(top.current.value, top.measure, company.currency)}, against ${say(top.original.value, top.measure, company.currency)} first filed${change}${others}`);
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
  const who = plan.op === "rank" ? sentence(audience ?? "all companies") : companies.map((c) => shortName(c.name)).join(", ");
  const years = [...new Set(rows.map((r) => r.year).filter(Boolean))].sort((a, b) => n(a) - n(b));
  let when = plan.years.join(", ");
  if (years.length === 1) when = years[0]!;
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

/** What the question said beyond the plan itself. */
export interface Context { notes: string[]; allMeasures: boolean }

export async function runPlan(plan: Plan, corpus: Corpus, question: string, context: Context): Promise<Answer> {
  const started = Date.now();
  const index = await corpus.index();
  const sheet = new Sheet();
  const group = plan.sector ? groupInfo(plan.sector) : undefined;
  context.notes.forEach((note) => sheet.warn(note));
  try {
    const companies: CompanyFile[] = [];
    if (plan.op === "rank") {
      await rankAnswer(sheet, plan, corpus, index, group);
      if (plan.sector === "banks") sheet.warn("Banks here means the large US banks in the data.");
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
        else valueAnswer(sheet, plan, companies[0]!);
      } else if (plan.op === "trend") trendAnswer(sheet, plan, companies);
      else if (plan.op === "restatement") restatementAnswer(sheet, plan, companies, context.allMeasures);
      else if (plan.op === "compare" && plan.rankBy !== "growth") compareAnswer(sheet, plan, companies, alternatives);
      else movementAnswer(sheet, plan, companies);
    }
    sheet.noteDiscontinued();
    return {
      status: "verified", question, headline: sheet.headline, plan,
      interpretation: interpretation(plan, companies, sheet.rows, group?.label, context.allMeasures),
      rows: sheet.rows, calculations: sheet.calculations, citations: sheet.citations, warnings: sheet.warnings,
      suggestions: followUps(plan, companies, index), elapsedMs: Date.now() - started,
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
