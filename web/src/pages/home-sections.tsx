import type { CSSProperties } from "react";
import { restatements } from "../lib/engine.ts";
import { Fig, figureSource } from "../components/source.tsx";
import { Loaded } from "../components/ui.tsx";
import { reveal } from "../components/reveal.ts";
import { ask } from "../lib/ask.ts";
import { corpus, useAsync } from "../lib/data.ts";
import { fmtCount, fmtDate, isNegative } from "../lib/format.ts";
import { Link } from "../lib/router.tsx";
import { latestValue, useLatest } from "../lib/snapshot.ts";

const CHART = ["NVDA", "V", "MSFT", "GOOGL", "META", "AAPL", "JNJ", "AMZN", "WMT", "INTC"];

const REFUSED = [
  "Should I buy Tesla stock?",
  "What will Apple's revenue be next year?",
  "What was Apple's greater China revenue in FY2025?",
];

function TwoAnswers() {
  const state = useAsync(async () => {
    const company = await corpus.company("JNJ");
    const r = company && restatements(company).find((x) => x.measure === "revenue" && x.year === "FY2021");
    return company && r ? { company, r } : null;
  }, "example");

  return (
    <section className="two" aria-labelledby="two-title">
      <div className="wrap" ref={reveal}>
        <h2 id="two-title">One year. Two answers.</h2>
        <Loaded state={state} what="the example">
          {(data) => {
            if (!data) return <p className="muted">The worked example is not available in this copy of the data.</p>;
            const { company, r } = data;
            const max = Math.max(Math.abs(Number(r.original.value)), Math.abs(Number(r.current.value)));
            const rows = [
              { name: "First filed", c: r.original, old: true },
              { name: "Filed later", c: r.current, old: false },
            ];
            return (
              <>
                <p className="lede">
                  {company.name} has reported two different figures for its {r.year} revenue.
                  {r.changePercent && <> The later one is {r.changePercent.replace("-", "")}% {isNegative(r.changePercent) ? "lower" : "higher"}.</>}
                </p>
                <ul className="duo">
                  {rows.map((row) => {
                    const share = Math.abs(Number(row.c.value)) / max;
                    return (
                      <li key={row.name} className={row.old ? "old" : "new"}>
                        <p className="duo-figure">
                          <Fig
                            value={row.c.value} unit={row.c.unit} currency={row.c.currency}
                            label={`Source for ${company.name} revenue ${r.year}, ${row.name.toLowerCase()}`}
                            source={{ title: `${company.name}, revenue, ${r.year}, ${row.name.toLowerCase()}`, citations: [row.c] }}
                          />
                        </p>
                        <span className="duo-track" aria-hidden="true">
                          <span style={{ "--w": share, "--from": 1 / share } as CSSProperties} />
                        </span>
                        <p className="duo-note">{row.name}: {row.c.form}, {fmtDate(row.c.filed)}</p>
                      </li>
                    );
                  })}
                </ul>
                <p><Link className="more" to={`/company/${company.ticker}`}>See every figure {company.name} later reported differently</Link></p>
              </>
            );
          }}
        </Loaded>
      </div>
    </section>
  );
}

function Margins() {
  const state = useLatest();
  return (
    <section className="margins on-naples" aria-labelledby="margins-title">
      <div className="wrap" ref={reveal}>
        <h2 id="margins-title">How much of each sale is profit.</h2>
        <p className="lede">Net margin of ten well-known companies, each in its latest filed year.</p>
        <Loaded state={state} what="the margins">
          {({ rows }) => {
            const bars = CHART
              .flatMap((t) => {
                const row = rows.find((r) => r.company.ticker === t);
                const value = row && latestValue(row, "net_margin");
                return row && value != null ? [{ row, value }] : [];
              })
              .sort((a, b) => Number(b.value) - Number(a.value));
            if (!bars.length) return <p className="muted">There are no figures to chart.</p>;
            const nums = bars.map((b) => Number(b.value));
            const low = Math.min(0, ...nums);
            const span = Math.max(0, ...nums) - low || 1;
            return (
              <>
                <ul className="columns">
                  {bars.map(({ row, value }) => {
                    const v = Number(value);
                    const h = Math.abs(v) / span;
                    const zero = -low / span;
                    const { ticker, name } = row.company;
                    return (
                      <li key={ticker} className={v < 0 ? "below" : undefined} style={{ "--h": h, "--b": v < 0 ? zero - h : zero } as CSSProperties}>
                        <span className="column-plot">
                          <span className="column-bar" aria-hidden="true" />
                          <span className="column-value">
                            <Fig value={value} unit="percent" label={`Source for ${name} net margin ${row.year}`} source={figureSource(ticker, "net_margin", row.year)} />
                          </span>
                        </span>
                        <Link to={`/company/${ticker}`}>{name}</Link>
                        <span className="column-year">{row.year}</span>
                      </li>
                    );
                  })}
                </ul>
                <p><Link className="more" to={`/compare?c=${bars.slice(0, 6).map((b) => b.row.company.ticker).join(",")}&m=net_margin`}>Compare the first six over time</Link></p>
              </>
            );
          }}
        </Loaded>
      </div>
    </section>
  );
}

function Refusals() {
  const state = useAsync(() => Promise.all(REFUSED.map(ask)), "refusals");
  return (
    <section className="refuses" aria-labelledby="no-title">
      <div className="wrap" ref={reveal}>
        <h2 id="no-title">It says no.</h2>
        <p className="lede">When the filings cannot support an answer, there is no figure. These are its actual replies.</p>
        <Loaded state={state} what="the declined examples">
          {(answers) => (
            <ul>
              {answers.filter((a) => a.status === "declined").map((a) => (
                <li key={a.question}>
                  <Link to={`/?q=${encodeURIComponent(a.question)}`}>{a.question}</Link>
                  <p>{a.reason}</p>
                </li>
              ))}
            </ul>
          )}
        </Loaded>
        <p><Link className="more" to="/method">What else it declines, and why</Link></p>
      </div>
    </section>
  );
}

function Companies() {
  const state = useAsync(() => corpus.index(), "index");
  return (
    <section className="names" aria-labelledby="names-title">
      <div className="wrap">
        <Loaded state={state} what="the company list">
          {({ companies }) => (
            <>
              <h2 id="names-title">The {fmtCount(companies.length)} companies.</h2>
              {[...new Set(companies.map((c) => c.sector))].sort().map((sector) => (
                <div className="sector" key={sector}>
                  <h3>{sector}</h3>
                  <ul>
                    {companies.filter((c) => c.sector === sector).sort((a, b) => a.name.localeCompare(b.name)).map((c) => (
                      <li key={c.ticker}><Link to={`/company/${c.ticker}`}>{c.name}</Link></li>
                    ))}
                  </ul>
                </div>
              ))}
            </>
          )}
        </Loaded>
      </div>
    </section>
  );
}

function Closing() {
  const state = useAsync(() => corpus.index(), "index");
  return (
    <section className="closing band on-band" aria-labelledby="closing-title">
      <div className="wrap">
        <h2 id="closing-title">Go further.</h2>
        <ul>
          <li><Link to="/screen">Screen companies</Link><p>Filter by margin, growth and size.</p></li>
          <li><Link to="/method">Read the method</Link><p>How an answer is made and checked.</p></li>
          <li><Link to="/method">Connect an AI assistant</Link><p>The same answers over MCP.</p></li>
        </ul>
        {state.data && (
          <p className="provenance">
            Data from {state.data.generatedFrom}: {fmtCount(state.data.stats.filings)} filings, latest filed {fmtDate(state.data.dataThrough)}.
          </p>
        )}
      </div>
    </section>
  );
}

export default function HomeSections() {
  return (
    <>
      <TwoAnswers />
      <Margins />
      <Refusals />
      <Companies />
      <Closing />
    </>
  );
}
