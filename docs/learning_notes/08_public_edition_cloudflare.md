# Learning note 08: the public edition on Cloudflare

## 1. Architecture and data flow

`data/raw/sec_edgar/*.json` -> `scripts/build_public_data.py` -> `web/public/data/` -> `web/shared/engine/` -> page, API or MCP answer.

A question becomes a `Plan` (operation, measure, companies, years). The engine loads only the company files it needs, calculates with `decimal.js`, and returns an `Answer` holding rows, working and citations.

## 2. Why it exists

It puts the project online for free without weakening its rule: a figure is either traceable to a filing or not shown.

## 3. Main ideas

- **Fiscal year labels.** Walmart calls the year ending January 2026 fiscal 2026. Home Depot calls a year ending days later fiscal 2025. The label comes from how each company numbers its own filings.
- **52/53-week years.** A year ending 1 January 2023 is FY2022. Labelling by calendar year makes two years collide.
- **Like for like.** Growth is safe only if both years come from one filing, because both then use the same definition.
- **Stock splits.** After a 10-for-1 split, old earnings per share must be divided by 10 before comparing.
- **Discontinued operations.** Johnson & Johnson's FY2023 net profit includes $21.8B from separating Kenvue, while revenue leaves Kenvue out. The 41% net margin is correct arithmetic on mismatched scopes, so the site flags it.

## 4. Key files

| File | Role |
|---|---|
| `scripts/build_public_data.py` | Tag selection, year labels, split detection, checks |
| `web/shared/types.ts` | Contract between data, engine and page |
| `web/shared/engine/analyze.ts` | Question to plan |
| `web/shared/engine/calc.ts` | Ratios, growth, splits, differences between filings |
| `web/worker/index.ts` | HTTP API, suggestions, MCP |

## 5. Alternatives and tradeoffs

- **D1 database:** useful if visitors saved work. Read-only data does not need one.
- **Python on a free host:** reuses the backend, but cold starts are slow and uploads need abuse controls.
- **Letting an LLM answer:** handles more phrasings, but cannot promise the number is right.

## 6. Common bugs

- A verified answer to a different question. Test with extra words: "Apple greater China revenue" must decline.
- A sudden jump in a series. Check the XBRL tag on both sides before believing it.
- A missing JavaScript file served as HTML and cached. Unknown paths must return 404.

## 7. How to modify it

**Add a ratio:** add the key to `RatioKey` in `types.ts`, define it in `measures.ts`, add its phrases, then add questions to `web/test/questions.ts`.

**Add a company:** put its companyfacts JSON in `data/raw/sec_edgar/`, add it to `DEFAULT_TICKERS` in `scripts/fetch_sec_bulk.py`, run the build script, and check the printed gaps.

## 8. Interview questions

1. **Why not let the model answer?** It can produce a fluent wrong number. Here code calculates from filed values, and the model can only suggest wording.
2. **How do you know the data is right?** Accounting identities are checked across the corpus, known figures are tested, and every measure was reviewed for partial tags. Values are as filed, not independently audited.
3. **What was the hardest bug?** Answers that were numerically right but answered a different question. The fix was to decline unless every word is understood.
4. **Why does growth need one filing?** Companies recast earlier years after a spin-off, so values from different filings can use different definitions.
5. **What happens at the free limit?** Pages and answers keep working because they run in the browser. Suggestions, the API and MCP stop until the limit resets.

## 9. Exercise

Ask for J&J revenue growth from FY2020 to FY2021. Explain why the answer uses $93.8B while the company page shows $78.7B.
