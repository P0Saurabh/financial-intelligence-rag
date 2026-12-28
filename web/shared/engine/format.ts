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

function short(abs: Decimal, digits = 1): string {
  for (let i = 0; i < SCALES.length; i++) {
    const [size, suffix] = SCALES[i]!;
    if (abs.lt(size)) continue;
    const scaled = abs.div(size).toFixed(digits);
    // 999.96B rounds to 1000.0B; promote it to the next unit.
    if (i > 0 && Number(scaled) === 1000) return `${new D(1).toFixed(digits)}${SCALES[i - 1]![1]}`;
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

/** A count with more decimals than usual: "1.095B". */
export const formatCount = (value: string, digits: number): string => short(new D(value).abs(), digits);

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const monthName = (month: number): string => MONTH_NAMES[month - 1]!;

/** An amount with more decimals than usual, for telling two close ones apart: "$7.49B". */
export function formatClose(value: string, currency: string, digits: number): string {
  const number = new D(value);
  return `${number.isNegative() && !number.isZero() ? "-" : ""}${symbol(currency)}${short(number.abs(), digits)}`;
}

export function formatValue(
  value: string, unit: CalcTrace["unit"], currency = "USD", compact = true,
): string {
  const number = new D(value);
  const sign = number.isNegative() && !number.isZero() ? "-" : "";
  const abs = number.abs();
  switch (unit) {
    case "percent":
      // One decimal reads well; a small figure keeps two, so it is not shown as zero.
      return `${sign}${group(abs.toFixed(compact && (abs.isZero() || abs.gte("0.1")) ? 1 : 2))}%`;
    case "points":
      return `${sign}${group(abs.toFixed(compact && (abs.isZero() || abs.gte("0.1")) ? 1 : 2))} points`;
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
