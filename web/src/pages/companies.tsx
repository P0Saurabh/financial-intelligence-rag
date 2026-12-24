import { useState } from "react";
import { Fig, figureSource, growthSource } from "../components/source.tsx";
import { Loaded, PageHead, Scroll } from "../components/ui.tsx";
import { PAGES } from "../lib/meta.ts";
import { fmtCount } from "../lib/format.ts";
import { Link, usePage } from "../lib/router.tsx";
import { latestValue, previousYear, useLatest, useRevenueGrowth, type LatestRow } from "../lib/snapshot.ts";

export default function CompaniesPage() {
  usePage(PAGES.companies.title, PAGES.companies.description);
  const state = useLatest();
  const growth = useRevenueGrowth();
  const [query, setQuery] = useState("");

  return (
    <>
      <PageHead title="Companies" lede="Latest filed year for each company, grouped by sector." />
      <div className="wrap page-body">
      <Loaded state={state} what="the company list">
        {({ rows }) => {
          const q = query.trim().toLowerCase();
          const hit = (r: LatestRow) =>
            !q || [r.company.name, r.company.ticker, r.company.sector, ...r.company.aliases].some((s) => s.toLowerCase().includes(q));
          const found = rows.filter(hit);
          const sectors = [...new Set(found.map((r) => r.company.sector))].sort();
          return (
            <>
              <div className="controls">
                <label>
                  Search by name, ticker or sector
                  <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} />
                </label>
                <p className="muted" role="status">{fmtCount(found.length)} of {fmtCount(rows.length)} companies</p>
              </div>
              {found.length === 0 ? (
                <p>No company matches "{query}". The corpus covers {fmtCount(rows.length)} companies only.</p>
              ) : (
                <Scroll label="Companies table">
                  <table className="dense">
                    <caption className="sr-only">Latest fiscal year figures by company, grouped by sector</caption>
                    <thead>
                      <tr>
                        <th scope="col" className="stick">Company</th>
                        <th scope="col">Ticker</th>
                        <th scope="col">Latest year</th>
                        <th scope="col" className="num">Revenue</th>
                        <th scope="col" className="num">Net margin</th>
                        <th scope="col" className="num">Revenue growth</th>
                      </tr>
                    </thead>
                    {sectors.map((sector) => (
                      <tbody key={sector}>
                        <tr className="group"><th scope="colgroup" colSpan={6}><span>{sector}</span></th></tr>
                        {found.filter((r) => r.company.sector === sector).map((r) => {
                          const { ticker, name, currency } = r.company;
                          const g = growth.data?.[ticker];
                          return (
                            <tr key={ticker}>
                              <th scope="row" className="stick"><Link to={`/company/${ticker}`}>{name}</Link></th>
                              <td>{ticker}</td>
                              <td>{r.year}</td>
                              <td className="num"><Fig value={latestValue(r, "revenue")} unit="money" currency={currency} label={`Source for ${name} revenue ${r.year}`} source={figureSource(ticker, "revenue", r.year)} /></td>
                              <td className="num"><Fig value={latestValue(r, "net_margin")} unit="percent" label={`Source for ${name} net margin ${r.year}`} source={figureSource(ticker, "net_margin", r.year)} /></td>
                              <td className="num">
                                {growth.data ? (
                                  <Fig value={g?.percent ?? null} unit="percent" label={`Source for ${name} revenue growth ${r.year}`} source={growthSource(ticker, "revenue", previousYear(r.year), r.year)} />
                                ) : (
                                  <span className="missing">{growth.error ? "not loaded" : "loading"}</span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    ))}
                  </table>
                </Scroll>
              )}
              <p className="muted">Fiscal years end on different dates, so two rows with the same label may not cover the same months. Money is in each company's reporting currency and is not converted.</p>
            </>
          );
        }}
      </Loaded>
      </div>
    </>
  );
}
