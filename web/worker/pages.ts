/** Paths that matched no file: canonical redirects, then a real 404. */
import type { Env } from "./env.ts";

/** The same policy public/_headers gives the site's own pages. */
const PAGE_HEADERS = {
  "cache-control": "no-store",
  "content-security-policy": "default-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
  "referrer-policy": "strict-origin-when-cross-origin",
  "x-content-type-options": "nosniff",
};

/** Where a mistyped path should have pointed: no trailing slash, ticker in capitals. */
function canonical(pathname: string): string {
  const trimmed = pathname.replace(/^\/{2,}/, "/").replace(/(?<=.)\/+$/, "");
  return trimmed.replace(/^\/company\/([^/]+)$/i, (_, ticker: string) => `/company/${ticker.toUpperCase()}`);
}

export async function servePage(request: Request, env: Env, url: URL): Promise<Response> {
  const direct = await env.ASSETS.fetch(request);
  if (direct.status !== 404) return direct;
  const reading = request.method === "GET" || request.method === "HEAD";
  const target = canonical(url.pathname);
  if (reading && target !== url.pathname) {
    const page = await env.ASSETS.fetch(new Request(new URL(target, url), { method: "HEAD" }));
    if (page.status === 200) return new Response(null, { status: 301, headers: { location: target + url.search, "cache-control": "no-store" } });
  }
  const navigation = reading && !/^\/(assets|data)\//.test(url.pathname) &&
    (request.headers.get("sec-fetch-mode") === "navigate" || (request.headers.get("accept") ?? "").includes("text/html"));
  if (navigation) {
    // HTML handling serves 404.html at /404; the second name covers a server without it.
    for (const path of ["/404", "/404.html"]) {
      const page = await env.ASSETS.fetch(new Request(new URL(path, url)));
      if (page.status === 200) {
        return new Response(request.method === "HEAD" ? null : page.body, {
          status: 404, headers: { ...PAGE_HEADERS, "content-type": "text/html; charset=utf-8" },
        });
      }
    }
  }
  return new Response(request.method === "HEAD" ? null : "Not found.", {
    status: 404, headers: { ...PAGE_HEADERS, "content-type": "text/plain; charset=utf-8" },
  });
}
