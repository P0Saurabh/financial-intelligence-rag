import { MEASURES, breaksFor, gapNotes, inSentence, pointOf, series, yearsBetween } from "../lib/engine.ts";
import type { Answer, CalcTrace, Citation, ResultRow } from "../../shared/types.ts";
import { useState } from "react";
import { downloadCsv, fmt, fmtDate, minus } from "../lib/format.ts";
import { Link } from "../lib/router.tsx";
import { corpus, useAsync } from "../lib/data.ts";
import { BarChart, LineChart } from "./charts.tsx";
import { Fig, TickMark, figureSource, missing, type Source } from "./source.tsx";
import { CopyButton, Scroll } from "./ui.tsx";

const pick = (a: Answer, ids: string[]) =>
  ids.map((id) => a.citations.find((c) => c.id === id)).filter((c): c is Citation => !!c);

const name = (m: Citation["measure"]) => MEASURES[m].label;
const DAY = 86_400_000;

/** The year of a row, or both years when its value is the change between them. */
const when = (r: ResultRow) => (r.fromYear ? `${r.fromYear} to ${r.year}` : r.year);

const what = (a: Answer) => {
  if (!a.plan) return "value";
  const label = inSentence(a.plan.measure);
  const growth = a.plan.op === "growth" || a.plan.op === "cagr" || a.plan.rankBy === "growth";
  // Growth answers may list the two underlying amounts as rows; only percentages are "growth".
  if (a.rows.some((r) => r.unit === "points" || (r.fromYear && r.unit === "ratio"))) return `change in ${label}`;
  return growth && a.rows.every((r) => r.unit === "percent") ? `${label} growth` : label;
};

/** Differences between filings can cover several measures, so each row names its own. */
const rowWhat = (a: Answer, row: ResultRow) => {
  const cited = a.plan?.op === "restatement" ? pick(a, row.citationIds)[0] : undefined;
  return cited ? inSentence(cited.measure) : what(a);
};

function rowSource(a: Answer, row: ResultRow): Source {
  const trace = a.calculations.find((c) => c.result === row.value && c.inputs.every((i) => row.citationIds.includes(i)));
  return { title: `${row.company}, ${rowWhat(a, row)}, ${when(row)}`, trace, citations: pick(a, row.citationIds), note: row.note };
}

const calcSource = (a: Answer, c: CalcTrace): Source => ({ title: c.label, trace: c, citations: pick(a, c.inputs) });

/** An answer about one company's figure also shows where that figure has been, with the year asked about selected. */
function History({ answer }: { answer: Answer }) {
  const { tickers, measure } = answer.plan!;
  const [ticker] = tickers;
  const file = useAsync(() => corpus.company(ticker), ticker);
  const [all, setAll] = useState(false);
  if (file.error) return null;
  if (!file.data) return <p role="status" className="muted chart-wait">Drawing the chart…</p>;
  const every = series(file.data, measure);
  if (every.length < 3) return null;
  const asked = answer.rows.map((r) => r.year).sort();
  // A change can rest on values an earlier filing gave. The chart has to show those, not the latest ones.
  const used = answer.rows.filter((r): r is ResultRow & { value: string } => r.value != null && r.unit === MEASURES[measure].unit);
  if (used.length > 1 && used.some((r) => every.find((p) => p.year === r.year)?.value !== r.value)) {
    return (
      <BarChart
        title={`${file.data.name}, ${inSentence(measure)} as reported together`} unit={MEASURES[measure].unit} currency={file.data.currency}
        bars={used.map((r) => ({ key: r.year, label: r.year, detail: r.periodEnd ? `Ended ${fmtDate(r.periodEnd)}` : "", value: r.value, source: rowSource(answer, r) }))}
      />
    );
  }
  const within = every.filter((p) => p.year >= asked[0]! && p.year <= asked.at(-1)!);
  const spans = within.length > 2 && within.length < every.length;
  const points = spans && !all ? within : every;
  // Up to the newest year, so that a figure that stopped being meaningful is seen to stop.
  const last = spans && !all ? points.at(-1)!.year : Object.keys(file.data.years).sort().at(-1)!;
  const years = yearsBetween(points[0]!.year, last);
  const at = (year: string) => pointOf(file.data!, measure, year);
  return (
    <>
    <LineChart
      key={String(all)} selected={asked.at(-1)}
      title={`${file.data.name}, ${inSentence(measure)}, ${years[0]} to ${years.at(-1)}`}
      years={years} unit={MEASURES[measure].unit} currency={file.data.currency}
      series={[{
        key: ticker, label: ticker, values: years.map((y) => at(y).value), breaks: breaksFor(file.data, measure, years),
        source: (year) => figureSource(ticker, measure, year), absent: (year) => missing(at(year)),
      }]}
      gaps={gapNotes(file.data, measure, years)}
    />
    {spans && <p><button type="button" className="btn" onClick={() => setAll(!all)}>{all ? "Show only the years asked about" : `Show all ${every.length} years`}</button></p>}
    </>
  );
}

function Chart({ answer }: { answer: Answer }) {
  // The filings are needed to tell which neighbouring years can be joined.
  const tickersNeeded = [...new Set(answer.rows.map((r) => r.ticker))].slice(0, 6);
  const files = useAsync(async () => Promise.all(tickersNeeded.map((t) => corpus.company(t))), tickersNeeded.join());
  const { plan } = answer;
  if (!plan || plan.op === "restatement") return null;
  const rows = answer.rows.filter((r): r is ResultRow & { value: string } => r.value != null);
  const tickers = [...new Set(rows.map((r) => r.ticker))];
  const overTime = plan.op === "trend";
  if (tickers.length === 1 && !overTime && plan.op !== "rank") return <History answer={answer} />;
  if (rows.length < 2) return null;
  const { unit, currency } = rows[0];
  const amounts = unit === "money" || unit === "per_share";
  if (rows.some((r) => r.unit !== unit) || (amounts && rows.some((r) => r.currency !== currency)))
    return <p className="muted">No chart: these figures are in different currencies, and they are not converted.</p>;

  const years = [...new Set(rows.map((r) => r.year))].sort();
  const label = what(answer).replace(/^./, (c) => c.toUpperCase());
  if (overTime && years.length > 1 && tickers.length <= 6) {
    if (!files.data && !files.error) return <p role="status" className="muted chart-wait">Drawing the chart…</p>;
    if (!files.data) return <p className="muted">No chart: the filings needed to check it could not be loaded.</p>;
    const shown = files.data.filter((f) => f !== null && tickers.includes(f.ticker)).map((f) => f!);
    // One company's axis runs to the end of what was asked for, even when its last years have no figure.
    const newest = shown.map((f) => Object.keys(f.years).sort().at(-1)!).sort()[0]!;
    const end = tickers.length > 1 ? years.at(-1)! : [plan.years.at(-1) ?? newest, newest].sort()[0]!;
    const span = yearsBetween(years[0]!, end > years.at(-1)! ? end : years.at(-1)!);
    const lines = shown.map((f) => ({
      key: f.ticker,
      label: f.ticker,
      values: span.map((y) => pointOf(f, plan.measure, y).value),
      breaks: breaksFor(f, plan.measure, span),
      source: (year: string) => figureSource(f.ticker, plan.measure, year),
      absent: (year: string) => missing(pointOf(f, plan.measure, year)),
    }));
    return <LineChart title={`${label}, ${span[0]} to ${span.at(-1)}`} years={span} series={lines} unit={unit} currency={currency} />;
  }
  const bars = rows.map((r) => ({
    key: `${r.ticker}-${r.year}`,
    ticker: r.ticker,
    label: r.company,
    detail: r.note ? minus(r.note) : `${r.year}${r.periodEnd ? `, ended ${fmtDate(r.periodEnd)}` : ""}`,
    value: r.value,
    source: rowSource(answer, r),
  }));
  const spans = [...new Set(rows.map(when))];
  return <BarChart title={spans.length > 1 ? label : `${label}, ${spans[0]}`} bars={bars} unit={unit} currency={currency} />;
}

/** Bars and single-company charts already show every row, so a table would only repeat them. */
function needsTable(a: Answer) {
  if (a.rows.length < 2) return false;
  const [first] = a.rows;
  const alike = a.rows.every((r) => r.value === null || (r.unit === first.unit && r.currency === first.currency));
  return a.plan?.op === "trend" || a.plan?.op === "restatement" || !alike || a.rows.some((r) => r.value === null);
}

/** The one figure an answer turns on, shown large above its chart. */
function keyFigure(a: Answer) {
  const op = a.plan?.op;
  if (a.status === "declined" || !op) return null;
  // Working for ratios and stock splits is listed too; only a comparison of two values is a change.
  const changes = a.calculations.filter((c) => /^\(*later/.test(c.formula));
  const single = a.plan!.tickers.length === 1;
  if (single && (op === "growth" || op === "cagr" || op === "change" || op === "restatement")) {
    const calc = op === "growth" || op === "cagr" ? changes.at(-1) : changes[0];
    if (!calc) return null;
    return { value: calc.result, unit: calc.unit, currency: calc.currency, caption: calc.label, source: calcSource(a, calc) };
  }
  if (op === "restatement") return null;
  // No one company's latest year answers a question about several.
  if (op === "trend" && !single) return null;
  const shown = a.rows.filter((r) => r.value != null);
  const row = op === "trend" ? shown.at(-1) : shown[0];
  if (!row) return null;
  // The change belongs beside the figure only when it was worked out from that same figure.
  const cited = pick(a, row.citationIds);
  const change = op === "value" ? changes.find((c) => pick(a, c.inputs).every((i) => i.year !== row.year || cited.some((o) => o.measure === i.measure && o.value === i.value))) : undefined;
  return {
    value: row.value, unit: row.unit, currency: row.currency, caption: `${row.company}, ${rowWhat(a, row)}, ${when(row)}`, source: rowSource(a, row),
    change: change && { calc: change, from: `FY${Number(row.year.slice(2)) - 1}` },
  };
}

function asText(a: Answer) {
  const lines = [a.question, "", a.headline, a.status === "verified" ? "Status: verified" : `Status: declined. ${a.reason ?? ""}`];
  if (a.interpretation) lines.push(`Read as: ${a.interpretation}`);
  if (a.rows.length) {
    lines.push("");
    for (const r of a.rows)
      lines.push(`${r.company} ${when(r)}: ${r.value == null ? "not available" : fmt(r.value, r.unit, r.currency, false)}${r.note ? ` (${r.note})` : ""}`);
  }
  if (a.calculations.length) {
    lines.push("", "Working:");
    for (const c of a.calculations) lines.push(`${c.label}: ${c.formula} = ${c.substituted} = ${fmt(c.result, c.unit, c.currency, false)}`);
  }
  if (a.warnings.length) lines.push("", ...a.warnings.map((w) => `Warning: ${w}`));
  if (a.citations.length) {
    lines.push("", "Sources:");
    for (const c of a.citations)
      lines.push(`${c.company}, ${name(c.measure)}, ${c.year}: ${fmt(c.value, c.unit, c.currency, false)}. ${c.form} filed ${c.filed}. ${c.url}`);
  }
  return lines.join("\n");
}

function csvRows(a: Answer) {
  return [
    ["company", "ticker", "from_year", "fiscal_year", "period_end", "measure", "value", "unit", "currency", "note", "sources"],
    ...a.rows.map((r) => [
      r.company, r.ticker, r.fromYear, r.year, r.periodEnd, rowWhat(a, r), r.value, r.unit, r.currency, r.note,
      pick(a, r.citationIds).map((c) => c.url).join(" "),
    ]),
  ];
}

const capital = (s: string) => s.replace(/^./, (c) => c.toUpperCase());

function Table({ answer: a }: { answer: Answer }) {
  const differences = a.plan?.op === "restatement";
  return (
    <Scroll label="Result table">
      <table>
        <caption className="sr-only">Result: {a.interpretation ?? a.headline}</caption>
        <thead>
          <tr>
            <th scope="col">{differences ? "Measure" : "Company"}</th>
            <th scope="col">Fiscal year</th>
            <th scope="col" className="wide">Period ends</th>
            <th scope="col" className="num">{differences ? "Latest filed value" : capital(what(a))}</th>
          </tr>
        </thead>
        <tbody>
          {a.rows.map((r, i) => (
            <tr key={`${r.ticker}-${r.year}-${i}`}>
              <th scope="row">
                {differences ? <>{capital(rowWhat(a, r))}<span className="under">{r.company}</span></> : <Link to={`/company/${r.ticker}`}>{r.company}</Link>}
              </th>
              <td>{when(r)}</td>
              <td className="wide">{r.periodEnd ? fmtDate(r.periodEnd) : ""}</td>
              <td className="num">
                <Fig value={r.value} unit={r.unit} currency={r.currency} label={`Source for ${r.company} ${rowWhat(a, r)} ${r.year}`} source={rowSource(a, r)} />
                {r.note && <span className="row-note">{minus(r.note)}</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Scroll>
  );
}

/** Several companies over several years: a row each, so a year reads straight down. */
function YearTable({ answer: a }: { answer: Answer }) {
  const years = [...new Set(a.rows.map((r) => r.year))].sort();
  const companies = [...new Map(a.rows.map((r) => [r.ticker, r.company]))];
  // The same fiscal year can cover different months, so year ends are named when they are far apart.
  const last = (ticker: string) => a.rows.filter((r) => r.ticker === ticker && r.periodEnd).at(-1)?.periodEnd;
  const common = years.filter((y) => companies.every(([t]) => a.rows.some((r) => r.ticker === t && r.year === y && r.periodEnd))).at(-1);
  const ends = a.rows.filter((r) => r.year === common && r.periodEnd).map((r) => Date.parse(r.periodEnd!));
  const apart = ends.length > 1 && Math.max(...ends) - Math.min(...ends) > 31 * DAY;
  const month = (ticker: string) => new Date(last(ticker)!).toLocaleDateString("en-GB", { month: "long", timeZone: "UTC" });
  return (
    <Scroll label="Result table">
      <table>
        <caption className="sr-only">Result: {a.interpretation ?? a.headline}</caption>
        <thead>
          <tr>
            <th scope="col" className="stick">Company</th>
            {years.map((y) => <th key={y} scope="col" className="num">{y}</th>)}
          </tr>
        </thead>
        <tbody>
          {companies.map(([ticker, company]) => (
            <tr key={ticker}>
              <th scope="row" className="stick"><Link to={`/company/${ticker}`}>{company}</Link>{apart && last(ticker) && <span className="under">Years end in {month(ticker)}</span>}</th>
              {years.map((y) => {
                const r = a.rows.find((row) => row.ticker === ticker && row.year === y);
                return (
                  <td key={y} className="num">
                    {r ? <Fig value={r.value} unit={r.unit} currency={r.currency} label={`Source for ${company} ${what(a)} ${y}`} source={rowSource(a, r)} />
                      : <span className="missing">no figure</span>}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </Scroll>
  );
}

/** Each calculation with the filings it read, then any filing no calculation used. */
function Working({ answer: a }: { answer: Answer }) {
  const used = new Set(a.calculations.flatMap((c) => c.inputs));
  const rest = a.citations.filter((c) => !used.has(c.id));
  /** The same figure read from another filing, because a change compares two years within one filing. */
  const repeated = (c: Citation) => a.citations.find((o) => o.id !== c.id && o.ticker === c.ticker && o.measure === c.measure && o.year === c.year);
  const source = (c: Citation) => (
    <li key={c.id}>
      <span>
        {c.company}, {inSentence(c.measure)}, {c.year}
        {!used.has(c.id) && repeated(c) && <span className="under">Latest filing with this figure{repeated(c)!.value === c.value ? ", same amount" : ""}</span>}
      </span>
      <Fig value={c.value} unit={c.unit} currency={c.currency} label={`Source for ${c.company} ${inSentence(c.measure)} ${c.year}`} source={{ title: `${c.company}, ${inSentence(c.measure)}, ${c.year}`, citations: [c] }} />
      <a href={c.url} target="_blank" rel="noreferrer">{c.form} filed {fmtDate(c.filed)}</a>
    </li>
  );
  if (!a.citations.length) return null;
  const title = a.calculations.length ? "Working and sources" : "Sources";
  const body = (
    <ul className="ruled">
        {a.calculations.map((c, i) => (
          <li key={i}>
            <p><strong>{c.label}</strong></p>
            <p className="muted">{c.formula}</p>
            <p className="sum">{minus(c.substituted)} = <b>{fmt(c.result, c.unit, c.currency, false)}</b></p>
            <ul className="inputs">{pick(a, c.inputs).map(source)}</ul>
          </li>
        ))}
        {rest.length > 0 && <li><ul className="inputs">{rest.map(source)}</ul></li>}
      </ul>
  );
  // A ranking repeats the same sum for every company; one line stands for all of it.
  if (a.calculations.length > 3 || rest.length > 8)
    return <details className="working-all"><summary>{title}: {a.calculations.length ? `${a.calculations.length} calculations, ` : ""}{a.citations.length} filed figures</summary>{body}</details>;
  return <section><h2>{title}</h2>{body}</section>;
}

const Questions = ({ list }: { list: string[] }) => (
  <ul className="links">
    {list.map((s) => <li key={s}><Link to={`/?q=${encodeURIComponent(s)}`}>{s}</Link></li>)}
  </ul>
);

export function AnswerView({ answer: a, reworded }: { answer: Answer; reworded: string[] }) {
  const declined = a.status === "declined";
  const key = keyFigure(a);
  // How the question was read is not a caution about the figures.
  const notes = a.notes ?? [];
  const cautions = a.warnings.filter((w) => !notes.includes(w));
  return (
    <article className="answer" aria-labelledby="answer-headline">
      <p className={`status ${declined ? "no" : "yes"}`}>
        {!declined && <TickMark />}
        {declined ? "Declined. No figure is given." : "Verified. Every figure comes from a named filing."}
      </p>
      {/* A declined headline is generic, so the reason leads. */}
      <h1 id="answer-headline" tabIndex={-1}>{minus(declined ? a.reason ?? a.headline : a.headline)}</h1>

      {!declined && (
        <div className="actions">
          {a.interpretation && <p className="muted">Read as: {a.interpretation}.{notes.length > 0 && ` ${notes.join(" ")}`}</p>}
          <CopyButton text={() => asText(a)}>Copy with sources</CopyButton>
          {a.rows.length > 1 && <button type="button" className="btn" onClick={() => downloadCsv("omnifex-answer.csv", csvRows(a))}>Download CSV</button>}
          <CopyButton text={() => `${location.origin}/?q=${encodeURIComponent(a.question)}`}>Copy link</CopyButton>
        </div>
      )}

      {(key || cautions.length > 0) && (
        <div className="key-row">
          {key && (
            <div className="key-figure">
              <Fig value={key.value} unit={key.unit} currency={key.currency} label={`Source for ${key.caption}`} source={key.source} />
              {key.change && (
                <p className="key-change">
                  <Fig value={key.change.calc.result} signed unit="percent" label={`Source for ${key.change.calc.label}`} source={calcSource(a, key.change.calc)} /> on {key.change.from}
                </p>
              )}
              <p className="muted">{key.caption}</p>
            </div>
          )}
          {cautions.length > 0 && (
            <section className="warnings" aria-label="Warnings">
              <h2>Read with care</h2>
              <ul>{cautions.map((w) => <li key={w}>{minus(w)}</li>)}</ul>
            </section>
          )}
        </div>
      )}

      {!declined && <Chart answer={a} />}
      {needsTable(a) && (a.plan?.op === "trend" && a.plan.tickers.length > 1 ? <YearTable answer={a} /> : <Table answer={a} />)}
      <Working answer={a} />

      {reworded.length > 0 && (
        <section aria-labelledby="reworded-title">
          <h2 id="reworded-title">Did you mean</h2>
          <p className="muted">An AI model proposed this wording. Nothing is answered until you choose a question.</p>
          <Questions list={reworded} />
        </section>
      )}
      {a.suggestions.length > 0 && (
        <section>
          <h2>{declined ? "Questions that do work" : "Related questions"}</h2>
          <Questions list={a.suggestions} />
        </section>
      )}
    </article>
  );
}
