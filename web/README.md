# Omnifex public edition

Ask financial questions about 59 large companies and get figures that open to the SEC filing they came from. Runs on Cloudflare's free plan: one Worker, static files, no database, no paid model. How it works and the data rules: [docs/public_edition.md](../docs/public_edition.md).

## Run it

```powershell
npm ci
npm run dev
```

No Cloudflare account is needed locally. The only thing missing is the AI "Did you mean" suggestions; see [troubleshooting](../docs/troubleshooting.md).

| Command | Does |
|---|---|
| `npm test` | Engine, Worker, MCP and question-set tests |
| `npm run build` | Type-check and production build |
| `npx cf deploy --dry-run` | Validate the deploy without uploading |
| `npm run deploy` | Type-check, test, then deploy |

## Deploy

```powershell
npx cf auth login
```

```powershell
npm run deploy
```

This project runs at <https://finance.omnifex.in>, and <https://omnifex.saurabhp0402.workers.dev> still works. To deploy to your own account, change or remove `accountId` and `domains` in `cloudflare.config.ts`, and set `VITE_SITE_URL` to your address so that link previews use it. Change `name` in the same file first if your account already has a Worker called `omnifex`, because deploying replaces it.

## Free plan limits

| Resource | Free allowance | When it runs out |
|---|---|---|
| Static files (pages, company data) | Unlimited | |
| Worker requests (`/api/*`, `/mcp`, unknown paths) | 100,000 a day | Pages and answers keep working, because they run in the browser. The API and MCP stop until the reset |
| Workers AI | 10,000 neurons a day | Declined questions show no "Did you mean" suggestion |

## Refresh the data

Put newer SEC companyfacts JSON in `data/raw/sec_edgar/` (`scripts/fetch_sec_bulk.py` downloads it), then from the repository root:

```powershell
.\.venv\Scripts\python.exe scripts\build_public_data.py
```

Run the tests and deploy again.

## Use it from an AI assistant

The site is also a read-only MCP server at `https://finance.omnifex.in/mcp` with three tools: `list_companies`, `get_company_facts` and `ask_filings`. Details: [API reference](../docs/api_reference.md).
