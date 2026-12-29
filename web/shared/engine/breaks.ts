/** Finds neighbouring years whose latest filed values do not count the same thing. */
import type { CompanyFile, MetricKey } from "../types.ts";
import type { Break, Measure } from "./contract.ts";
import { MEASURES, inSentence } from "./measures.ts";
import { growthOf, pointOf, series, shortName, yearNumber } from "./calc.ts";

/** Below this relative difference two filed values are treated as the same basis. */
const TOLERANCE = 0.005;
const same = (a: string, b: string) => Math.abs(Number(a) - Number(b)) <= TOLERANCE * Math.max(Math.abs(Number(a)), Math.abs(Number(b)));
/** Per share figures filed before and after a split differ by the rounding of a cent. */
const SPLIT_ROUNDING = 0.0075;
const list = (years: string[]) => years.join(" and ");

/** Every fiscal year from the first to the last, whether or not it has a figure. */
export function yearsBetween(first: string, last: string): string[] {
  return Array.from({ length: Math.max(yearNumber(last) - yearNumber(first) + 1, 0) }, (_, i) => `FY${yearNumber(first) + i}`);
}

/** "FY2016 and FY2018 to FY2022": runs of three or more years as a range, others one by one. */
export function yearsText(years: string[]): string {
  const runs: number[][] = [];
  for (const year of [...new Set(years)].map(yearNumber).sort((a, b) => a - b)) {
    if (runs.at(-1)?.at(-1) === year - 1) runs.at(-1)!.push(year);
    else runs.push([year]);
  }
  const parts = runs.flatMap((run) => (run.length > 2 ? [`FY${run[0]} to FY${run.at(-1)}`] : run.map((y) => `FY${y}`)));
  return parts.length < 2 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
}

/** Which of the years have no figure, and why, so that a gap is never read as data. */
export function gapNotes(company: CompanyFile, measure: Measure, years: string[]): string[] {
  const empty = years.map((year) => pointOf(company, measure, year)).filter((p) => p.value === null);
  const negative = empty.filter((p) => /equity is negative/.test(p.note ?? "")).map((p) => p.year);
  const absent = empty.map((p) => p.year).filter((y) => !negative.includes(y));
  const what = `${shortName(company.name)} ${inSentence(measure)}`;
  return [
    ...(negative.length ? [`${what} is not meaningful for ${yearsText(negative)}, because equity was zero or negative.`] : []),
    ...(absent.length ? [`The data has no ${what} for ${yearsText(absent)}.`] : []),
  ];
}

const YARDSTICKS: MetricKey[] = ["net_profit", "assets", "equity"];

/**
 * True when the figure first filed for a year is missing from the data: other figures of that year
 * start with an earlier annual report. The filer then used a tag that is not collected.
 */
export function firstFiledMissing(company: CompanyFile, metric: MetricKey, year: string): boolean {
  const filed = (m: MetricKey) => {
    const first = company.facts[m]?.[year]?.[0];
    return first ? Date.parse(company.filings[first[0]]!.filed) : undefined;
  };
  const own = filed(metric);
  if (own === undefined) return false;
  const others = YARDSTICKS.filter((m) => m !== metric).map(filed).filter((t) => t !== undefined);
  return others.length > 0 && own - Math.min(...others) > 200 * 86_400_000;
}

/**
 * The latest filed value of each year is what is shown. Two neighbouring values are only like for
 * like if the filing that reports both years agrees with what is shown, or, where no filing reports
 * both, if neither year was reported differently anywhere.
 */
export function breakBetween(company: CompanyFile, measure: Measure, from: string, to: string): Break | null {
  const shown = [pointOf(company, measure, from), pointOf(company, measure, to)];
  if (shown.some((p) => p.value === null)) return null;
  const g = growthOf(company, measure, from, to);
  const alike = (a: string, b: string) => same(a, b) ||
    (measure === "eps_diluted" && Boolean(company.splits?.length) && Math.abs(Number(a) - Number(b)) <= SPLIT_ROUNDING);
  const lead = `${from} and ${to} are not like for like:`;
  const unsure = `${from} and ${to} may not be like for like:`;
  if (g.likeForLike) {
    const filed = [g.from.value, g.to.value];
    const changed = [from, to].filter((_, i) => filed[i] !== null && !alike(filed[i]!, shown[i]!.value!));
    if (!changed.length) return null;
    const other = changed.length === 1 ? (changed[0] === from ? to : from) : null;
    return {
      from, to, proven: true,
      reason: other
        ? `${lead} a later filing reported ${changed[0]} differently and did not repeat ${other}.`
        : `${lead} later filings reported both differently, and not together.`,
    };
  }
  const changed = [from, to].filter((_, i) => shown[i]!.citations.some((c) => c.restated?.some((r) => !same(r.value, c.value))));
  if (changed.length) return { from, to, proven: false, reason: `${unsure} no filing reports both, and filings disagree on ${list(changed)}.` };
  const unseen = [from, to].filter((year, i) => shown[i]!.citations.some((c) => firstFiledMissing(company, c.measure, year)));
  if (unseen.length) return { from, to, proven: false, reason: `${unsure} no filing reports both, and the ${inSentence(measure)} first filed for ${list(unseen)} is not in the data.` };
  return null;
}

/** Breaks between consecutive years, keyed by the later year. */
export function breaksFor(company: CompanyFile, measure: Measure, years: string[]): Record<string, Break> {
  const out: Record<string, Break> = {};
  for (let i = 1; i < years.length; i++) {
    const b = breakBetween(company, measure, years[i - 1]!, years[i]!);
    if (b) out[years[i]!] = b;
  }
  return out;
}

/** Breaks a change from one year to another runs across. None when one filing reports both ends. */
export function breaksAcross(company: CompanyFile, measure: Measure, from: string, to: string): Break[] {
  if (growthOf(company, measure, from, to).likeForLike) return [];
  const years = series(company, measure).map((p) => p.year).filter((y) => yearNumber(y) >= yearNumber(from) && yearNumber(y) <= yearNumber(to));
  return Object.values(breaksFor(company, measure, years));
}

/** The figures behind a measure whose first filed value is missing, with their years. */
export function unseenFirstFilings(company: CompanyFile, measure: Measure, years: string[]): { metric: MetricKey; years: string[] }[] {
  return (MEASURES[measure].inputs ?? [measure as MetricKey])
    .map((metric) => ({ metric, years: years.filter((y) => firstFiledMissing(company, metric, y)) }))
    .filter((m) => m.years.length > 0);
}
