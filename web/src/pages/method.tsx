import { Fig } from "../components/source.tsx";
import { CopyButton, Loaded, PageHead, Scroll } from "../components/ui.tsx";
import { restatements } from "../lib/engine.ts";
import { corpus, useAsync } from "../lib/data.ts";
import { PAGES } from "../lib/meta.ts";
import { fmtCount, fmtDate } from "../lib/format.ts";
import { Link, usePage } from "../lib/router.tsx";

const BENCHMARK = [
  ["V1", "0.8678", "0.6442", "0.6970", "9.25 ms"],
  ["V2", "0.8656", "0.6630", "0.7075", "10.58 ms"],
  ["V3", "0.8656", "0.6630", "0.7075", "12.86 ms"],
  ["V4", "0.8656", "0.6630", "0.7075", "12.08 ms"],
];

export default function MethodPage() {
  usePage(PAGES.method.title, PAGES.method.description);
  const index = useAsync(() => corpus.index(), "index");
  const mcp = `${location.origin}/mcp`;
  const example = useAsync(async () => {
    const company = await corpus.company("JNJ");
    return (company && restatements(company).find((r) => r.measure === "revenue" && r.year === "FY2021")) ?? null;
  }, "method-example");

  return (
    <>
      <PageHead title="Method" lede="How an answer is made, what is declined, and where every figure comes from." />
      <div className="wrap page-body prose">

      <h2>How an answer is made</h2>
      <ol className="ruled">
        <li><strong>The question is read by rules.</strong> Every word must be understood: part of a recognised phrase, or on a short list of harmless filler. One unread word declines the question and names the word.</li>
        <li><strong>A plan is made.</strong> It names the operation, the measure, the companies and the years.</li>
        <li><strong>Code calculates.</strong> Arithmetic uses decimal numbers, not floating point, and the working is shown.</li>
        <li><strong>Sources are attached.</strong> Each figure names its form, filing date, accession number and XBRL tag, and links to sec.gov.</li>
      </ol>
      <p>This happens in your browser, from static data files, with the same engine the API uses.</p>
      <p>
        AI never produces or starts an answer. When a question is declined and another wording might work, a model on the server may
        propose a plan. The plan is checked against the known companies, measures and years, code turns it into a standard question,
        and you choose whether to ask it.
      </p>

      <h2>What it declines</h2>
      <ul>
        <li>Investment advice and forecasts.</li>
        <li>Companies, measures or years that are not in the data.</li>
        <li>Questions with a word it does not understand, such as a region or segment the filings data does not split out.</li>
        <li>Comparing amounts of money across different currencies. Ratios and growth rates can be compared.</li>
      </ul>

      <h2>Two filed values for one year</h2>
      <Loaded state={example} what="the example">
        {(r) => r ? (
          <p>
            Johnson &amp; Johnson's {r.year} revenue was first filed as{" "}
            <Fig value={r.original.value} unit="money" currency={r.original.currency} className="was" label={`Source for Johnson & Johnson revenue ${r.year}, first filed`} source={{ title: `Johnson & Johnson, revenue, ${r.year}, first filed`, citations: [r.original] }} />{" "}
            and later restated as{" "}
            <Fig value={r.current.value} unit="money" currency={r.current.currency} label={`Source for Johnson & Johnson revenue ${r.year}, latest filed`} source={{ title: `Johnson & Johnson, revenue, ${r.year}, latest filed`, citations: [r.current] }} />.
            Pages show the latest filed value and keep the earlier ones.
          </p>
        ) : <p>Every filed value for a period is kept. Pages show the latest one.</p>}
      </Loaded>
      <p>
        A difference between filings can be a recast or a filer correction, so it is not proof of an accounting restatement.
        Differences explained by a stock split are not counted.
      </p>

      <h2>Like for like</h2>
      <ul>
        <li>Growth uses a filing that reports both years. If none does and either value was reported differently elsewhere, the answer carries a warning.</li>
        <li>Charts draw a dotted line with a break mark, not a solid one, between two years that are not like for like.</li>
        <li>Net profit includes discontinued operations. Company pages say so for years where they are at least 5% of net profit.</li>
        <li>Ratios use year-end balances, not averages.</li>
      </ul>

      <h2>The data</h2>
      <Loaded state={index} what="the data summary">
        {({ stats, dataThrough, generatedFrom }) => (
          <>
            <p>
              {fmtCount(stats.companies)} companies from {generatedFrom}: {fmtCount(stats.facts)} figures, {fmtCount(stats.reportedValues)} reported
              values and {fmtCount(stats.filings)} filings. For {fmtCount(stats.restatedFacts)} figures, filings disagree about the same
              measure and period. The latest filing is dated {fmtDate(dataThrough)}.
            </p>
            {stats.checks.length > 0 && (
              <Scroll label="Data checks">
                <table>
                  <caption>Checks run on the filing data</caption>
                  <thead><tr><th scope="col">Check</th><th scope="col" className="num">Passed</th><th scope="col" className="num">Tested</th></tr></thead>
                  <tbody>
                    {stats.checks.map((c) => (
                      <tr key={c.name}>
                        <th scope="row">{c.name}</th>
                        <td className="num">{fmtCount(c.passed)}</td>
                        <td className="num">{fmtCount(c.total)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Scroll>
            )}
          </>
        )}
      </Loaded>

      <h2>Retrieval benchmark</h2>
      <p>
        This measures the separate private edition of the project, which searches uploaded documents. It does not measure the answers on this
        site. Latest run: 150 FinanceBench questions, extracted evidence-page corpus only, 18 December 2026. No dense model, cross-encoder or live
        LLM was used.
      </p>
      <Scroll label="Retrieval benchmark">
        <table>
          <caption className="sr-only">Retrieval scores by pipeline version</caption>
          <thead><tr><th scope="col">Version</th><th scope="col" className="num">Recall@5</th><th scope="col" className="num">MRR</th><th scope="col" className="num">nDCG@5</th><th scope="col" className="num">p95 latency</th></tr></thead>
          <tbody>
            {BENCHMARK.map(([v, ...cells]) => (
              <tr key={v}><th scope="row">{v}</th>{cells.map((c, i) => <td className="num" key={i}>{c}</td>)}</tr>
            ))}
          </tbody>
        </table>
      </Scroll>
      <p>
        This diagnostic uses corpus-aware company and year filters and an isolated extracted-page corpus. It is not directly comparable to the
        older recorded benchmark, is not a full-PDF retrieval test, and does not measure final answer accuracy.
      </p>

      <h2>Limits</h2>
      <ul>
        <li>The figures are XBRL values that companies filed with the SEC. They are not audited or checked against the printed statements here.</li>
        <li>Only annual filings (10-K, 20-F, 40-F and amendments) are used. There are no quarters.</li>
        <li>Companies use different XBRL tags, so a figure may be missing or defined slightly differently from another company's. Long-term debt includes the current portion for some companies and not for others.</li>
        <li>Obvious filer errors, such as a figure exactly a thousand times too small, are left out, not corrected.</li>
        <li>Fiscal years end on different dates. Money stays in the currency each company reports; it is never converted.</li>
        <li>This is not investment advice.</li>
      </ul>

      <h2>Connect an AI assistant (MCP)</h2>
      <p>The same answers are available to assistants that support the Model Context Protocol, over streamable HTTP. Add this address as a remote server:</p>
      <p className="endpoint"><code>{mcp}</code> <CopyButton text={() => mcp}>Copy address</CopyButton></p>
      <p>Tools: <code>ask_filings</code>, <code>get_company_facts</code>, <code>list_companies</code>.</p>
      <p><Link to="/">Ask a question</Link></p>

      <p className="muted credit">Colour: Sanzo Wada, A Dictionary of Color Combinations, no. 166 (Deep Slate Green, Naples Yellow, Grenadine Pink).</p>
      </div>
    </>
  );
}
