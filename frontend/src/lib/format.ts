/** Lakh and crore amounts use Indian digit groups; every other scale uses groups of three. */
const INDIAN = new Set(["lakh", "lakhs", "crore", "crores"]);

const SCALE: Record<string, number> = {
  unit: 1, units: 1, thousand: 1e3, thousands: 1e3, lakh: 1e5, lakhs: 1e5, million: 1e6, millions: 1e6,
  "lakh crore": 1e12, trillion: 1e12, crore: 1e7, crores: 1e7, billion: 1e9, billions: 1e9,
};
const SYMBOL: Record<string, string> = { INR: "₹", USD: "$", EUR: "€", GBP: "£", JPY: "¥" };

/** Groups the digits of a decimal string. The value is never turned into a float, so no digit is lost. */
export function groupDigits(value: string, scale = "") {
  const match = /^([-+]?)(\d+)(\.\d+)?$/.exec(value.trim());
  if (!match) return value;
  const [, sign, whole, fraction = ""] = match;
  const pattern = INDIAN.has(scale.toLowerCase()) ? /(?<=\d)(?=(\d\d)*\d{3}$)/g : /(?<=\d)(?=(\d{3})+$)/g;
  return `${sign === "-" ? "−" : ""}${whole.replace(pattern, ",")}${fraction}`;
}

/** "2670210", INR, million -> "₹2,670,210 million" */
export function amount(value: string, currency: string, scale: string) {
  const digits = groupDigits(value, scale);
  const symbol = SYMBOL[currency.toUpperCase()];
  const shown = symbol ? (digits.startsWith("−") ? `−${symbol}${digits.slice(1)}` : symbol + digits) : `${currency} ${digits}`;
  return /^units?$/i.test(scale) ? shown : `${shown} ${scale}`;
}

/** The unit a question names, such as "in crore". */
export const unitAsked = (question: string) => /\b(lakhs?\s+crore|crore|lakh|thousand|million|billion|trillion)s?\b/i.exec(question)?.[1].toLowerCase().replace(/lakhs?\s+/, "lakh ");

/** The same amount in another unit. Units are powers of ten, so the point only moves and no digit is lost. */
export function inUnit(value: string, from: string, to: string) {
  const match = /^([-+]?)(\d+)(?:\.(\d+))?$/.exec(value.trim());
  const [a, b] = [SCALE[from.toLowerCase()], SCALE[to.toLowerCase()]];
  if (!match || !a || !b) return null;
  const [, sign, whole, fraction = ""] = match;
  const shift = Math.round(Math.log10(a / b));
  const digits = whole.padStart(Math.max(0, -shift) + 1, "0") + fraction.padEnd(Math.max(0, shift), "0");
  const point = digits.length - Math.max(fraction.length, shift) + shift;
  const rest = digits.slice(point).replace(/0+$/, "");
  return `${sign === "-" ? "-" : ""}${digits.slice(0, point).replace(/^0+(?=\d)/, "")}${rest ? `.${rest}` : ""}`;
}

/** For bar lengths only; displayed figures come from the original strings. */
export const toBase = (value: string, scale: string) => Number(value) * (SCALE[scale.toLowerCase()] ?? NaN);

const LABELS: Record<string, string> = {
  revenue_growth_pct: "Revenue growth", net_margin_pct: "Net margin", operating_margin_pct: "Operating margin",
  debt_to_equity: "Debt to equity", cagr_pct: "Compound annual growth", yoy_change: "Change on the year before",
  yoy_change_pct: "Change on the year before", percentage_difference: "Percentage difference", percentage_difference_pct: "Percentage difference",
};
export const label = (key: string) => LABELS[key] ?? key.replaceAll("_", " ").replace(/^./, (c) => c.toUpperCase());

const CORPORA: Record<string, string> = {
  financebench_extracted_pages: "FinanceBench pages",
  financebench_extracted_pages_corpus_filters: "FinanceBench pages, with company and year filters",
};
export const corpus = (track?: string) => (track ? CORPORA[track] ?? label(track) : "Not recorded");

/** A calculated result. Changes in money arrive in single currency units, marked "INR (base)". */
export function result(value: string, unit: string) {
  const base = /^([A-Z]{3})(?: \(base\))?$/.exec(unit);
  if (base) return amount(value.replace(/\.0+$/, ""), base[1], "unit");
  return groupDigits(value) + (unit === "%" ? "%" : unit === "ratio" ? " times" : unit ? ` ${unit}` : "");
}

export const page = (c: { printed_page: string | null; pdf_page_index: number }) =>
  c.printed_page ? `Page ${c.printed_page}` : `PDF page ${c.pdf_page_index + 1}`;

export function toCsv(rows: unknown[][]) {
  const cell = (v: unknown) => {
    let s = v == null ? "" : String(v);
    // Stop spreadsheets reading text as a formula. Plain numbers stay numbers.
    if (/^\s*[=+@\t\r-]/.test(s) && !/^[-+]?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
    return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
  };
  return rows.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}

export function download(name: string, text: string, type = "text/plain") {
  // The byte order mark lets Excel read currency symbols correctly.
  const url = URL.createObjectURL(new Blob(["\ufeff" + text], { type: `${type};charset=utf-8` }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
