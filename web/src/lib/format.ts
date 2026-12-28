import { formatValue } from "./engine.ts";
import type { CalcTrace } from "../../shared/types.ts";

export type Unit = CalcTrace["unit"];

/** Sentences and figures on the page use a true minus sign. Data that is exported keeps the hyphen. */
export const minus = (text: string) => text.replace(/(^|[\s(|])-(?=[$\d]|[A-Z]{3} \d)/g, "$1\u2212");

export const fmt = (value: string, unit: Unit, currency?: string, compact = true) =>
  minus(formatValue(value, unit, currency, compact));

export const isNegative = (v: string | null | undefined) => !!v && v.startsWith("-") && /[1-9]/.test(v);

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2025-09-27" -> "27 Sep 2025" */
export function fmtDate(iso: string) {
  const [y, m, d] = iso.split("-").map(Number);
  return y && m && d ? `${d} ${MONTHS[m - 1]} ${y}` : iso;
}

export const fmtCount = (n: number) => n.toLocaleString("en-US");

export function toCsv(rows: (string | number | null | undefined)[][]) {
  const cell = (v: string | number | null | undefined) => {
    let s = v == null ? "" : String(v);
    // Stop spreadsheets reading text as a formula. Plain negative numbers stay numbers.
    if (/^[=+@\t\r]/.test(s) || (s.startsWith("-") && !/^-\d+(\.\d+)?$/.test(s))) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return rows.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}

export function downloadCsv(name: string, rows: (string | number | null | undefined)[][]) {
  const url = URL.createObjectURL(new Blob(["﻿" + toCsv(rows)], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
