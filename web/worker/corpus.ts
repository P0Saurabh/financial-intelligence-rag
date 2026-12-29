import type { Corpus } from "../shared/engine/contract.ts";
import type { CompanyFile, CorpusIndex, Snapshot } from "../shared/types.ts";
import type { Env } from "./env.ts";

// The free plan allows 50 reads per request, so a question about many companies reads one combined file.
const MANY = 12;
export const ALL_COMPANIES = "all-companies.json";

/**
 * Loaded data, kept between requests: one per assets binding, which in production means one per
 * isolate. It holds finished values only. A promise belongs to the request that made it, and if
 * that request ends first the promise never settles, which would fail every later request.
 */
interface Loaded {
  index?: CorpusIndex;
  snapshot?: Snapshot;
  companies: Map<string, CompanyFile>;
}
const loaded = new WeakMap<Fetcher, Loaded>();

async function load<T>(assets: Fetcher, path: string): Promise<T> {
  // The binding ignores the host. A .localhost name also passes the dev server's host check.
  const response = await assets.fetch(new Request(`https://assets.localhost/data/${path}`));
  if (!response.ok) throw new Error(`Asset ${path} returned ${response.status}`);
  return await response.json() as T;
}

/** The data for one request. Call it once per request, and never share the result between requests. */
export function corpusFrom(env: Env): Corpus {
  let held = loaded.get(env.ASSETS);
  if (!held) loaded.set(env.ASSETS, (held = { companies: new Map() }));
  const kept = held;

  // Loads under way in this request, so that two parts of one answer share a read.
  const pending = new Map<string, Promise<unknown>>();
  const once = <T>(path: string, keep: (value: T) => void): Promise<T> => {
    let promise = pending.get(path) as Promise<T> | undefined;
    if (!promise) {
      promise = load<T>(env.ASSETS, path).then((value) => (keep(value), value)).finally(() => pending.delete(path));
      pending.set(path, promise);
    }
    return promise;
  };

  const index = async () => kept.index ?? once<CorpusIndex>("index.json", (v) => { kept.index = v; });

  return {
    index,
    snapshot: async () => kept.snapshot ?? once<Snapshot>("snapshot.json", (v) => { kept.snapshot = v; }),
    async company(ticker) {
      // Only a ticker listed in the index may become part of a path.
      if (!(await index()).companies.some((c) => c.ticker === ticker)) return null;
      return kept.companies.get(ticker)
        ?? once<CompanyFile>(`companies/${encodeURIComponent(ticker)}.json`, (v) => { kept.companies.set(ticker, v); });
    },
    async preload(tickers) {
      if (tickers.filter((t) => !kept.companies.has(t)).length <= MANY) return;
      // Written by the build. The dev server has no such file, nor a limit on reads.
      await once<CompanyFile[]>(ALL_COMPANIES, (all) => { for (const c of all) kept.companies.set(c.ticker, c); }).catch(() => {});
    },
  };
}
