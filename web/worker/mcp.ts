import { MEASURES, answerQuestion, pointOf } from "../shared/engine/index.ts";
import { sortYears } from "../shared/engine/calc.ts";
import type { Measure } from "../shared/engine/contract.ts";
import type { Answer } from "../shared/types.ts";
import { corpusFrom } from "./corpus.ts";
import type { Env } from "./env.ts";
import { PUBLIC_CORS, cleanQuestion, empty, fail, isJson, json, readLimited, withinLimit } from "./http.ts";
import { logError } from "./log.ts";

/** Revisions that open with an initialize handshake, newest first. 2025-03-26 required batches, so it is not offered. */
export const HANDSHAKE_VERSIONS = ["2025-11-25", "2025-06-18", "2024-11-05"];
/** Revision that carries its version on every request instead. */
export const STATELESS_VERSION = "2026-07-28";

const SERVER_INFO = { name: "omnifex-filings", title: "Omnifex filing figures", version: "1.0.0" };
const INSTRUCTIONS = "Annual figures from SEC filings for a fixed set of large companies. Every value names the filing it came from. Money is in each company's reporting currency and is never converted. No prices, forecasts or investment advice.";
const DEFAULT_MEASURES: Measure[] = ["revenue", "operating_profit", "net_profit", "net_margin", "operating_cash_flow"];

const MAX_YEARS = 10;

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

export const TOOLS = [
  {
    name: "ask_filings",
    title: "Ask about filed figures",
    description: "Answer a plain-language question about revenue, profit, margins, growth, comparisons, rankings or figures that differ between filings. Declines what the filings cannot support.",
    inputSchema: {
      type: "object",
      properties: { question: { type: "string", minLength: 3, maxLength: 300 } },
      required: ["question"],
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
  {
    name: "get_company_facts",
    title: "Get company figures",
    description: "Figures for one company by fiscal year, with the source filing for each and any different value another filing gave.",
    inputSchema: {
      type: "object",
      properties: {
        ticker: { type: "string", description: "Ticker from list_companies, for example AAPL." },
        measures: { type: "array", items: { type: "string", enum: Object.keys(MEASURES) }, maxItems: 12 },
        years: { type: "array", items: { type: "string", pattern: "^FY\\d{4}$" }, maxItems: MAX_YEARS, description: "For example FY2024. Defaults to the five latest." },
      },
      required: ["ticker"],
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
  {
    name: "list_companies",
    title: "List covered companies",
    description: "Tickers, names, sectors, reporting currencies and the fiscal years covered.",
    inputSchema: {
      type: "object",
      properties: { sector: { type: "string", description: "Only companies in this sector." } },
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
];

class RpcError extends Error {
  readonly code: number;
  readonly status: number;
  readonly data?: unknown;
  constructor(code: number, message: string, status = 200, data?: unknown) {
    super(message);
    this.code = code;
    this.status = status;
    this.data = data;
  }
}

type Id = string | number | null;
type Params = Record<string, unknown>;

const isObject = (value: unknown): value is Params => typeof value === "object" && value !== null && !Array.isArray(value);

const rpcError = (id: Id, error: RpcError, status = error.status) =>
  json(
    { jsonrpc: "2.0", id, error: { code: error.code, message: error.message, ...(error.data ? { data: error.data } : {}) } },
    status, PUBLIC_CORS,
  );

const toolResult = (text: string, structuredContent: object, isError = false) => ({
  content: [{ type: "text", text }], structuredContent, isError,
});

const toolFailure = (message: string) => toolResult(message, { error: message }, true);

function answerText(answer: Answer): string {
  if (answer.status === "declined") {
    return `Declined. ${answer.reason}\nQuestions that work: ${answer.suggestions.join("; ")}`;
  }
  const rows = answer.rows.slice(0, 40).map((r) => `${r.ticker} ${r.year}: ${r.value ?? "not available"}${r.unit === "money" ? "" : ` ${r.unit}`}${r.currency ? ` ${r.currency}` : ""}`);
  const sources = [...new Set(answer.citations.map((c) => `${c.ticker} ${c.form} filed ${c.filed}: ${c.url}`))].slice(0, 12);
  return [answer.headline, ...rows, ...answer.warnings.map((w) => `Note: ${w}`), "Sources:", ...sources].join("\n");
}

function stringList(value: unknown, max: number, name: string): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > max || !value.every((v) => typeof v === "string")) {
    throw new RpcError(-32602, `${name} must be a list of at most ${max} strings.`);
  }
  return value as string[];
}

async function callTool(name: unknown, args: Params, env: Env) {
  const corpus = corpusFrom(env);
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool) throw new RpcError(-32602, "Unknown tool.");
  const extra = Object.keys(args).find((k) => !(k in tool.inputSchema.properties));
  if (extra !== undefined) return toolFailure(`Unknown argument. ${tool.name} accepts: ${Object.keys(tool.inputSchema.properties).join(", ")}.`);

  if (tool.name === "list_companies") {
    const index = await corpus.index();
    const sector = typeof args.sector === "string" ? args.sector.toLowerCase() : undefined;
    const companies = index.companies
      .filter((c) => !sector || c.sector.toLowerCase() === sector)
      .map(({ ticker, name, sector, currency, firstYear, latestYear, latestEnd }) => ({ ticker, name, sector, currency, firstYear, latestYear, latestEnd }));
    if (!companies.length) return toolFailure(`No such sector. Sectors: ${[...new Set(index.companies.map((c) => c.sector))].join(", ")}.`);
    return toolResult(
      companies.map((c) => `${c.ticker}: ${c.name} (${c.sector}, ${c.currency}, ${c.firstYear} to ${c.latestYear})`).join("\n"),
      { dataThrough: index.dataThrough, companies },
    );
  }

  if (tool.name === "ask_filings") {
    const question = cleanQuestion(args.question);
    if (!question) return toolFailure("question must be 3 to 300 characters.");
    const answer = await answerQuestion(question, corpus);
    return toolResult(answerText(answer), answer);
  }

  const measures = (stringList(args.measures, 12, "measures") ?? DEFAULT_MEASURES) as Measure[];
  const wanted = stringList(args.years, MAX_YEARS, "years");
  if (measures.some((m) => !Object.prototype.hasOwnProperty.call(MEASURES, m))) {
    return toolFailure(`Unknown measure. Measures: ${Object.keys(MEASURES).join(", ")}.`);
  }
  const ticker = typeof args.ticker === "string" ? args.ticker.trim().toUpperCase() : "";
  const company = await corpus.company(ticker);
  if (!company) return toolFailure("That ticker is not covered. Call list_companies for the list.");
  const years = sortYears(Object.keys(company.years)).filter((y) => !wanted || wanted.includes(y)).slice(wanted ? 0 : -5);
  const ignored = (wanted ?? []).filter((y) => !years.includes(y));
  if (!years.length) return toolFailure(`No such years. Covered: ${sortYears(Object.keys(company.years)).join(", ")}.`);
  const facts = [...new Set(measures)].flatMap((measure) => years.map((year) => {
    const point = pointOf(company, measure, year);
    const part = point.citations.some((c) => c.measure === "net_profit" || c.measure === "eps_diluted") ? company.discontinued?.[year] : undefined;
    return {
      ...(part ? { discontinuedOperations: part.value } : {}),
      measure, label: MEASURES[measure].label, year, periodEnd: point.end, value: point.value, unit: MEASURES[measure].unit,
      ...(point.note ? { note: point.note } : {}),
      sources: point.citations.map((c) => ({
        measure: c.measure, value: c.value, tag: c.tag, form: c.form, filed: c.filed, accn: c.accn, url: c.url,
        ...(c.restated ? { otherValues: c.restated } : {}),
      })),
    };
  }));
  const lines = facts.map((f) => {
    const others = f.sources.flatMap((s) => (s.otherValues ?? []).map((o) => `${MEASURES[s.measure].label} also filed as ${o.value} (${o.form} ${o.accn})`));
    return [
      `${f.label} ${f.year}: ${f.value ?? "not available"}${f.sources[0] ? ` (${f.sources[0].form} ${f.sources[0].accn})` : ""}`,
      f.note, ...others,
      f.discontinuedOperations ? `Net profit includes ${f.discontinuedOperations} from discontinued operations` : undefined,
    ].filter(Boolean).join(". ");
  });
  if (ignored.length) lines.push(`Ignored, because not covered: ${ignored.join(", ")}.`);
  return toolResult(
    [`${company.name} (${company.ticker}), ${company.currency}`, ...lines].join("\n"),
    {
      ticker: company.ticker, name: company.name, cik: company.cik, currency: company.currency, facts,
      ...(ignored.length ? { ignoredYears: ignored } : {}),
    },
  );
}

/** Stateless requests mirror parts of the body into headers, which must agree. */
function checkStateless(request: Request, method: string, params: Params, version: unknown) {
  const header = (name: string) => request.headers.get(name);
  const mismatch = (what: string) => new RpcError(-32020, `Header mismatch: ${what}.`, 400);
  if (header("mcp-protocol-version") !== version) throw mismatch("MCP-Protocol-Version");
  if (version !== STATELESS_VERSION) {
    throw new RpcError(-32022, "Unsupported protocol version", 400, {
      supported: [STATELESS_VERSION, ...HANDSHAKE_VERSIONS], requested: String(version),
    });
  }
  if (header("mcp-method") !== method) throw mismatch("Mcp-Method");
  if (method === "tools/call") {
    let name = header("mcp-name");
    const encoded = name?.match(/^=\?base64\?(.*)\?=$/);
    if (encoded) {
      try {
        name = atob(encoded[1]!);
      } catch {
        throw mismatch("Mcp-Name");
      }
    }
    if (name !== params.name) throw mismatch("Mcp-Name");
  }
}

async function dispatch(method: string, params: Params, stateless: boolean, env: Env): Promise<object> {
  const cacheable = { ttlMs: 3_600_000, cacheScope: "public" };
  switch (method) {
    case "tools/list":
      return { tools: TOOLS, ...(stateless ? cacheable : {}) };
    case "tools/call": {
      if (params.arguments !== undefined && !isObject(params.arguments)) throw new RpcError(-32602, "arguments must be an object.");
      return callTool(params.name, (params.arguments as Params | undefined) ?? {}, env);
    }
    case "server/discover":
      if (stateless) {
        return { supportedVersions: [STATELESS_VERSION, ...HANDSHAKE_VERSIONS], capabilities: { tools: {} }, instructions: INSTRUCTIONS, ...cacheable };
      }
      break;
    case "initialize":
      if (!stateless) {
        const asked = params.protocolVersion;
        return {
          protocolVersion: typeof asked === "string" && HANDSHAKE_VERSIONS.includes(asked) ? asked : HANDSHAKE_VERSIONS[0],
          capabilities: { tools: {} }, serverInfo: SERVER_INFO, instructions: INSTRUCTIONS,
        };
      }
      break;
    case "ping":
      if (!stateless) return {};
      break;
  }
  throw new RpcError(-32601, "Method not found.", stateless ? 404 : 200);
}

export async function handleMcp(request: Request, env: Env): Promise<Response> {
  // A public, read-only server with no credentials: any origin may call it.
  if (request.method === "OPTIONS") return empty(204, PUBLIC_CORS);
  if (request.method !== "POST") return fail(405, "Use POST. This server holds no stream or session.", { allow: "POST, OPTIONS", ...PUBLIC_CORS });
  if (!isJson(request)) return rpcError(null, new RpcError(-32600, "Send application/json.", 415));
  if (!await withinLimit(request, env.ASK_LIMIT)) {
    return json({ jsonrpc: "2.0", id: null, error: { code: -32603, message: "Rate limit reached. Wait a minute." } }, 429, { "retry-after": "60", ...PUBLIC_CORS });
  }
  const text = await readLimited(request);
  if (text === null) return rpcError(null, new RpcError(-32600, "Request is too large.", 413));
  let message: unknown;
  try {
    message = JSON.parse(text);
  } catch {
    return rpcError(null, new RpcError(-32700, "Parse error.", 400));
  }
  if (Array.isArray(message)) return rpcError(null, new RpcError(-32600, "Batches are not supported.", 400));
  if (!isObject(message) || message.jsonrpc !== "2.0") return rpcError(null, new RpcError(-32600, "Invalid request.", 400));
  // Responses and notifications need no reply.
  if (message.method === undefined && ("result" in message || "error" in message)) return empty(202, PUBLIC_CORS);
  if (typeof message.method !== "string") return rpcError(null, new RpcError(-32600, "Invalid request.", 400));
  if (!("id" in message)) return empty(202, PUBLIC_CORS);
  const id = message.id;
  if (typeof id !== "string" && typeof id !== "number") return rpcError(null, new RpcError(-32600, "Invalid request id.", 400));

  try {
    if (message.params !== undefined && !isObject(message.params)) throw new RpcError(-32602, "params must be an object.");
    const params = (message.params as Params | undefined) ?? {};
    const meta = isObject(params._meta) ? params._meta : undefined;
    const version = meta?.["io.modelcontextprotocol/protocolVersion"];
    const header = request.headers.get("mcp-protocol-version");
    const stateless = version !== undefined;
    if (stateless) checkStateless(request, message.method, params, version);
    else if (header === STATELESS_VERSION) throw new RpcError(-32602, "params._meta must name the protocol version.", 400);
    else if (header && message.method !== "initialize" && !HANDSHAKE_VERSIONS.includes(header)) {
      throw new RpcError(-32600, `Unsupported MCP-Protocol-Version. Supported: ${[STATELESS_VERSION, ...HANDSHAKE_VERSIONS].join(", ")}.`, 400);
    }
    let result = await dispatch(message.method, params, stateless, env);
    if (stateless) result = { resultType: "complete", ...result, _meta: { "io.modelcontextprotocol/serverInfo": SERVER_INFO } };
    return json({ jsonrpc: "2.0", id, result }, 200, PUBLIC_CORS);
  } catch (error) {
    if (error instanceof RpcError) return rpcError(id, error);
    logError("mcp_failed", error, { method: "mcp" });
    return rpcError(id, new RpcError(-32603, "Internal error."));
  }
}
