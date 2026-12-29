"use client";

import { useEffect, useRef, useState, type FormEvent, type RefObject } from "react";
import type { CalculationTrace, ChunkEvidence, DocumentMetadata, Fact, ResearchQueryResponse } from "@/lib/api";
import { amount, download, inUnit, label, page, result, toBase, unitAsked } from "@/lib/format";
import { Alert, CopyButton, Dialog, Scroll, Tick } from "./ui";
import { kind } from "./library";
import { PageHead } from "./shell";
import type { About } from "./source";

export type OpenSource = (id: string, known?: ChunkEvidence, about?: About) => void;

/** A filed amount with the tick that opens its record. */
export function Value({ fact: f, name, onOpen, unit }: { fact: { value: string; currency: string; scale_unit: string; evidence_id: string }; name: string; onOpen: OpenSource; unit?: string }) {
  const value = amount(f.value, f.currency, f.scale_unit);
  return <>{inAsked(f.value, f.currency, f.scale_unit, unit)}<Tick label={`Source for ${name}`} onClick={() => onOpen(f.evidence_id, undefined, { title: name, value })} /></>;
}
const nameOf = (f: Fact) => `${f.company}, ${label(f.metric).toLowerCase()}, ${f.fiscal_year}`;

export function Ask({ onAsk, busy, name, inputRef, autoFocus, initial = "" }: {
  initial?: string; onAsk: (q: string) => void; busy: boolean; name: string; inputRef?: RefObject<HTMLInputElement | null>; autoFocus?: boolean;
}) {
  const [q, setQ] = useState(initial);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (q.trim().length >= 3 && !busy) onAsk(q.trim());
  };
  return (
    <form className="ask" onSubmit={submit}>
      <label htmlFor="question">{name}</label>
      <div>
        <input
          id="question" ref={inputRef} value={q} onChange={(e) => setQ(e.target.value)} autoFocus={autoFocus}
          minLength={3} maxLength={2000} required autoComplete="off" placeholder="Net margin of a company in one fiscal year"
        />
        <button className="btn primary" disabled={busy}>{busy ? "Reading…" : "Ask"}</button>
      </div>
    </form>
  );
}

/** Company by year, from the library, so people can see what may be asked about. */
export function coverage(docs: DocumentMetadata[]) {
  const map = new Map<string, Set<string>>();
  for (const d of docs) map.set(d.company, (map.get(d.company) ?? new Set()).add(d.fiscal_year));
  return [...map].map(([company, years]) => ({ company, years: [...years].sort() })).sort((a, b) => b.years.length - a.years.length || a.company.localeCompare(b.company));
}

function starters(docs: DocumentMetadata[]) {
  const [a, b] = coverage(docs);
  if (!a) return [];
  const latest = a.years.at(-1)!;
  const shared = b?.years.filter((y) => a.years.includes(y)).at(-1);
  return [
    `What was ${a.company} revenue in ${latest}?`,
    `What was ${a.company} net profit margin in ${latest}?`,
    ...(a.years.length > 1 ? [`Calculate ${a.company} revenue growth ${latest}`] : []),
    ...(shared ? [`Compare ${a.company} and ${b.company} revenue ${shared}`] : []),
  ];
}

/** One question about the text, when a filing with pages of text is in the library. */
const aboutText = (docs: DocumentMetadata[]) => coverage(docs.filter((d) => kind(d) === "PDF filing")).slice(0, 1).map((c) => `What does ${c.company} say about competition?`);

export function ResearchHome({ docs, busy, error, onRetry, onAsk, onLibrary, canUpload, loading }: {
  docs: DocumentMetadata[]; busy: string; error: string; onRetry?: () => void; onAsk: (q: string) => void; onLibrary: () => void; canUpload: boolean; loading: boolean;
}) {
  const covered = coverage(docs);
  return (
    <>
      <PageHead title="Ask your filings" lede="Code does the arithmetic, every figure opens to the record it came from, and unverified figures are declined." />
      <Ask onAsk={onAsk} busy={!!busy} name="Your question" autoFocus />
      {busy && <p role="status" className="muted">Reading the filings for “{busy}”…</p>}
      {error && <Alert onRetry={onRetry}>{error}</Alert>}
      {covered.length > 0 ? (
        <div className="home-grid">
          <section aria-labelledby="try">
            <h2 id="try">Questions to try</h2>
            <ul className="lines">
              {[...starters(docs), ...aboutText(docs)].map((q) => <li key={q}><button type="button" className="line" disabled={!!busy} onClick={() => onAsk(q)}>{q}</button></li>)}
            </ul>
          </section>
          <section aria-labelledby="covered">
            <h2 id="covered">In your library</h2>
            <ul className="lines">
              {covered.slice(0, 8).map((c) => (
                <li key={c.company} className="cover">
                  <strong>{c.company}</strong>
                  <span className="muted">{c.years.length > 2 ? `${c.years[0]} to ${c.years.at(-1)}, ${c.years.length} years` : c.years.join(", ")}</span>
                </li>
              ))}
            </ul>
            <button type="button" className="linkish" onClick={onLibrary}>
              {covered.length > 8 ? `See all ${covered.length} companies` : "Open the library"}
            </button>
          </section>
        </div>
      ) : !loading && !error && (
        <section className="empty">
          <h2>The library is empty</h2>
          <p>{canUpload ? "Add an annual report, and questions about it can be answered here." : "An operator can add filings in the operator console."}</p>
          {canUpload && <button type="button" className="btn primary" onClick={onLibrary}>Add a filing</button>}
        </section>
      )}
    </>
  );
}

function Bars({ facts, onOpen, unit }: { facts: Fact[]; onOpen: OpenSource; unit?: string }) {
  const sizes = facts.map((f) => toBase(f.value, f.scale_unit));
  const same = new Set(facts.map((f) => f.currency)).size === 1 && new Set(facts.map((f) => f.metric)).size === 1;
  const drawable = same && facts.length > 1 && sizes.every((n) => Number.isFinite(n) && n >= 0);
  const max = Math.max(...sizes, 1);
  return (
    <ul className="bars">
      {facts.map((f, i) => (
        <li key={f.fact_id} className={drawable ? "" : "plain"}>
          <span className="bar-label"><strong>{f.company}</strong> {f.fiscal_year}{same ? "" : `, ${label(f.metric).toLowerCase()}`}</span>
          {drawable && <span className="bar-track" aria-hidden="true"><span style={{ width: `${(sizes[i] / max) * 100}%` }} /></span>}
          <span className="bar-value"><Value fact={f} name={nameOf(f)} onOpen={onOpen} unit={unit} /></span>
        </li>
      ))}
    </ul>
  );
}

function Working({ calc, onOpen, untitled }: { calc: CalculationTrace; onOpen: OpenSource; untitled?: boolean }) {
  // A company or year that is the same for every input is said once, above the table.
  const varies = (key: "company" | "fiscal_year") => new Set(calc.operands.map((o) => o[key])).size > 1;
  const [companies, years] = [varies("company"), varies("fiscal_year")];
  return (
    <section className="working">
      {!untitled && <h3>{label(calc.formula_name)}, {who(calc)}</h3>}
      <p className="muted">{calc.expression.replaceAll(" - ", " \u2212 ").replaceAll(" / ", " \u00f7 ").replaceAll(" * ", " \u00d7 ")}</p>
      <Scroll label={`Inputs to ${label(calc.formula_name).toLowerCase()}`}>
        <table>
          <thead><tr><th scope="col">Input</th>{companies && <th scope="col">Company</th>}{years && <th scope="col">Year</th>}<th scope="col" className="num">As filed</th></tr></thead>
          <tbody>
            {calc.operands.map((o, i) => (
              <tr key={i}>
                <th scope="row">{label(o.name)}</th>{companies && <td>{o.company}</td>}{years && <td>{o.fiscal_year}</td>}
                <td className="num"><Value fact={{ ...o, value: o.raw_value }} name={`${o.company}, ${o.name.replaceAll("_", " ")}, ${o.fiscal_year}`} onOpen={onOpen} /></td>
              </tr>
            ))}
          </tbody>
          <tfoot><tr><th scope="row" colSpan={1 + Number(companies) + Number(years)}>Result</th><td className="num"><strong>{calc.error ?? changed(calc, [])?.by ?? result(calc.result ?? "", calc.unit)}</strong></td></tr></tfoot>
        </table>
      </Scroll>
    </section>
  );
}

const who = (c: CalculationTrace) => {
  const o = c.operands;
  const companies = [...new Set(o.map((x) => x.company))];
  const years = [...new Set(o.map((x) => x.fiscal_year))].sort();
  return [companies.join(" and "), years.join(" to ")].filter(Boolean).join(", ");
};

/** Saved research from older versions has no structured figures, so its text is shown with readable source names. */
function plain(r: ResearchQueryResponse) {
  const ids = r.citations.map((c) => c.evidence_id);
  if (!ids.length) return r.answer;
  // Longest first: one record's ID can be the start of another's.
  const pattern = [...ids].sort((a, b) => b.length - a.length).map((id) => id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  return r.answer.replace(new RegExp(pattern, "g"), (id) => `source ${ids.indexOf(id) + 1}`);
}

const reasonOf = (r: ResearchQueryResponse) => (r.facts?.length ? plain(r).split("\n")[0] : plain(r));
/** The reason above the figures already says which are missing. */
/** A question about the text of the filings, which search can help with. It has no figure to verify. */
const isSearch = (r: ResearchQueryResponse) => r.abstained && r.citations.length > 0 && r.answer.startsWith("This was not read as a question about a stored figure");
const SEARCHED = "Passages found by text search. Read them before relying on them.";
const notesOf = (r: ResearchQueryResponse) => r.warnings.filter((w) => !(r.abstained && (w.startsWith("Unverified or missing: ") || r.answer.includes(w) || /^Currencies differ/.test(w))));
const sentence = (w: string) => w.replace(/\b([a-z]+(?:_[a-z]+)+)\b/g, (m) => m.replaceAll("_", " "));

const possessive = (name: string) => (/[a-z]s$/.test(name) ? `${name}'` : `${name}'s`);

/** Several results of one kind: which is higher, when that is what sets them apart, or each in turn. */
function together(calcs: CalculationTrace[]) {
  const [first] = calcs;
  if (calcs.length > 3 || calcs.some((c) => c.formula_name !== first.formula_name || c.unit !== first.unit)) return "";
  const companies = calcs.map((c) => [...new Set(c.operands.map((o) => o.company))].join(" and "));
  const years = calcs.map((c) => [...new Set(c.operands.map((o) => o.fiscal_year))].sort().join(" to "));
  const same = (list: string[]) => new Set(list).size === 1;
  const name = label(first.formula_name);
  const said = (c: CalculationTrace) => result(c.result!, c.unit);
  if (same(years)) {
    if (same(companies)) return "";
    const [high, low] = calcs.length === 2 ? [0, 1].sort((a, b) => Number(calcs[b].result) - Number(calcs[a].result)) : [];
    if (high !== undefined && /^(%|ratio)$/.test(first.unit) && Number(calcs[high].result) !== Number(calcs[low].result))
      return `${companies[high]} had the higher ${name.toLowerCase()}: ${said(calcs[high])} against ${said(calcs[low])} for ${companies[low]}, ${years[0]}.`;
    return `${name}, ${years[0]}: ${calcs.map((c, i) => `${companies[i]} ${said(c)}`).join(", ")}.`;
  }
  return same(companies) ? `${possessive(companies[0])} ${name.toLowerCase()}: ${calcs.map((c, i) => `${said(c)} in ${years[i]}`).join(", ")}.` : "";
}

/** An amount in the unit the question asked for, when there is one. */
const inAsked = (value: string, currency: string, scale: string, unit?: string) => {
  const moved = unit ? inUnit(value, scale, unit) : null;
  return moved === null ? amount(value, currency, scale) : amount(moved, currency, unit!);
};

/** A change in money, in the unit asked for or else the one the filings use. */
function changed(c: CalculationTrace, facts: Fact[], unit?: string) {
  if (c.formula_name !== "yoy_change" || c.operands.length !== 2) return null;
  const [before, after] = c.operands;
  const metric = facts.find((f) => f.evidence_id === after.evidence_id && f.fiscal_year === after.fiscal_year && f.value === after.raw_value)?.metric;
  const to = unit ?? after.scale_unit;
  const by = inAsked(c.result!.replace(/\.0+$/, ""), after.currency, "unit", to);
  const said = (o: typeof after) => `${inAsked(o.raw_value, o.currency, o.scale_unit, to)} in ${o.fiscal_year}`;
  return { metric, by, before: said(before), after: said(after), way: Number(c.result), company: after.company };
}

/** The answer in one sentence, written from the stored figures and never by a model. */
function headline(r: ResearchQueryResponse, facts: Fact[], calcs: CalculationTrace[]) {
  // A decline opens with its reason. Any lines under it repeat the figures shown below.
  if (isSearch(r)) return "What the filings say";
  if (r.abstained) return reasonOf(r);
  const unit = unitAsked(r.question);
  if (calcs.length === 1) {
    const [c] = calcs;
    const move = changed(c, facts, unit);
    if (move?.metric) {
      const what = `${possessive(move.company)} ${label(move.metric).toLowerCase()}`;
      return move.way === 0 ? `${what} did not change: ${move.before} and ${move.after}.`
        : `${what} ${move.way > 0 ? "rose" : "fell"} by ${move.by.replace("\u2212", "")}, from ${move.before} to ${move.after}.`;
    }
    const companies = [...new Set(c.operands.map((o) => o.company))];
    const years = [...new Set(c.operands.map((o) => o.fiscal_year))].sort();
    const value = result(c.result!, c.unit);
    if (companies.length === 1 && c.formula_name === "revenue_growth_pct" && years.length === 2) {
      return `${companies[0]} revenue ${c.result!.startsWith("-") ? "fell" : "grew"} ${value.replace("\u2212", "")} from ${years[0]} to ${years[1]}.`;
    }
    if (companies.length === 1) return `${possessive(companies[0])} ${label(c.formula_name).toLowerCase()} was ${value}${years.length > 1 ? ` from ${years[0]} to ${years.at(-1)}` : ` in ${years[0]}`}.`;
    return `${label(c.formula_name)}, ${who(c)}: ${value}.`;
  }
  if (calcs.length) return together(calcs);
  const said = (f: Fact) => inAsked(f.value, f.currency, f.scale_unit, unit);
  if (facts.length === 1) return `${possessive(facts[0].company)} ${label(facts[0].metric).toLowerCase()} was ${said(facts[0])} in ${facts[0].fiscal_year}.`;
  const one = (key: "metric" | "fiscal_year" | "company") => new Set(facts.map((f) => f[key])).size === 1;
  if (facts.length < 2 || facts.length > 3 || !one("metric")) return "";
  const metric = label(facts[0].metric);
  if (one("fiscal_year")) return `${metric} in ${facts[0].fiscal_year}: ${facts.map((f) => `${f.company} ${said(f)}`).join(", ")}.`;
  if (one("company")) return `${possessive(facts[0].company)} ${metric.toLowerCase()}: ${facts.map((f) => `${said(f)} in ${f.fiscal_year}`).join(", ")}.`;
  return "";
}

function asText(r: ResearchQueryResponse) {
  const lines = [r.question, "", isSearch(r) ? SEARCHED : r.abstained ? `Not verified. ${reasonOf(r)}` : "Verified."];
  for (const c of r.calculations) if (c.result != null) lines.push(`${label(c.formula_name)}, ${who(c)}: ${result(c.result, c.unit)} = ${c.expression}`);
  for (const f of r.facts ?? []) lines.push(`${f.company} ${f.fiscal_year} ${label(f.metric).toLowerCase()} (${f.reporting_basis}): ${amount(f.value, f.currency, f.scale_unit)}`);
  if (!r.facts?.length && !r.abstained) lines.push(plain(r));
  for (const w of notesOf(r)) lines.push(`Note: ${sentence(w)}`);
  if (r.citations.length) lines.push("", r.abstained && !r.facts?.length ? "Passages found (not verified):" : "Sources:");
  r.citations.forEach((c, i) => lines.push(`${i + 1}. ${c.company} ${c.fiscal_year}, ${c.section}, ${page(c)}: ${c.text}`));
  return lines.join("\n");
}

export function ResearchResult({ entry: r, docs, busy, error, onRetry, onAsk, onOpen }: {
  entry: ResearchQueryResponse; docs: DocumentMetadata[]; busy: string; error: string; onRetry: () => void; onAsk: (q: string) => void; onOpen: OpenSource;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus({ preventScroll: true }); window.scrollTo(0, 0); }, [r.research_id]);
  const facts = r.facts ?? [];
  const calcs = r.calculations.filter((c) => c.result != null && c.comparable);
  const [shown, setShown] = useState<CalculationTrace | null>(null);
  const said = headline(r, facts, calcs);
  // A long reason reads better as text under the question.
  const title = said.length <= 220 && !said.includes("\n") ? said : "";
  // The unit asked for leads the answer, so the note that gives it again is left out.
  const unit = unitAsked(r.question);
  const notes = notesOf(r).filter((w) => r.abstained || !/^In (lakh crore|crore|lakh|thousand|million|billion|trillion): /.test(w));
  const others = r.abstained ? starters(docs).slice(0, 3) : [];
  const single = !calcs.length && facts.length === 1 ? facts[0] : null;
  return (
    <article className="answer">
      <p className={isSearch(r) ? "muted" : `status ${r.abstained ? "bad" : ""}`}>{isSearch(r) ? SEARCHED : r.abstained ? "Not verified. No figure is given as the answer." : "Verified. Every figure comes from a stored record."}</p>
      {title && <p className="asked">{r.question}</p>}
      <h1 ref={heading} tabIndex={-1}>{title || r.question}</h1>

      {!r.abstained && calcs.length > 0 && (
        <div className="key-row">
          {calcs.map((c, i) => <p className="key" key={i}><b>{changed(c, facts, unit)?.by ?? result(c.result!, c.unit)}<Tick label={`Working for ${label(c.formula_name).toLowerCase()}, ${who(c)}`} onClick={() => setShown(c)} /></b><span>{label(c.formula_name)}. {who(c)}</span></p>)}
        </div>
      )}
      {!r.abstained && single && (
        <div className="key-row">
          <p className="key">
            <b><Value fact={single} name={nameOf(single)} onOpen={onOpen} unit={unit} /></b>
            {unit && toBase("1", unit) !== toBase("1", single.scale_unit) && <span>Filed as {amount(single.value, single.currency, single.scale_unit)}. </span>}
            <span>{single.company} {label(single.metric).toLowerCase()}, {single.fiscal_year}, {single.reporting_basis}</span>
          </p>
        </div>
      )}
      {!r.abstained && !calcs.length && facts.length > 1 && <Bars facts={facts} onOpen={onOpen} unit={unit} />}
      {((r.abstained && !title) || (!r.abstained && !facts.length)) && <p className="prose">{r.abstained ? reasonOf(r) : plain(r)}</p>}
      {notes.length > 0 && (
        <section className="notice" aria-label="Notes"><ul>{notes.map((w) => <li key={w}>{sentence(w)}</li>)}</ul></section>
      )}

      {r.abstained && facts.length > 0 && <section><h2>What was found</h2><Bars facts={facts} onOpen={onOpen} /></section>}
      {r.calculations.length > 0 && <section><h2>Working</h2>{r.calculations.map((c, i) => <Working key={i} calc={c} onOpen={onOpen} />)}</section>}

      {r.citations.length > 0 && (
        <section>
          <h2>{isSearch(r) ? "Closest passages" : r.abstained && !facts.length ? "Passages that may help" : "Sources"}</h2>
          {r.abstained && !facts.length && !isSearch(r) && <p className="muted">These passages were retrieved, not checked. They do not prove an answer.</p>}
          <ul className="lines">
            {r.citations.map((c) => (
              <li key={c.evidence_id}>
                <button type="button" className="line source" onClick={() => onOpen(c.evidence_id, c)}>
                  <strong>{c.company}, {c.fiscal_year}</strong>
                  <span className="muted">{c.section || "Filing"}, {page(c).replace(/^P(?=age)/, "p")}</span>
                  <span className="excerpt">{c.section ? c.text.replace(`[${c.section}]`, "").trim() : c.text}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="actions no-print">
        <CopyButton text={() => asText(r)}>Copy with sources</CopyButton>
        <button type="button" className="btn" onClick={() => download("omnifex-research.txt", asText(r))}>Download text</button>
        <button type="button" className="btn" onClick={() => window.print()}>Print</button>
      </div>
      <div className="follow no-print">
        {others.length > 0 && (
          <section>
            <h2>Questions this library can answer</h2>
            <ul className="lines">{others.map((q) => <li key={q}><button type="button" className="line" disabled={!!busy} onClick={() => onAsk(q)}>{q}</button></li>)}</ul>
          </section>
        )}
        <Ask key={r.research_id} onAsk={onAsk} busy={!!busy} name={r.abstained ? "Change your question" : "Ask another question"} initial={r.abstained ? r.question : ""} />
        {busy && <p role="status" className="muted">Reading the filings for “{busy}”…</p>}
        {error && <Alert onRetry={onRetry}>{error}</Alert>}
      </div>
      {shown && (
        <Dialog side title={`${label(shown.formula_name)}, ${who(shown)}`} onClose={() => setShown(null)}>
          <p className="filed-value">{result(shown.result!, shown.unit)}</p>
          <Working calc={shown} onOpen={onOpen} untitled />
        </Dialog>
      )}
    </article>
  );
}
