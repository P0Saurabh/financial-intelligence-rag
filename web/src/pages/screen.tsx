import {
  CompanyTable, GROWTH, fieldLabel, fieldValue, isAmount, isField, readSort, sortRows, unitOf, writeSort, type Field, type Sort,
} from "../components/company-table.tsx";
import { CopyButton, Loaded, MeasureSelect, PageHead } from "../components/ui.tsx";
import { PAGES } from "../lib/meta.ts";
import { downloadCsv, fmtCount } from "../lib/format.ts";
import { Link, navigate, useLocation, usePage } from "../lib/router.tsx";
import { useLatest, useRevenueGrowth } from "../lib/snapshot.ts";

interface Rule { field: Field; op: "gt" | "lt"; value: string }

const unitHint = (f: Field) =>
  ({ percent: "%", points: "points", ratio: "times", money: "US$ billion", per_share: "US$ per share", shares: "billion shares" })[unitOf(f)];
const scaleOf = (f: Field) => (unitOf(f) === "money" || unitOf(f) === "shares" ? 1e9 : 1);

const PRESETS: { name: string; query: string }[] = [
  { name: "High margin and growing", query: "r=net_margin:gt:20,revenue_growth:gt:10" },
  { name: "Heavy research spenders", query: "r=rd_intensity:gt:15" },
  { name: "Strong cash generation", query: "r=fcf_margin:gt:20&sort=fcf_margin:desc" },
  { name: "Shrinking revenue", query: "r=revenue_growth:lt:0&sort=revenue_growth:asc" },
  { name: "US$100bn revenue and over", query: "r=revenue:gt:100&sort=revenue:desc" },
];

function parse(params: URLSearchParams) {
  const rules: Rule[] = (params.get("r") ?? "")
    .split(",")
    .map((part) => part.split(":"))
    .filter(([f, op]) => isField(f ?? "") && (op === "gt" || op === "lt"))
    .map(([field, op, value]) => ({ field: field as Field, op: op as Rule["op"], value: value ?? "" }))
    .slice(0, 4);
  return { rules, sector: params.get("s") ?? "", sort: readSort(params.get("sort")) };
}

interface State { rules: Rule[]; sector: string; sort: Sort }

function write(s: State) {
  const p = new URLSearchParams();
  if (s.sector) p.set("s", s.sector);
  if (s.rules.length) p.set("r", s.rules.map((r) => `${r.field}:${r.op}:${r.value}`).join(","));
  const sort = writeSort(s.sort);
  if (sort) p.set("sort", sort);
  const q = p.toString().replace(/%3A/g, ":").replace(/%2C/g, ",");
  navigate(q ? `/screen?${q}` : "/screen", { replace: true });
}

export default function ScreenPage() {
  usePage(PAGES.screen.title, PAGES.screen.description);
  const latest = useLatest();
  const growth = useRevenueGrowth();
  const state = parse(useLocation().params);
  const set = (patch: Partial<State>) => write({ ...state, ...patch });
  const setRule = (i: number, patch: Partial<Rule>) => set({ rules: state.rules.map((r, j) => (i === j ? { ...r, ...patch } : r)) });

  return (
    <>
      <PageHead title="Screen companies" lede="Every company's latest filed year. Set up to four rules; a company must meet all of them." />
      <div className="wrap page-body">
      <Loaded state={latest} what="the screening data">
        {({ rows }) => {
          const { by } = state.sort;
          const active = state.rules.filter((r) => r.value !== "" && Number.isFinite(Number(r.value)));
          const usdOnly = active.some((r) => isAmount(r.field)) || (by !== "name" && isAmount(by));
          const waiting = !growth.data && !growth.error && (by === GROWTH || active.some((r) => r.field === GROWTH));
          const columns = [...new Set<Field>(["revenue", "net_margin", GROWTH, ...state.rules.map((r) => r.field), ...(by === "name" ? [] : [by])])];
          const matching = rows
            .filter((r) => !state.sector || r.company.sector === state.sector)
            .filter((r) => !usdOnly || r.company.currency === "USD")
            .filter((r) =>
              active.every((rule) => {
                const v = fieldValue(r, rule.field, growth.data);
                if (v == null) return false;
                const n = Number(v) / scaleOf(rule.field);
                return rule.op === "gt" ? n > Number(rule.value) : n < Number(rule.value);
              }),
            );
          const found = sortRows(matching, state.sort, growth.data);
          const sectors = [...new Set(rows.map((r) => r.company.sector))].sort();

          return (
            <>
              <p className="presets">
                <span className="muted">Start from</span>
                {PRESETS.map((p) => <Link key={p.name} to={`/screen?${p.query}`} onClick={(e) => { e.preventDefault(); navigate(`/screen?${p.query}`, { replace: true }); }}>{p.name}</Link>)}
              </p>
              <fieldset className="rules">
                <legend className="sr-only">Filters</legend>
                <label>
                  Sector
                  <select value={state.sector} onChange={(e) => set({ sector: e.target.value })}>
                    <option value="">All sectors</option>
                    {sectors.map((s) => <option key={s}>{s}</option>)}
                  </select>
                </label>
                {state.rules.map((rule, i) => (
                  <div className="rule" key={i} role="group" aria-label={`Rule ${i + 1}`}>
                    <label>
                      Measure
                      <MeasureSelect value={rule.field} extra={[{ key: GROWTH, label: "Revenue growth" }]} onChange={(v) => setRule(i, { field: v as Field })} />
                    </label>
                    <label>
                      Is
                      <select value={rule.op} onChange={(e) => setRule(i, { op: e.target.value as Rule["op"] })}>
                        <option value="gt">above</option>
                        <option value="lt">below</option>
                      </select>
                    </label>
                    <label>
                      Value, {unitHint(rule.field)}
                      <input type="number" step="any" inputMode="decimal" value={rule.value} onChange={(e) => setRule(i, { value: e.target.value })} />
                    </label>
                    <button type="button" className="linkish" aria-label={`Remove rule ${i + 1}`} onClick={() => set({ rules: state.rules.filter((_, j) => j !== i) })}>Remove</button>
                  </div>
                ))}
                <p className="actions">
                  {state.rules.length < 4 && (
                    <button type="button" className="btn" onClick={() => set({ rules: [...state.rules, { field: "net_margin", op: "gt", value: "" }] })}>Add a rule</button>
                  )}
                  {(state.rules.length > 0 || state.sector) && <button type="button" className="btn" onClick={() => set({ rules: [], sector: "" })}>Clear filters</button>}
                </p>
              </fieldset>

              {!waiting && <p role="status" className="count"><strong>{fmtCount(found.length)}</strong> of {fmtCount(rows.length)} companies match.</p>}
              {usdOnly && <p className="muted">Comparing amounts, so only companies that report in US dollars are listed. Amounts are not converted.</p>}
              {growth.error && <p className="neg" role="alert">Revenue growth could not be loaded. {growth.error}</p>}
              {waiting ? (
                <p role="status" className="muted loading">Calculating revenue growth from the filings…</p>
              ) : (
                <>
                  {found.length === 0 ? (
                    <p>No company meets every rule. Loosen one, or clear the filters.</p>
                  ) : (
                    <CompanyTable label="Matching companies" rows={found} fields={columns} growth={growth.data} growthFailed={Boolean(growth.error)} sort={state.sort} onSort={(sort) => set({ sort })} />
                  )}
                  <p className="actions">
                    <button
                      type="button" className="btn" disabled={!found.length}
                      onClick={() => downloadCsv("omnifex-screen.csv", [
                        ["company", "ticker", "sector", "fiscal_year", "currency", ...columns.map((f) => `${fieldLabel(f)} (${unitOf(f)})`)],
                        ...found.map((r) => [r.company.name, r.company.ticker, r.company.sector, r.year, r.company.currency, ...columns.map((f) => fieldValue(r, f, growth.data))]),
                      ])}
                    >
                      Download CSV
                    </button>
                    <CopyButton text={() => location.href}>Copy link</CopyButton>
                  </p>
                </>
              )}
            </>
          );
        }}
      </Loaded>
      </div>
    </>
  );
}
