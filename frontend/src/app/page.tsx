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

type Tab = "query" | "compare" | "documents" | "evaluation";

const QUICK_PROMPTS = [
  "Who are you?",
  "TCS consolidated revenue FY2026",
  "Wipro operating margin FY2026",
  "Compare TCS and Wipro revenue FY2026",
];

function highlightText(text: string, query: string) {
  const terms = query
    .split(/[^a-zA-Z0-9]+/)
    .filter((t) => t.length >= 3)
    .slice(0, 8);
  if (terms.length === 0) return text;
  const escaped = terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const regex = new RegExp(`(${escaped.join("|")})`, "gi");
  const testRegex = new RegExp(`^(?:${escaped.join("|")})$`, "i");
  return text.split(regex).map((part, idx) =>
    testRegex.test(part) ? (
      <mark className="hl" key={idx}>
        {part}
      </mark>
    ) : (
      part
    )
  );
}

export default function HomePage() {
  const [tab, setTab] = useState<Tab>("query");
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);

  // Query state
  const [question, setQuestion] = useState("TCS consolidated revenue FY2026");
  const [version, setVersion] = useState<RagVersion>("V4");
  const [companiesInput, setCompaniesInput] = useState("");
  const [yearsInput, setYearsInput] = useState("");
  const [useLlm, setUseLlm] = useState(false);
  const [queryLoading, setQueryLoading] = useState(false);
  const [queryError, setQueryError] = useState<string | null>(null);
  const [queryResult, setQueryResult] = useState<ResearchQueryResponse | null>(null);

  // Compare state
  const [cmpCompanies, setCmpCompanies] = useState("TCS, Wipro");
  const [cmpYears, setCmpYears] = useState("FY2026");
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
  const [uploadYear, setUploadYear] = useState("FY2026");
  const [uploadBasis, setUploadBasis] = useState<ReportingBasis>("consolidated");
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

  useEffect(() => {
    fetchHealth()
      .then(setHealth)
      .catch((e: Error) => setHealthError(e.message));
    loadDocs();
    loadEval();
  }, []);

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
      setEvalError(e instanceof Error ? e.message : "Failed to load evaluation results");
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
    setUploadStatus("Validating and uploading...");
    try {
      const fd = new FormData();
      fd.append("file", uploadFile);
      fd.append("company", uploadCompany);
      fd.append("fiscal_year", uploadYear);
      fd.append("reporting_basis", uploadBasis);
      const doc = await uploadDocument(fd);
      setUploadStatus(`Indexed ${doc.filename} (${doc.document_id})`);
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

  const latestRecall =
    evalData && evalData.results.length > 0
      ? Number(
          evalData.results[evalData.results.length - 1].recall_at_5 ?? 0
        ).toFixed(4)
      : "—";

  return (
    <div className="shell">
      <aside className="sidebar">
        <div>
          <div className="brand">
            <div className="brand-mark">OX</div>
            <div>
              <span className="brand-name">Omnifex AI</span>
              <span className="brand-sub">Financial Intelligence</span>
            </div>
          </div>

          <nav className="nav-list" aria-label="Primary navigation">
            {(
              [
                ["query", "Research Query"],
                ["compare", "Company Compare"],
                ["documents", "Filings Library"],
                ["evaluation", "Benchmarks"],
              ] as Array<[Tab, string]>
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                className={`nav-item ${tab === key ? "active" : ""}`}
                onClick={() => setTab(key)}
              >
                {label}
              </button>
            ))}
          </nav>
        </div>

        <div className="sidebar-footer">
          <div className="status-row">
            <span className={`dot ${health ? "ok" : healthError ? "err" : ""}`} />
            <span>
              {health
                ? "Omnifex AI Online"
                : healthError
                ? "Engine Offline"
                : "Connecting…"}
            </span>
          </div>
          <div className="mono" style={{ fontSize: 11 }}>
            {health ? `${health.document_count} indexed filings` : "Local mode"}
          </div>
          <p style={{ margin: "10px 0 0", fontSize: 11, lineHeight: 1.4 }}>
            Evidence-verified research only. Not investment advice.
          </p>
        </div>
      </aside>

      <main className="main">
        <header className="page-header">
          <div>
            <h1>
              {tab === "query"
                ? "Research Query"
                : tab === "compare"
                ? "Company Comparison"
                : tab === "documents"
                ? "Filings Library"
                : "Evaluation Benchmarks"}
            </h1>
            <p>
              {tab === "query"
                ? "Ask Omnifex AI about official filings with page-level provenance and deterministic Decimal math."
                : tab === "compare"
                ? "Side-by-side metrics normalized across units and reporting bases."
                : tab === "documents"
                ? "Manage verified PDF filings, checksums, and ingestion metadata."
                : "Honest measured retrieval performance from evaluation/results/."}
            </p>
          </div>
          <span className="badge supported">OMNIFEX AI · v{health?.app_version ?? "0.1.0"}</span>
        </header>

        <section className="kpi-strip" aria-label="Workspace metrics">
          <div className="kpi">
            <div className="kpi-label">Indexed Filings</div>
            <div className="kpi-value">{health ? health.document_count : "—"}</div>
          </div>
          <div className="kpi">
            <div className="kpi-label">Pipeline Mode</div>
            <div className="kpi-value" style={{ fontSize: 15, paddingTop: 5 }}>
              {version}
            </div>
          </div>
          <div className="kpi">
            <div className="kpi-label">Latest Recall@5</div>
            <div className="kpi-value">{latestRecall}</div>
          </div>
          <div className="kpi">
            <div className="kpi-label">Math Engine</div>
            <div className="kpi-value" style={{ fontSize: 15, paddingTop: 5 }}>
              Decimal Exact
            </div>
          </div>
        </section>

        {tab === "query" && (
          <>
            <form className="card" onSubmit={handleQuery}>
              <h2>Ask Omnifex AI</h2>
              <label htmlFor="question">Research Question</label>
              <textarea
                id="question"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                required
              />
              <div className="chips" aria-label="Sample prompts">
                {QUICK_PROMPTS.map((p) => (
                  <button
                    key={p}
                    type="button"
                    className="chip"
                    onClick={() => setQuestion(p)}
                  >
                    {p}
                  </button>
                ))}
              </div>

              <div className="grid-2" style={{ marginTop: 14 }}>
                <div>
                  <label htmlFor="version">Retrieval Pipeline</label>
                  <select
                    id="version"
                    value={version}
                    onChange={(e) => setVersion(e.target.value as RagVersion)}
                  >
                    <option value="V1">V1 — BM25 Baseline</option>
                    <option value="V2">V2 — Hybrid RRF + IDF Reranker</option>
                    <option value="V3">V3 — Fact Extraction + Decimal</option>
                    <option value="V4">V4 — Bounded Verify & Abstain</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="companies">Company Filter (optional)</label>
                  <input
                    id="companies"
                    placeholder="TCS, Wipro"
                    value={companiesInput}
                    onChange={(e) => setCompaniesInput(e.target.value)}
                  />
                </div>
                <div>
                  <label htmlFor="years">Fiscal Year Filter (optional)</label>
                  <input
                    id="years"
                    placeholder="FY2026"
                    value={yearsInput}
                    onChange={(e) => setYearsInput(e.target.value)}
                  />
                </div>
              </div>

              <div className="form-actions">
                <label style={{ display: "flex", alignItems: "center", gap: 8, margin: 0 }}>
                  <input
                    type="checkbox"
                    checked={useLlm}
                    onChange={(e) => setUseLlm(e.target.checked)}
                    style={{ width: "auto" }}
                  />
                  Enable Omnifex AI generative synthesis
                </label>
                <button className="primary" type="submit" disabled={queryLoading}>
                  {queryLoading ? "Analyzing filings…" : "Run Research Query"}
                </button>
              </div>
              {queryError && <div className="error-box">{queryError}</div>}
            </form>

            {queryResult && (
              <div className="result-grid">
                <div className="card">
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      flexWrap: "wrap",
                      gap: 8,
                      marginBottom: 10,
                    }}
                  >
                    <h2 style={{ margin: 0 }}>Omnifex AI Answer</h2>
                    <span className={`badge ${queryResult.verification_label}`}>
                      {queryResult.verification_label.toUpperCase()}
                      {queryResult.abstained ? " · ABSTAINED" : ""}
                    </span>
                  </div>
                  <p className="meta mono">
                    Pipeline: {queryResult.version} · Intent: {queryResult.intent} ·
                    Retries: {queryResult.retry_count} · {queryResult.latency_ms} ms
                  </p>
                  <div className="answer-body">{queryResult.answer}</div>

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
                          <strong className="mono">{calc.formula_name}</strong>:{" "}
                          <span className="mono">{calc.expression}</span> ={" "}
                          <strong className="mono">
                            {calc.error
                              ? `ERROR (${calc.error})`
                              : `${calc.result} ${calc.unit}`}
                          </strong>
                          <div className="meta mono">
                            Sources:{" "}
                            {calc.operands.map((op) => op.evidence_id).join(", ") || "none"}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="card">
                  <h2>Cited Evidence ({queryResult.citations.length})</h2>
                  {queryResult.citations.length === 0 ? (
                    <p className="meta">No supporting excerpts retrieved for this query.</p>
                  ) : (
                    queryResult.citations.map((c) => (
                      <div className="evidence-item" key={c.evidence_id}>
                        <div
                          className="meta"
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                            gap: 6,
                          }}
                        >
                          <span className="mono">
                            {c.company} · {c.fiscal_year} · PDF p.{c.pdf_page_index}
                            {c.printed_page ? ` (p.${c.printed_page})` : ""}
                          </span>
                          <button
                            className="link-btn"
                            type="button"
                            onClick={() => openSource(c.evidence_id)}
                          >
                            Full source
                          </button>
                        </div>
                        <div className="meta">
                          {c.reporting_basis} · {c.currency}/{c.scale_unit}
                        </div>
                        <div>{highlightText(c.text.slice(0, 420), queryResult.question)}</div>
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
            <h2>Cross-Company Metrics</h2>
            <form onSubmit={handleCompare}>
              <div className="grid-2">
                <div>
                  <label htmlFor="cmp-companies">Companies</label>
                  <input
                    id="cmp-companies"
                    value={cmpCompanies}
                    onChange={(e) => setCmpCompanies(e.target.value)}
                  />
                </div>
                <div>
                  <label htmlFor="cmp-years">Fiscal Years</label>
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
              <div className="form-actions">
                <span className="meta">
                  Units are never silently mixed across currencies.
                </span>
                <button className="primary" type="submit" disabled={cmpLoading}>
                  {cmpLoading ? "Comparing…" : "Run Comparison"}
                </button>
              </div>
            </form>
            {cmpError && <div className="error-box">{cmpError}</div>}
            {cmpResult && (
              <div className="table-wrap" style={{ marginTop: 16 }}>
                <table>
                  <thead>
                    <tr>
                      <th>Company</th>
                      <th>FY</th>
                      <th>Basis</th>
                      {cmpResult.metrics.map((m) => (
                        <th key={m}>{m.replace("_", " ")}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {cmpResult.rows.map((row, idx) => (
                      <tr key={idx}>
                        <td>
                          <strong>{String(row.company)}</strong>
                        </td>
                        <td className="num">{String(row.fiscal_year)}</td>
                        <td>{String(row.reporting_basis)}</td>
                        {cmpResult.metrics.map((m) => {
                          const cell = row[m] as
                            | { value: string; currency: string; scale_unit: string }
                            | null;
                          return (
                            <td key={m} className="num">
                              {cell
                                ? `${cell.value} ${cell.currency} ${cell.scale_unit}`
                                : "—"}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
                {cmpResult.missing_data.length > 0 && (
                  <div className="warn-box">
                    Missing structured facts: {cmpResult.missing_data.join(", ")}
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
              <div className="form-actions">
                <span className="meta">{uploadStatus ?? "Validated with SHA-256 deduplication."}</span>
                <button className="primary" type="submit">
                  Validate & Upload
                </button>
              </div>
              {docsError && <div className="error-box">{docsError}</div>}
            </form>

            <div className="card">
              <h2>Indexed Filings ({docs.length})</h2>
              {docsLoading ? (
                <p className="meta">Loading filings…</p>
              ) : docs.length === 0 ? (
                <p className="meta">No filings indexed yet.</p>
              ) : (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Company</th>
                        <th>FY</th>
                        <th>Basis</th>
                        <th>Filename</th>
                        <th>SHA-256</th>
                        <th>Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {docs.map((d) => (
                        <tr key={d.document_id}>
                          <td>
                            <strong>{d.company}</strong>
                          </td>
                          <td className="num">{d.fiscal_year}</td>
                          <td>{d.reporting_basis}</td>
                          <td className="mono">{d.filename}</td>
                          <td className="num">{d.sha256_checksum.slice(0, 12)}…</td>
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
            <h2>Retrieval Benchmark Runs</h2>
            <p className="meta">
              Genuine measured outputs from <code>evaluation/results/</code> — zero
              fabricated scores.
            </p>
            {evalError && <div className="error-box">{evalError}</div>}
            {!evalData || evalData.results.length === 0 ? (
              <div className="warn-box">
                {evalData?.note ?? "No evaluation runs recorded yet."}
              </div>
            ) : (
              <>
                <div style={{ marginTop: 14, marginBottom: 18 }}>
                  <h3>Recall@5 by Run</h3>
                  {evalData.results.map((r, i) => {
                    const recall = Number(r.recall_at_5 ?? 0);
                    const pct = Math.max(0, Math.min(100, recall * 100));
                    return (
                      <div className="chart-row" key={`bar-${i}`}>
                        <span className="mono">
                          {String(r.version ?? "-")} · {String(r.run_id ?? "").slice(-7)}
                        </span>
                        <div className="chart-track">
                          <div className="chart-bar" style={{ width: `${pct}%` }} />
                        </div>
                        <span className="mono" style={{ textAlign: "right" }}>
                          {recall.toFixed(4)}
                        </span>
                      </div>
                    );
                  })}
                </div>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Run ID</th>
                        <th>Version</th>
                        <th>Track</th>
                        <th>Examples</th>
                        <th>Recall@5</th>
                        <th>MRR</th>
                        <th>p95 (ms)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {evalData.results.map((r, i) => (
                        <tr key={i}>
                          <td className="mono">{String(r.run_id ?? "—")}</td>
                          <td>
                            <span className="badge">{String(r.version ?? "—")}</span>
                          </td>
                          <td>{String(r.track ?? "—")}</td>
                          <td className="num">{String(r.num_examples ?? "—")}</td>
                          <td className="num">{String(r.recall_at_5 ?? "—")}</td>
                          <td className="num">{String(r.mrr ?? "—")}</td>
                          <td className="num">{String(r.p95_latency_ms ?? "—")}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        )}
      </main>

      {(sourceModal || sourceLoading) && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          onClick={() => setSourceModal(null)}
        >
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: 12,
                marginBottom: 8,
              }}
            >
              <h3 style={{ margin: 0 }} className="mono">
                {sourceLoading ? "Loading source…" : sourceModal?.evidence_id}
              </h3>
              <button className="ghost" type="button" onClick={() => setSourceModal(null)}>
                Close
              </button>
            </div>
            {sourceModal && (
              <>
                <p className="meta mono">
                  {sourceModal.company} · {sourceModal.fiscal_year} ·{" "}
                  {sourceModal.reporting_basis} · PDF p.{sourceModal.pdf_page_index}
                  {sourceModal.printed_page
                    ? ` (printed p.${sourceModal.printed_page})`
                    : ""} · {sourceModal.currency}/{sourceModal.scale_unit}
                </p>
                <div className="pre-mono">{sourceModal.text}</div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
