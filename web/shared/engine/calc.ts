import type { CalcTrace, Citation, CompanyFile, CorpusIndex, MetricKey, Reported } from "../types.ts";
import type { GrowthResult, Measure, Point, Restatement } from "./contract.ts";
import { MEASURES, inSentence } from "./measures.ts";
import { D, fixed2, formatValue } from "./format.ts";

/** Banks: their operating cash flow moves with deposits, loans and trading balances. */
export const BANKS = new Set(["BAC", "C", "GS", "JPM", "MS", "WFC"]);
export const BANK_CASH_FLOW = "A bank's operating cash flow moves with deposits, loans and trading, so free cash flow is not meaningful for it.";
export const isFreeCash = (measure: Measure) => measure === "free_cash_flow" || measure === "fcf_margin";

const SUFFIXES = /[\s,]+(inc|incorporated|corp|corporation|company|co|ltd|limited|plc|n\.?v|s\.?a|ag|se|holdings?|group|& co)\.?$/i;

/** "Apple Inc." -> "Apple", for sentences and suggestions. */
export function shortName(name: string): string {
  let out = name.trim().replace(/\s*\/[A-Za-z]{2,3}\/?$/, "").replace(/^the\s+/i, "");
  for (let i = 0; i < 3; i++) {
    const next = out.replace(SUFFIXES, "").replace(/[,\s]+$/, "");
    if (!next || next === out) break;
    out = next;
  }
  return out.replace(/\.com$/i, "");
}

export const yearNumber = (year: string) => Number(year.slice(2));
export const sortYears = (years: string[]) => [...years].sort((a, b) => yearNumber(a) - yearNumber(b));

export function secUrl(cik: string, accn: string): string {
  return `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${accn.replaceAll("-", "")}/${accn}-index.htm`;
}

const reportsOf = (company: CompanyFile, metric: MetricKey, year: string): Reported[] =>
  company.facts[metric]?.[year] ?? [];

export const isPerShare = (measure: Measure) => measure === "eps_diluted" || measure === "diluted_shares";

/** New shares per share as counted in a filing of this date: every split that came after it. */
function splitsAfter(company: CompanyFile, filed: string) {
  return (company.splits ?? []).filter((s) => filed <= s.before);
}

function factorFor(company: CompanyFile, metric: MetricKey, report: Reported) {
  if (!isPerShare(metric)) return new D(1);
  return splitsAfter(company, company.filings[report[0]]!.filed).reduce((f, s) => f.times(s.factor), new D(1));
}

/** A reported value on today's share basis. */
function onTodaysBasis(company: CompanyFile, metric: MetricKey, report: Reported) {
  const factor = factorFor(company, metric, report);
  return metric === "eps_diluted" ? new D(report[1]).div(factor) : new D(report[1]).times(factor);
}

/** True when two filings disagree once stock splits and their rounding are allowed for. */
function disagree(company: CompanyFile, metric: MetricKey, a: Reported, b: Reported): boolean {
  // Most repeated reports are identical, so avoid decimal work for them.
  if (!isPerShare(metric) || !company.splits?.length) return a[1] !== b[1] && !new D(a[1]).eq(b[1]);
  const fa = factorFor(company, metric, a);
  const fb = factorFor(company, metric, b);
  const x = onTodaysBasis(company, metric, a);
  const y = onTodaysBasis(company, metric, b);
  if (fa.eq(fb)) return !x.eq(y);
  const gap = x.minus(y).abs();
  // Each filed EPS is rounded to a cent; share counts are usually rounded to the million.
  if (metric === "eps_diluted") return gap.gt(new D("0.005").div(fa).plus(new D("0.005").div(fb)));
  return gap.gt(y.abs().times("0.001"));
}

export function citationFor(company: CompanyFile, metric: MetricKey, year: string, report: Reported): Citation {
  const [filingIndex, value, tagIndex] = report;
  const filing = company.filings[filingIndex]!;
  const unit = MEASURES[metric].unit as Citation["unit"];
  const citation: Citation = {
    id: `${company.ticker}:${metric}:${year}`,
    ticker: company.ticker,
    company: company.name,
    measure: metric,
    year,
    periodEnd: company.years[year]?.end ?? "",
    value,
    currency: company.currency,
    unit,
    tag: company.tags[tagIndex] ?? "",
    form: filing.form,
    filed: filing.filed,
    accn: filing.accn,
    url: secUrl(company.cik, filing.accn),
  };
  const others = reportsOf(company, metric, year).filter((r) => disagree(company, metric, r, report));
  if (others.length) {
    citation.restated = others.map(([index, other]) => {
      const f = company.filings[index]!;
      return { value: other, filed: f.filed, accn: f.accn, form: f.form, url: secUrl(company.cik, f.accn) };
    });
  }
  return citation;
}

/** Metrics a measure reads for one year. Gross profit falls back to revenue minus cost. */
function inputsFor(company: CompanyFile, measure: Measure, year: string): MetricKey[] {
  const info = MEASURES[measure];
  const wanted = info.inputs ?? [measure as MetricKey];
  const out: MetricKey[] = [];
  for (const metric of wanted) {
    if (
      metric === "gross_profit" && !reportsOf(company, metric, year).length &&
      reportsOf(company, "revenue", year).length && reportsOf(company, "cost_of_revenue", year).length
    ) out.push("revenue", "cost_of_revenue");
    else out.push(metric);
  }
  return [...new Set(out)];
}

/** Compute a measure for one year from the chosen reports. */
function evaluate(
  company: CompanyFile, measure: Measure, year: string, chosen: Map<MetricKey, Reported>,
): Point {
  const end = company.years[year]?.end ?? "";
  const info = MEASURES[measure];
  const citations = [...chosen].map(([metric, report]) => citationFor(company, metric, year, report));
  const base: Point = { year, end, value: null, citations };
  const value = (metric: MetricKey) => new D(chosen.get(metric)![1]);
  const text = (metric: MetricKey) => formatValue(chosen.get(metric)![1], MEASURES[metric].unit, company.currency, false);
  const derivedGross = !chosen.has("gross_profit") && chosen.has("cost_of_revenue") &&
    (measure === "gross_profit" || measure === "gross_margin");
  const gross = () => derivedGross ? value("revenue").minus(value("cost_of_revenue")) : value("gross_profit");
  const grossText = () => derivedGross ? `(${text("revenue")} − ${text("cost_of_revenue")})` : text("gross_profit");
  const trace = (result: string, formula: string, substituted: string): Point => ({
    ...base,
    value: result,
    trace: {
      label: `${shortName(company.name)} ${inSentence(measure)}, ${year}`,
      formula, substituted, result,
      unit: info.unit,
      currency: info.unit === "money" ? company.currency : undefined,
      inputs: citations.map((c) => c.id),
    } satisfies CalcTrace,
  });
  const derivedNote = derivedGross ? "Gross profit is not reported, so it is revenue minus cost of revenue." : undefined;

  if (!info.inputs) {
    if (derivedGross) {
      return { ...trace(gross().toFixed(), "revenue − cost of revenue", grossText().slice(1, -1)), note: derivedNote };
    }
    const metric = measure as MetricKey;
    const report = chosen.get(metric)!;
    const factor = factorFor(company, metric, report);
    if (factor.eq(1)) return { ...base, value: report[1] };
    const adjusted = onTodaysBasis(company, metric, report).toDecimalPlaces(4).toFixed();
    const splits = splitsAfter(company, company.filings[report[0]]!.filed).map((s) => {
      const f = new D(s.factor);
      return f.gte(1) ? `${f.toFixed()}-for-1` : `1-for-${new D(1).div(f).toDecimalPlaces(2).toFixed()}`;
    });
    const perShare = metric === "eps_diluted";
    return {
      ...trace(adjusted, `filed value ${perShare ? "÷" : "×"} split factor`, `${text(metric)} ${perShare ? "÷" : "×"} ${factor.toFixed()}`),
      note: `Adjusted for the ${splits.join(" and ")} split${splits.length > 1 ? "s" : ""}; filed as ${text(metric)}.`,
    };
  }
  if (isFreeCash(measure)) {
    if (BANKS.has(company.ticker)) return { ...base, note: BANK_CASH_FLOW };
    const free = value("operating_cash_flow").minus(value("capex").abs());
    const freeText = `${text("operating_cash_flow")} − ${text("capex")}`;
    if (measure === "free_cash_flow") return trace(free.toFixed(), info.formula!, freeText);
    const revenue = value("revenue");
    if (revenue.lte(0)) return { ...base, note: "Revenue is zero or negative." };
    return trace(fixed2(free.div(revenue).times(100)), info.formula!, `(${freeText}) ÷ ${text("revenue")} × 100`);
  }
  const [top, bottom] = info.inputs as [MetricKey, MetricKey];
  const numerator = top === "gross_profit" ? gross() : value(top);
  const numeratorText = top === "gross_profit" ? grossText() : text(top);
  const denominator = value(bottom);
  if (bottom === "equity" && denominator.lte(0)) {
    return { ...base, note: "Shareholders' equity is negative or zero, so this ratio is not meaningful." };
  }
  if (denominator.lte(0)) return { ...base, note: `${MEASURES[bottom].label} is zero or negative.` };
  const percent = info.unit === "percent";
  const result = numerator.div(denominator);
  return {
    ...trace(
      fixed2(percent ? result.times(100) : result),
      info.formula!,
      `${numeratorText} ÷ ${text(bottom)}${percent ? " × 100" : ""}`,
    ),
    note: derivedNote,
  };
}

/** Newest filing that reports every (metric, year) pair, or undefined. */
function commonFiling(company: CompanyFile, pairs: [MetricKey, string][]): number | undefined {
  const [first, ...rest] = pairs;
  const reports = reportsOf(company, first![0], first![1]);
  for (let i = reports.length - 1; i >= 0; i--) {
    const filing = reports[i]![0];
    if (rest.every(([m, y]) => reportsOf(company, m, y).some((r) => r[0] === filing))) return filing;
  }
  return undefined;
}

function missingNote(company: CompanyFile, metrics: MetricKey[], year: string): string {
  const missing = metrics.filter((m) => !reportsOf(company, m, year).length);
  return `${missing.map(inSentence).join(" and ")} not reported for ${year}.`;
}

function chooseLatest(company: CompanyFile, metrics: MetricKey[], year: string): Map<MetricKey, Reported> {
  return new Map(metrics.map((m) => [m, reportsOf(company, m, year).at(-1)!]));
}

function chooseFiling(company: CompanyFile, metrics: MetricKey[], year: string, filing: number): Map<MetricKey, Reported> {
  return new Map(metrics.map((m) => [m, reportsOf(company, m, year).find((r) => r[0] === filing)!]));
}

export function pointOf(company: CompanyFile, measure: Measure, year: string): Point {
  const metrics = inputsFor(company, measure, year);
  if (!metrics.every((m) => reportsOf(company, m, year).length)) {
    return { year, end: company.years[year]?.end ?? "", value: null, citations: [], note: missingNote(company, metrics, year) };
  }
  const filing = metrics.length > 1 ? commonFiling(company, metrics.map((m) => [m, year])) : undefined;
  const chosen = filing === undefined ? chooseLatest(company, metrics, year) : chooseFiling(company, metrics, year, filing);
  return evaluate(company, measure, year, chosen);
}

export function series(company: CompanyFile, measure: Measure): Point[] {
  return sortYears(Object.keys(company.years))
    .map((year) => pointOf(company, measure, year))
    .filter((point) => point.value !== null);
}

/** True when a later figure differs from an earlier one by a whole-number factor, as a stock split does. */
export function isSplit(a: string, b: string): boolean {
  const x = new D(a).abs();
  const y = new D(b).abs();
  if (x.isZero() || y.isZero()) return false;
  const factor = D.max(x, y).div(D.min(x, y));
  const whole = factor.toDecimalPlaces(0);
  return whole.gte(2) && factor.minus(whole).abs().div(whole).lte("0.02");
}

export function percentChange(from: string, to: string): string | null {
  const base = new D(from);
  // A percentage across a loss, or from a profit into one, means nothing.
  if (base.lte(0) || new D(to).lt(0)) return null;
  return fixed2(new D(to).minus(base).div(base).times(100));
}

export function growthOf(company: CompanyFile, measure: Measure, from: string, to: string): GrowthResult {
  const fromMetrics = inputsFor(company, measure, from);
  const toMetrics = inputsFor(company, measure, to);
  const complete = (metrics: MetricKey[], year: string) => metrics.every((m) => reportsOf(company, m, year).length);
  let start: Point;
  let end: Point;
  let likeForLike = false;
  if (complete(fromMetrics, from) && complete(toMetrics, to)) {
    const filing = commonFiling(company, [
      ...fromMetrics.map((m): [MetricKey, string] => [m, from]),
      ...toMetrics.map((m): [MetricKey, string] => [m, to]),
    ]);
    likeForLike = filing !== undefined;
    start = filing === undefined ? pointOf(company, measure, from)
      : evaluate(company, measure, from, chooseFiling(company, fromMetrics, from, filing));
    end = filing === undefined ? pointOf(company, measure, to)
      : evaluate(company, measure, to, chooseFiling(company, toMetrics, to, filing));
  } else {
    start = pointOf(company, measure, from);
    end = pointOf(company, measure, to);
  }
  const result: GrowthResult = { percent: null, from: start, to: end, likeForLike };
  if (start.value === null || end.value === null) {
    result.note = start.value === null ? start.note : end.note;
    return result;
  }
  const restated = [...start.citations, ...end.citations].some((c) => c.restated);
  const percent = percentChange(start.value, end.value);
  if (percent === null) {
    result.note = new D(start.value).lte(0)
      ? `The ${from} figure is zero or negative, so a growth percentage is not meaningful.`
      : `The ${to} figure is negative, so a growth percentage is not meaningful.`;
    return result;
  }
  result.percent = percent;
  if (!likeForLike && restated) {
    result.note = `No single filing reports both ${from} and ${to}, and the filings disagree on a figure, so the two periods may not be like for like.`;
  }
  const unit = MEASURES[measure].unit;
  result.trace = {
    label: `${shortName(company.name)} ${inSentence(measure)} growth, ${from} to ${to}`,
    formula: "(later − earlier) ÷ earlier × 100",
    substituted: `(${formatValue(end.value, unit, company.currency, false)} − ${formatValue(start.value, unit, company.currency, false)}) ÷ ${formatValue(start.value, unit, company.currency, false)} × 100`,
    result: percent,
    unit: "percent",
    inputs: [...start.citations, ...end.citations].map((c) => c.id),
  };
  return result;
}

export function restatements(company: CompanyFile): Restatement[] {
  const out: { item: Restatement; size: number }[] = [];
  for (const metric of Object.keys(company.facts) as MetricKey[]) {
    for (const [year, reports] of Object.entries(company.facts[metric] ?? {})) {
      if (reports.length < 2) continue;
      const first = reports[0]!;
      const last = reports.at(-1)!;
      if (!disagree(company, metric, first, last)) continue;
      const original = onTodaysBasis(company, metric, first);
      // Backstop for a split the data does not list.
      if (isPerShare(metric) && isSplit(original.toFixed(), onTodaysBasis(company, metric, last).toFixed())) continue;
      const now = onTodaysBasis(company, metric, last);
      const change = original.isZero() ? null : now.minus(original).div(original.abs()).times(100);
      if (change && change.abs().lt("0.05")) continue;
      const originalCitation = citationFor(company, metric, year, first);
      originalCitation.id += ":original";
      out.push({
        size: change ? change.abs().toNumber() : Number.MAX_SAFE_INTEGER,
        item: {
          measure: metric,
          year,
          end: company.years[year]?.end ?? "",
          original: originalCitation,
          current: citationFor(company, metric, year, last),
          before: original.toDecimalPlaces(4).toFixed(),
          after: now.toDecimalPlaces(4).toFixed(),
          splitAdjusted: !factorFor(company, metric, first).eq(1) || !factorFor(company, metric, last).eq(1),
          changePercent: change ? fixed2(change) : null,
        },
      });
    }
  }
  return out
    .sort((a, b) => b.size - a.size || yearNumber(b.item.year) - yearNumber(a.item.year))
    .map((entry) => entry.item);
}

/** Companies whose latest year is old enough that a newer annual report has probably been filed. */
export function outdated(index: CorpusIndex, ticker: string): string | undefined {
  const end = index.companies.find((c) => c.ticker === ticker)?.latestEnd;
  return end && Date.parse(index.dataThrough) - Date.parse(end) > 456 * 86_400_000 ? end : undefined;
}
