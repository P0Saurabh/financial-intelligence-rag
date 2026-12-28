import { Fragment, createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { MEASURES, growthOf, inSentence, pointOf, type Measure, type Point } from "../lib/engine.ts";
import type { CalcTrace, Citation } from "../../shared/types.ts";
import { corpus } from "../lib/data.ts";
import { fmt, fmtDate, isNegative, minus, type Unit } from "../lib/format.ts";

export interface Source {
  title: string;
  /** A ratio's change between two years, in percentage points. */
  points?: { from: string; to: string; result: string };
  trace?: CalcTrace;
  citations: Citation[];
  note?: string;
  /** The same figure one year earlier and later. */
  near?: { label: string; source: SourceRef }[];
  /** A filed amount that is not one of the statement measures, such as discontinued operations. */
  extra?: { value: string; currency: string; tag: string; form: string; filed: string; accn: string; url: string };
}
export type SourceRef = Source | (() => Promise<Source>);

const Ctx = createContext<(source: SourceRef) => void>(() => {});

/** Source for one company figure, loaded when the tick is opened. */
export function figureSource(ticker: string, measure: Measure, year: string): () => Promise<Source> {
  return async () => {
    const company = await corpus.company(ticker);
    if (!company) throw new Error("This company is not in the data.");
    const p = pointOf(company, measure, year);
    const number = Number(year.slice(2));
    const near = [number - 1, number + 1]
      .map((n) => `FY${n}`)
      .filter((y) => company.years[y] && pointOf(company, measure, y).value !== null)
      .map((y) => ({ label: y, source: figureSource(ticker, measure, y) }));
    return {
      near,
      title: `${company.name}, ${inSentence(measure)}, ${year}`,
      trace: p.trace, citations: p.citations, note: p.note,
    };
  };
}

export function growthSource(ticker: string, measure: Measure, from: string, to: string): () => Promise<Source> {
  return async () => {
    const company = await corpus.company(ticker);
    if (!company) throw new Error("This company is not in the data.");
    const g = growthOf(company, measure, from, to);
    const { unit } = MEASURES[measure];
    // A ratio moves by points, which needs no percentage working of its own.
    if (unit === "percent" && g.from.value !== null && g.to.value !== null) {
      const show = (v: string) => fmt(v, unit, undefined, false);
      return {
        title: `${company.name}, change in ${inSentence(measure)}, ${from} to ${to}`,
        points: { from: show(g.from.value), to: show(g.to.value), result: (Number(g.to.value) - Number(g.from.value)).toFixed(2) },
        citations: [...g.to.citations, ...g.from.citations], note: g.note,
      };
    }
    return {
      title: `${company.name}, ${inSentence(measure)} growth, ${from} to ${to}`,
      trace: g.trace, citations: [...g.to.citations, ...g.from.citations], note: g.note,
    };
  };
}

export const TickMark = ({ size = 11 }: { size?: number }) => (
  <svg viewBox="0 0 12 12" width={size} height={size} aria-hidden="true"><path d="M1.5 6.5 4.6 9.6 10.8 1.8" pathLength={1} /></svg>
);

/** The tick mark: every figure carries one, and it opens the source panel. */
export function Tick({ label, source, large }: { label: string; source: SourceRef; large?: boolean }) {
  const open = useContext(Ctx);
  return (
    <button type="button" className={large ? "tick large" : "tick"} aria-label={label} title="Show source" aria-haspopup="dialog" onClick={() => open(source)}>
      <TickMark />
    </button>
  );
}

/** A ratio over negative equity was reported; it just means nothing. */
export const missing = (p: Point) => (/negative|not meaningful/.test(p.note ?? "") ? "not meaningful" : undefined);

/** A formatted figure with its tick. */
export function Fig(props: {
  value: string | null; unit: Unit; currency?: string; label: string; source: SourceRef;
  compact?: boolean; className?: string; missing?: string;
  /** For a change: a plus sign in front of a rise. */
  signed?: boolean;
}) {
  if (props.value == null) return <span className="missing">{props.missing ?? "not reported"}</span>;
  return (
    <span className={`fig ${isNegative(props.value) ? "neg" : ""} ${props.className ?? ""}`}>
      {(props.signed || props.unit === "points") && !isNegative(props.value) && /[1-9]/.test(props.value) ? "+" : ""}
      {fmt(props.value, props.unit, props.currency, props.compact ?? true).replace(/ points$/, "")}
      {props.unit === "points" && <span className="unit"> points</span>}
      <Tick label={props.label} source={props.source} />
    </span>
  );
}

/** Lets a long tag break after the prefix and between words, never inside "us-gaap". */
function Tag({ tag }: { tag: string }) {
  const [prefix, name = ""] = tag.includes(":") ? tag.split(":") : ["", tag];
  return (
    <>
      {prefix && <span className="nowrap">{prefix}:</span>}
      {name.split(/(?<=[a-z])(?=[A-Z])/).map((word, i) => <Fragment key={i}><wbr />{word}</Fragment>)}
    </>
  );
}

/** `heading` is left out when there is only one filing, because the panel title already says it. */
function Filing({ c, heading }: { c: Citation; heading: boolean }) {
  return (
    <section className="filing">
      {heading && <h3>{c.company}: {inSentence(c.measure)}, {c.year}</h3>}
      <p className="stamp"><b>{c.form}</b> <span>Filed {fmtDate(c.filed)}</span></p>
      <p className={`filing-value ${isNegative(c.value) ? "neg" : ""}`}>{fmt(c.value, c.unit, c.currency, false)}</p>
      {/* An annual report is filed within months of its own year end, so a later one lists this year for comparison. */}
      {Date.parse(c.filed) - Date.parse(c.periodEnd) > 300 * 86_400_000 && <p className="muted">This is the latest filing that reports {c.year}. It lists {c.year} beside its own, later year.</p>}
      <dl>
        <dt>Accession</dt><dd className="mono nowrap">{c.accn}</dd>
        <dt>Period ends</dt><dd>{fmtDate(c.periodEnd)}</dd>
        <dt>Currency</dt><dd>{c.unit === "shares" ? "Share count" : c.currency}</dd>
        <dt>XBRL tag</dt><dd className="mono tag"><Tag tag={c.tag} /></dd>
      </dl>
      <p><a href={c.url} target="_blank" rel="noreferrer">Open filing on sec.gov</a></p>
      {c.restated?.length ? (
        <div className="earlier">
          <h4>Other filings give a different value</h4>
          <ol>
            {[...c.restated, { value: c.value, filed: c.filed, accn: c.accn, form: c.form, url: c.url }]
              .sort((a, b) => a.filed.localeCompare(b.filed))
              .map((r) => (
                <li key={r.accn} aria-current={r.accn === c.accn ? "true" : undefined}>
                  <a href={r.url} target="_blank" rel="noreferrer">{r.form}, {fmtDate(r.filed)}</a>
                  <span>{fmt(r.value, c.unit, c.currency, false)}{r.accn === c.accn && <span className="sr-only"> (shown above)</span>}</span>
                </li>
              ))}
          </ol>
        </div>
      ) : null}
    </section>
  );
}

export function SourceProvider({ children }: { children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const seq = useRef(0);
  const [state, setState] = useState<{ source?: Source; error?: string } | null>(null);

  const open = (ref: SourceRef) => {
    const id = ++seq.current;
    // Moving to another year inside the panel keeps the figure that opened it.
    if (!dialog.current?.open) opener.current = document.activeElement as HTMLElement | null;
    if (typeof ref === "function") {
      setState({});
      ref().then(
        (source) => id === seq.current && setState({ source }),
        (e: unknown) => id === seq.current && setState({ error: e instanceof Error ? e.message : String(e) }),
      );
    } else setState({ source: ref });
  };

  useEffect(() => {
    const d = dialog.current;
    if (state && d && !d.open) d.showModal();
  }, [state]);

  const closed = () => {
    seq.current++;
    setState(null);
    if (opener.current?.isConnected) opener.current.focus({ preventScroll: true });
  };

  const s = state?.source;
  return (
    <Ctx.Provider value={open}>
      {children}
      <dialog
        ref={dialog}
        className="panel"
        aria-labelledby="panel-title"
        onClose={closed}
        onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close(); }}
      >
        {state && (
          <div className="panel-body">
            <div className="panel-head on-band">
              <h2 id="panel-title">{s ? s.title : "Source"}</h2>
              <button type="button" className="btn" autoFocus onClick={() => dialog.current?.close()}>Close</button>
            </div>
            {!s && !state.error && <p role="status">Loading the filing details…</p>}
            {state.error && <p className="neg" role="alert">{state.error}</p>}
            {s?.near && s.near.length > 0 && (
              <p className="near" aria-label="The same figure in other years">
                {s.near.map((n) => <button key={n.label} type="button" className="btn" onClick={() => open(n.source)}>{n.label}</button>)}
              </p>
            )}
            {s?.note && <p>{s.note}</p>}
            {s?.trace && (
              <section className="working">
                <h3>Working</h3>
                <p>{s.trace.formula}</p>
                <p className="mono">{minus(s.trace.substituted)}</p>
                <p><strong>= {fmt(s.trace.result, s.trace.unit, s.trace.currency, false)}</strong></p>
              </section>
            )}
            {s?.points && (
              <section className="working">
                <h3>Working</h3>
                <p>later − earlier, in percentage points</p>
                <p className="mono">{s.points.to} − {s.points.from}</p>
                <p><strong>= {minus(s.points.result)} points</strong></p>
              </section>
            )}
            {s && s.citations.length === 0 && !s.extra && <p>No filing reports this figure.</p>}
            {s?.extra && (
              <section className="filing">
                <p className={`filing-value ${isNegative(s.extra.value) ? "neg" : ""}`}>{fmt(s.extra.value, "money", s.extra.currency, false)}</p>
                <dl>
                  <dt>XBRL tag</dt><dd className="mono tag"><Tag tag={s.extra.tag} /></dd>
                  <dt>Form</dt><dd>{s.extra.form}</dd>
                  <dt>Filed</dt><dd>{fmtDate(s.extra.filed)}</dd>
                  <dt>Accession</dt><dd className="mono nowrap">{s.extra.accn}</dd>
                </dl>
                <p><a href={s.extra.url} target="_blank" rel="noreferrer">Open filing on sec.gov</a></p>
              </section>
            )}
            {s?.citations.map((c) => <Filing key={c.id} c={c} heading={s.citations.length > 1} />)}
          </div>
        )}
      </dialog>
    </Ctx.Provider>
  );
}
