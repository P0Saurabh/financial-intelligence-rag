/**
 * Every phrase the planner understands. A question is answered only when each of its tokens
 * belongs to one of these, to a year or period, or to a company name.
 */
import type { CorpusIndex } from "../types.ts";
import type { Measure } from "./contract.ts";
import { MEASURES } from "./measures.ts";
import { shortName } from "./calc.ts";
import { distance, tokenize, type Token } from "./text.ts";

export type Verb = "up" | "down" | "neutral";

export type Entry =
  | { kind: "company"; ticker: string }
  | { kind: "outsider" }
  | { kind: "measure"; measure: Measure; note?: string }
  /** A group stands for the companies to suggest instead. */
  | { kind: "absent"; reason: string; group?: string }
  | { kind: "group"; group: string }
  | { kind: "rank"; dir: "asc" | "desc"; word: string; measure?: Measure }
  | { kind: "growth"; verb: Verb; speed?: "fast" | "slow"; yoy?: boolean }
  | { kind: "change"; verb: Verb }
  | { kind: "cagr" }
  | { kind: "trend" }
  | { kind: "perYear" }
  | { kind: "ever" }
  | { kind: "restate" }
  | { kind: "compare" }
  | { kind: "overview" }
  | { kind: "currency"; code: string }
  /** "as a percentage of revenue": turns an amount into its ratio to revenue. */
  | { kind: "share" }
  | { kind: "filler" }
  /** Allowed only beside particular things; checked once the whole question is read. */
  | { kind: "link"; word: string };

export interface GroupInfo {
  label: string; say: string;
  /** Members are the listed tickers, or else every company in these sectors. */
  tickers?: string[]; sectors?: string[];
  /** For a group with no agreed membership: what it means here, shown with every answer. */
  about?: (members: string[]) => string;
}

/** Plan.sector holds either a sector name from the index or one of these keys. */
export const GROUPS: Record<string, GroupInfo> = {
  banks: { label: "banks", say: "banks", tickers: ["BAC", "C", "GS", "JPM", "MS", "WFC"] },
  payments: { label: "payment companies", say: "payment companies", tickers: ["AXP", "MA", "PYPL", "V"] },
  semiconductors: { label: "semiconductor companies", say: "semiconductor companies", tickers: ["AMD", "AVGO", "INTC", "MU", "NVDA", "QCOM", "TSM", "TXN"] },
  drugmakers: { label: "drug makers", say: "drug makers", tickers: ["ABBV", "JNJ", "LLY", "MRK", "PFE"] },
  retailers: { label: "retailers", say: "retailers", tickers: ["COST", "HD", "WMT"] },
  // Chosen by hand: each makes AI chips, or provides AI models, cloud services or software.
  ai: {
    label: "AI companies", say: "AI companies", tickers: ["AMD", "AMZN", "AVGO", "GOOGL", "IBM", "META", "MSFT", "NVDA", "ORCL", "PLTR", "TSM"],
    about: (members) => `There is no official list of AI companies. Here it means ${members.join(", ")}. Each figure is for the whole company, not only its AI business.`,
  },
  tech: {
    label: "tech companies", say: "tech companies", sectors: ["Semiconductors & Hardware", "Software & Internet"],
    about: (members) => `Tech companies here means the ${members.length} covered in chips, hardware, software and internet services.`,
  },
};

const SECTOR_PHRASES: Record<string, string[]> = {
  "Financials": ["financial companies", "financial firms"],
  "Semiconductors & Hardware": ["semiconductor and hardware companies", "hardware companies", "hardware"],
  "Software & Internet": ["software and internet companies", "software companies", "internet companies", "software", "internet"],
  "Healthcare": ["healthcare companies", "health care companies", "health companies", "healthcare", "health care"],
  "Consumer": ["consumer companies", "consumer"],
  "IT Services": ["it services companies", "it companies", "it services", "consulting companies", "consulting", "outsourcing companies", "outsourcing"],
  "Industrials & Energy": ["industrial and energy companies", "industrial companies", "energy companies", "industrials", "industrial", "energy"],
};

export function groupInfo(key: string): GroupInfo {
  return GROUPS[key] ?? {
    label: `${key} companies`, sectors: [key],
    say: (SECTOR_PHRASES[key]?.[0] ?? `${key} companies`).replace(/^it /, "IT "),
  };
}

export const inGroup = (group: GroupInfo, company: { ticker: string; sector: string }): boolean =>
  group.tickers ? group.tickers.includes(company.ticker) : (group.sectors ?? []).includes(company.sector);

/** Product names that are not another name for the company, whatever the index lists. */
export const IGNORED_ALIASES = new Set(["aws", "instagram", "youtube", "whatsapp", "linkedin", "xbox", "azure", "iphone"]);
/** Also ordinary words, so only the capitalised form names the company. */
const CAPITALISED_ONLY = new Set(["chase"]);
/** Tickers that are also words or short abbreviations: only the upper-case form counts. */
export const WORD_TICKERS = new Set(["NOW", "CAT", "COST", "SHOP", "WIT", "PEP", "META", "CRM", "MA", "MS", "GE", "KO", "HD", "GS", "MU", "PG", "C", "V"]);
/** Too ordinary to count even when a whole question is in capitals and names another company. */
const SHOUTED_WORDS = new Set(["NOW", "CAT", "COST", "SHOP"]);

/** Names people use that SEC data does not carry. Applied only when the ticker is covered. */
const EXTRA_ALIASES: Record<string, string[]> = {
  AAPL: ["apple"], GOOGL: ["google", "alphabet"], META: ["meta", "facebook"], AMZN: ["amazon"],
  BAC: ["bank of america", "bofa"], JPM: ["jpmorgan", "jp morgan"], TSM: ["tsmc", "taiwan semiconductor", "taiwan semiconductor manufacturing"],
  INFY: ["infosys"], WIT: ["wipro"], KO: ["coke", "coca cola"], PG: ["p&g", "procter"], JNJ: ["j&j", "johnson and johnson"],
  MCD: ["mcdonalds"], HD: ["home depot"], GE: ["general electric"], IBM: ["big blue"], TXN: ["texas instruments"],
  AMD: ["advanced micro devices"], NVDA: ["nvidia"], MSFT: ["microsoft"], PEP: ["pepsi"], WFC: ["wells fargo"],
  GS: ["goldman"], MS: ["morgan stanley"], NOW: ["servicenow"], UNH: ["united health"], LLY: ["lilly"],
  UBER: ["uber"], SHOP: ["shopify"], C: ["citi", "citigroup", "citibank"], AXP: ["amex"], GIB: ["cgi"],
  CTSH: ["cognizant"], EPAM: ["epam"], PLTR: ["palantir"], V: ["visa"], MA: ["mastercard"], COST: ["costco"],
  WMT: ["wal mart", "walmart"],
};

/** Well-known names a visitor may ask about that are not covered. */
const OUTSIDERS = [
  "samsung", "sony", "toyota", "boeing", "airbus", "disney", "target", "starbucks", "verizon", "comcast", "exxon", "exxonmobil",
  "honda", "ford", "general motors", "tcs", "hcl", "reliance", "alibaba", "tencent", "baidu", "asml", "sap", "spotify",
  "airbnb", "snowflake", "dell", "hp", "lenovo", "huawei", "openai", "anthropic", "spacex", "stripe", "berkshire",
  "berkshire hathaway", "kroger", "lowes", "fedex", "ups", "delta", "siemens", "nestle", "unilever", "shell", "bp", "nokia",
  "volkswagen", "bmw", "mercedes", "adidas", "puma", "zoom", "twitter", "snap", "reddit", "coinbase", "robinhood", "amgen",
  "gilead", "novartis", "roche", "sanofi", "pwc", "deloitte", "kpmg", "capgemini", "hsbc", "barclays", "schwab",
  "blackrock", "at&t", "best buy", "rivian", "lucid", "byd", "lockheed", "kraft heinz", "philip morris",
];

/** Words, and other firms, close to a name here. They are asked about, never read as that name. */
const REAL_WORDS = new Set(("apply ample applet maple micro inter goggle goggles well wells mercy merch adore " +
  "grass margins incomes retire current currant researcher profits intl " +
  "abbie accentual accentuate adventure ampex bells billy choke cognizance cooke coracle crisco dapple dilly filly gilly goodman hilly inuit " +
  "jilly killy lilla lille lilli lily lintel lolly macron merak merci metal metals microdot micros microport microvolt milly omicron papal " +
  "pepsin silly tessa tilly umber vista vistas welles willy winpro fattest largess").split(" "));

const phrases = new Map<string, Entry>();
const keyOf = (tokens: Token[]) => tokens.map((t) => t.norm).join(" ");

function add(entry: Entry, ...list: string[]) {
  for (const phrase of list) phrases.set(keyOf(tokenize(phrase)), entry);
}
const each = (entry: Entry, list: string) => add(entry, ...list.split("|"));
const measure = (key: Measure, list: string, note?: string) => each({ kind: "measure", measure: key, ...(note ? { note } : {}) }, list);
const absent = (reason: string, list: string) => each({ kind: "absent", reason }, list);
const link = (list: string) => { for (const word of list.split("|")) add({ kind: "link", word }, word); };

each({ kind: "filler" }, "what|whats|was|were|is|are|am|be|been|being|the|a|an|of|for|in|during|at|show|show me|me|give|tell|please|how|how much|how much money|did|does|do|doing|has|have|had|having|make|made|makes|company|companies|firm|firms|its|it|their|fiscal|report|reported|reports|filed|figure|figures|amount|number|value|now|currently|current|latest|most recent|recent|get|see|list|can you|could you|i want|i want to know|i want to see|know|find|there|covered|measured|annual|annually|all");

/* Measures. Every label is understood, then the usual other ways of saying each. */
for (const info of Object.values(MEASURES)) add({ kind: "measure", measure: info.key }, info.label);

measure("revenue", "rev|revenue|revenues|sales|sale|turnover|top line|net sales|net revenue|net revenues");
measure("cost_of_revenue", "cost of revenue|cost of revenues|cost of sales|cost of goods|cost of goods sold|cogs|costs of revenue");
measure("gross_profit", "gross profit|gross profits|gross income|gross earnings|gross loss");
measure("operating_profit", "operating profit|operating profits|operating income|operating incomes|operating earnings|operating loss|operating losses|op income|op profit|profit from operations|profits from operations|income from operations|ebit");
measure("net_profit", "net profit|net profits|net income|net incomes|net earnings|net loss|net losses|profit|profits|earnings|earning|income|earn|earns|earned|bottom line|loss|losses|take home|make money|made money|makes money|make a profit|made a profit|makes a profit|turn a profit|lose|loses|lost|losing|lose money|lost money|loses money|losing money|a profit|a loss|make in profit");
measure("rd_expense", "r&d spender|r&d spenders|spender on r&d|spenders on r&d|r&d|r and d|r&d expense|r&d expenses|r&d spend|r&d spending|r&d costs|r&d cost|r&d budget|research|research and development|research development|research expense|research spend|research spending|spend on r&d|spending on r&d|spent on r&d|spends on r&d|spend on research|spent on research|spending on research|spend on research and development|spending on research and development|r and d spending|r and d spend|r and d expense|r and d costs");
measure("sga_expense", "sg&a|sga|sg&a expense|sg&a expenses|sg&a costs|selling general and administrative|selling general and administrative expense|selling general and administrative expenses|selling general administrative");
measure("income_tax", "income tax|income taxes|tax|taxes|tax expense|tax bill|tax paid|taxes paid|income tax expense|pay in taxes|pays in taxes|paid in taxes|pay in tax");
measure("eps_diluted", "eps|diluted eps|earnings per share|net income per share|net earnings per share|net profit per share|net loss per share|loss per share|losses per share|diluted loss per share|earnings per diluted share|diluted earnings per share|per share earnings|profit per share|income per share");
measure("diluted_shares", "diluted shares|share count|diluted share count|shares outstanding|number of shares|how many shares|diluted shares outstanding");
measure("assets", "assets|total assets|asset");
measure("liabilities", "liabilities|total liabilities|liability");
measure("equity", "equity|shareholders equity|shareholder equity|stockholders equity|stockholder equity|book value|net worth");
measure("cash", "cash|cash and cash equivalents|cash and equivalents|cash pile|cash on hand|cash balance|cash reserves|cash position");
measure("current_assets", "current assets");
measure("current_liabilities", "current liabilities");
measure("long_term_debt", "long term debt|long term borrowings");
measure("long_term_debt", "debt|borrowing|borrowings|in debt", "Only long-term debt is collected, so that is what is shown.");
measure("inventory", "inventory|inventories");
measure("operating_cash_flow", "operating cash flow|operating cash flows|operating cash|cash flow from operations|cash flow from operating activities|cash from operations|cash from operating activities|cash generated by operations|cash generated from operations|cash provided by operations|ocf");
measure("operating_cash_flow", "cash flow|cash flows|cashflow", "Cash flow is read as operating cash flow.");
measure("capex", "capex|cap ex|capital expenditure|capital expenditures|capital spending|capital investment|capital investments|spend on capex|spending on capex|spent on capex|spends on capex|spend on property|spending on property");
measure("dividends_paid", "dividend|dividends|dividends paid|dividend paid|dividend payments|dividend payment|spend on dividends|spends on dividends|spending on dividends|spent on dividends|paid in dividends|pay in dividends|pays in dividends");
measure("buybacks", "buyback|buybacks|buy back|buy backs|bought back|buying back|share buyback|share buybacks|stock buyback|stock buybacks|share repurchases|share repurchase|stock repurchases|stock repurchase|repurchases|repurchased|buy back stock|bought back stock|spent on buybacks|spend on buybacks|spending on buybacks|buy back shares|bought back shares");
measure("stock_comp", "stock comp|stock compensation|employee stock compensation|stock based compensation|stock based comp|share based compensation|stock based pay|sbc");

measure("gross_margin", "gross margin|gross margins|gross profit margin|gross profit as a percentage of revenue|gross profit as a % of revenue|gross profit as % of revenue|gross profit as a percentage of sales");
measure("operating_margin", "operating margin|operating margins|operating profit margin|operating income margin|op margin|ebit margin|operating profit as a percentage of revenue|operating income as a percentage of revenue|operating profit as a % of revenue|operating profit as % of revenue|operating income as % of revenue");
measure("net_margin", "net margin|net margins|net profit margin|net income margin|profit margin|profit margins|earnings margin|bottom line margin|net profit as a percentage of revenue|net income as a percentage of revenue|net profit as a % of revenue|net profit as % of revenue|net income as % of revenue|net income as a % of revenue");
measure("net_margin", "margin|margins", "Margin was not qualified, so net margin is used.");
measure("net_margin", "profitability|profitable", "Profitable is read as net margin. For the size of the profit, ask for net profit.");
measure("rd_intensity", "r&d intensity|r and d intensity|r&d to sales|r&d to sales ratio|r&d to revenue ratio|research intensity|r&d ratio|r&d as a percentage of revenue|r&d as a % of revenue|r&d as % of revenue|r&d as a share of revenue|r&d as percentage of revenue|r&d as percent of revenue|r&d relative to revenue|r&d to revenue|r&d as a percentage of sales|research relative to revenue");
measure("fcf_margin", "fcf margin|free cash flow margin|free cash flow margins|free cash flow as a percentage of revenue|free cash flow as % of revenue");
measure("return_on_equity", "roe|return on equity|return on shareholders equity|return on stockholders equity");
measure("return_on_assets", "roa|return on assets|return on total assets");
measure("debt_to_equity", "debt to equity|debt to equity ratio|debt equity ratio|debt / equity|d / e|d / e ratio|leverage|leverage ratio|gearing|debt relative to equity");
measure("current_ratio", "current ratio|liquidity ratio|liquidity");
measure("free_cash_flow", "free cash flow|free cash flows|free cash|fcf");

// "What percent of Apple's revenue is R&D": the revenue is named apart from it.
each({ kind: "share" }, "percentage of|percent of|% of|proportion of");
each({ kind: "share" }, ["percentage of", "percent of", "% of", "share of", "proportion of"].flatMap((p) => ["revenue", "revenues", "sales", "net sales"].flatMap((r) => [`${p} ${r}`, `as ${p} ${r}`, `as a ${p} ${r}`, `${p} its ${r}`, `${p} their ${r}`])).concat("relative to revenue", "relative to sales", "compared to revenue", "compared to sales", "compared with revenue", "compared with sales").join("|"));

/* Operations. */
each({ kind: "growth", verb: "neutral" }, "growth|growth rate|rate of growth");
each({ kind: "growth", verb: "up" }, "grow|grew|grows|growing|grown|expand|expanded|expanding|expansion|grow faster than|grew faster than|growing faster than|grow more than|grew more than|grow faster|grew faster");
each({ kind: "growth", verb: "up", speed: "fast" }, "fastest|quickest|fastest growing|fastest growth|grew fastest|grew the fastest|growing fastest|growing the fastest|quickest growing");
each({ kind: "growth", verb: "up", speed: "slow" }, "slowest|slowest growing|slowest growth|grew slowest|grew the slowest|growing slowest|growing the slowest");
each({ kind: "growth", verb: "down" }, "shrink|shrank|shrunk|shrinking");
each({ kind: "growth", verb: "neutral", yoy: true }, "yoy|year over year|year on year");
each({ kind: "growth", verb: "neutral" }, "percent change|percentage change|% change|growth percentage|percentage growth|percent growth|% growth");
each({ kind: "growth", verb: "up" }, "percent increase|percentage increase|% increase");
each({ kind: "growth", verb: "down" }, "percent decrease|percentage decrease|% decrease|percent decline|percentage decline|% decline|percent drop|percentage drop|% drop");
each({ kind: "change", verb: "neutral" }, "change|changed|changes|go up or down");
each({ kind: "change", verb: "up" }, "increase|increased|increases|increasing|rise|rose|risen|rises|improve|improved|improves|improvement|went up|go up|gone up|going up|rising|climbing|improving");
each({ kind: "change", verb: "down" }, "decrease|decreased|decreases|decline|declined|declines|drop|dropped|drops|fall|fell|fallen|falls|went down|go down|gone down|going down|falling|declining|dropping|decreasing");
each({ kind: "cagr" }, "cagr|compound annual growth|compound annual growth rate|compound growth|compound growth rate|annualised growth|annualized growth|annualised|annualized|average annual growth|average annual growth rate");
each({ kind: "trend" }, "trend|trends|over time|history|historical|chart|evolution|progression|over the years");
each({ kind: "perYear" }, "by year|year by year|each year|every year|per year");
each({ kind: "ever" }, "ever|all time|of all time");
each({ kind: "restate" }, "restate|restates|restated|restatement|restatements|restating|revise|revised|revision|revisions|what changed|originally reported|originally filed|as originally reported|as originally filed|recast|refiled");
each({ kind: "compare" }, "compare|compared|compares|comparing|comparison");
each({ kind: "overview" }, "overview|financials|how big|how large|summary|tell me about");

each({ kind: "rank", dir: "desc", word: "high" }, "highest|most|greatest|strongest|top|rank|ranked|ranking|leader|leaders|leading|higher|more");
each({ kind: "rank", dir: "asc", word: "low" }, "lowest first|lowest|least|weakest|bottom|lower|less|fewest");
each({ kind: "rank", dir: "desc", word: "size" }, "biggest|largest|bigger|larger");
each({ kind: "rank", dir: "asc", word: "size" }, "smallest|smaller");
each({ kind: "rank", dir: "desc", word: "best" }, "best");
each({ kind: "rank", dir: "asc", word: "best" }, "worst");
each({ kind: "rank", dir: "desc", word: "peak" }, "peak|record");
each({ kind: "rank", dir: "desc", word: "high" }, "spends the most on|spend the most on|spent the most on|spends most on|spends more on|spend more on|spent more on");
each({ kind: "rank", dir: "asc", word: "low" }, "spends the least on|spend the least on|spent the least on|spends less on|spend less on|spent less on");

each({ kind: "rank", dir: "desc", word: "high", measure: "net_profit" }, "make more money|makes more money|made more money|make the most money|makes the most money|made the most money");
each({ kind: "rank", dir: "asc", word: "low", measure: "net_profit" }, "lose the most money|loses the most money|lost the most money|losing the most money|biggest loss|largest loss|biggest losses|largest losses|biggest net loss|largest net loss");

/* Words that only make sense in certain places. */
link("among|amongst|and|or|vs|versus|against|with|to|than|by|which|who|total|pay|pays|paid|year|years|anything|any|which year|display|data|level|levels|one|ones|how fast|how quickly");

add({ kind: "currency", code: "USD" }, "usd", "dollar", "dollars", "us dollars", "us dollar", "in usd", "in dollars", "in us dollars", "$", "in $");
add({ kind: "currency", code: "TWD" }, "twd", "in twd", "taiwan dollars", "in taiwan dollars");
add({ kind: "currency", code: "INR" }, "inr", "rupees", "in inr", "in rupees", "₹", "in ₹");
add({ kind: "currency", code: "CAD" }, "cad", "in cad", "canadian dollars", "in canadian dollars");
add({ kind: "currency", code: "EUR" }, "eur", "euro", "euros", "in euros", "€", "in €");
add({ kind: "currency", code: "GBP" }, "gbp", "pounds", "in pounds", "£", "in £");
add({ kind: "currency", code: "JPY" }, "yen", "yuan", "¥", "in yen", "in yuan");

/* Groups of companies. */
each({ kind: "group", group: "banks" }, "banks|bank|banking companies");
each({ kind: "group", group: "payments" }, "payment companies|payments companies|payment networks|payment company|payments company");
each({ kind: "group", group: "semiconductors" }, "semiconductor companies|semiconductor company|semiconductors|semiconductor|semis|semi companies|chip companies|chip company|chips|chipmakers|chipmaker|chip makers");
each({ kind: "group", group: "drugmakers" }, "pharma companies|pharma company|pharma|pharmaceutical companies|pharmaceuticals|drug makers|drugmakers|drug companies|drug company");
each({ kind: "group", group: "retailers" }, "retailers|retailer|retail companies|retail company");
for (const [sector, list] of Object.entries(SECTOR_PHRASES)) add({ kind: "group", group: sector }, ...list);

each({ kind: "group", group: "ai" }, "ai companies|ai company|ai firms|ai firm|ai stocks|ai stock|ai businesses|artificial intelligence companies|artificial intelligence company|artificial intelligence firms|artificial intelligence stocks|generative ai companies|generative ai company|gen ai companies|companies in ai|companies are in ai|companies in artificial intelligence|companies are in artificial intelligence");
each({ kind: "group", group: "tech" }, "tech companies|tech company|tech firms|tech stocks|technology companies|technology company|technology firms|technology stocks");
// AI beside a figure asks for an amount that filings do not give, so it must never be read as the group.
each({ kind: "absent", group: "ai", reason: "Figures here are for whole companies, not for AI on its own. Ask about AI companies, or for a company total." }, "ai|artificial intelligence|generative ai|gen ai");

/* Things that sit close to a supported figure but are not it. A longer phrase wins over a shorter measure. */
const NOT_COLLECTED = "That figure is not one of those collected from the filings.";
absent(NOT_COLLECTED, "ebitda|working capital|tax rate|effective tax|effective tax rate|retained earnings|comprehensive income|deferred revenue|unearned revenue|deferred tax|deferred tax assets|interest expense|interest income|net interest income|interest coverage|operating expenses|operating expense|operating costs|total expenses|total costs|goodwill|intangibles|intangible assets|receivables|payables|depreciation|amortization|amortisation|roic|return on capital|return on invested capital|quick ratio|asset turnover|investing cash flow|financing cash flow|cash flow from investing|cash flow from financing|marketable securities|cash and investments|cash and short term investments|backlog|impairment|restructuring|advertising expense|advertising spend|pretax income|pre tax income|pretax profit|profit before tax|income before tax|income before taxes|income before income taxes|net income before tax|earnings before interest and taxes|net assets|net tangible assets|non current assets|non current liabilities|fixed assets|lease liabilities|operating lease liabilities|pension liabilities|tax liabilities|assets under management|debt to assets|cost of debt|cost of equity|cost of capital|payout ratio|dividend payout ratio|operating leverage|days sales outstanding|cash conversion cycle|inventory turnover|equity compensation|current debt|cash burn|minority interest");
absent("Only long-term debt is collected, not short-term, total or net debt.", "short term debt|total debt|net debt|gross debt|net cash|current portion");
absent("There is no single figure for returns to shareholders. Ask for dividends paid or share buybacks.", "return to shareholders|returned to shareholders|returns to shareholders|shareholder returns|capital returns|total return|total returns|return to stockholders");
absent("Share prices, market value and market share are not part of the annual filing data used here.", "stock price|stock prices|share price|share prices|market cap|market capitalization|market capitalisation|market value|market share|valuation|enterprise value|p/e|p / e|pe ratio|price to earnings|dividend yield|trading at|most valuable|valuable");
absent("Only company-wide totals are available, not figures for one segment, product, business line or region, or for the workforce.", "segment|segments|by region|by country|by product|by geography|iphone|iphones|ipad|ipads|azure|cloud|aws|regional|employee|employees|headcount|china|india|europe|asia|japan|germany|services revenue|product revenue|advertising revenue|ad revenue");
absent("The filings data here holds financial figures only, not people, pay or ownership.", "ceo|cfo|founder|founded|shareholder|audits|auditor|salary|tim cook");
absent("How many times or how often a figure moved is not counted. Ask for its trend instead.", "how many times|how often|how many years");
absent("Companies are not counted. Ask which companies rank highest or lowest instead.", "how many companies|how many firms");
absent("Unit counts, such as vehicles, phones or subscribers, are not in the filings data used here.", "how many|subscribers|units sold|deliveries|vehicle deliveries");
absent("Figures are not added, subtracted or averaged across companies or years.", "minus|plus|sum|combined|combine|average|mean|median|cumulative|in total|altogether|together|how much more|difference between|divided by|times|+");
absent("Only diluted earnings per share is collected of the per share figures.", "dividend per share|dividends per share|revenue per share|cash per share|book value per share|free cash flow per share|sales per share");
absent("Only the latest filed period can be named by fiscal year.", "least recent");

add({ kind: "outsider" }, ...OUTSIDERS);

export interface Span { from: number; to: number; entry: Entry }
/** A misspelt word and the reading that was used. */
export interface Typo { at: number; written: string; meant: string; ticker?: string }

interface Names { words: Set<string>; map: Map<string, string>; singles: [string, string][]; tickers: Set<string> }
const cache = new WeakMap<CorpusIndex, Names>();

function namesOf(index: CorpusIndex): Names {
  let names = cache.get(index);
  if (names) return names;
  const map = new Map<string, string>();
  const put = (phrase: string, ticker: string) => {
    const tokens = tokenize(phrase);
    const key = keyOf(tokens);
    // Short strings are left to the stricter ticker rule.
    if ((key.length >= 3 || key === "3m") && !map.has(key)) map.set(key, ticker);
  };
  for (const company of index.companies) {
    const listed = [...(EXTRA_ALIASES[company.ticker] ?? []), company.name, shortName(company.name), ...company.aliases];
    for (const name of listed) {
      if (IGNORED_ALIASES.has(name.toLowerCase())) continue;
      // An alias equal to an ambiguous ticker would bypass the upper-case rule.
      if (WORD_TICKERS.has(name.toUpperCase()) && name.toUpperCase() === company.ticker && name !== company.name && name !== shortName(company.name) && !(EXTRA_ALIASES[company.ticker] ?? []).includes(name)) continue;
      put(name, company.ticker);
      for (const suffix of ["inc", "corp", "co", "ltd", "plc", "limited", "company", "corporation"]) put(`${name} ${suffix}`, company.ticker);
    }
  }
  names = {
    map,
    words: new Set([...map.keys()].flatMap((k) => k.split(" "))),
    singles: [...map].filter(([k]) => !k.includes(" ") && k.length >= 5),
    tickers: new Set(index.companies.map((c) => c.ticker)),
  };
  cache.set(index, names);
  return names;
}

/** The same word with one letter wrong, used only when exactly one reading is close. */
const REPAIRABLE = ["revenue", "revenues", "margin", "margins", "profit", "operating", "earnings", "income", "growth", "compare", "equity", "assets", "liabilities", "dividends", "dividend", "buybacks", "research", "inventory", "diluted", "biggest", "largest", "smallest", "companies", "technology", "software", "semiconductor", "semiconductors", "highest", "lowest", "fastest", "growing", "gross", "restated", "restatement", "expenditure", "leverage"];

/** Common slips that the rules below are too strict to catch. */
const SLIPS: Record<string, string> = {
  wich: "which", whitch: "which", wat: "what", teh: "the", compair: "compare", tec: "tech", flwo: "flow", cahs: "cash", debth: "debt", dept: "debt",
};

/** Ordinary question words, put right only when two neighbouring letters were swapped. */
const SWAPPABLE = ["what", "which", "show", "have", "does", "much", "many", "company", "companies", "latest"];

let vocabulary: Set<string> | undefined;

function repair(word: string, names: Names): { meant: string; ticker?: string } | undefined {
  vocabulary ??= new Set([...phrases.keys()].flatMap((k) => k.split(" ")));
  if (Object.hasOwn(SLIPS, word)) return { meant: SLIPS[word]! };
  if (word.length < 4 || REAL_WORDS.has(word) || vocabulary.has(word) || names.words.has(word) || !/^\p{L}+$/u.test(word)) return undefined;
  if (word.endsWith("s") && names.map.has(word.slice(0, -1))) return undefined;
  const swapped = SWAPPABLE.find((v) => v.length === word.length && distance(word, v, 1) === 1 && [...v].sort().join("") === [...word].sort().join(""));
  if (swapped) return { meant: swapped };
  const words = word.length >= 5 ? REPAIRABLE.filter((v) => v[0] === word[0] && distance(word, v, 1) <= 1) : [];
  // A changed letter in a short name is too often another word ("micros", "apply"), so only a
  // dropped, added or swapped letter counts unless the name is long.
  const sorted = (s: string) => [...s].sort().join("");
  const near = names.singles.filter(([k]) => {
    const max = k.length >= 9 ? 2 : 1;
    return k[0] === word[0] && distance(word, k, max) <= max &&
      (k.length >= 9 || k.length !== word.length || sorted(k) === sorted(word));
  });
  const tickers = new Set(near.map(([, t]) => t));
  if (words.length && !tickers.size) return { meant: words[0]! };
  if (!words.length && tickers.size === 1) return { meant: near[0]![0], ticker: near[0]![1] };
  return undefined;
}

/** The tokens with near-certain misspellings of figures and company names put right. */
export function correct(tokens: Token[], taken: Set<number>, index: CorpusIndex): { tokens: Token[]; typos: Typo[] } {
  const names = namesOf(index);
  const typos: Typo[] = [];
  const present = new Set(tokens.map((t) => names.map.get(t.norm)).filter(Boolean));
  const out = tokens.map((token, at) => {
    if (taken.has(at) || names.tickers.has(token.raw.toUpperCase())) return token;
    const found = repair(token.norm, names);
    // A second reading of a company already named is not a correction, it is an extra word.
    if (!found || (found.ticker && present.has(found.ticker))) return token;
    if (found.ticker) present.add(found.ticker);
    typos.push({ at, written: token.raw, ...found });
    return { ...token, norm: found.meant };
  });
  return { tokens: out, typos };
}

/** A company that unread words may be a misspelling of. Only a sure one is answered. */
export interface Guess { from: number; to: number; ticker: string; sure: boolean }

/** How many slips apart two names are, word by word, or undefined when they are not close. */
function slips(written: string[], name: string[]): number | undefined {
  if (written.length !== name.length) {
    // "pay pal", "cocacola": the same letters with the spaces elsewhere.
    const whole = name.join("");
    return whole.length >= 6 && written.join("") === whole ? 0 : undefined;
  }
  let total = 0;
  for (const [i, word] of written.entries()) {
    const want = name[i]!;
    if (word === want) continue;
    // A four-letter name is close to too many words, so only a letter added to it counts.
    // Beside the rest of a longer name ("coka cola") any one slip does.
    const long = want.length >= 5 ? word.length >= 4 : want.length === 4 && word[0] === want[0] && word.length === (written.length > 1 ? 4 : 5);
    const max = written.length === 1 && want.length >= 7 && word.length >= 7 && word[0] === want[0] ? 2 : 1;
    const apart = long ? distance(word, want, max) : max + 1;
    if (apart > max) return undefined;
    total += apart;
  }
  return total;
}

/**
 * Companies that the unread words come close to, whatever letter they start with. Each has to be
 * the only name that close, among the companies covered and the well-known ones that are not.
 */
export function guessNames(tokens: Token[], unread: Set<number>, taken: Set<number>, index: CorpusIndex): Guess[] {
  const { map } = namesOf(index);
  const known = [...[...map].filter(([k]) => !CAPITALISED_ONLY.has(k)).map(([k, t]) => [k.split(" "), t] as const), ...OUTSIDERS.map((o) => [tokenize(o).map((t) => t.norm), ""] as const)];
  const guesses: Guess[] = [];
  let next = 0;
  for (let from = 0; from < tokens.length; from++) {
    if (from < next) continue;
    for (let to = Math.min(from + 3, tokens.length - 1); to >= from; to--) {
      const at = Array.from({ length: to - from + 1 }, (_, i) => from + i);
      const words = at.map((i) => tokens[i]!.norm);
      if (!at.some((i) => unread.has(i)) || at.some((i) => taken.has(i)) || !words.every((w) => /^[\p{L}&]+$/u.test(w))) continue;
      let best = Infinity;
      let found = new Set<string>();
      for (const [name, ticker] of known) {
        const apart = slips(words, name);
        if (apart === undefined || apart > best) continue;
        if (apart < best) found = new Set();
        best = apart;
        found.add(ticker);
      }
      const [ticker] = found;
      if (found.size !== 1 || !ticker) continue;
      const single = words.length === 1;
      guesses.push({ from, to, ticker, sure: !(single && (best > 1 || REAL_WORDS.has(words[0]!))) });
      next = to + 1;
      break;
    }
  }
  return guesses;
}

/**
 * Cover the tokens with phrases, longest first. Tokens in `taken` belong to years and periods.
 * Whatever no span covers was not understood.
 */
export function match(question: string, tokens: Token[], taken: Set<number>, index: CorpusIndex): Span[] {
  const names = namesOf(index);
  const shouting = question === question.toUpperCase() && /[A-Z]{2}/.test(question);
  const candidates: Span[] = [];
  const soft: Span[] = [];
  for (let i = 0; i < tokens.length; i++) {
    let key = "";
    for (let j = i; j < Math.min(tokens.length, i + 8) && !taken.has(j); j++) {
      key = key ? `${key} ${tokens[j]!.norm}` : tokens[j]!.norm;
      const ticker = names.map.get(key);
      if (ticker && !(CAPITALISED_ONLY.has(key) && !/^\p{Lu}/u.test(tokens[i]!.raw))) {
        candidates.push({ from: i, to: j, entry: { kind: "company", ticker } });
        continue;
      }
      const entry = phrases.get(key);
      if (entry) candidates.push({ from: i, to: j, entry });
    }
    if (taken.has(i)) continue;
    const token = tokens[i]!;
    const bare = token.raw.replace(/['’]s?$/, "");
    const upper = bare.toUpperCase();
    if (names.tickers.has(upper)) {
      const ambiguous = WORD_TICKERS.has(upper) || upper.length < 3;
      if (!ambiguous) candidates.push({ from: i, to: i, entry: { kind: "company", ticker: upper } });
      else if (bare === upper) {
        const span: Span = { from: i, to: i, entry: { kind: "company", ticker: upper } };
        (shouting && SHOUTED_WORDS.has(upper) ? soft : candidates).push(span);
      }
    }
    // "nikes inventory": a possessive written without its apostrophe.
    if (token.norm.endsWith("s") && !phrases.has(token.norm)) {
      const ticker = names.map.get(token.norm.slice(0, -1));
      if (ticker && !names.map.has(token.norm)) candidates.push({ from: i, to: i, entry: { kind: "company", ticker } });
    }
  }
  candidates.sort((a, b) => (b.to - b.from) - (a.to - a.from) || a.from - b.from);
  const used = new Set<number>(taken);
  const out: Span[] = [];
  const free = (s: Span) => { for (let i = s.from; i <= s.to; i++) if (used.has(i)) return false; return true; };
  const take = (s: Span) => { for (let i = s.from; i <= s.to; i++) used.add(i); out.push(s); };
  for (const span of candidates) if (free(span)) take(span);
  // "SHOP REVENUE" names Shopify; "SHOW APPLE REVENUE NOW" does not name ServiceNow.
  const named = out.some((s) => s.entry.kind === "company");
  for (const span of soft) if (!named && free(span)) {
    for (let i = out.length - 1; i >= 0; i--) if (out[i]!.from === span.from) out.splice(i, 1);
    take(span);
  }
  return out.sort((a, b) => a.from - b.from);
}
