import Decimal from "decimal.js";
import type { CalcTrace } from "../types.ts";

export const D = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP });

export const fixed2 = (value: Decimal): string => {
  const text = value.toFixed(2);
  return text === "-0.00" ? "0.00" : text;
};

function group(text: string): string {
  const [whole, fraction] = text.split(".");
  const grouped = whole!.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return fraction === undefined ? grouped : `${grouped}.${fraction}`;
}

const symbol = (currency: string) => (currency === "USD" ? "$" : `${currency} `);

const SCALES: [Decimal, string][] = [
  [new D("1e12"), "T"], [new D("1e9"), "B"], [new D("1e6"), "M"], [new D("1e3"), "K"],
];

function short(abs: Decimal): string {
  for (let i = 0; i < SCALES.length; i++) {
    const [size, suffix] = SCALES[i]!;
    if (abs.lt(size)) continue;
    const scaled = abs.div(size).toFixed(1);
    // 999.96B rounds to 1000.0B; promote it to the next unit.
    if (i > 0 && scaled === "1000.0") return `1.0${SCALES[i - 1]![1]}`;
    return `${scaled}${suffix}`;
  }
  return group(abs.toFixed(abs.isInteger() ? 0 : 2));
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-06-30" -> "30 Jun 2026". */
export function formatDate(iso: string): string {
  const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(iso);
  return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : iso;
}

export function formatValue(
  value: string, unit: CalcTrace["unit"], currency = "USD", compact = true,
): string {
  const number = new D(value);
  const sign = number.isNegative() && !number.isZero() ? "-" : "";
  const abs = number.abs();
  switch (unit) {
    case "percent":
      return `${sign}${abs.toFixed(compact ? 1 : 2)}%`;
    case "ratio":
      return `${sign}${abs.toFixed(2)}`;
    case "per_share":
      // The full form keeps every decimal, so that a printed calculation reproduces its result.
      return `${sign}${symbol(currency)}${group(abs.toFixed(compact ? 2 : Math.max(2, abs.decimalPlaces())))}`;
    case "shares":
      return `${sign}${compact ? short(abs) : group(abs.toFixed())}`;
    default:
      return `${sign}${symbol(currency)}${compact ? short(abs) : group(abs.toFixed())}`;
  }
}
