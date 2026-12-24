import { useEffect, useState } from "react";
import type { Corpus } from "../../shared/engine/contract.ts";
import type { CompanyFile, CorpusIndex, Snapshot } from "../../shared/types.ts";

const cache = new Map<string, Promise<unknown>>();

function getJson<T>(url: string): Promise<T> {
  let hit = cache.get(url) as Promise<T> | undefined;
  if (!hit) {
    hit = fetch(url).then(async (r) => {
      if (!r.ok) throw new Error(`Could not load ${url} (${r.status}).`);
      return (await r.json()) as T;
    });
    hit.catch(() => cache.delete(url));
    cache.set(url, hit);
  }
  return hit;
}

export const corpus: Corpus = {
  index: () => getJson<CorpusIndex>("/data/index.json"),
  snapshot: () => getJson<Snapshot>("/data/snapshot.json"),
  async company(ticker) {
    const t = ticker.toUpperCase();
    const index = await corpus.index();
    if (!index.companies.some((c) => c.ticker === t)) return null;
    return getJson<CompanyFile>(`/data/companies/${encodeURIComponent(t)}.json`);
  },
};

export type Load<T> = { data?: T; error?: string };

export function useAsync<T>(load: () => Promise<T>, key: string): Load<T> {
  const [state, setState] = useState<Load<T> & { key?: string }>({});
  useEffect(() => {
    let live = true;
    load().then(
      (data) => live && setState({ key, data }),
      (e: unknown) => live && setState({ key, error: e instanceof Error ? e.message : String(e) }),
    );
    return () => { live = false; };
    // `key` identifies the request; `load` is recreated on every render.
  }, [key]);
  return state.key === key ? state : {};
}
