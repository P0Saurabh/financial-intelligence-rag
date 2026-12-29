import { useEffect, useRef, useState } from "react";
import { MEASURES, breaksFor, gapNotes, growthOf, inSentence, pointOf, restatements, series, yearsBetween, type Measure, type Point } from "../lib/engine.ts";
import type { CompanyFile } from "../../shared/types.ts";
import { LineChart, Spark } from "../components/charts.tsx";
import { Fig, Tick, figureSource, growthSource, missing, type Source } from "../components/source.tsx";
import { AskForm, Loaded, MeasureSelect, PageHead, Scroll } from "../components/ui.tsx";
import { corpus, useAsync } from "../lib/data.ts";
import { downloadCsv, fmt, fmtCount, fmtDate, isNegative, minus } from "../lib/format.ts";
import { companyMeta } from "../lib/meta.ts";
import { latestValue, previousYear, useLatest } from "../lib/snapshot.ts";
import { Link, navigate, usePage } from "../lib/router.tsx";
import { NotFound } from "./not-found.tsx";

const GROUPS = ["Income", "Balance sheet", "Cash flow", "Per share", "Ratios"] as const;

/** Measures whose value includes discontinued operations when the company reports them. */
const WITH_DISCONTINUED = new Set<Measure>(["net_profit", "net_margin", "return_on_equity", "return_on_assets", "eps_diluted"]);

const secIndex = (cik: string, accn: string) =>
  `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${accn.replaceAll("-", "")}/${accn}-index.htm`;

function discontinuedNote(company: CompanyFile, year: string) {
  const d = company.discontinued?.[year];
  const filing = d && company.filings[d.filing];
  if (!d || !filing) return null;
  const amount = fmt(d.value.replace("-", ""), "money", company.currency);
  const text = isNegative(d.value)
    ? `${year} includes a ${amount} loss from discontinued operations`
    : `${year} includes ${amount} from discontinued operations`;
  const source: Source = {
    title: `${company.name}, discontinued operations, ${year}`,
    note: "After-tax profit or loss from discontinued operations. Net profit includes it.",
    citations: [],
    extra: { value: d.value, currency: company.currency, tag: d.tag, form: filing.form, filed: filing.filed, accn: filing.accn, url: secIndex(company.cik, filing.accn) },
  };
  return { year, text, source };
}

/** The figures that describe a company at a glance. Those it does not report are left out. */
const HEADLINE: Measure[] = ["revenue", "net_profit", "net_margin", "free_cash_flow", "return_on_equity", "eps_diluted"];

/** The three largest US dollar reporters in the sector. */
function Peers({ company, measure }: { company: CompanyFile; measure: Measure }) {
  const latest = useLatest();
  const size = (r: NonNullable<typeof latest.data>["rows"][number]) => Number(latestValue(r, "revenue") ?? 0);
  const peers = (latest.data?.rows ?? [])
    .filter((r) => r.company.sector === company.sector && r.company.ticker !== company.ticker && r.company.currency === "USD")
    .sort((a, b) => size(b) - size(a))
    .slice(0, 3);
  if (!peers.length) return null;
  const names = peers.map((p) => p.company.name);
  return (
    <Link className="more" to={`/compare?c=${[company, ...peers.map((p) => p.company)].map((c) => c.ticker).join(",")}&m=${measure}`}>
      Compare with {names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0]}
    </Link>
  );
}

function Body({ company }: { company: CompanyFile }) {
  const { name, ticker, currency } = company;
  const years = Object.keys(company.years).sort();
  const available = Object.values(MEASURES).filter((m) => series(company, m.key).length > 0);
  const [measure, setMeasure] = useState<Measure>(available.find((m) => m.key === "revenue")?.key ?? available[0]?.key ?? "revenue");
  const [all, setAll] = useState(false);
  const chart = useRef<HTMLHeadingElement>(null);
  const show = (m: Measure) => {
    setMeasure(m);
    chart.current?.scrollIntoView({ block: "start" });
    chart.current?.focus({ preventScroll: true });
  };
  const columns = all ? years : years.slice(-6);
  // Every year from the first figure to the latest filing, so a year without one is a gap in the line.
  const first = series(company, measure)[0]?.year;
  const points = first ? yearsBetween(first, years.at(-1)!).map((y) => pointOf(company, measure, y)) : [];
  const chartYears = points.map((p) => p.year);
  const restated = restatements(company);
  // The table marks exactly the figures the list below it names, so rounding between filings is not flagged.
  const differing = new Set(restated.map((r) => `${r.measure} ${r.year}`));
  const isRestated = (m: Measure, p: Point) => differing.has(`${m} ${p.year}`);
  const latest = years.at(-1)!;
  const old = useLatest().data?.rows.find((r) => r.company.ticker === ticker)?.outdated;
  const discontinued = years.map((y) => discontinuedNote(company, y)).filter((d) => d !== null);
  const flagged = (m: Measure, year: string) => (WITH_DISCONTINUED.has(m) ? discontinued.find((d) => d.year === year) : undefined);
  const notes = (shown: string[], mark = "") => {
    const found = discontinued.filter((d) => shown.includes(d.year));
    return found.length > 0 && (
      <ul className="chart-notes" aria-label="Discontinued operations">
        {found.map((d) => (
          <li key={d.year}>
            {mark && <span aria-hidden="true">{mark} </span>}
            {d.text}
            <Tick label={`Source for ${name} discontinued operations ${d.year}`} source={d.source} />
          </li>
        ))}
      </ul>
    );
  };

  const csv = () =>
    downloadCsv(`${ticker}-statements.csv`, [
      ["company", "ticker", "measure", "fiscal_year", "period_end", "value", "unit", "currency", "xbrl_tag", "form", "filed", "source"],
      ...available.flatMap((m) =>
        series(company, m.key).map((p) => {
          const c = p.citations.length === 1 ? p.citations[0] : undefined;
          return [name, ticker, m.label, p.year, p.end, p.value, m.unit,
            m.unit === "money" || m.unit === "per_share" ? currency : "",
            c?.tag, c?.form, c?.filed, c ? c.url : [...new Set(p.citations.map((x) => x.url))].join(" ")];
        }),
      ),
    ]);

  const before = previousYear(latest);
  const headline = (m: Measure) => {
    const { label, unit } = MEASURES[m];
    const value = pointOf(company, m, latest).value;
    if (value === null) return /equity/i.test(pointOf(company, m, latest).note ?? "") ? (
      <div key={m}><dt>{label}</dt><dd className="missing">Not meaningful</dd><dd className="change">Equity is zero or negative</dd></div>
    ) : null;
    const pair = company.years[before] ? growthOf(company, m, before, latest) : null;
    const points = unit === "percent" && pair?.from.value != null && pair.to.value != null
      ? (Number(pair.to.value) - Number(pair.from.value)).toFixed(1) : null;
    const change = points === null ? null : (
      <span className="fig">
        {Number(points) > 0 ? "+" : ""}{minus(points)} points
        <Tick label={`Source for ${name} ${inSentence(m)} change ${latest}`} source={growthSource(ticker, m, before, latest)} />
      </span>
    );
    return (
      <div key={m}>
        <dt>{label}</dt>
        <dd><Fig value={value} unit={unit} currency={currency} label={`Source for ${name} ${inSentence(m)} ${latest}`} source={figureSource(ticker, m, latest)} /></dd>
        <dd className="change">
          {change ?? (pair?.percent && unit !== "percent"
            ? <Fig value={pair.percent} signed unit="percent" label={`Source for ${name} ${inSentence(m)} growth ${latest}`} source={growthSource(ticker, m, before, latest)} />
            : "No percentage")} on {before}
        </dd>
      </div>
    );
  };

  return (
    <>
      <PageHead
        title={name}
        lede={<>{ticker} · {company.sector} · Reports in {currency} · SEC CIK {company.cik}</>}
      >
        <dl className="key-stats">
          {HEADLINE.map(headline)}
        </dl>
        <p className="facts">{latest}, which ended {fmtDate(company.years[latest].end)}.{old && " A newer annual report may exist."} {fmtCount(years.length)} years of filings, from {years[0]}.</p>

        <section aria-labelledby="chart-title" className="head-chart">
          <h2 id="chart-title" ref={chart} tabIndex={-1}>{MEASURES[measure].label}</h2>
          <label className="inline">
            Measure
            <MeasureSelect value={measure} onChange={(m) => setMeasure(m as Measure)} filter={(k) => available.some((a) => a.key === k)} />
          </label>
          <p className="muted">{MEASURES[measure].description}</p>
          <LineChart
            key={measure}
            title={`${chartYears[0]} to ${chartYears.at(-1)}`}
            years={chartYears}
            series={[{ key: ticker, label: ticker, values: points.map((p) => p.value), breaks: breaksFor(company, measure, chartYears), source: (year) => figureSource(ticker, measure, year), absent: (year) => missing(pointOf(company, measure, year)) }]}
            gaps={gapNotes(company, measure, chartYears)}
            unit={MEASURES[measure].unit}
            currency={currency}
          />
          {WITH_DISCONTINUED.has(measure) && notes(chartYears)}
          <p><Peers company={company} measure={measure} /></p>
        </section>
      </PageHead>

      <div className="wrap page-body">
      <section aria-labelledby="statement-title">
        <h2 id="statement-title">Financial statements</h2>
        <div className="actions">
          {years.length > 6 && (
            <button type="button" className="btn" aria-pressed={all} onClick={() => setAll((v) => !v)}>
              {all ? "Show the last 6 years" : `Show all ${years.length} years`}
            </button>
          )}
          <button type="button" className="btn" onClick={csv}>Download CSV</button>
        </div>
        <p className="muted">
          Each figure is the latest filed value. Select a measure to chart it.
        </p>
        <Scroll label="Financial statements table" end={columns.join()}>
          <table className="dense statement">
            <caption className="sr-only">{name} financial statements by fiscal year</caption>
            <thead>
              <tr>
                <th scope="col" className="stick">Measure</th>
                <th scope="col" className="wide">Trend</th>
                {columns.map((y) => <th scope="col" className="num" key={y}>{y}</th>)}
              </tr>
            </thead>
            {GROUPS.map((group) => {
              const rows = available
                .filter((m) => m.group === group)
                .map((m) => ({ m, cells: columns.map((y) => pointOf(company, m.key, y)), breaks: breaksFor(company, m.key, columns) }))
                .filter((r) => r.cells.some((p) => p.value != null || missing(p)));
              if (!rows.length) return null;
              return (
                <tbody key={group}>
                  <tr className="group"><th scope="colgroup" colSpan={columns.length + 2}><span>{group}</span></th></tr>
                  {rows.map(({ m, cells, breaks }) => (
                    <tr key={m.key}>
                      <th scope="row" className="stick"><button type="button" className="measure" title={`Chart ${inSentence(m.key)}`} onClick={() => show(m.key)}>{m.label}</button></th>
                      <td className="wide"><Spark values={cells.map((p) => p.value)} /></td>
                      {cells.map((p, i) => (
                        <td className={`num ${breaks[columns[i]] ? "unlike-cell" : ""}`} key={columns[i]} title={breaks[columns[i]]?.reason}>
                          {p.value == null ? (
                            missing(p) ? <span className="missing" title={p.note}>not meaningful</span>
                              : <span className="missing"><span aria-hidden="true">–</span><span className="sr-only">not reported</span></span>
                          ) : (
                            <>
                              <Fig value={p.value} unit={m.unit} currency={currency} className={isRestated(m.key, p) ? "restated-mark" : ""} label={`Source for ${name} ${inSentence(m.key)} ${p.year}`} source={figureSource(ticker, m.key, p.year)} />
                              {isRestated(m.key, p) && <span className="sr-only">, reported differently in another filing</span>}
                              {flagged(m.key, columns[i]) && (
                                <abbr className="dagger" title={flagged(m.key, columns[i])!.text} aria-label={flagged(m.key, columns[i])!.text}>†</abbr>
                              )}
                              {breaks[columns[i]] && <span className="sr-only">. {breaks[columns[i]].reason}</span>}
                            </>
                          )}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              );
            })}
          </table>
        </Scroll>
        <ul className="key">
          {restated.some((r) => columns.includes(r.year)) && <li><span className="restated-mark">Dashed underline</span> An earlier filing reported a different value.</li>}
          {available.some((m) => Object.keys(breaksFor(company, m.key, columns)).length > 0) && <li><span className="unlike-mark">Dashed divider</span> May not be like for like with the year to its left.</li>}
          {notes(columns) && <li><span>†</span> Includes discontinued operations, as do ratios and EPS built on net profit.</li>}
        </ul>
        {notes(columns, "†")}
      </section>

      <section aria-labelledby="restated-title">
        <h2 id="restated-title">Differences between filings</h2>
        {restated.length === 0 ? (
          <p>No period in this data was reported with two different values.</p>
        ) : (
          <>
            <p>
              {restated.length} {restated.length === 1 ? "figure was" : "figures were"} reported differently in a later filing, largest change first.
              A difference can be a recast, a reclassification or a correction; the data does not say which.
            </p>
            <Scroll label="Differences between filings">
              <table className="dense">
                <caption className="sr-only">{name} figures reported differently later: first filed and latest values</caption>
                <thead>
                  <tr>
                    <th scope="col" className="stick">Measure</th>
                    <th scope="col">Year</th>
                    <th scope="col" className="num">First filed</th>
                    <th scope="col" className="num">Latest filed</th>
                    <th scope="col" className="num">Change</th>
                    <th scope="col">First filing</th>
                    <th scope="col">Latest filing</th>
                  </tr>
                </thead>
                <tbody>
                  {restated.map((r) => {
                    const label = MEASURES[r.measure].label;
                    const note = r.splitAdjusted ? "The table adjusts this figure for a later stock split. The filing below shows it as filed." : undefined;
                    const side = (c: typeof r.original, value: string, which: string) => (
                      <Fig value={value} unit={c.unit} currency={c.currency} label={`Source for ${name} ${inSentence(r.measure)} ${r.year}, ${which}`} source={{ title: `${name}, ${inSentence(r.measure)}, ${r.year}, ${which}`, citations: [c], note }} />
                    );
                    const filing = (c: typeof r.original) => (
                      <a href={c.url} target="_blank" rel="noreferrer">{c.form}, {fmtDate(c.filed)}</a>
                    );
                    return (
                      <tr key={`${r.measure}-${r.year}`}>
                        <th scope="row" className="stick">{label}</th>
                        <td>{r.year}</td>
                        <td className="num">{side(r.original, r.before, "first filed")}</td>
                        <td className="num">{side(r.current, r.after, "latest filed")}</td>
                        <td className="num">
                          {r.changePercent == null ? <span className="missing">not defined</span> : (
                            <Fig value={r.changePercent} signed unit="percent" label={`Source for change in ${name} ${inSentence(r.measure)} ${r.year}`} source={{ title: `${name}, change in ${inSentence(r.measure)}, ${r.year}`, citations: [r.current, r.original] }} />
                          )}
                        </td>
                        <td>{filing(r.original)}</td>
                        <td>{filing(r.current)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </Scroll>
          </>
        )}
      </section>

      <section aria-labelledby="ask-title">
        <h2 id="ask-title">Ask about {name}</h2>
        <AskForm initial={`${name} ${available.some((m) => m.key === "net_margin") ? "net margin" : "revenue"} over the last 5 years`} label="Your question" />
      </section>
      </div>
    </>
  );
}

export default function CompanyPage({ ticker }: { ticker: string }) {
  const state = useAsync(() => corpus.company(ticker), ticker);
  const name = state.data?.name;
  const meta = companyMeta(name ?? ticker);
  usePage(meta.title, meta.description);
  // Only the upper-case address exists as a file.
  useEffect(() => {
    if (location.pathname !== `/company/${ticker}`) navigate(`/company/${ticker}${location.search}`, { replace: true });
  }, [ticker]);

  if (state.data === null) return <NotFound message={`${ticker.toUpperCase()} is not in the data.`} />;
  if (!state.data)
    return (
      <PageHead title={ticker.toUpperCase()}>
        <Loaded state={state} what="this company's filings">{() => null}</Loaded>
      </PageHead>
    );
  return <Body company={state.data} />;
}
