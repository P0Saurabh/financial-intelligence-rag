# Public edition (`web/`)

A zero-cost public deployment of the project: one Cloudflare Worker plus static files, on the free plan, with no database and no paid model. The FastAPI + Next.js app remains the private edition for PDF uploads and workspaces.

## Principles

1. **Code calculates, never a model.** All arithmetic uses decimal.js. Workers AI never produces or triggers an answer. For a declined question it may propose a `Plan`; the plan is validated, turned back into a standard question by code, and offered as a suggestion the visitor can choose to ask.
2. **Every figure names its filing.** Each value carries accession number, form, filing date and XBRL tag, and links to sec.gov.
3. **Decline rather than guess.** Every word of a question must be understood: part of a recognised phrase, or on a short list of harmless filler. One unread word ("Apple *greater China* revenue") declines the question and names the word. A declined answer offers questions that do work.
4. **Like for like.** Growth uses a filing that reports both years. The latest values of two neighbouring years can still count different things, because a later filing recast one and not the other. `web/shared/engine/breaks.ts` finds those places, and they change the answer:
   - A single year is not called "up" or "down" from a year on another basis. Where one filing reports both years, its two figures are given instead.
   - A trend, CAGR or change that runs across such a place says so in the headline and names the years. A CAGR also offers the longest stretch without one.
   - Charts draw the join as a dotted line. A growth answer charts the two figures it used.
   - Where the figure first filed for a year is not in the data (the filer used another tag, for example Microsoft revenue for FY2016 and FY2017), the answer does not claim that it was never changed.
5. **Free by construction.** Every page, including Ask, reads static files and calculates in the browser with the same engine the API uses. The Worker runs only for rephrasing suggestions, API and MCP calls, and paths that do not exist.

## Layout

| Path | Contents |
|---|---|
| `scripts/build_public_data.py` | Raw SEC companyfacts JSON -> `web/public/data/` |
| `web/shared/types.ts` | The contract. Pipeline, Worker and browser all follow it |
| `web/shared/engine/` | Pure TypeScript: question reader, measures, calculator, answerer. No I/O; takes a `Corpus` loader |
| `web/worker/` | HTTP API, AI suggestions, MCP endpoint, 404s |
| `web/src/` | React app |

## Data rules

- Source: `data/raw/sec_edgar/CIK*.json`, public-domain SEC data. Annual forms 10-K, 20-F, 40-F and amendments.
- Annual flows span 340 to 380 days. Balance-sheet values must fall exactly on a fiscal year end found from flows.
- Fiscal year label: the company's own convention, from the `fy` value each filing uses for its primary (latest) period, applied as the company's majority offset. A 52/53-week year ending in the first ten days of January belongs to the previous calendar year. Two periods must never share a label.
- Every filing's value for a period is kept, so restatements are visible. The current value is the latest filed.
- Tags are chosen per measure in a fixed order, per year. A filing contributes at most one value per measure and year.
- Reporting currency is kept as filed (USD, CAD, TWD...). Currencies are never converted. Ratios may be compared across currencies; amounts may not.
- Two years are "not like for like" when the filing that reports both disagrees with the latest value of either. When no filing in the data reports both, the answer says that this cannot be confirmed, and no more than that. Per share figures that differ only by the rounding of a stock split count as the same.
- A year without a figure is a gap in a chart, never joined over, and the answer names it with the reason: not in the data, or not meaningful because equity was zero or negative.
- Free cash flow and its margin are not given for the six large banks, because their operating cash flow moves with deposits, loans and trading. Rankings leave them out and say so.
- "Last year" is the calendar year before the newest filing in the data, read as the fiscal year that ended in it. "The latest year" and "last fiscal year" are the newest year each company has filed.
- A figure more than two years older than the company's newest filing is not given as its current one. The answer declines and offers the year by name.
- A change between two percentages is given in points. From or to a loss, the two amounts are given without a percentage.
- A misspelt company name is read as the one covered company it is a slip away from, and the answer says so (`Read "disco" as Cisco`). A real word or a weaker match ("apply", "vista") is asked about instead: "Did you mean Apple?"
- A group named without a figure ("AI companies", "banks") is ranked by revenue, and the answer says so. "Best" and "worst" still need a figure.
- "AI companies" is a list chosen by hand in `web/shared/engine/lexicon.ts`: companies that make AI chips, or provide AI models, cloud services or software. Every such answer names them. "AI revenue" is declined, because the data holds whole-company figures only.
- A list that names a group and a measure but no direction ("banks by net margin") runs from the highest, and the answer says so.
- Several companies over several years are shown up to the latest year they have all filed, and year ends more than three months apart are named.
- A company whose latest year ended more than 15 months before the newest filing in the data is marked, because a newer annual report may exist.
- Ratios use year-end balances, not averages, and say so.
- Values are as filed. Filer errors are left out, never rescaled or sign-flipped: a figure exactly 1,000, 1,000,000 or 1,000,000,000 times smaller than another filing's figure for the same period; a diluted share count more than 500x away from net profit / EPS or from the company's median count; a negative figure for a measure that cannot be negative (GE's buybacks for FY2012-16).
- A measure whose only tag covers part of what its name says is omitted, not shown.
- Cash is cash and cash equivalents. "Cash and due from banks" is never used, because it leaves out banks' interest-bearing deposits. Where the plain total is not tagged, the cash flow statement total including restricted cash is used (JPMorgan, Bank of America, Citigroup and Wells Fargo in recent years); the tag shows it.
- Dividends paid is the cash flow total, including preferred dividends where a company tags one.
- "Restated" means filings disagree about the same measure and period. It covers accounting recasts and also filer corrections and errors (sign flips, for example), so it is not proof of an accounting restatement. Differences explained by a stock split are not counted; `splits` on each company file says where they happen.
- Equity is the parent's. Where a company's latest year (or every year) only reports equity including noncontrolling interests, that definition is used for all of its years (for example P&G, UnitedHealth and Caterpillar); the XBRL tag shows which. In a year with no noncontrolling interest the two definitions are the same figure, and the parent tag may appear.
- Long-term debt excludes the current portion for some companies and includes it for others (one definition per company, shown by the tag).
- `discontinued` on a company file gives after-tax profit or loss from discontinued operations where it is at least 5% of net profit, from the same filing as the year's latest net profit. Net profit includes it.
- Company overrides (`OVERRIDES` in the build script):
  - No cost of revenue: Oracle, UnitedHealth (products only, no medical costs), Intuit (products only), Chevron (purchased crude oil and products only), Citigroup (provisions). GE: only the combined goods-and-services tag (FY2018-20).
  - No gross profit: Oracle; Costco (one year, excluding membership fees).
  - No operating profit: GE and Johnson & Johnson (the tag held the sum of segment profits).
  - R&D: Johnson & Johnson uses the tag excluding acquired in-process R&D, which is its income statement line; Adobe uses the software variant of that tag; 3M has none (its tag is one component of its R&D).
  - Net profit: GE and Caterpillar use profit attributable to the parent, never the total including noncontrolling interests.
  - Cash: American Express uses its balance sheet total; Chevron is left out in years that only tag the total including restricted cash.
  - Long-term debt: Oracle uses non-current notes payable; Adobe and Tesla use the tags that sit on their non-current debt line; TSMC has none (the tag omits bonds).
  - Buybacks: none for CGI (the tag is purchases by its compensation trust).
  - P&G revenue: net sales first (`Revenues` for FY2012-14 is a geographic slice).
  - Shopify revenue: includes the service-revenue tag it used for total revenue before 2017.
  - Bank of America and Mastercard stock compensation: the allocated expense tag.
  - Nike inventory: finished goods, which is all of its inventory.
- Single years left out (`YEAR_SKIPS`): Alphabet dividends FY2015 (a Class C adjustment payment), Salesforce long-term debt FY2014 (term loan only) and capital expenditure FY2016 (a building purchase is a separate line), Tesla long-term debt FY2013 (convertible notes are separate).

## HTTP API

- `POST /api/ask` `{question}` -> `Answer`. 3 to 300 characters. Rate limited per IP. Never uses AI.
- `POST /api/suggest` `{question}` -> `{suggestions: string[]}`. Uses Workers AI under a much lower limit, with cached results. Any failure returns an empty list.
- `GET /api/health` -> `{status, companies, dataThrough, ai}`
- `POST /mcp` -> MCP streamable HTTP, stateless JSON responses. Tools: `ask_filings`, `get_company_facts`, `list_companies`.
- Errors: `{error: string}` with a suitable status.
