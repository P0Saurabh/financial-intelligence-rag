"use client";

import { useState, type FormEvent } from "react";
import { deleteDocument, messageOf, uploadDocument, type DocumentMetadata } from "@/lib/api";
import { label } from "@/lib/format";
import { Alert, Confirm, Scroll, UploadFields } from "./ui";
import { PageHead } from "./shell";

export const kind = (d: DocumentMetadata) =>
  d.parser_version.includes("financebench") ? "Extracted pages"
  : /xbrl|edgar|companyfacts/i.test(`${d.parser_version} ${d.filename}`) ? "SEC XBRL facts"
  : /\.xlsx?$/i.test(d.filename) ? "Datasheet" : "PDF filing";

/** Records with search, shared by the workspace and the operator console. */
export function Records({ docs, onRemove, loading }: { docs: DocumentMetadata[]; onRemove?: (d: DocumentMetadata) => void; loading?: boolean }) {
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(50);
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const found = docs
    .filter((d) => { const text = `${d.company} ${d.ticker} ${d.fiscal_year} ${d.filename} ${kind(d)}`.toLowerCase(); return words.every((w) => text.includes(w)); })
    .sort((a, b) => a.company.localeCompare(b.company) || b.fiscal_year.localeCompare(a.fiscal_year));
  return (
    <section aria-label="Records">
      <div className="toolbar">
        <label>Search by company, year or file<input type="search" value={query} onChange={(e) => { setQuery(e.target.value); setLimit(50); }} /></label>
        <p role="status" className="muted">{loading ? "Loading records…" : `${found.length.toLocaleString("en-US")} of ${docs.length.toLocaleString("en-US")} records`}</p>
      </div>
      {found.length > 0 ? (
        <Scroll label="Filing records">
          <table>
            <thead><tr><th scope="col">Company</th><th scope="col">Year</th><th scope="col">Type</th><th scope="col">Basis</th><th scope="col">File</th>{onRemove && <th scope="col"><span className="sr-only">Actions</span></th>}</tr></thead>
            <tbody>
              {found.slice(0, limit).map((d) => (
                <tr key={d.document_id}>
                  <th scope="row">{d.company}</th><td>{d.fiscal_year}</td><td>{kind(d)}</td><td>{label(d.reporting_basis)}</td><td className="file">{d.filename}</td>
                  {onRemove && <td className="num"><button type="button" className="linkish" aria-label={`Remove ${d.filename}`} onClick={() => onRemove(d)}>Remove</button></td>}
                </tr>
              ))}
            </tbody>
          </table>
        </Scroll>
      ) : !loading && <p>{docs.length ? `No record matches “${query}”.` : "There are no records yet."}</p>}
      {found.length > limit && <button type="button" className="btn" onClick={() => setLimit(limit + 100)}>Show {Math.min(100, found.length - limit)} more</button>}
    </section>
  );
}

/** Upload form and removal, shared by a customer workspace and the operator console. */
export function Filings({ docs, operator, canEdit, loading, onChanged }: {
  docs: DocumentMetadata[]; operator: boolean; canEdit: boolean; loading: boolean; onChanged: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [removing, setRemoving] = useState<DocumentMetadata | null>(null);

  async function act(work: () => Promise<string>) {
    setBusy(true);
    setError("");
    setStatus("");
    try {
      setStatus(await work());
      await onChanged();
      return true;
    } catch (e) {
      setError(messageOf(e));
      return false;
    } finally {
      setBusy(false);
      setRemoving(null);
    }
  }
  const upload = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const done = await act(async () => {
      const doc = await uploadDocument(new FormData(form), operator);
      return `Added ${doc.filename}, ${doc.page_count} ${doc.page_count === 1 ? "page" : "pages"}. Figures read from it stay unverified until an operator checks them.`;
    });
    if (done) form.reset();
  };

  return (
    <>
      <PageHead title="Library" lede="The filings and data records that answers are drawn from." />
      {canEdit && (
        <details className="card" open={!docs.length && !loading}>
          <summary>Add a filing</summary>
          <form onSubmit={(e) => void upload(e)}>
            <p className="muted">The details must match the document. Figures read from it are not used in answers until they are checked against the original.</p>
            <UploadFields scale="million" />
            <button className="btn primary" disabled={busy}>{busy ? "Reading the document…" : "Add filing"}</button>
          </form>
        </details>
      )}
      {error && <Alert>{error}</Alert>}
      {status && <div role="status" className="notice good"><p>{status}</p></div>}
      <Records docs={docs} loading={loading} onRemove={canEdit ? setRemoving : undefined} />
      {removing && (
        <Confirm title="Remove this filing?" action="Remove filing" busy={busy} onClose={() => setRemoving(null)}
          onConfirm={() => void act(async () => { await deleteDocument(removing.document_id, operator); return `Removed ${removing.filename}.`; })}>
          <p><strong>{removing.company}, {removing.fiscal_year}</strong><br /><span className="file">{removing.filename}</span></p>
          <p>Its passages, figures and any saved research that used it are removed too. This cannot be undone.</p>
        </Confirm>
      )}
    </>
  );
}
