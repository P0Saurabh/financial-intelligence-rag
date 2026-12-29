# Public demo of the RAG app

One small read-only service: visitors ask questions about a few filings loaded beforehand. They cannot upload, sign in or reach the operator pages, and questions are not saved.

`demo/metadata.db` ships with the code and everything in it is public, including the full text of each filing. It holds the 10-K reports listed in `demo/filings.json`. Never put a private document in it.

## Rebuild the data

1. Download each PDF from the address in `demo/filings.json` into one folder, using the file name given there.
2. Run:

   ```powershell
   backend\.venv\Scripts\python.exe scripts\build_demo.py --pdf-dir <folder>
   ```

A figure is stored only when the value the company filed with the SEC for that report also stands beside its label on a page of the PDF. The script writes nothing if a main figure is not confirmed. Debt is left out, because the SEC data holds long-term debt only. To add a company, it must also be in `web/public/data`.

## Put it online

On Render, choose New, then Blueprint, and pick this repository. `render.yaml` holds the settings. On the free plan the service sleeps after 15 minutes without visitors, and the next visit takes about a minute to load.
