import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./worker/index.ts" with { type: "cf-worker" };

export default defineConfig({
  // The account that holds the site, for sign-ins that can reach more than one. Not a secret.
  accountId: "b7ef8591288e48964fe03b0f35fa3ab6",
  worker: {
    name: "omnifex",
    entrypoint,
    compatibilityDate: "2026-12-01",
    domains: ["finance.omnifex.in"],
    // A custom domain turns the workers.dev address off unless this is set, and older links use it.
    workersDev: true,
    assets: {
      // Every real route is a built HTML file, so a miss reaches the Worker and gets a real 404.
      notFoundHandling: "none",
      runWorkerFirst: ["/api/*", "/mcp"],
    },
    env: {
      ASSETS: bindings.assets(),
      AI: bindings.ai(),
      SUGGEST_LIMIT: bindings.rateLimit({ namespace: "7302", simple: { limit: 4, period: 60 } }),
      ASK_LIMIT: bindings.rateLimit({ namespace: "7301", simple: { limit: 30, period: 60 } }),
    },
    observability: { enabled: true },
  },
});
