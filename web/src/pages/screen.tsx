import { MEASURES, type Measure } from "../lib/engine.ts";
import { Fig, figureSource, growthSource } from "../components/source.tsx";
import { CopyButton, Loaded, MeasureSelect, PageHead, Scroll } from "../components/ui.tsx";
import { PAGES } from "../lib/meta.ts";
import { downloadCsv, fmtCount, type Unit } from "../lib/format.ts";
import { Link, navigate, useLocation, usePage } from "../lib/router.tsx";
import { latestValue, previousYear, useLatest, useRevenueGrowth, type LatestRow } from "../lib/snapshot.ts";

const GROWTH = "revenue_growth";
type Field = Measure | typeof GROWTH;
interface Rule { field: Field; op: "gt" | "lt"; value: string }

const isField = (f: string): f is Field => f === GROWTH || Object.hasOwn(MEASURES, f);
const label = (f: Field) => (f === GROWTH ? "Revenue growth" : MEASURES[f].label);
const unitOf = (f: Field): Unit => (f === GROWTH ? "percent" : MEASURES[f].unit);
/** Amounts in different currencies cannot share a threshold or an order. */
const isAmount = (f: Field) => unitOf(f) === "money" || unitOf(f) === "per_share";
const unitHint = (f: Field) =>
  ({ percent: "%", ratio: "times", money: "US$ billion", per_share: "US$ per share", shares: "billion shares" })[unitOf(f)];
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
  const [sortField = "", dir] = (params.get("sort") ?? "").split(":");
  return {
    rules,
    sector: params.get("s") ?? "",
    sort: isField(sortField) || sortField === "name" ? (sortField as Field | "name") : "name",
    dir: dir === "desc" ? ("desc" as const) : ("asc" as const),
  };
}

type State = ReturnType<typeof parse>;

function write(s: State) {
  const p = new URLSearchParams();
  if (s.sector) p.set("s", s.sector);
  if (s.rules.length) p.set("r", s.rules.map((r) => `${r.field}:${r.op}:${r.value}`).join(","));
  if (s.sort !== "name" || s.dir !== "asc") p.set("sort", `${s.sort}:${s.dir}`);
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
          const get = (r: LatestRow, f: Field) => (f === GROWTH ? growth.data?.[r.company.ticker]?.percent ?? null : latestValue(r, f));
          const usdOnly = state.rules.some((r) => isAmount(r.field) && r.value !== "") || (state.sort !== "name" && isAmount(state.sort));
          const waiting = !growth.data && (state.sort === GROWTH || state.rules.some((r) => r.field === GROWTH));
          const active = state.rules.filter((r) => r.value !== "" && Number.isFinite(Number(r.value)));
          const columns = [...new Set<Field>(["revenue", "net_margin", GROWTH, ...state.rules.map((r) => r.field), ...(state.sort === "name" ? [] : [state.sort])])];
          const found = rows
            .filter((r) => !state.sector || r.company.sector === state.sector)
            .filter((r) => !usdOnly || r.company.currency === "USD")
            .filter((r) =>
              active.every((rule) => {
                const v = get(r, rule.field);
                if (v == null) return false;
                const n = Number(v) / scaleOf(rule.field);
                return rule.op === "gt" ? n > Number(rule.value) : n < Number(rule.value);
              }),
            )
            .sort((a, b) => {
              const sign = state.dir === "asc" ? 1 : -1;
              if (state.sort === "name") return sign * a.company.name.localeCompare(b.company.name);
              const [x, y] = [get(a, state.sort), get(b, state.sort)];
              if (x == null || y == null) return x == null ? (y == null ? 0 : 1) : -1;
              return sign * (Number(x) - Number(y));
            });
          const sectors = [...new Set(rows.map((r) => r.company.sector))].sort();

          const header = (f: Field | "name", text: string, className?: string) => (
            <th key={f} scope="col" className={className} aria-sort={state.sort === f ? (state.dir === "asc" ? "ascending" : "descending") : "none"}>
              <button type="button" className="sort" onClick={() => set({ sort: f, dir: state.sort === f ? (state.dir === "asc" ? "desc" : "asc") : f === "name" ? "asc" : "desc" })}>
                {text}
                <span aria-hidden="true">{state.sort === f ? (state.dir === "asc" ? " ↑" : " ↓") : ""}</span>
              </button>
            </th>
          );

          return (
            <>
              <p className="presets">
                Start from:{" "}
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
                  <div className="rule" key={i}>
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
                      {unitHint(rule.field)}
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

              {usdOnly && <p className="muted">Comparing amounts, so only companies that report in US dollars are listed. Amounts are not converted.</p>}
              {growth.error && <p className="neg" role="alert">Revenue growth could not be loaded. {growth.error}</p>}
              {waiting ? (
                <p role="status" className="muted loading">Calculating revenue growth from the filings…</p>
              ) : (
                <>
                  <p role="status"><strong>{fmtCount(found.length)}</strong> of {fmtCount(rows.length)} companies match.</p>
                  {found.length === 0 ? (
                    <p>No company meets every rule. Loosen one, or clear the filters.</p>
                  ) : (
                    <Scroll label="Screening results">
                      <table className="dense">
                        <caption className="sr-only">Companies matching the filters, latest fiscal year</caption>
                        <thead>
                          <tr>
                            {header("name", "Company", "stick")}
                            <th scope="col">Year</th>
                            {columns.map((f) => header(f, label(f), "num"))}
                          </tr>
                        </thead>
                        <tbody>
                          {found.map((r) => {
                            const { ticker, name, currency } = r.company;
                            return (
                              <tr key={ticker}>
                                <th scope="row" className="stick"><Link to={`/company/${ticker}`}>{name}</Link></th>
                                <td>{r.year}</td>
                                {columns.map((f) => (
                                  <td className="num" key={f}>
                                    <Fig
                                      value={get(r, f)} unit={unitOf(f)} currency={currency}
                                      label={`Source for ${name} ${label(f).toLowerCase()} ${r.year}`}
                                      source={f === GROWTH ? growthSource(ticker, "revenue", previousYear(r.year), r.year) : figureSource(ticker, f, r.year)}
                                    />
                                  </td>
                                ))}
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </Scroll>
                  )}
                  <p className="actions">
                    <button
                      type="button" className="btn" disabled={!found.length}
                      onClick={() => downloadCsv("omnifex-screen.csv", [
                        ["company", "ticker", "sector", "fiscal_year", "currency", ...columns.map((f) => `${label(f)} (${unitOf(f)})`)],
                        ...found.map((r) => [r.company.name, r.company.ticker, r.company.sector, r.year, r.company.currency, ...columns.map((f) => get(r, f))]),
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
