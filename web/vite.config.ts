import { readFileSync } from "node:fs";
import { cloudflare } from "@cloudflare/vite-plugin";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { HOME_TITLE, PAGES, companyMeta, fullTitle, type Meta } from "./src/lib/meta.ts";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * Hosting serves only files that exist, so every route is written as its own HTML file with its own
 * title, description and social tags. The app itself is the same in each.
 */
function prerender(): Plugin {
  return {
    name: "omnifex-prerender",
    apply: "build",
    enforce: "post",
    applyToEnvironment: (environment) => environment.name === "client",
    generateBundle(_, bundle) {
      const html = bundle["index.html"];
      if (html?.type !== "asset") this.error("index.html was not in the client bundle.");
      const template = String(html.source);
      // Social images need an absolute address. Set VITE_SITE_URL when deploying elsewhere, or leave it empty for no image tag.
      const site = (process.env.VITE_SITE_URL ?? "https://omnifex.saurabhp0402.workers.dev").replace(/\/+$/, "");

      const page = (meta: Meta, title: string, link: { href: string; text: string }) => {
        const values: [RegExp, string][] = [
          [/<title>[^<]*<\/title>/, `<title>${esc(title)}</title>`],
          [/(<meta name="description" content=")[^"]*/, `$1${esc(meta.description)}`],
          [/(<meta property="og:title" content=")[^"]*/, `$1${esc(title)}`],
          [/(<meta property="og:description" content=")[^"]*/, `$1${esc(meta.description)}`],
        ];
        let out = values.reduce((s, [pattern, value]) => {
          if (!pattern.test(s)) this.error(`index.html has no match for ${pattern}`);
          return s.replace(pattern, value);
        }, template);
        out = out.replace(
          /<noscript>[\s\S]*?<\/noscript>/,
          `<noscript><p>${esc(meta.description)} This page needs JavaScript. <a href="${link.href}">${esc(link.text)}</a>.</p></noscript>`,
        );
        if (site)
          out = out.replace("</head>", `  <meta property="og:image" content="${esc(site)}/og.png" />\n    <meta name="twitter:card" content="summary_large_image" />\n  </head>`);
        return out;
      };

      const data = { href: "/data/index.json", text: "The list of companies as data (JSON)" };
      const emit = (fileName: string, source: string) => this.emitFile({ type: "asset", fileName, source });
      for (const name of ["companies", "compare", "screen", "method"] as const)
        emit(`${name}.html`, page(PAGES[name], fullTitle(PAGES[name].title), data));
      emit("404.html", page(PAGES.notFound, fullTitle(PAGES.notFound.title), data));

      const index = JSON.parse(readFileSync(new URL("./public/data/index.json", import.meta.url), "utf8")) as {
        companies: { ticker: string; name: string }[];
      };
      for (const c of index.companies) {
        const meta = companyMeta(c.name);
        emit(`company/${c.ticker}.html`, page(meta, fullTitle(meta.title), {
          href: `/data/companies/${encodeURIComponent(c.ticker)}.json`,
          text: `The filing data for ${c.name} (JSON)`,
        }));
      }
      // The Worker may read only 50 files per request, so rankings over every company read this one.
      const files = index.companies.map((c) => readFileSync(new URL(`./public/data/companies/${c.ticker}.json`, import.meta.url), "utf8"));
      emit("data/all-companies.json", `[${files.join(",")}]`);
      const home: Meta = {
        title: HOME_TITLE,
        description: "Ask about revenue, margins, growth and restatements for large companies. Figures come from SEC filings and each one opens to its source.",
      };
      html.source = page(home, HOME_TITLE, data);
    },
  };
}

/** The dev server has only index.html, so the routes the build writes as files are served from it. */
function devRoutes(): Plugin {
  return {
    name: "omnifex-dev-routes",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        const path = (req.url ?? "").split("?")[0]!;
        if (/^\/(companies|compare|screen|method|company\/[A-Za-z0-9.-]+)\/?$/.test(path))
          // The Cloudflare plugin reads originalUrl in preference to url.
          req.url = req.originalUrl = "/";
        next();
      });
    },
  };
}

export default defineConfig(({ mode }) => ({
  plugins: [devRoutes(), react(), prerender(), ...(mode === "test" ? [] : [cloudflare({ remoteBindings: process.env.REMOTE_AI === "1" })])],
}));
