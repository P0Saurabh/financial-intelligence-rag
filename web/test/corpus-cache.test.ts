import { existsSync, readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { answerQuestion } from "../shared/engine/index.ts";
import { corpusFrom } from "../worker/corpus.ts";
import type { Env } from "../worker/env.ts";

const DATA = new URL("../public/data/", import.meta.url);
const ALL = "all-companies.json";

/** An ASSETS binding over the real data that counts reads. */
function binding(read: (path: string) => Promise<Response> | Response) {
  return { ASSETS: { fetch: async (r: Request) => read(new URL(r.url).pathname.replace("/data/", "")) } as unknown as Fetcher } as Env;
}
const file = (path: string) => {
  if (path === ALL) {
    const names = readdirSync(new URL("companies/", DATA));
    return new Response(`[${names.map((n) => readFileSync(new URL(`companies/${n}`, DATA), "utf8")).join(",")}]`);
  }
  const url = new URL(path, DATA);
  return existsSync(url) ? new Response(readFileSync(url, "utf8")) : new Response("no", { status: 404 });
};

describe.skipIf(!existsSync(new URL("index.json", DATA)))("the Worker's data cache", () => {
  it("does not make one request wait for a load another request started", async () => {
    // A Worker drops the unfinished loads of a request that has ended, so they never settle.
    let dead = true;
    const env = binding((path) => (dead ? new Promise<Response>(() => {}) : file(path)));
    void corpusFrom(env).index();
    void corpusFrom(env).snapshot();
    void corpusFrom(env).company("AAPL");
    dead = false;
    const answer = await answerQuestion("Apple revenue", corpusFrom(env));
    expect(answer.status).toBe("verified");
  }, 3000);

  it.each(["biggest net margin improvement", "highest revenue in 2023", "highest revenue", "fastest revenue growth"])(
    "answers %s within the host's limit of 50 reads", async (question) => {
      let reads = 0;
      const env = binding((path) => {
        if (++reads > 50) throw new Error("Too many subrequests.");
        return file(path);
      });
      expect((await answerQuestion(question, corpusFrom(env))).status).toBe("verified");
      expect(reads).toBeLessThan(20);
    });

  it("reuses loaded data in the next request", async () => {
    let reads = 0;
    const env = binding((path) => { reads++; return file(path); });
    await answerQuestion("Apple revenue", corpusFrom(env));
    const first = reads;
    await answerQuestion("Apple revenue", corpusFrom(env));
    expect(reads).toBe(first);
  });

  it("falls back to single files when the combined file is missing", async () => {
    const env = binding((path) => (path === ALL ? new Response("no", { status: 404 }) : file(path)));
    expect((await answerQuestion("biggest net margin improvement", corpusFrom(env))).status).toBe("verified");
  });

  it("gives each of 300 visitors asking at once their own answer", async () => {
    const { companies } = JSON.parse(readFileSync(new URL("index.json", DATA), "utf8")) as { companies: { name: string }[] };
    const asked = ["revenue", "net profit", "net margin", "revenue growth", "total assets", "operating cash flow"]
      .flatMap((figure) => companies.map((c) => `${c.name} ${figure}`)).slice(0, 300);
    const plain = ({ elapsedMs: _, ...answer }: Awaited<ReturnType<typeof answerQuestion>>) => answer;
    const together = binding(async (path) => {
      await new Promise((done) => setTimeout(done, path.length % 7));
      return file(path);
    });
    const answers = await Promise.all(asked.map((q) => answerQuestion(q, corpusFrom(together))));
    const alone = binding(file);
    for (const [i, q] of asked.entries()) expect(plain(answers[i]!), q).toEqual(plain(await answerQuestion(q, corpusFrom(alone))));
  });
});
