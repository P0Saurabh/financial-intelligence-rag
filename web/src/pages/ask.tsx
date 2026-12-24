import { Suspense, lazy, useEffect, useState } from "react";
import { pointOf } from "../lib/engine.ts";
import { AnswerView } from "../components/answer.tsx";
import { Tick } from "../components/source.tsx";
import { AskForm } from "../components/ui.tsx";
import type { Answer } from "../../shared/types.ts";
import { ask, suggest, warm } from "../lib/ask.ts";
import { corpus, useAsync } from "../lib/data.ts";
import { fmt, fmtCount, fmtDate } from "../lib/format.ts";
import { Link, navigate, navigated, useLocation, usePage } from "../lib/router.tsx";

const Sections = lazy(() => import("./home-sections.tsx"));

const EXAMPLES = [
  "What was Apple's revenue in FY2025?",
  "Compare net margin of Apple, Microsoft and Alphabet",
  "How much did Nvidia's revenue grow in FY2025?",
  "Which semiconductor companies have the highest net margin?",
];

/** The product as the picture: one real figure and the filing it ticks back to. */
function Proof() {
  const state = useAsync(async () => {
    const company = await corpus.company("AAPL");
    if (!company) return null;
    const year = Object.keys(company.years).sort().at(-1)!;
    const point = pointOf(company, "revenue", year);
    return point.value && point.citations.length === 1 ? { company, point, c: point.citations[0] } : null;
  }, "proof");
  const data = state.data;
  return (
    <figure className="proof" aria-busy={data === undefined && !state.error}>
      {data && (
        <>
          <figcaption>{data.company.name} revenue, {data.point.year}</figcaption>
          <p className="proof-figure">
            {fmt(data.c.value, data.c.unit, data.c.currency)}
            <Tick large label={`Source for ${data.company.name} revenue ${data.point.year}`} source={{ title: `${data.company.name}, revenue, ${data.point.year}`, citations: [data.c] }} />
          </p>
          <svg className="proof-link" viewBox="0 0 24 48" width="24" height="48" aria-hidden="true">
            <path d="M12 0V42M6 36l6 8 6-8" pathLength={1} />
          </svg>
          <div className="slip">
            <p className="stamp"><b>{data.c.form}</b> <span>Filed {fmtDate(data.c.filed)}</span></p>
            <dl>
              <dt>Accession</dt><dd className="mono">{data.c.accn}</dd>
              <dt>Period ends</dt><dd>{fmtDate(data.c.periodEnd)}</dd>
              <dt>As filed</dt><dd>{fmt(data.c.value, data.c.unit, data.c.currency, false)}</dd>
            </dl>
            <a href={data.c.url} target="_blank" rel="noreferrer">Open filing on sec.gov</a>
          </div>
        </>
      )}
      {(data === null || state.error) && <p className="muted">The example figure could not be loaded.</p>}
    </figure>
  );
}

function Result({ q, attempt }: { q: string; attempt: number }) {
  const [state, setState] = useState<{ key?: string; answer?: Answer; error?: string }>({});
  const [reworded, setReworded] = useState<{ key?: string; list: string[] }>({ list: [] });
  const key = `${attempt}:${q}`;
  useEffect(() => {
    const controller = new AbortController();
    const live = () => !controller.signal.aborted;
    ask(q).then(
      (answer) => {
        if (!live()) return;
        setState({ key, answer });
        if (answer.status === "declined" && answer.rephrasable)
          suggest(q, controller.signal).then((list) => { if (live()) setReworded({ key, list }); });
      },
      (e: unknown) => { if (live()) setState({ key, error: e instanceof Error ? e.message : String(e) }); },
    );
    return () => controller.abort();
  }, [key]);

  const current = state.key === key ? state : {};
  return (
    <div aria-live="polite">
      {current.error !== undefined && (
        <div role="alert" className="notice">
          <p className="neg">The question could not be answered. {current.error}</p>
          <p>Check your connection, then select Ask again.</p>
        </div>
      )}
      {current.answer
        ? <AnswerView answer={current.answer} reworded={reworded.key === key ? reworded.list : []} />
        : current.error === undefined && <p role="status" className="muted loading">Reading the filings…</p>}
    </div>
  );
}

export default function AskPage() {
  const q = useLocation().params.get("q")?.trim() ?? "";
  const [attempt, setAttempt] = useState(0);
  const index = useAsync(() => corpus.index(), "index");
  useEffect(warm, []);
  usePage(q ? q : "Omnifex", q ? `Answer from SEC filings: ${q}` : "Ask about revenue, margins, growth and restatements. Every figure opens to its SEC filing.");

  // A link to another question on this page removes itself; keep keyboard focus on the page.
  useEffect(() => {
    if (navigated && document.activeElement === document.body) document.querySelector<HTMLElement>("main h1")?.focus({ preventScroll: true });
  }, [q]);

  const onAsk = (text: string) => {
    setAttempt((n) => n + 1);
    if (text !== q) navigate(`/?q=${encodeURIComponent(text)}`);
  };

  const form = (
    <AskForm
      key={q} initial={q} label="Your question" onAsk={onAsk}
      autoFocus={!q && window.matchMedia("(min-width: 800px) and (pointer: fine)").matches}
    />
  );

  if (q)
    return (
      <div className="asked">
        <div className="band on-band ask-band">
          <div className="wrap narrow">
            <h1 tabIndex={-1} className="sr-only">Every figure, ticked back to its filing</h1>
            {form}
          </div>
        </div>
        <div className="wrap narrow page-body">
          <Result q={q} attempt={attempt} />
        </div>
      </div>
    );

  return (
    <>
      <section className="hero band on-band">
        <div className="wrap">
          <h1 tabIndex={-1}>Every figure, ticked back to its filing.</h1>
          <div className="hero-grid">
            <div className="hero-ask">
              <p className="lede">
                Ask about {index.data ? fmtCount(index.data.stats.companies) : "large"} companies. Code does the arithmetic from SEC filings,
                and it declines when it cannot verify.
              </p>
              {form}
            </div>
            <Proof />
            <ul className="hero-examples" aria-label="Questions to try">
              {EXAMPLES.map((text) => <li key={text}><Link to={`/?q=${encodeURIComponent(text)}`}>{text}</Link></li>)}
            </ul>
          </div>
        </div>
      </section>
      <Suspense fallback={<div className="sections-wait" />}>
        <Sections />
      </Suspense>
    </>
  );
}
