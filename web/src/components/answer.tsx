import { MEASURES } from "../lib/engine.ts";
import type { Answer, CalcTrace, Citation, ResultRow } from "../../shared/types.ts";
import { downloadCsv, fmt, fmtDate } from "../lib/format.ts";
import { Link } from "../lib/router.tsx";
import { breaksFor } from "../lib/comparable.ts";
import { corpus, useAsync } from "../lib/data.ts";
import { BarChart, LineChart } from "./charts.tsx";
import { Fig, Tick, type Source } from "./source.tsx";
import { CopyButton, Scroll } from "./ui.tsx";

const pick = (a: Answer, ids: string[]) =>
  ids.map((id) => a.citations.find((c) => c.id === id)).filter((c): c is Citation => !!c);

const what = (a: Answer) => {
  if (!a.plan) return "value";
  const label = MEASURES[a.plan.measure].label.toLowerCase();
  const growth = a.plan.op === "growth" || a.plan.op === "cagr" || a.plan.rankBy === "growth";
  // Growth answers may list the two underlying amounts as rows; only percentages are "growth".
  return growth && a.rows.every((r) => r.unit === "percent") ? `${label} growth` : label;
};

function rowSource(a: Answer, row: ResultRow): Source {
  const trace = a.calculations.find((c) => c.result === row.value && c.inputs.every((i) => row.citationIds.includes(i)));
  return { title: `${row.company}, ${what(a)}, ${row.year}`, trace, citations: pick(a, row.citationIds), note: row.note };
}

const calcSource = (a: Answer, c: CalcTrace): Source => ({ title: c.label, trace: c, citations: pick(a, c.inputs) });

function Chart({ answer }: { answer: Answer }) {
  // The filings are needed to tell which neighbouring years can be joined.
  const tickersNeeded = [...new Set(answer.rows.map((r) => r.ticker))].slice(0, 6);
  const files = useAsync(async () => Promise.all(tickersNeeded.map((t) => corpus.company(t))), tickersNeeded.join());
  const op = answer.plan?.op;
  if (op !== "trend" && op !== "compare" && op !== "rank") return null;
  const rows = answer.rows.filter((r): r is ResultRow & { value: string } => r.value != null);
  if (rows.length < 2) return null;
  const { unit, currency } = rows[0];
  const amounts = unit === "money" || unit === "per_share";
  if (rows.some((r) => r.unit !== unit) || (amounts && rows.some((r) => r.currency !== currency)))
    return <p className="muted">No chart: these figures are in different currencies, and they are not converted.</p>;

  const title = answer.interpretation ?? what(answer);
  const tickers = [...new Set(rows.map((r) => r.ticker))];
  const years = [...new Set(rows.map((r) => r.year))].sort();
  if (op !== "rank" && years.length > 1 && tickers.length <= 6 && (op === "trend" || rows.length > tickers.length)) {
    if (!files.data && !files.error) return <p role="status" className="muted">Drawing the chart…</p>;
    if (!files.data) return <p className="muted">No chart: the filings needed to check it could not be loaded.</p>;
    const series = tickers.map((t) => {
      const file = files.data!.find((f) => f?.ticker === t);
      return {
        key: t,
        label: t,
        values: years.map((y) => rows.find((r) => r.ticker === t && r.year === y)?.value ?? null),
        breaks: file && answer.plan ? breaksFor(file, answer.plan.measure, years) : undefined,
      };
    });
    return <LineChart title={title} years={years} series={series} unit={unit} currency={currency} />;
  }
  const bars = rows.map((r) => ({
    key: `${r.ticker}-${r.year}`,
    label: years.length > 1 ? `${r.company}, ${r.year}` : r.company,
    value: r.value,
  }));
  return <BarChart title={title} bars={bars} unit={unit} currency={currency} />;
}

/** The one figure an answer turns on, shown large above its chart. */
function keyFigure(a: Answer) {
  const op = a.plan?.op;
  if (a.status === "declined" || !op) return null;
  const calc = op === "growth" || op === "cagr" || op === "change" || op === "restatement" ? a.calculations[0] : undefined;
  if (calc)
    return { value: calc.result, unit: calc.unit, currency: calc.currency, caption: calc.label, source: calcSource(a, calc), changed: op === "restatement" };
  const shown = a.rows.filter((r) => r.value != null);
  const row = op === "trend" ? shown.at(-1) : shown[0];
  if (!row) return null;
  return { value: row.value, unit: row.unit, currency: row.currency, caption: `${row.company}, ${what(a)}, ${row.year}`, source: rowSource(a, row), changed: false };
}

function asText(a: Answer) {
  const lines = [a.question, "", a.headline, a.status === "verified" ? "Status: verified" : `Status: declined. ${a.reason ?? ""}`];
  if (a.interpretation) lines.push(`Read as: ${a.interpretation}`);
  if (a.rows.length) {
    lines.push("");
    for (const r of a.rows)
      lines.push(`${r.company} ${r.year}: ${r.value == null ? "not available" : fmt(r.value, r.unit, r.currency, false)}${r.note ? ` (${r.note})` : ""}`);
  }
  if (a.calculations.length) {
    lines.push("", "Working:");
    for (const c of a.calculations) lines.push(`${c.label}: ${c.formula} = ${c.substituted} = ${fmt(c.result, c.unit, c.currency, false)}`);
  }
  if (a.warnings.length) lines.push("", ...a.warnings.map((w) => `Warning: ${w}`));
  if (a.citations.length) {
    lines.push("", "Sources:");
    for (const c of a.citations)
      lines.push(`${c.company}, ${MEASURES[c.measure].label}, ${c.year}: ${fmt(c.value, c.unit, c.currency, false)}. ${c.form} filed ${c.filed}. ${c.url}`);
  }
  return lines.join("\n");
}

function csvRows(a: Answer) {
  return [
    ["company", "ticker", "fiscal_year", "period_end", "measure", "value", "unit", "currency", "note", "sources"],
    ...a.rows.map((r) => [
      r.company, r.ticker, r.year, r.periodEnd, what(a), r.value, r.unit, r.currency, r.note,
      pick(a, r.citationIds).map((c) => c.url).join(" "),
    ]),
  ];
}

export function AnswerView({ answer: a, reworded }: { answer: Answer; reworded: string[] }) {
  const declined = a.status === "declined";
  const key = keyFigure(a);
  return (
    <article className="answer" aria-labelledby="answer-headline">
      <p className={`status ${declined ? "neg" : "ok"}`}>
        {declined ? "Declined. No figure is given." : "Verified. Every figure comes from a named filing."}
      </p>
      {/* A declined headline is generic, so the reason leads. */}
      <h2 id="answer-headline">
        {declined ? a.reason ?? a.headline : a.headline}
        {a.citations.length > 0 && (
          <Tick label="All sources for this answer" source={{ title: "Sources for this answer", citations: a.citations }} />
        )}
      </h2>
      {a.interpretation && (
        <p className="muted">
          Read as: {a.interpretation}.
        </p>
      )}

      {(key || a.warnings.length > 0) && (
        <div className="key-row">
          {key && (
            <p className={`key-figure${key.changed ? " changed" : ""}`}>
              <Fig value={key.value} unit={key.unit} currency={key.currency} label={`Source for ${key.caption}`} source={key.source} />
              <span>{key.caption}</span>
            </p>
          )}
          {a.warnings.length > 0 && (
            <section className="warnings" aria-label="Warnings">
              <h3>Read with care</h3>
              <ul>{a.warnings.map((w) => <li key={w}>{w}</li>)}</ul>
            </section>
          )}
        </div>
      )}

      <Chart answer={a} />

      {a.rows.length > 0 && (
        <Scroll label="Result table">
          <table>
            <caption className="sr-only">Result: {a.interpretation ?? a.headline}</caption>
            <thead>
              <tr><th scope="col">Company</th><th scope="col">Fiscal year</th><th scope="col" className="wide">Period ends</th><th scope="col" className="num">{what(a).replace(/^./, (s) => s.toUpperCase())}</th></tr>
            </thead>
            <tbody>
              {a.rows.map((r, i) => (
                <tr key={`${r.ticker}-${r.year}-${i}`}>
                  <th scope="row"><Link to={`/company/${r.ticker}`}>{r.company}</Link></th>
                  <td>{r.year}</td>
                  <td className="wide">{r.periodEnd ? fmtDate(r.periodEnd) : ""}</td>
                  <td className="num">
                    <Fig value={r.value} unit={r.unit} currency={r.currency} label={`Source for ${r.company} ${what(a)} ${r.year}`} source={rowSource(a, r)} />
                    {r.note && <span className="row-note">{r.note}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Scroll>
      )}


      {a.calculations.length > 0 && (
        <section>
          <h3>Working</h3>
          <ul className="ruled">
            {a.calculations.map((c, i) => (
              <li key={i}>
                <p><strong>{c.label}</strong></p>
                <p className="muted">{c.formula}</p>
                <p className="sum">
                  {c.substituted} = <Fig value={c.result} unit={c.unit} currency={c.currency} label={`Source for ${c.label}`} source={calcSource(a, c)} />
                </p>
              </li>
            ))}
          </ul>
        </section>
      )}

      {a.citations.length > 0 && (
        <section>
          <h3>Sources</h3>
          <ul className="ruled">
            {a.citations.map((c) => (
              <li key={c.id}>
                {c.company}, {MEASURES[c.measure].label.toLowerCase()}, {c.year}:{" "}
                <Fig value={c.value} unit={c.unit} currency={c.currency} label={`Source for ${c.company} ${MEASURES[c.measure].label.toLowerCase()} ${c.year}`} source={{ title: `${c.company}, ${MEASURES[c.measure].label.toLowerCase()}, ${c.year}`, citations: [c] }} />
                . <a href={c.url} target="_blank" rel="noreferrer">{c.form} filed {fmtDate(c.filed)} on sec.gov</a>
              </li>
            ))}
          </ul>
        </section>
      )}

      {reworded.length > 0 && (
        <section aria-labelledby="reworded-title">
          <h3 id="reworded-title">Did you mean</h3>
          <p className="muted">An AI model proposed this wording. Nothing is answered until you choose a question.</p>
          <ul className="links">
            {reworded.map((s) => <li key={s}><Link to={`/?q=${encodeURIComponent(s)}`}>{s}</Link></li>)}
          </ul>
        </section>
      )}

      {a.suggestions.length > 0 && (
        <section>
          <h3>{declined ? "Questions that do work" : "Related questions"}</h3>
          <ul className="links">
            {a.suggestions.map((s) => <li key={s}><Link to={`/?q=${encodeURIComponent(s)}`}>{s}</Link></li>)}
          </ul>
        </section>
      )}

      <p className="actions">
        <CopyButton text={() => asText(a)}>Copy answer with sources</CopyButton>
        {a.rows.length > 0 && <button type="button" className="btn" onClick={() => downloadCsv("omnifex-answer.csv", csvRows(a))}>Download CSV</button>}
        <CopyButton text={() => `${location.origin}/?q=${encodeURIComponent(a.question)}`}>Copy link</CopyButton>
      </p>
    </article>
  );
}
