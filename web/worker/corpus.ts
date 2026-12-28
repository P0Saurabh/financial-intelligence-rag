import type { Corpus } from "../shared/engine/contract.ts";
import type { CompanyFile, CorpusIndex, Snapshot } from "../shared/types.ts";
import type { Env } from "./env.ts";

// Rankings by growth or for an earlier year read every company, about 1.4 MB in all.
const COMPANY_CACHE_SIZE = 80;

interface Cache {
  index?: Promise<CorpusIndex>;
  snapshot?: Promise<Snapshot>;
  companies: Map<string, Promise<CompanyFile | null>>;
}

// One cache per assets binding, which in production means one per isolate.
const caches = new WeakMap<Fetcher, Cache>();

async function load<T>(assets: Fetcher, path: string): Promise<T> {
  // The binding ignores the host. A .localhost name also passes the dev server's host check.
  const response = await assets.fetch(new Request(`https://assets.localhost/data/${path}`));
  if (!response.ok) throw new Error(`Asset ${path} returned ${response.status}`);
  return await response.json() as T;
}

export function corpusFrom(env: Env): Corpus {
  let cache = caches.get(env.ASSETS);
  if (!cache) caches.set(env.ASSETS, (cache = { companies: new Map() }));
  const held = cache;

  const index = () => (held.index ??= load<CorpusIndex>(env.ASSETS, "index.json").catch((error) => {
    held.index = undefined;
    throw error;
  }));

  return {
    index,
    snapshot: () => (held.snapshot ??= load<Snapshot>(env.ASSETS, "snapshot.json").catch((error) => {
      held.snapshot = undefined;
      throw error;
    })),
    async company(ticker) {
      // Only a ticker listed in the index may become part of a path.
      if (!(await index()).companies.some((c) => c.ticker === ticker)) return null;
      let file = held.companies.get(ticker);
      if (file) held.companies.delete(ticker);
      else {
        file = load<CompanyFile>(env.ASSETS, `companies/${encodeURIComponent(ticker)}.json`).catch((error) => {
          held.companies.delete(ticker);
          throw error;
        });
      }
      held.companies.set(ticker, file);
      if (held.companies.size > COMPANY_CACHE_SIZE) held.companies.delete(held.companies.keys().next().value!);
      return file;
    },
  };
}
