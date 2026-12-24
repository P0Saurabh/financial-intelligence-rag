import { Fragment, createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { MEASURES, growthOf, pointOf, type Measure } from "../lib/engine.ts";
import type { CalcTrace, Citation } from "../../shared/types.ts";
import { corpus } from "../lib/data.ts";
import { fmt, fmtDate, isNegative, type Unit } from "../lib/format.ts";

export interface Source {
  title: string;
  trace?: CalcTrace;
  citations: Citation[];
  note?: string;
  /** A filed amount that is not one of the statement measures, such as discontinued operations. */
  extra?: { value: string; currency: string; tag: string; form: string; filed: string; accn: string; url: string };
}
export type SourceRef = Source | (() => Promise<Source>);

const Ctx = createContext<(source: SourceRef) => void>(() => {});

/** Source for one company figure, loaded when the tick is opened. */
export function figureSource(ticker: string, measure: Measure, year: string): () => Promise<Source> {
  return async () => {
    const company = await corpus.company(ticker);
    if (!company) throw new Error("This company is not in the corpus.");
    const p = pointOf(company, measure, year);
    return {
      title: `${company.name}, ${MEASURES[measure].label.toLowerCase()}, ${year}`,
      trace: p.trace, citations: p.citations, note: p.note,
    };
  };
}

export function growthSource(ticker: string, measure: Measure, from: string, to: string): () => Promise<Source> {
  return async () => {
    const company = await corpus.company(ticker);
    if (!company) throw new Error("This company is not in the corpus.");
    const g = growthOf(company, measure, from, to);
    return {
      title: `${company.name}, ${MEASURES[measure].label.toLowerCase()} growth, ${from} to ${to}`,
      trace: g.trace, citations: [...g.to.citations, ...g.from.citations], note: g.note,
    };
  };
}

/** The tick mark: every figure carries one, and it opens the source panel. */
export function Tick({ label, source, large }: { label: string; source: SourceRef; large?: boolean }) {
  const open = useContext(Ctx);
  return (
    <button type="button" className={large ? "tick large" : "tick"} aria-label={label} title="Show source" aria-haspopup="dialog" onClick={() => open(source)}>
      <svg viewBox="0 0 12 12" width="11" height="11" aria-hidden="true">
        <path d="M1.5 6.5 4.6 9.6 10.8 1.8" pathLength={1} />
      </svg>
    </button>
  );
}

/** A formatted figure with its tick. */
export function Fig(props: {
  value: string | null; unit: Unit; currency?: string; label: string; source: SourceRef;
  compact?: boolean; className?: string; suffix?: string;
}) {
  if (props.value == null) return <span className="missing">not reported</span>;
  return (
    <span className={`fig ${isNegative(props.value) ? "neg" : ""} ${props.className ?? ""}`}>
      {fmt(props.value, props.unit, props.currency, props.compact ?? true)}
      {props.suffix}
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
  const measure = MEASURES[c.measure];
  return (
    <section className="filing">
      {heading && <h3>{c.company}: {measure.label.toLowerCase()}, {c.year}</h3>}
      <p className="stamp"><b>{c.form}</b> <span>Filed {fmtDate(c.filed)}</span></p>
      <p className={`filing-value ${isNegative(c.value) ? "neg" : ""}`}>{fmt(c.value, c.unit, c.currency, false)}</p>
      <dl>
        <dt>Accession</dt><dd className="mono nowrap">{c.accn}</dd>
        <dt>Period ends</dt><dd>{fmtDate(c.periodEnd)}</dd>
        <dt>Currency</dt><dd>{c.unit === "shares" ? "Share count" : c.currency}</dd>
        <dt>XBRL tag</dt><dd className="mono tag"><Tag tag={c.tag} /></dd>
      </dl>
      <p><a href={c.url} target="_blank" rel="noreferrer">Open filing on sec.gov</a></p>
      {c.restated?.length ? (
        <div className="earlier">
          <h4>Other values reported for this period</h4>
          <ul>
            {c.restated.map((r) => (
              <li key={r.accn}>
                <span className="was">{fmt(r.value, c.unit, c.currency, false)}</span>
                <span> in {r.form} filed {fmtDate(r.filed)}. </span>
                <a href={r.url} target="_blank" rel="noreferrer">Open that filing</a>
              </li>
            ))}
          </ul>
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
    opener.current = document.activeElement as HTMLElement | null;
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
            {s?.note && <p>{s.note}</p>}
            {s?.trace && (
              <section className="working">
                <h3>Working</h3>
                <p>{s.trace.formula}</p>
                <p className="mono">{s.trace.substituted}</p>
                <p><strong>= {fmt(s.trace.result, s.trace.unit, s.trace.currency, false)}</strong></p>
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
