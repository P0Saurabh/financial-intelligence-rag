import { useState } from "react";
import { CompanyTable, GROWTH, isAmount, readSort, sortRows, writeSort, type Field, type Sort } from "../components/company-table.tsx";
import { Loaded, PageHead } from "../components/ui.tsx";
import { fmtCount } from "../lib/format.ts";
import { PAGES } from "../lib/meta.ts";
import { navigate, useLocation, usePage } from "../lib/router.tsx";
import { useLatest, useRevenueGrowth, type LatestRow } from "../lib/snapshot.ts";

const FIELDS: Field[] = ["revenue", GROWTH, "operating_margin", "net_margin", "return_on_equity", "free_cash_flow"];

export default function CompaniesPage() {
  usePage(PAGES.companies.title, PAGES.companies.description);
  const state = useLatest();
  const growth = useRevenueGrowth();
  const { params } = useLocation();
  const [query, setQuery] = useState(params.get("find") ?? "");
  const sector = params.get("s") ?? "";
  const sort = readSort(params.get("sort"));

  const write = (patch: { find?: string; s?: string; sort?: Sort }) => {
    const next = { find: query, s: sector, sort: writeSort(patch.sort ?? sort), ...("find" in patch ? { find: patch.find } : {}), ...("s" in patch ? { s: patch.s } : {}) };
    const p = new URLSearchParams(Object.entries(next).filter((e): e is [string, string] => Boolean(e[1])));
    navigate(p.size ? `/companies?${p.toString().replace(/%3A/g, ":")}` : "/companies", { replace: true });
  };

  return (
    <>
      <PageHead title="Companies" lede="The latest filed year of each company. Select a column to sort, or a tick to open the filing." />
      <div className="wrap page-body">
        <Loaded state={state} what="the company list">
          {({ rows }) => {
            const q = query.trim().toLowerCase();
            const hit = (r: LatestRow) =>
              !q || [r.company.name, r.company.ticker, r.company.sector, ...r.company.aliases].some((s) => s.toLowerCase().includes(q));
            const amounts = sort.by !== "name" && isAmount(sort.by);
            const matching = rows.filter(hit).filter((r) => !sector || r.company.sector === sector);
            const found = sortRows(matching.filter((r) => !amounts || r.company.currency === "USD"), sort, growth.data);
            const left = matching.length - found.length;
            return (
              <>
                <div className="controls">
                  <label>
                    Search by name or ticker
                    <input type="search" value={query} onChange={(e) => { setQuery(e.target.value); write({ find: e.target.value }); }} />
                  </label>
                  <label>
                    Sector
                    <select value={sector} onChange={(e) => write({ s: e.target.value })}>
                      <option value="">All sectors</option>
                      {[...new Set(rows.map((r) => r.company.sector))].sort().map((s) => <option key={s}>{s}</option>)}
                    </select>
                  </label>
                  <p className="muted" role="status">{fmtCount(found.length)} of {fmtCount(rows.length)} companies</p>
                </div>
                {left > 0 && <p className="muted">Sorted by an amount, so {left === 1 ? "1 company that reports" : `${left} companies that report`} in another currency {left === 1 ? "is" : "are"} left out. Amounts are not converted.</p>}
                {found.length === 0 ? (
                  <p>No company matches. {fmtCount(rows.length)} companies are covered.</p>
                ) : (
                  <CompanyTable
                    label="Companies" rows={found} fields={FIELDS} growth={growth.data} growthFailed={Boolean(growth.error)}
                    sort={sort} onSort={(next) => write({ sort: next })} grouped={sort.by === "name" && !sector}
                  />
                )}
                <p className="muted">
                  Fiscal years end on different dates, so two rows with the same year may not cover the same months.
                  {found.some((r) => r.outdated) && " Where a date is shown under the name, that year ended more than 15 months before the newest filing here, and a newer annual report may exist."}
                </p>
              </>
            );
          }}
        </Loaded>
      </div>
    </>
  );
}
