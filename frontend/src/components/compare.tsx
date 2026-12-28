"use client";

import { useMemo, useRef, useState } from "react";
import { messageOf, runCompare, type CompareCell, type CompareResponse, type DocumentMetadata, type ReportingBasis } from "@/lib/api";
import { amount, download, label, toBase, toCsv } from "@/lib/format";
import { Alert, Scroll } from "./ui";
import { PageHead } from "./shell";
import { coverage, Value, type OpenSource } from "./research";

const METRICS = ["revenue", "operating_profit", "net_profit", "debt", "equity"];
const MAX = 5;
const toggle = (list: string[], item: string) => (list.includes(item) ? list.filter((x) => x !== item) : [...list, item]);
const cell = (v: unknown) => (v && typeof v === "object" ? (v as CompareCell) : null);

function Chart({ data, onOpen }: { data: CompareResponse; onOpen: OpenSource }) {
  const [metric, setMetric] = useState(data.metrics[0]);
  const points = data.rows.map((r) => ({ company: r.company, year: r.fiscal_year, fact: cell(r[metric]) }));
  const found = points.flatMap((p) => (p.fact ? [{ ...p, fact: p.fact, size: toBase(p.fact.value, p.fact.scale_unit) }] : []));
  const currencies = [...new Set(found.map((p) => p.fact.currency))];
  const max = Math.max(...found.map((p) => p.size), 1);
  const why = found.length < 2 ? "fewer than two of these figures are verified"
    : currencies.length > 1 ? `the figures are in ${currencies.join(" and ")}, and amounts are not converted`
    : found.some((p) => !Number.isFinite(p.size) || p.size < 0) ? "some of these figures are negative" : "";
  return (
    <section aria-labelledby="chart-title">
      <div className="split">
        <h2 id="chart-title">{label(metric)}</h2>
        {data.metrics.length > 1 && (
          <div className="segments" role="group" aria-label="Measure shown">
            {data.metrics.map((m) => <button type="button" key={m} aria-pressed={m === metric} onClick={() => setMetric(m)}>{label(m)}</button>)}
          </div>
        )}
      </div>
      {why ? <p className="muted">No chart: {why}.</p> : (
        <ul className="bars">
          {points.map((p) => {
            const size = p.fact ? toBase(p.fact.value, p.fact.scale_unit) : 0;
            return (
              <li key={`${p.company}-${p.year}`}>
                <span className="bar-label"><strong>{p.company}</strong> {p.year}</span>
                <span className="bar-track" aria-hidden="true">{p.fact && <span className={`c${data.companies.indexOf(p.company) + 1}`} style={{ width: `${(size / max) * 100}%` }} />}</span>
                <span className="bar-value">{p.fact ? <Value fact={p.fact} name={`${p.company}, ${label(metric).toLowerCase()}, ${p.year}`} onOpen={onOpen} /> : <span className="muted">no figure</span>}</span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

const exportCsv = (data: CompareResponse) =>
  download("omnifex-comparison.csv", toCsv([
    ["company", "fiscal_year", "reporting_basis", "measure", "value", "currency", "scale", "evidence_id"],
    ...data.rows.flatMap((r) => data.metrics.map((m) => {
      const f = cell(r[m]);
      return [r.company, r.fiscal_year, r.reporting_basis, m, f?.value, f?.currency, f?.scale_unit, f?.evidence_id];
    })),
  ]), "text/csv");

export function Compare({ docs, onOpen }: { docs: DocumentMetadata[]; onOpen: OpenSource }) {
  const covered = useMemo(() => coverage(docs), [docs]);
  const years = useMemo(() => [...new Set(docs.map((d) => d.fiscal_year))].sort().reverse(), [docs]);
  const [chosen, setChosen] = useState<string[] | null>(null);
  const [chosenYears, setChosenYears] = useState<string[] | null>(null);
  const [metrics, setMetrics] = useState(["revenue", "operating_profit", "net_profit"]);
  const [basis, setBasis] = useState<ReportingBasis>("consolidated");
  const [done, setDone] = useState<{ data: CompareResponse; inputs: string; basis: ReportingBasis } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const seq = useRef(0);

  const companies = chosen ?? covered.slice(0, 2).map((c) => c.company);
  const picked = chosenYears ?? years.slice(0, 2);
  const missing = companies.length < 2 ? "Choose at least two companies." : !picked.length ? "Choose at least one fiscal year." : !metrics.length ? "Choose at least one measure." : "";

  const inputs = JSON.stringify([companies, [...picked].sort(), metrics, basis]);
  const data = done?.data;

  async function run() {
    const id = ++seq.current;
    setBusy(true);
    setError("");
    try {
      const next = await runCompare({ companies, fiscal_years: [...picked].sort(), metrics, reporting_basis: basis });
      if (id === seq.current) setDone({ data: next, inputs, basis });
    } catch (e) {
      if (id === seq.current) { setDone(null); setError(messageOf(e)); }
    } finally {
      if (id === seq.current) setBusy(false);
    }
  }

  return (
    <>
      <PageHead title="Compare companies" lede="Up to five companies, in the currencies and units they reported." />
      {covered.length < 2 ? <section className="empty"><h2>Two companies are needed</h2><p>The library holds {covered.length === 1 ? "one company" : "no companies"} so far.</p></section> : (
        <form className="card form" onSubmit={(e) => { e.preventDefault(); if (!missing) void run(); }}>
          <fieldset>
            <legend>Companies</legend>
            <ul className="chosen">
              {companies.map((c) => <li key={c}>{c}<button type="button" className="linkish" aria-label={`Remove ${c}`} onClick={(e) => {
                // The button goes with its company, so focus moves to the next one, or to the list to add from.
                const item = e.currentTarget.closest("li")!;
                const next = (item.nextElementSibling ?? item.previousElementSibling)?.querySelector("button") ?? item.closest("fieldset")!.querySelector("select");
                setChosen(companies.filter((x) => x !== c));
                next?.focus();
              }}>Remove</button></li>)}
            </ul>
            {covered.length > companies.length && (
              <select aria-label="Add a company" value="" disabled={companies.length >= MAX} onChange={(e) => setChosen([...companies, e.target.value])}>
                <option value="">{companies.length >= MAX ? "Limit of five reached" : "Add a company"}</option>
                {covered.filter((c) => !companies.includes(c.company)).map((c) => c.company).sort((a, b) => a.localeCompare(b)).map((c) => <option key={c}>{c}</option>)}
              </select>
            )}
          </fieldset>
          <fieldset>
            <legend>Fiscal years, up to five</legend>
            <div className="checks">
              {years.map((y) => <label key={y}><input type="checkbox" checked={picked.includes(y)} disabled={!picked.includes(y) && picked.length >= MAX} onChange={() => setChosenYears(toggle(picked, y))} />{y}</label>)}
            </div>
          </fieldset>
          <fieldset>
            <legend>Measures</legend>
            <div className="checks">
              {METRICS.map((m) => <label key={m}><input type="checkbox" checked={metrics.includes(m)} onChange={() => setMetrics(toggle(metrics, m))} />{label(m)}</label>)}
            </div>
          </fieldset>
          <fieldset>
            <legend>Reporting basis</legend>
            <div className="checks">
              {(["consolidated", "standalone"] as const).map((b) => <label key={b}><input type="radio" name="basis" checked={basis === b} onChange={() => setBasis(b)} />{label(b)}</label>)}
            </div>
          </fieldset>
          <div className="actions">
            <button className="btn primary" disabled={busy || !!missing}>{busy ? "Comparing…" : "Compare"}</button>
            {missing && <p role="status" className="muted">{missing}</p>}
          </div>
        </form>
      )}
      {error && <Alert onRetry={() => void run()}>{error}</Alert>}
      {data && (
        <div className="results">
          <p role="status" className="muted">
            {done!.inputs === inputs ? `${label(done!.basis)} figures for ${data.companies.join(", ")}, ${data.fiscal_years.join(", ")}.` : "The choices above have changed. Compare again to update these results."}
          </p>
          <Chart key={data.research_id} data={data} onOpen={onOpen} />
          {data.warnings.map((w) => <div className="notice" key={w}><p>{w}</p></div>)}
          <section>
            <h2>Figures as filed</h2>
            {data.missing_data.length > 0 && <p className="muted">{data.missing_data.length} of {data.rows.length * data.metrics.length} figures are left out, not treated as zero. {(data.missing_reasons ?? []).join(" ")}</p>}
            <Scroll label="Comparison table">
              <table>
                <thead><tr><th scope="col">Company</th><th scope="col">Year</th>{data.metrics.map((m) => <th scope="col" className="num" key={m}>{label(m)}</th>)}</tr></thead>
                <tbody>
                  {data.rows.map((r) => (
                    <tr key={`${r.company}-${r.fiscal_year}`}>
                      <th scope="row">{r.company}</th><td>{r.fiscal_year}</td>
                      {data.metrics.map((m) => {
                        const f = cell(r[m]);
                        return <td className="num" key={m}>{f ? <Value fact={f} name={`${r.company}, ${label(m).toLowerCase()}, ${r.fiscal_year}`} onOpen={onOpen} /> : <span className="muted">no figure</span>}</td>;
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </Scroll>
          </section>
          <div className="actions no-print">
            <button type="button" className="btn" onClick={() => exportCsv(data)}>Download CSV</button>
            <button type="button" className="btn" onClick={() => window.print()}>Print</button>
          </div>
        </div>
      )}
    </>
  );
}
