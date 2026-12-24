import { existsSync, readFileSync } from "node:fs";
import type { Corpus } from "../shared/engine/contract.ts";
import type { CompanyFile, CorpusIndex, Snapshot } from "../shared/types.ts";

const root = new URL("../public/data/", import.meta.url);
export const hasRealData = existsSync(new URL("index.json", root));

const cache = new Map<string, unknown>();
export function readData<T>(path: string): T {
  let value = cache.get(path);
  if (value === undefined) cache.set(path, (value = JSON.parse(readFileSync(new URL(path, root), "utf8"))));
  return value as T;
}

export const realCorpus: Corpus = {
  index: async () => readData<CorpusIndex>("index.json"),
  snapshot: async () => readData<Snapshot>("snapshot.json"),
  company: async (ticker) => readData<CorpusIndex>("index.json").companies.some((c) => c.ticker === ticker)
    ? readData<CompanyFile>(`companies/${ticker}.json`) : null,
};
