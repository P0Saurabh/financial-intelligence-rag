import { MEASURES, breaksFor, inSentence, pointOf, type Measure, type Point } from "../lib/engine.ts";
import type { CompanyFile, CorpusIndex } from "../../shared/types.ts";
import { LineChart } from "../components/charts.tsx";
import { Fig, figureSource, missing } from "../components/source.tsx";
import { CopyButton, Loaded, MeasureSelect, PageHead, Scroll } from "../components/ui.tsx";
import { corpus, useAsync } from "../lib/data.ts";
import { PAGES } from "../lib/meta.ts";
import { downloadCsv } from "../lib/format.ts";
import { Link, navigate, useLocation, usePage } from "../lib/router.tsx";

const DEFAULTS = ["AAPL", "MSFT", "GOOGL"];
const MAX = 6;

interface Choice { tickers: string[]; measure: Measure; from: string; to: string }

function write(c: Choice) {
  const p = new URLSearchParams({ c: c.tickers.join(","), m: c.measure });
  if (c.from) p.set("from", c.from);
  if (c.to) p.set("to", c.to);
  navigate(`/compare?${p.toString().replace(/%2C/g, ",")}`, { replace: true });
}

function Results({ files, choice }: { files: CompanyFile[]; choice: Choice }) {
  const { measure } = choice;
  const info = MEASURES[measure];
  const all = [...new Set(files.flatMap((f) => Object.keys(f.years)))].sort();
  const newest = (f: CompanyFile) => Object.keys(f.years).sort().at(-1) ?? "";
  // The latest year that every company has filed, so the lines end together.
  const shared = files.map(newest).sort()[0];
  const to = all.includes(choice.to) ? choice.to : shared ?? "";
  const from = all.includes(choice.from) && choice.from <= to ? choice.from : all.filter((y) => y <= to).at(-6) ?? all[0] ?? "";
  const years = all.filter((y) => y >= from && y <= to);
  const table: { f: CompanyFile; points: Point[] }[] = files.map((f) => ({ f, points: years.map((y) => pointOf(f, measure, y)) }));
  const currencies = [...new Set(files.map((f) => f.currency))];
  const pending = files.filter((f) => newest(f) < to);
  const mixed = currencies.length > 1 && (info.unit === "money" || info.unit === "per_share");

  const yearSelect = (label: string, value: string, set: (v: string) => void) => (
    <label>
      {label}
      <select value={value} onChange={(e) => set(e.target.value)}>
        {all.map((y) => <option key={y}>{y}</option>)}
      </select>
    </label>
  );

  return (
    <>
      <div className="controls">
        {yearSelect("From", from, (v) => write({ ...choice, from: v, to: v > to ? v : to }))}
        {yearSelect("To", to, (v) => write({ ...choice, to: v, from: v < from ? v : from }))}
      </div>
      <p className="muted">{info.description}{info.formula ? ` Calculated as ${info.formula}.` : ""}</p>

      {mixed ? (
        <div className="notice">
          <p className="neg">No chart: these companies report in {currencies.join(" and ")}, and amounts are not converted.</p>
          <p>
            A ratio can be compared across currencies. Try{" "}
            {(["net_margin", "operating_margin", "return_on_equity"] as const).map((m, i) => (
              <span key={m}>
                {i > 0 && ", "}
                <button type="button" className="linkish" onClick={() => write({ ...choice, measure: m })}>{inSentence(m)}</button>
              </span>
            ))}
            . The table below shows each amount in its own currency.
          </p>
        </div>
      ) : (
        <LineChart
          title={`${info.label}, ${from} to ${to}`}
          years={years}
          series={table.map(({ f, points }) => ({ key: f.ticker, label: f.ticker, values: points.map((p) => p.value), breaks: breaksFor(f, measure, years), source: (year) => figureSource(f.ticker, measure, year), absent: (year) => missing(pointOf(f, measure, year)) }))}
          unit={info.unit}
          currency={currencies[0]}
        />
      )}

      <Scroll label="Comparison table" end={years.join()}>
        <table className="dense">
          <caption className="sr-only">{info.label} by company and fiscal year</caption>
          <thead>
            <tr>
              <th scope="col" className="stick">Company</th>
              {years.map((y) => <th scope="col" className="num" key={y}>{y}</th>)}
            </tr>
          </thead>
          <tbody>
            {table.map(({ f, points }) => (
              <tr key={f.ticker}>
                <th scope="row" className="stick">
                  <Link to={`/company/${f.ticker}`}>{f.name}</Link>
                  {mixed && <span className="muted"> {f.currency}</span>}
                </th>
                {points.map((p) => (
                  <td className="num" key={p.year}>
                    <Fig value={p.value} unit={info.unit} currency={f.currency} label={`Source for ${f.name} ${inSentence(measure)} ${p.year}`} missing={p.year > newest(f) ? "not yet filed" : missing(p)} source={figureSource(f.ticker, measure, p.year)} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </Scroll>
      <p className="muted">
        Each company's fiscal year ends on its own date. Open a tick to see the period.
        {pending.length > 0 && ` ${pending.map((f) => f.name).join(" and ")} ${pending.length === 1 ? "has" : "have"} not yet filed ${to}.`}
      </p>
      <p className="actions">
        <button
          type="button" className="btn"
          onClick={() => downloadCsv(`omnifex-compare-${measure}.csv`, [
            ["company", "ticker", "measure", "fiscal_year", "period_end", "value", "unit", "currency", "sources"],
            ...table.flatMap(({ f, points }) => points.map((p) => [
              f.name, f.ticker, info.label, p.year, p.end, p.value, info.unit,
              info.unit === "money" || info.unit === "per_share" ? f.currency : "",
              [...new Set(p.citations.map((c) => c.url))].join(" "),
            ])),
          ])}
        >
          Download CSV
        </button>
        <CopyButton text={() => location.href}>Copy link</CopyButton>
      </p>
    </>
  );
}

function Picker({ index }: { index: CorpusIndex }) {
  const { params } = useLocation();
  const known = new Map(index.companies.map((c) => [c.ticker, c]));
  const raw = params.get("c");
  const tickers = [...new Set((raw === null ? DEFAULTS : raw.toUpperCase().split(",")).filter((t) => known.has(t)))].slice(0, MAX);
  const m = params.get("m") ?? "";
  const measure = (Object.hasOwn(MEASURES, m) ? m : "net_margin") as Measure;
  const choice: Choice = { tickers, measure, from: params.get("from") ?? "", to: params.get("to") ?? "" };
  const files = useAsync(async () => (await Promise.all(tickers.map((t) => corpus.company(t)))).filter((f) => f !== null), tickers.join(","));
  const rest = index.companies.filter((c) => !tickers.includes(c.ticker)).sort((a, b) => a.name.localeCompare(b.name));

  return (
    <div className="compare">
      <ul className="chosen" aria-label="Companies being compared">
        {tickers.map((t, i) => (
          <li key={t} className={`s${i + 1}`}>
            <i className="swatch" aria-hidden="true" />
            {known.get(t)!.name} ({t})
            <button type="button" className="linkish" aria-label={`Remove ${known.get(t)!.name}`} onClick={(e) => {
              // The button goes with its company, so focus moves to the next one, or to the list to add from.
              const item = e.currentTarget.closest("li")!;
              const next = (item.nextElementSibling ?? item.previousElementSibling)?.querySelector("button") ?? item.closest(".compare")!.querySelector("select");
              write({ ...choice, tickers: tickers.filter((x) => x !== t) });
              next?.focus();
            }}>Remove</button>
          </li>
        ))}
      </ul>
      <div className="controls">
        <label>
          Add a company
          <select value="" disabled={tickers.length >= MAX} onChange={(e) => write({ ...choice, tickers: [...tickers, e.target.value] })}>
            <option value="">{tickers.length >= MAX ? `Limit of ${MAX} reached` : "Choose a company"}</option>
            {rest.map((c) => <option key={c.ticker} value={c.ticker}>{c.name} ({c.ticker})</option>)}
          </select>
        </label>
        <label>
          Measure
          <MeasureSelect value={measure} onChange={(v) => write({ ...choice, measure: v as Measure })} />
        </label>
      </div>
      {tickers.length < 2 ? (
        <p>Choose at least two companies to compare.</p>
      ) : (
        <Loaded state={files} what="the filings">{(data) => <Results files={data} choice={choice} />}</Loaded>
      )}
    </div>
  );
}

export default function ComparePage() {
  usePage(PAGES.compare.title, PAGES.compare.description);
  const index = useAsync(() => corpus.index(), "index");
  return (
    <>
      <PageHead title="Compare companies" lede="Up to six companies on one measure, each from its own filings." />
      <div className="wrap page-body">
        <Loaded state={index} what="the company list">{(data) => <Picker index={data} />}</Loaded>
      </div>
    </>
  );
}
