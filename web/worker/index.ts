import { answerQuestion } from "../shared/engine/index.ts";
import { suggest } from "./ai.ts";
import { corpusFrom } from "./corpus.ts";
import type { Env } from "./env.ts";
import { PUBLIC_CORS, cleanQuestion, empty, fail, isJson, json, readLimited, withinLimit } from "./http.ts";
import { logError } from "./log.ts";
import { handleMcp } from "./mcp.ts";
import { servePage } from "./pages.ts";

async function health(request: Request, env: Env): Promise<Response> {
  if (request.method === "OPTIONS") return empty(204, PUBLIC_CORS);
  if (request.method !== "GET" && request.method !== "HEAD") {
    return fail(405, "Use GET.", { allow: "GET, HEAD, OPTIONS", ...PUBLIC_CORS });
  }
  try {
    const index = await corpusFrom(env).index();
    return json(
      { status: "ok", companies: index.companies.length, dataThrough: index.dataThrough, ai: Boolean(env.AI) },
      200, PUBLIC_CORS,
    );
  } catch (error) {
    logError("health_failed", error);
    return fail(503, "Data is unavailable.", PUBLIC_CORS);
  }
}

/** The checked question of a same-origin JSON request, or the response that refuses it. */
async function readQuestion(request: Request, url: URL, allow: () => Promise<Response | null>): Promise<string | Response> {
  if (request.method !== "POST") return fail(405, "Use POST.", { allow: "POST" });
  const origin = request.headers.get("origin");
  if ((origin && origin !== url.origin) || request.headers.get("sec-fetch-site") === "cross-site") {
    return fail(403, "This endpoint serves this site only. Use /mcp from other applications.");
  }
  if (!isJson(request)) return fail(415, "Send application/json.");
  const refused = await allow();
  if (refused) return refused;
  const text = await readLimited(request);
  if (text === null) return fail(413, "The request is too large.");
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return fail(400, "The request body is not valid JSON.");
  }
  const question = cleanQuestion((body as { question?: unknown } | null)?.question);
  if (!question) return fail(400, "Send a question between 3 and 300 characters.");
  return question;
}

async function apiAsk(request: Request, env: Env, url: URL): Promise<Response> {
  const question = await readQuestion(request, url, async () => await withinLimit(request, env.ASK_LIMIT)
    ? null : fail(429, "Too many questions. Wait a minute and try again.", { "retry-after": "60" }));
  return question instanceof Response ? question : json(await answerQuestion(question, corpusFrom(env)));
}

async function apiSuggest(request: Request, env: Env, url: URL): Promise<Response> {
  // A limiter that is missing or broken gives no suggestions: model calls are never unmetered.
  const question = await readQuestion(request, url, async () => await withinLimit(request, env.SUGGEST_LIMIT, false)
    ? null : json({ suggestions: [] }));
  if (question instanceof Response) return question;
  return json({ suggestions: env.AI ? await suggest(question, env.AI, corpusFrom(env)) : [] });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    try {
      if (url.pathname === "/api/health") return await health(request, env);
      if (url.pathname === "/api/ask") return await apiAsk(request, env, url);
      if (url.pathname === "/api/suggest") return await apiSuggest(request, env, url);
      if (url.pathname === "/mcp") return await handleMcp(request, env);
      if (url.pathname.startsWith("/api/")) return fail(404, "Not found.");
      return await servePage(request, env, url);
    } catch (error) {
      logError("request_failed", error, { path: url.pathname, method: request.method });
      return fail(500, "Something went wrong.", url.pathname === "/mcp" ? PUBLIC_CORS : {});
    }
  },
} satisfies ExportedHandler<Env>;
