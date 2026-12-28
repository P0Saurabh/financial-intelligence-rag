import { MEASURES, inSentence, pointOf, type Measure } from "../lib/engine.ts";
import { fmtDate, type Unit } from "../lib/format.ts";
import { Link } from "../lib/router.tsx";
import { latestValue, previousYear, type GrowthByTicker, type LatestRow } from "../lib/snapshot.ts";
import { Fig, figureSource, growthSource, missing } from "./source.tsx";
import { Scroll } from "./ui.tsx";

export const GROWTH = "revenue_growth";
export type Field = Measure | typeof GROWTH;
export interface Sort { by: Field | "name"; dir: "asc" | "desc" }

export const isField = (f: string): f is Field => f === GROWTH || Object.hasOwn(MEASURES, f);
export const fieldLabel = (f: Field) => (f === GROWTH ? "Revenue growth" : MEASURES[f].label);
export const unitOf = (f: Field): Unit => (f === GROWTH ? "percent" : MEASURES[f].unit);
/** Amounts in different currencies cannot share a threshold or an order. */
export const isAmount = (f: Field) => unitOf(f) === "money" || unitOf(f) === "per_share";

export const fieldValue = (row: LatestRow, f: Field, growth: GrowthByTicker | undefined) =>
  f === GROWTH ? growth?.[row.company.ticker]?.percent ?? null : latestValue(row, f);

/** "net_margin:desc" in an address, and back. */
export function readSort(text: string | null): Sort {
  const [by = "", dir] = (text ?? "").split(":");
  return { by: isField(by) ? by : "name", dir: dir === "desc" ? "desc" : "asc" };
}
export const writeSort = ({ by, dir }: Sort) => (by === "name" && dir === "asc" ? null : `${by}:${dir}`);

/** Companies without the figure go last whichever way the column is sorted. */
export function sortRows(rows: LatestRow[], { by, dir }: Sort, growth: GrowthByTicker | undefined) {
  const sign = dir === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    if (by === "name") return sign * a.company.name.localeCompare(b.company.name);
    const [x, y] = [fieldValue(a, by, growth), fieldValue(b, by, growth)];
    if (x == null || y == null) return x == null ? (y == null ? 0 : 1) : -1;
    return sign * (Number(x) - Number(y)) || a.company.name.localeCompare(b.company.name);
  });
}

/** One row per company, latest filed year. Grouped by sector only while sorted by name. */
export function CompanyTable({ label, rows, fields, growth, growthFailed, sort, onSort, grouped }: {
  label: string; rows: LatestRow[]; fields: Field[];
  growth: GrowthByTicker | undefined; growthFailed?: boolean;
  sort: Sort; onSort: (sort: Sort) => void; grouped?: boolean;
}) {
  const header = (f: Field | "name", text: string, className: string) => {
    const on = sort.by === f;
    const flipped = sort.dir === "asc" ? "desc" : "asc";
    return (
      <th key={f} scope="col" className={className} aria-sort={on ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}>
        <button type="button" className="sort" onClick={() => onSort({ by: f, dir: on ? flipped : f === "name" ? "asc" : "desc" })}>
          {text}<span className="arrow" aria-hidden="true">{on ? (sort.dir === "asc" ? "↑" : "↓") : "↕"}</span>
        </button>
      </th>
    );
  };

  const line = (r: LatestRow) => {
    const { ticker, name, currency } = r.company;
    return (
      <tr key={ticker}>
        <th scope="row" className="stick"><Link to={`/company/${ticker}`}>{name}</Link><span className="under">{ticker} {r.year}{r.outdated && `, ended ${fmtDate(r.outdated)}`}</span></th>
        {fields.map((f) => (
          <td className="num" key={f}>
            <Fig
              value={fieldValue(r, f, growth)} unit={unitOf(f)} currency={currency}
              missing={f !== GROWTH ? missing(pointOf(r.file, f, r.year)) : growth ? undefined : growthFailed ? "not loaded" : "loading"}
              label={`Source for ${name} ${f === GROWTH ? "revenue growth" : inSentence(f)} ${r.year}`}
              source={f === GROWTH ? growthSource(ticker, "revenue", previousYear(r.year), r.year) : figureSource(ticker, f, r.year)}
            />
          </td>
        ))}
      </tr>
    );
  };

  const sectors = grouped ? [...new Set(rows.map((r) => r.company.sector))].sort() : [];
  return (
    <Scroll label={label}>
      <table className="dense companies">
        <caption className="sr-only">{label}, latest filed year</caption>
        <thead>
          <tr>
            {header("name", "Company", "stick")}
            {fields.map((f) => header(f, fieldLabel(f), "num"))}
          </tr>
        </thead>
        {grouped ? sectors.map((sector) => (
          <tbody key={sector}>
            <tr className="group"><th scope="colgroup" colSpan={fields.length + 1}><span>{sector}</span></th></tr>
            {rows.filter((r) => r.company.sector === sector).map(line)}
          </tbody>
        )) : <tbody>{rows.map(line)}</tbody>}
      </table>
    </Scroll>
  );
}
