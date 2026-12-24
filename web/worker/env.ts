export interface Env {
  ASSETS: Fetcher;
  /** Optional: the site works without a model. */
  AI?: Ai;
  ASK_LIMIT?: RateLimit;
  SUGGEST_LIMIT?: RateLimit;
}
