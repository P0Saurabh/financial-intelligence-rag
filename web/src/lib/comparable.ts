import { growthOf, pointOf, type Measure } from "./engine.ts";
import type { CompanyFile } from "../../shared/types.ts";

export interface Break {
  from: string;
  to: string;
  /** Plain sentence for the chart notes and the readout. */
  reason: string;
}

/** Below this relative difference two filed values are treated as the same basis. */
const TOLERANCE = 0.005;

const same = (a: string, b: string) => Math.abs(Number(a) - Number(b)) <= TOLERANCE * Math.max(Math.abs(Number(a)), Math.abs(Number(b)));

const list = (years: string[]) => years.join(" and ");

/**
 * Charts plot the latest filed value of each year. Two neighbouring values are only like for like
 * if the filing that reports both years agrees with what is plotted, or, where no filing reports
 * both, if neither year was reported differently anywhere.
 */
export function breakBetween(company: CompanyFile, measure: Measure, from: string, to: string): Break | null {
  const shown = [pointOf(company, measure, from), pointOf(company, measure, to)];
  if (shown.some((p) => p.value === null)) return null;
  const g = growthOf(company, measure, from, to);
  const lead = `${from} and ${to} are not like for like:`;
  if (g.likeForLike) {
    const filed = [g.from.value, g.to.value];
    const changed = [from, to].filter((_, i) => filed[i] !== null && !same(filed[i]!, shown[i].value!));
    if (!changed.length) return null;
    const other = changed.length === 1 ? (changed[0] === from ? to : from) : null;
    return {
      from, to,
      reason: other
        ? `${lead} a later filing reported ${changed[0]} differently and did not repeat ${other}.`
        : `${lead} later filings reported both differently, and not together.`,
    };
  }
  const changed = [from, to].filter((_, i) =>
    shown[i].citations.some((c) => c.restated?.some((r) => !same(r.value, c.value))),
  );
  if (!changed.length) return null;
  return { from, to, reason: `${lead} no filing reports both, and filings disagree on ${list(changed)}.` };
}

/** Breaks between consecutive plotted years, keyed by the later year. */
export function breaksFor(company: CompanyFile, measure: Measure, years: string[]): Record<string, Break> {
  const out: Record<string, Break> = {};
  for (let i = 1; i < years.length; i++) {
    const b = breakBetween(company, measure, years[i - 1], years[i]);
    if (b) out[years[i]] = b;
  }
  return out;
}
