"use client";

import { useEffect, useState } from "react";
import {
  deleteDocument,
  fetchDocuments,
  fetchEvaluationResults,
  fetchHealth,
  fetchSourceEvidence,
  runCompare,
  runResearchQuery,
  uploadDocument,
  type ChunkEvidence,
  type CompareResponse,
  type DocumentMetadata,
  type HealthResponse,
  type RagVersion,
  type ReportingBasis,
  type ResearchQueryResponse,
} from "@/lib/api";

function highlightText(text: string, query: string) {
  const terms = query
    .split(/[^a-zA-Z0-9]+/)
    .filter((t) => t.length >= 3)
    .slice(0, 8);
  if (terms.length === 0) return text;
  const escaped = terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const regex = new RegExp(`(${escaped.join("|")})`, "gi");
  const parts = text.split(regex);
  return parts.map((part, idx) =>
    regex.test(part) ? (
      <mark className="hl" key={idx}>
        {part}
      </mark>
    ) : (
      part
    )
  );
}

type Tab = "query" | "compare" | "documents" | "evaluation";

export default function HomePage() {
  const [tab, setTab] = useState<Tab>("query");
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);

  // Query state
  const [question, setQuestion] = useState(
    "What was TCS revenue growth across FY24 and FY25?"
  );
  const [version, setVersion] = useState<RagVersion>("V4");
  const [companiesInput, setCompaniesInput] = useState("");
  const [yearsInput, setYearsInput] = useState("");
  const [useLlm, setUseLlm] = useState(false);
  const [queryLoading, setQueryLoading] = useState(false);
  const [queryError, setQueryError] = useState<string | null>(null);
  const [queryResult, setQueryResult] = useState<ResearchQueryResponse | null>(
    null
  );

  // Compare state
  const [cmpCompanies, setCmpCompanies] = useState("TCS, Infosys, Wipro");
  const [cmpYears, setCmpYears] = useState("FY2023, FY2024, FY2025");
  const [cmpBasis, setCmpBasis] = useState<ReportingBasis>("consolidated");
  const [cmpLoading, setCmpLoading] = useState(false);
  const [cmpError, setCmpError] = useState<string | null>(null);
  const [cmpResult, setCmpResult] = useState<CompareResponse | null>(null);

  // Documents state
  const [docs, setDocs] = useState<DocumentMetadata[]>([]);
  const [docsLoading, setDocsLoading] = useState(false);
  const [docsError, setDocsError] = useState<string | null>(null);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadCompany, setUploadCompany] = useState("TCS");
  const [uploadYear, setUploadYear] = useState("FY2025");
  const [uploadBasis, setUploadBasis] =
    useState<ReportingBasis>("consolidated");
  const [uploadStatus, setUploadStatus] = useState<string | null>(null);

  // Evaluation state
  const [evalData, setEvalData] = useState<{
    results: Array<Record<string, unknown>>;
    note?: string;
  } | null>(null);
  const [evalError, setEvalError] = useState<string | null>(null);

  // Source modal state
  const [sourceModal, setSourceModal] = useState<ChunkEvidence | null>(null);
  const [sourceLoading, setSourceLoading] = useState(false);

  async function openSource(evidenceId: string) {
    setSourceLoading(true);
    try {
      setSourceModal(await fetchSourceEvidence(evidenceId));
    } catch {
      setSourceModal(null);
    } finally {
      setSourceLoading(false);
    }
  }

  useEffect(() => {
    fetchHealth()
      .then(setHealth)
      .catch((e: Error) => setHealthError(e.message));
    loadDocs();
    loadEval();
  }, []);

  async function loadDocs() {
    setDocsLoading(true);
    setDocsError(null);
    try {
      setDocs(await fetchDocuments());
    } catch (e) {
      setDocsError(e instanceof Error ? e.message : "Failed to load documents");
    } finally {
      setDocsLoading(false);
    }
  }

  async function loadEval() {
    setEvalError(null);
    try {
      setEvalData(await fetchEvaluationResults());
    } catch (e) {
      setEvalError(
        e instanceof Error ? e.message : "Failed to load evaluation results"
      );
    }
  }

  async function handleQuery(e: React.FormEvent) {
    e.preventDefault();
    setQueryLoading(true);
    setQueryError(null);
    try {
      const companies = companiesInput
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const fiscal_years = yearsInput
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await runResearchQuery({
        question,
        version,
        companies: companies.length ? companies : undefined,
        fiscal_years: fiscal_years.length ? fiscal_years : undefined,
        use_llm: useLlm,
      });
      setQueryResult(res);
    } catch (err) {
      setQueryError(err instanceof Error ? err.message : "Query failed");
    } finally {
      setQueryLoading(false);
    }
  }

  async function handleCompare(e: React.FormEvent) {
    e.preventDefault();
    setCmpLoading(true);
    setCmpError(null);
    try {
      const res = await runCompare({
        companies: cmpCompanies
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        fiscal_years: cmpYears
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        metrics: ["revenue", "operating_profit", "net_profit", "debt"],
        reporting_basis: cmpBasis,
      });
      setCmpResult(res);
    } catch (err) {
      setCmpError(err instanceof Error ? err.message : "Comparison failed");
    } finally {
      setCmpLoading(false);
    }
  }

  async function handleUpload(e: React.FormEvent) {
    e.preventDefault();
    if (!uploadFile) {
      setDocsError("Select a PDF file first.");
      return;
    }
    setDocsError(null);
    setUploadStatus("Uploading...");
    try {
      const fd = new FormData();
      fd.append("file", uploadFile);
      fd.append("company", uploadCompany);
      fd.append("fiscal_year", uploadYear);
      fd.append("reporting_basis", uploadBasis);
      const doc = await uploadDocument(fd);
      setUploadStatus(`Uploaded ${doc.filename} (${doc.document_id})`);
      setUploadFile(null);
      await loadDocs();
      fetchHealth().then(setHealth).catch(() => {});
    } catch (err) {
      setUploadStatus(null);
      setDocsError(err instanceof Error ? err.message : "Upload failed");
    }
  }

  async function handleDelete(docId: string) {
    setDocsError(null);
    try {
      await deleteDocument(docId);
      await loadDocs();
      fetchHealth().then(setHealth).catch(() => {});
    } catch (err) {
      setDocsError(err instanceof Error ? err.message : "Delete failed");
    }
  }

  return (
    <div className="container">
      <header className="top">
        <div>
          <h1>Evidence-Verified Financial Intelligence RAG</h1>
          <p className="subtitle">
            Local-first research assistant · Deterministic Decimal math · No
            investment advice
          </p>
        </div>
        <div>
          {health ? (
            <span className="badge supported">
              API OK · {health.document_count} doc(s) · {health.ollama_configured_model}
            </span>
          ) : healthError ? (
            <span className="badge error">API Offline</span>
          ) : (
            <span className="badge">Checking API...</span>
          )}
        </div>
      </header>

      <nav className="tabs" aria-label="Workspace navigation">
        {(["query", "compare", "documents", "evaluation"] as Tab[]).map((t) => (
          <button
            key={t}
            className={`tab ${tab === t ? "active" : ""}`}
            onClick={() => setTab(t)}
            type="button"
          >
            {t === "query"
              ? "Query Workspace"
              : t === "compare"
              ? "Compare Companies"
              : t === "documents"
              ? "Document Library"
              : "Evaluation Dashboard"}
          </button>
        ))}
      </nav>

      {tab === "query" && (
        <>
          <form className="card" onSubmit={handleQuery}>
            <h2>Ask a Financial Filings Question</h2>
            <label htmlFor="question">Question</label>
            <textarea
              id="question"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              required
            />
            <div className="grid-2" style={{ marginTop: 12 }}>
              <div>
                <label htmlFor="version">RAG Version</label>
                <select
                  id="version"
                  value={version}
                  onChange={(e) => setVersion(e.target.value as RagVersion)}
                >
                  <option value="V1">V1 — Dense / Fixed baseline</option>
                  <option value="V2">V2 — Hybrid + RRF + Reranker</option>
                  <option value="V3">V3 — Tables + Decomposition + Decimal</option>
                  <option value="V4">V4 — Bounded Agent + Verification</option>
                </select>
              </div>
              <div>
                <label htmlFor="companies">Companies (optional, comma-separated)</label>
                <input
                  id="companies"
                  placeholder="TCS, Infosys"
                  value={companiesInput}
                  onChange={(e) => setCompaniesInput(e.target.value)}
                />
              </div>
              <div>
                <label htmlFor="years">Fiscal Years (optional, comma-separated)</label>
                <input
                  id="years"
                  placeholder="FY2024, FY2025"
                  value={yearsInput}
                  onChange={(e) => setYearsInput(e.target.value)}
                />
              </div>
              <div style={{ display: "flex", alignItems: "flex-end", gap: 10 }}>
                <label style={{ display: "flex", alignItems: "center", gap: 8, margin: 0 }}>
                  <input
                    type="checkbox"
                    checked={useLlm}
                    onChange={(e) => setUseLlm(e.target.checked)}
                    style={{ width: "auto" }}
                  />
                  Use local Ollama LLM (optional)
                </label>
              </div>
            </div>
            <div style={{ marginTop: 14 }}>
              <button className="primary" type="submit" disabled={queryLoading}>
                {queryLoading ? "Running..." : "Run Research Query"}
              </button>
            </div>
            {queryError && <div className="error-box">{queryError}</div>}
          </form>

          {queryResult && (
            <div className="card">
              <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
                <h3 style={{ margin: 0 }}>Result ({queryResult.version})</h3>
                <span className={`badge ${queryResult.verification_label}`}>
                  {queryResult.verification_label.toUpperCase()}
                  {queryResult.abstained ? " · ABSTAINED" : ""}
                </span>
              </div>
              <p className="meta">
                Intent: {queryResult.intent} · Retries: {queryResult.retry_count} · Latency:{" "}
                {queryResult.latency_ms} ms
              </p>
              <div className="pre">{queryResult.answer}</div>

              {queryResult.warnings.map((w, i) => (
                <div className="warn-box" key={i}>
                  {w}
                </div>
              ))}

              {queryResult.calculations.length > 0 && (
                <div style={{ marginTop: 16 }}>
                  <h3>Calculation Trace (Decimal)</h3>
                  {queryResult.calculations.map((calc, idx) => (
                    <div className="evidence-item" key={idx}>
                      <strong>{calc.formula_name}</strong>: {calc.expression} ={" "}
                      <strong>
                        {calc.error ? `ERROR (${calc.error})` : `${calc.result} ${calc.unit}`}
                      </strong>
                      <div className="meta">
                        Sources:{" "}
                        {calc.operands.map((op) => op.evidence_id).join(", ") || "none"}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div style={{ marginTop: 16 }}>
                <h3>Cited Evidence ({queryResult.citations.length})</h3>
                {queryResult.citations.length === 0 ? (
                  <p className="meta">No supporting chunks retrieved.</p>
                ) : (
                  queryResult.citations.map((c) => (
                    <div className="evidence-item" key={c.evidence_id}>
                      <div className="meta" style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 6 }}>
                        <span>
                          <strong>[{c.evidence_id}]</strong> · {c.company} ·{" "}
                          {c.fiscal_year} · {c.reporting_basis} · PDF p.
                          {c.pdf_page_index}
                          {c.printed_page ? ` (printed p.${c.printed_page})` : ""} ·{" "}
                          {c.currency}/{c.scale_unit}
                        </span>
                        <button
                          className="link-btn"
                          type="button"
                          onClick={() => openSource(c.evidence_id)}
                        >
                          View full source
                        </button>
                      </div>
                      <div>{highlightText(c.text.slice(0, 600), queryResult.question)}</div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </>
      )}

      {tab === "compare" && (
        <div className="card">
          <h2>Multi-Company Comparison</h2>
          <form onSubmit={handleCompare}>
            <div className="grid-2">
              <div>
                <label htmlFor="cmp-companies">Companies (comma-separated)</label>
                <input
                  id="cmp-companies"
                  value={cmpCompanies}
                  onChange={(e) => setCmpCompanies(e.target.value)}
                />
              </div>
              <div>
                <label htmlFor="cmp-years">Fiscal Years (comma-separated)</label>
                <input
                  id="cmp-years"
                  value={cmpYears}
                  onChange={(e) => setCmpYears(e.target.value)}
                />
              </div>
              <div>
                <label htmlFor="cmp-basis">Reporting Basis</label>
                <select
                  id="cmp-basis"
                  value={cmpBasis}
                  onChange={(e) => setCmpBasis(e.target.value as ReportingBasis)}
                >
                  <option value="consolidated">Consolidated</option>
                  <option value="standalone">Standalone</option>
                </select>
              </div>
            </div>
            <div style={{ marginTop: 14 }}>
              <button className="primary" type="submit" disabled={cmpLoading}>
                {cmpLoading ? "Loading..." : "Compare"}
              </button>
            </div>
          </form>
          {cmpError && <div className="error-box">{cmpError}</div>}
          {cmpResult && (
            <div style={{ marginTop: 16, overflowX: "auto" }}>
              <table>
                <thead>
                  <tr>
                    <th>Company</th>
                    <th>FY</th>
                    <th>Basis</th>
                    {cmpResult.metrics.map((m) => (
                      <th key={m}>{m}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {cmpResult.rows.map((row, idx) => (
                    <tr key={idx}>
                      <td>{String(row.company)}</td>
                      <td>{String(row.fiscal_year)}</td>
                      <td>{String(row.reporting_basis)}</td>
                      {cmpResult.metrics.map((m) => {
                        const cell = row[m] as
                          | { value: string; currency: string; scale_unit: string }
                          | null;
                        return (
                          <td key={m}>
                            {cell
                              ? `${cell.value} (${cell.currency} ${cell.scale_unit})`
                              : "Missing"}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
              {cmpResult.missing_data.length > 0 && (
                <div className="warn-box">
                  Missing facts: {cmpResult.missing_data.join(", ")}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {tab === "documents" && (
        <>
          <form className="card" onSubmit={handleUpload}>
            <h2>Upload Official Filing (PDF)</h2>
            <div className="grid-2">
              <div>
                <label htmlFor="file">PDF File</label>
                <input
                  id="file"
                  type="file"
                  accept="application/pdf,.pdf"
                  onChange={(e) => setUploadFile(e.target.files?.[0] ?? null)}
                />
              </div>
              <div>
                <label htmlFor="u-company">Company</label>
                <input
                  id="u-company"
                  value={uploadCompany}
                  onChange={(e) => setUploadCompany(e.target.value)}
                  required
                />
              </div>
              <div>
                <label htmlFor="u-fy">Fiscal Year</label>
                <input
                  id="u-fy"
                  value={uploadYear}
                  onChange={(e) => setUploadYear(e.target.value)}
                  required
                />
              </div>
              <div>
                <label htmlFor="u-basis">Reporting Basis</label>
                <select
                  id="u-basis"
                  value={uploadBasis}
                  onChange={(e) => setUploadBasis(e.target.value as ReportingBasis)}
                >
                  <option value="consolidated">Consolidated</option>
                  <option value="standalone">Standalone</option>
                </select>
              </div>
            </div>
            <div style={{ marginTop: 14 }}>
              <button className="primary" type="submit">
                Validate & Upload PDF
              </button>
            </div>
            {uploadStatus && <p className="meta" style={{ marginTop: 8 }}>{uploadStatus}</p>}
            {docsError && <div className="error-box">{docsError}</div>}
          </form>

          <div className="card">
            <h2>Indexed Documents ({docs.length})</h2>
            {docsLoading ? (
              <p className="meta">Loading...</p>
            ) : docs.length === 0 ? (
              <p className="meta">
                No documents uploaded yet. Upload a PDF above to begin.
              </p>
            ) : (
              <div style={{ overflowX: "auto" }}>
                <table>
                  <thead>
                    <tr>
                      <th>Company</th>
                      <th>FY</th>
                      <th>Basis</th>
                      <th>File</th>
                      <th>SHA-256 (prefix)</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {docs.map((d) => (
                      <tr key={d.document_id}>
                        <td>{d.company}</td>
                        <td>{d.fiscal_year}</td>
                        <td>{d.reporting_basis}</td>
                        <td>{d.filename}</td>
                        <td>{d.sha256_checksum.slice(0, 12)}…</td>
                        <td>
                          <button
                            className="danger"
                            type="button"
                            onClick={() => handleDelete(d.document_id)}
                          >
                            Delete
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {tab === "evaluation" && (
        <div className="card">
          <h2>Evaluation Dashboard</h2>
          <p className="subtitle">
            Only genuinely recorded runs from <code>evaluation/results/</code>{" "}
            are shown here. No fabricated metrics.
          </p>
          {evalError && <div className="error-box">{evalError}</div>}
          {!evalData || evalData.results.length === 0 ? (
            <div className="warn-box">
              {evalData?.note ?? "No evaluation runs recorded yet."} Run{" "}
              <code>evaluation/experiments/runner.py</code> after downloading
              verified benchmark data into <code>data/raw/</code>.
            </div>
          ) : (
            <div style={{ marginTop: 12 }}>
              <h3 style={{ marginBottom: 10 }}>Recall@5 by Run (Real Measured Data)</h3>
              {evalData.results.map((r, i) => {
                const recall = Number(r.recall_at_5 ?? 0);
                const pct = Math.max(0, Math.min(100, recall * 100));
                return (
                  <div className="chart-row" key={`bar-${i}`}>
                    <span>{String(r.version ?? "-")} ({String(r.run_id ?? "").slice(-7)})</span>
                    <div className="chart-track">
                      <div className="chart-bar" style={{ width: `${pct}%` }} />
                    </div>
                    <span>{recall.toFixed(4)}</span>
                  </div>
                );
              })}
              <div style={{ overflowX: "auto", marginTop: 14 }}>
              <table>
                <thead>
                  <tr>
                    <th>Run ID</th>
                    <th>Version</th>
                    <th>Track</th>
                    <th>Examples</th>
                    <th>Recall@5</th>
                    <th>MRR</th>
                    <th>p95 Latency (ms)</th>
                  </tr>
                </thead>
                <tbody>
                  {evalData.results.map((r, i) => (
                    <tr key={i}>
                      <td>{String(r.run_id ?? "-")}</td>
                      <td>{String(r.version ?? "-")}</td>
                      <td>{String(r.track ?? "-")}</td>
                      <td>{String(r.num_examples ?? "-")}</td>
                      <td>{String(r.recall_at_5 ?? "-")}</td>
                      <td>{String(r.mrr ?? "-")}</td>
                      <td>{String(r.p95_latency_ms ?? "-")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            </div>
          )}
        </div>
      )}

      {(sourceModal || sourceLoading) && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          onClick={() => setSourceModal(null)}
        >
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
              <h3 style={{ margin: 0 }}>
                {sourceLoading ? "Loading source..." : `Source: ${sourceModal?.evidence_id}`}
              </h3>
              <button className="danger" type="button" onClick={() => setSourceModal(null)}>
                Close
              </button>
            </div>
            {sourceModal && (
              <>
                <p className="meta">
                  {sourceModal.company} · {sourceModal.fiscal_year} ·{" "}
                  {sourceModal.reporting_basis} · PDF p.{sourceModal.pdf_page_index}
                  {sourceModal.printed_page
                    ? ` (printed p.${sourceModal.printed_page})`
                    : ""} · {sourceModal.currency}/{sourceModal.scale_unit}
                </p>
                <div className="pre">{sourceModal.text}</div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
