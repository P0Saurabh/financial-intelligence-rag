import { Suspense, lazy, useEffect, useState } from "react";
import { pointOf } from "../lib/engine.ts";
import { AnswerView } from "../components/answer.tsx";
import { Tick } from "../components/source.tsx";
import { AskForm } from "../components/ui.tsx";
import type { Answer, CorpusIndex } from "../../shared/types.ts";
import { ask, suggest, warm } from "../lib/ask.ts";
import { corpus, useAsync } from "../lib/data.ts";
import { fmt, fmtCount, fmtDate } from "../lib/format.ts";
import { Link, navigate, navigated, useLocation, usePage } from "../lib/router.tsx";

const Sections = lazy(() => import("./home-sections.tsx"));

/** Years come from the data, so the examples never fall behind the filings. */
function examples(index: CorpusIndex | undefined) {
  const latest = (ticker: string) => index?.companies.find((c) => c.ticker === ticker)?.latestYear;
  const during = (ticker: string) => (latest(ticker) ? ` in ${latest(ticker)}` : "");
  return [
    `What was Apple's revenue${during("AAPL")}?`,
    "Compare net margin of Apple, Microsoft and Alphabet",
    `How much did Nvidia's revenue grow${during("NVDA")}?`,
    "Which semiconductor companies have the highest net margin?",
  ];
}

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

function Result({ q, attempt, onAnswer }: { q: string; attempt: number; onAnswer: () => void }) {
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
        // A declined question stays in the box to be reworded.
        if (answer.status === "verified") onAnswer();
        if (answer.status === "declined" && answer.rephrasable)
          suggest(q, controller.signal).then((list) => { if (live()) setReworded({ key, list }); });
      },
      (e: unknown) => { if (live()) setState({ key, error: e instanceof Error ? e.message : String(e) }); },
    );
    return () => controller.abort();
  }, [key]);

  const current = state.key === key ? state : {};
  const ready = current.answer !== undefined;
  // Choosing another question removes its own link, so focus moves to the new answer.
  useEffect(() => {
    if (ready && navigated && document.activeElement === document.body) document.getElementById("answer-headline")?.focus({ preventScroll: true });
  }, [key, ready]);
  return (
    <div>
      <p role="status" className="sr-only">{current.answer ? (current.answer.status === "declined" ? "Declined. The reason follows." : "Answer ready.") : ""}</p>
      {!current.answer && <h1 className="sr-only">{q}</h1>}
      {current.answer?.status === "verified" && <p className="muted you-asked">You asked: {q}</p>}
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
  // The question sent from the box, where the cursor then stays for the next one.
  const [typed, setTyped] = useState("");
  const [answered, setAnswered] = useState({ q: "", count: 0 });
  const index = useAsync(() => corpus.index(), "index");
  useEffect(warm, []);
  usePage(q ? q : "Omnifex", q ? `Answer from SEC filings: ${q}` : "Ask about revenue, margins, growth and restatements. Every figure opens to its SEC filing.");

  // A link to another question on this page removes itself; keep keyboard focus on the page.
  useEffect(() => {
    if (navigated && document.activeElement === document.body) document.querySelector<HTMLElement>("main h1")?.focus({ preventScroll: true });
  }, [q]);

  const onAsk = (text: string) => {
    setAttempt((n) => n + 1);
    setTyped(text);
    if (text !== q) navigate(`/?q=${encodeURIComponent(text)}`);
  };

  const form = (
    <AskForm
      key={q} initial={q} label="Your question" onAsk={onAsk} answered={answered.q === q ? answered.count : 0}
      autoFocus={(!q || typed === q) && window.matchMedia("(min-width: 800px) and (pointer: fine)").matches}
    />
  );

  if (q)
    return (
      <div className="asked">
        <div className="band on-band ask-band">
          <div className="wrap narrow">
            {form}
          </div>
        </div>
        <div className="wrap narrow page-body">
          <Result q={q} attempt={attempt} onAnswer={() => setAnswered((a) => ({ q, count: a.count + 1 }))} />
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
            <ul className="hero-examples" aria-label="Questions to try">
              {examples(index.data).map((text) => <li key={text}><Link to={`/?q=${encodeURIComponent(text)}`}>{text}</Link></li>)}
            </ul>
            <Proof />
          </div>
        </div>
      </section>
      <Suspense fallback={<div className="sections-wait" />}>
        <Sections />
      </Suspense>
    </>
  );
}
