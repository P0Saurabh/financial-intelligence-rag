// Page titles and descriptions, shared by the running app and the build-time prerender.
export interface Meta { title: string; description: string }

export const SITE = "Omnifex";
export const HOME_TITLE = "Omnifex: figures from company filings, with sources";
export const fullTitle = (title: string) => (title === SITE ? HOME_TITLE : `${title} · ${SITE}`);

export const PAGES = {
  companies: { title: "Companies", description: "Companies in the corpus by sector, with latest revenue, net margin and revenue growth from their filings." },
  compare: { title: "Compare", description: "Compare up to six companies on revenue, margins and other measures from their SEC filings." },
  screen: { title: "Screen", description: "Filter companies by margin, growth, size and other measures from their latest filed year." },
  method: { title: "Method", description: "How an answer is made, what is declined, the data checks, the limits, and how to connect the MCP endpoint." },
  notFound: { title: "Page not found", description: "This page does not exist." },
} satisfies Record<string, Meta>;

export const companyMeta = (name: string): Meta => ({
  title: name,
  description: `Revenue, margins, balance sheet, cash flow and differences between filings for ${name}, from SEC filings.`,
});
