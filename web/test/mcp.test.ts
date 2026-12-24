import { describe, expect, it, vi } from "vitest";
import worker from "../worker/index.ts";
import { HANDSHAKE_VERSIONS, STATELESS_VERSION } from "../worker/mcp.ts";
import type { Env } from "../worker/env.ts";
import { assets } from "./fixtures.ts";

const env: Env = { ASSETS: assets() };

interface Reply {
  jsonrpc: string;
  id: unknown;
  result?: any;
  error?: { code: number; message: string; data?: any };
}

async function send(body: unknown, headers: Record<string, string> = {}, e: Env = env) {
  const response = await worker.fetch(new Request("https://site.test/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  }), e);
  const text = await response.text();
  return { response, reply: (text ? JSON.parse(text) : undefined) as Reply };
}

const rpc = (method: string, params?: object, id: unknown = 1) => ({ jsonrpc: "2.0", id, method, ...(params ? { params } : {}) });
const tool = async (name: string, args: object) => (await send(rpc("tools/call", { name, arguments: args }))).reply.result;

describe("MCP with a handshake", () => {
  it("echoes a supported version and otherwise offers the newest", async () => {
    for (const version of HANDSHAKE_VERSIONS) {
      const { reply } = await send(rpc("initialize", { protocolVersion: version, capabilities: {}, clientInfo: { name: "t", version: "1" } }));
      expect(reply.result.protocolVersion).toBe(version);
      expect(reply.result.capabilities).toEqual({ tools: {} });
    }
    const { reply, response } = await send(rpc("initialize", { protocolVersion: "1999-01-01" }));
    expect(reply.result.protocolVersion).toBe("2025-11-25");
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
  });

  it("accepts notifications with 202 and no body", async () => {
    const { response } = await send({ jsonrpc: "2.0", method: "notifications/initialized" });
    expect(response.status).toBe(202);
    expect(await response.text()).toBe("");
  });

  it("pings and lists read only tools", async () => {
    expect((await send(rpc("ping"))).reply.result).toEqual({});
    const { reply } = await send(rpc("tools/list"), { "mcp-protocol-version": "2025-11-25" });
    expect(reply.result.tools.map((t: any) => t.name)).toEqual(["ask_filings", "get_company_facts", "list_companies"]);
    for (const t of reply.result.tools) {
      expect(t.inputSchema.type).toBe("object");
      expect(t.annotations.readOnlyHint).toBe(true);
    }
  });

  it("calls each tool", async () => {
    const list = await tool("list_companies", {});
    expect(list.structuredContent.companies).toHaveLength(2);
    expect(list.content[0].text).toContain("ALFA");
    const facts = await tool("get_company_facts", { ticker: "alfa", measures: ["revenue", "net_margin"], years: ["FY2023"] });
    expect(facts.structuredContent.facts.map((f: any) => f.value)).toEqual(["1210", "10.00"]);
    expect(facts.structuredContent.facts[0].sources[0].url).toContain("sec.gov");
    const answer = await tool("ask_filings", { question: "Alpha revenue FY2023" });
    expect(answer.isError).toBe(false);
    expect(answer.structuredContent.status).toBe("verified");
    expect(answer.content[0].text).toContain("sec.gov");
    const declined = await tool("ask_filings", { question: "should I buy Alpha" });
    expect(declined.content[0].text).toMatch(/^Declined/);
  });

  it("reports bad arguments as tool errors", async () => {
    for (const [name, args] of [
      ["get_company_facts", { ticker: "../index" }],
      ["get_company_facts", { ticker: "ALFA", measures: ["constructor"] }],
      ["get_company_facts", { ticker: "ALFA", years: ["FY1900"] }],
      ["ask_filings", { question: "x" }],
      ["list_companies", { bogus: 1 }],
    ] as const) expect((await tool(name, args)).isError, `${name} ${JSON.stringify(args)}`).toBe(true);
  });

  it.each([
    ["broken JSON", "{", -32700, 400],
    ["a batch", [rpc("ping")], -32600, 400],
    ["not JSON-RPC", { id: 1, method: "ping" }, -32600, 400],
    ["a null id", rpc("ping", undefined, null), -32600, 400],
    ["an unknown method", rpc("resources/list"), -32601, 200],
    ["an unknown tool", rpc("tools/call", { name: "drop" }), -32602, 200],
    ["bad params", { jsonrpc: "2.0", id: 1, method: "tools/list", params: [] }, -32602, 200],
  ])("returns the right code for %s", async (_name, body, code, status) => {
    const { reply, response } = await send(body);
    expect(reply.error!.code).toBe(code);
    expect(response.status).toBe(status);
  });

  it("refuses GET, answers preflight, and rate limits", async () => {
    expect((await worker.fetch(new Request("https://site.test/mcp"), env)).status).toBe(405);
    const preflight = await worker.fetch(new Request("https://site.test/mcp", { method: "OPTIONS" }), env);
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-headers")).toContain("mcp-protocol-version");
    const limited = { ...env, ASK_LIMIT: { limit: vi.fn(async () => ({ success: false })) } };
    expect((await send(rpc("ping"), {}, limited)).response.status).toBe(429);
    expect((await send(rpc("ping"), { "mcp-protocol-version": "1999-01-01" })).response.status).toBe(400);
  });
});

describe("MCP limits", () => {
  it("does not offer the revision that needs batches", async () => {
    expect(HANDSHAKE_VERSIONS).not.toContain("2025-03-26");
    const { reply } = await send(rpc("initialize", { protocolVersion: "2025-03-26" }));
    expect(reply.result.protocolVersion).toBe("2025-11-25");
  });

  it("reports other filed values and names the years it ignored", async () => {
    const facts = await tool("get_company_facts", { ticker: "ALFA", measures: ["revenue", "revenue"], years: ["FY2021", "FY1999"] });
    expect(facts.structuredContent.ignoredYears).toEqual(["FY1999"]);
    expect(facts.structuredContent.facts).toHaveLength(1);
    expect(facts.structuredContent.facts[0].sources[0].otherValues.map((o: any) => o.value)).toEqual(["1000"]);
    expect(facts.content[0].text).toContain("also filed as 1000");
    expect(facts.content[0].text).toContain("FY1999");
  });

  it("limits the years of one call", async () => {
    const years = Array.from({ length: 11 }, (_, i) => `FY${2010 + i}`);
    const { reply } = await send(rpc("tools/call", { name: "get_company_facts", arguments: { ticker: "ALFA", years } }));
    expect(reply.error!.code).toBe(-32602);
  });
});

describe(`MCP ${STATELESS_VERSION}`, () => {
  const meta = { "io.modelcontextprotocol/protocolVersion": STATELESS_VERSION, "io.modelcontextprotocol/clientCapabilities": {} };
  const headers = (method: string, name?: string) => ({
    "mcp-protocol-version": STATELESS_VERSION, "mcp-method": method, ...(name ? { "mcp-name": name } : {}),
  });

  it("serves discovery and tool calls without a handshake", async () => {
    const discover = await send(rpc("server/discover", { _meta: meta }), headers("server/discover"));
    expect(discover.reply.result).toMatchObject({ resultType: "complete", cacheScope: "public", capabilities: { tools: {} } });
    expect(discover.reply.result.supportedVersions).toContain(STATELESS_VERSION);
    const list = await send(rpc("tools/list", { _meta: meta }), headers("tools/list"));
    expect(list.reply.result.ttlMs).toBeGreaterThan(0);
    const called = await send(
      rpc("tools/call", { _meta: meta, name: "list_companies", arguments: {} }), headers("tools/call", "list_companies"),
    );
    expect(called.reply.result.resultType).toBe("complete");
  });

  it("rejects headers that disagree with the body", async () => {
    const { reply, response } = await send(
      rpc("tools/call", { _meta: meta, name: "list_companies" }), headers("tools/call", "ask_filings"),
    );
    expect(response.status).toBe(400);
    expect(reply.error!.code).toBe(-32020);
  });

  it("names its versions when asked for another, and drops removed methods", async () => {
    const other = { ...meta, "io.modelcontextprotocol/protocolVersion": "2030-01-01" };
    const unsupported = await send(rpc("tools/list", { _meta: other }), { ...headers("tools/list"), "mcp-protocol-version": "2030-01-01" });
    expect(unsupported.reply.error).toMatchObject({ code: -32022, data: { requested: "2030-01-01" } });
    const ping = await send(rpc("ping", { _meta: meta }), headers("ping"));
    expect(ping.response.status).toBe(404);
    expect(ping.reply.error!.code).toBe(-32601);
  });
});
