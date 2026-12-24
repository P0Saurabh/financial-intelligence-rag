import { useEffect, useState } from "react";
import { MEASURES, growthOf, pointOf, restatements, series, type Measure, type Point } from "../lib/engine.ts";
import type { CompanyFile } from "../../shared/types.ts";
import { LineChart } from "../components/charts.tsx";
import { breaksFor } from "../lib/comparable.ts";
import { Fig, Tick, growthSource, type Source } from "../components/source.tsx";
import { AskForm, Loaded, MeasureSelect, PageHead, Scroll } from "../components/ui.tsx";
import { corpus, useAsync } from "../lib/data.ts";
import { downloadCsv, fmt, fmtDate, isNegative } from "../lib/format.ts";
import { companyMeta } from "../lib/meta.ts";
import { previousYear } from "../lib/snapshot.ts";
import { navigate, usePage } from "../lib/router.tsx";
import { NotFound } from "./not-found.tsx";

const GROUPS = ["Income", "Balance sheet", "Cash flow", "Per share", "Ratios"] as const;

const sourceFor = (name: string, m: Measure, p: Point): Source => ({
  title: `${name}, ${MEASURES[m].label.toLowerCase()}, ${p.year}`, citations: p.citations, trace: p.trace, note: p.note,
});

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

const isRestated = (m: Measure, p: Point) => p.citations.some((c) => c.measure === m && c.restated?.length);

function Body({ company }: { company: CompanyFile }) {
  const { name, ticker, currency } = company;
  const years = Object.keys(company.years).sort();
  const available = Object.values(MEASURES).filter((m) => series(company, m.key).length > 0);
  const [measure, setMeasure] = useState<Measure>(available.find((m) => m.key === "revenue")?.key ?? available[0]?.key ?? "revenue");
  const [all, setAll] = useState(false);
  const columns = all ? years : years.slice(-6);
  const points = series(company, measure);
  const chartYears = points.map((p) => p.year);
  const restated = restatements(company);
  const latest = years.at(-1)!;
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

  const headline = (m: Measure, label: string) => {
    const p = pointOf(company, m, latest);
    return (
      <div>
        <dt>{label}</dt>
        <dd><Fig value={p.value} unit={MEASURES[m].unit} currency={currency} label={`Source for ${name} ${MEASURES[m].label.toLowerCase()} ${latest}`} source={sourceFor(name, m, p)} /></dd>
      </div>
    );
  };
  const growth = growthOf(company, "revenue", previousYear(latest), latest).percent;

  return (
    <>
      <PageHead
        title={name}
        lede={<>{ticker} · {company.sector} · Reports in {currency} · SEC CIK {company.cik}</>}
      >
        <dl className="key-stats">
          {headline("revenue", `${latest} revenue`)}
          {headline("net_margin", `${latest} net margin`)}
          <div>
            <dt>{latest} revenue growth</dt>
            <dd><Fig value={growth} unit="percent" label={`Source for ${name} revenue growth ${latest}`} source={growthSource(ticker, "revenue", previousYear(latest), latest)} /></dd>
          </div>
        </dl>
        <p className="facts">{years[0]} to {latest}. The latest year ended {fmtDate(company.years[latest].end)}.</p>

        <section aria-labelledby="chart-title" className="head-chart">
          <h2 id="chart-title">Over time</h2>
          <label className="inline">
            Measure
            <MeasureSelect value={measure} onChange={(m) => setMeasure(m as Measure)} filter={(k) => available.some((a) => a.key === k)} />
          </label>
          <p className="muted">{MEASURES[measure].description}</p>
          <LineChart
            key={measure}
            title={`${MEASURES[measure].label}, ${chartYears[0]} to ${chartYears.at(-1)}`}
            years={chartYears}
            series={[{ key: ticker, label: ticker, values: points.map((p) => p.value), breaks: breaksFor(company, measure, chartYears) }]}
            unit={MEASURES[measure].unit}
            currency={currency}
          />
          {WITH_DISCONTINUED.has(measure) && notes(chartYears)}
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
          Each figure is the latest filed value. A <span className="restated-mark">dashed red underline</span> means an
          earlier filing reported a different one. A <span className="unlike-mark">dashed divider</span> before a figure means
          it is not like for like with the year to its left. Ratios use year-end balances, not averages.
          {notes(columns) && " A † means net profit, and ratios and EPS built on it, include discontinued operations."}
        </p>
        <Scroll label="Financial statements table" end={columns.join()}>
          <table className="dense statement">
            <caption className="sr-only">{name} financial statements by fiscal year</caption>
            <thead>
              <tr>
                <th scope="col" className="stick">Measure</th>
                {columns.map((y) => <th scope="col" className="num" key={y}>{y}</th>)}
              </tr>
            </thead>
            {GROUPS.map((group) => {
              const rows = available
                .filter((m) => m.group === group)
                .map((m) => ({ m, cells: columns.map((y) => pointOf(company, m.key, y)), breaks: breaksFor(company, m.key, columns) }))
                .filter((r) => r.cells.some((p) => p.value != null));
              if (!rows.length) return null;
              return (
                <tbody key={group}>
                  <tr className="group"><th scope="colgroup" colSpan={columns.length + 1}><span>{group}</span></th></tr>
                  {rows.map(({ m, cells, breaks }) => (
                    <tr key={m.key}>
                      <th scope="row" className="stick">{m.label}</th>
                      {cells.map((p, i) => (
                        <td className={`num ${breaks[columns[i]] ? "unlike-cell" : ""}`} key={columns[i]} title={breaks[columns[i]]?.reason}>
                          {p.value == null ? (
                            <span className="missing"><span aria-hidden="true">–</span><span className="sr-only">not reported</span></span>
                          ) : (
                            <>
                              <Fig value={p.value} unit={m.unit} currency={currency} className={isRestated(m.key, p) ? "restated-mark" : ""} label={`Source for ${name} ${m.label.toLowerCase()} ${p.year}`} source={sourceFor(name, m.key, p)} />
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
                    const side = (c: typeof r.original, which: string) => (
                      <Fig value={c.value} unit={c.unit} currency={c.currency} className={which === "first filed" ? "was" : ""} label={`Source for ${name} ${label.toLowerCase()} ${r.year}, ${which}`} source={{ title: `${name}, ${label.toLowerCase()}, ${r.year}, ${which}`, citations: [c] }} />
                    );
                    const filing = (c: typeof r.original) => (
                      <a href={c.url} target="_blank" rel="noreferrer">{c.form}, {fmtDate(c.filed)}</a>
                    );
                    return (
                      <tr key={`${r.measure}-${r.year}`}>
                        <th scope="row" className="stick">{label}</th>
                        <td>{r.year}</td>
                        <td className="num">{side(r.original, "first filed")}</td>
                        <td className="num">{side(r.current, "current")}</td>
                        <td className="num">
                          {r.changePercent == null ? <span className="missing">not defined</span> : (
                            <Fig value={r.changePercent} unit="percent" className={isNegative(r.changePercent) ? "neg" : ""} label={`Source for change in ${name} ${label.toLowerCase()} ${r.year}`} source={{ title: `${name}, change in ${label.toLowerCase()}, ${r.year}`, citations: [r.current, r.original] }} />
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
        <AskForm initial={`What was ${name}'s revenue in ${latest}?`} label="Your question" />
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

  if (state.data === null) return <NotFound message={`${ticker.toUpperCase()} is not in the corpus.`} />;
  if (!state.data)
    return (
      <PageHead title={ticker.toUpperCase()}>
        <Loaded state={state} what="this company's filings">{() => null}</Loaded>
      </PageHead>
    );
  return <Body company={state.data} />;
}
