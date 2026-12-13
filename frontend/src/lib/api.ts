export const API_BASE =
  process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:8000";

export type RagVersion = "V1" | "V2" | "V3" | "V4";
export type ReportingBasis = "consolidated" | "standalone" | "unknown";
export type VerificationLabel =
  | "supported"
  | "conflicting"
  | "insufficient"
  | "noncomparable";

export interface HealthResponse {
  status: string;
  app_version: string;
  ollama_configured_model: string;
  embedding_model: string;
  reranker_model: string;
  qdrant_mode: string;
  database_ready: boolean;
  document_count: number;
}

export interface DocumentMetadata {
  document_id: string;
  company: string;
  ticker: string;
  fiscal_year: string;
  reporting_basis: ReportingBasis;
  currency: string;
  scale_unit: string;
  filename: string;
  sha256_checksum: string;
  parser_version: string;
  page_count: number;
  created_at: string;
}

export interface ChunkEvidence {
  evidence_id: string;
  document_id: string;
  company: string;
  fiscal_year: string;
  reporting_basis: ReportingBasis;
  currency: string;
  scale_unit: string;
  pdf_page_index: number;
  printed_page: string | null;
  section: string;
  chunk_type: string;
  text: string;
  score: number | null;
}

export interface CalculationOperand {
  name: string;
  value: string;
  raw_value: string;
  currency: string;
  scale_unit: string;
  normalized_unit: string;
  company: string;
  fiscal_year: string;
  reporting_basis: ReportingBasis;
  evidence_id: string;
}

export interface CalculationTrace {
  formula_name: string;
  expression: string;
  result: string | null;
  unit: string;
  operands: CalculationOperand[];
  error: string | null;
  comparable: boolean;
}

export interface ResearchQueryResponse {
  research_id: string;
  version: RagVersion;
  question: string;
  intent: string;
  subqueries: string[];
  answer: string;
  verification_label: VerificationLabel;
  citations: ChunkEvidence[];
  calculations: CalculationTrace[];
  retry_count: number;
  abstained: boolean;
  warnings: string[];
  latency_ms: number;
}

export interface CompareResponse {
  research_id: string;
  companies: string[];
  fiscal_years: string[];
  metrics: string[];
  rows: Array<Record<string, unknown>>;
  missing_data: string[];
  warnings: string[];
}

export async function fetchHealth(): Promise<HealthResponse> {
  const res = await fetch(`${API_BASE}/api/health`, { cache: "no-store" });
  if (!res.ok) throw new Error(`Health check failed (${res.status})`);
  return res.json();
}

export async function fetchDocuments(): Promise<DocumentMetadata[]> {
  const res = await fetch(`${API_BASE}/api/documents`, { cache: "no-store" });
  if (!res.ok) throw new Error(`Failed to load documents (${res.status})`);
  return res.json();
}

export async function uploadDocument(formData: FormData): Promise<DocumentMetadata> {
  const res = await fetch(`${API_BASE}/api/documents/upload`, {
    method: "POST",
    body: formData,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }));
    throw new Error(err.detail ?? "Upload failed");
  }
  return res.json();
}

export async function deleteDocument(docId: string): Promise<void> {
  const res = await fetch(`${API_BASE}/api/documents/${docId}`, {
    method: "DELETE",
  });
  if (!res.ok) throw new Error(`Delete failed (${res.status})`);
}

export async function runResearchQuery(payload: {
  question: string;
  version: RagVersion;
  companies?: string[];
  fiscal_years?: string[];
  use_llm?: boolean;
}): Promise<ResearchQueryResponse> {
  const res = await fetch(`${API_BASE}/api/research/query`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }));
    throw new Error(err.detail ?? "Query failed");
  }
  return res.json();
}

export async function runCompare(payload: {
  companies: string[];
  fiscal_years: string[];
  metrics: string[];
  reporting_basis: ReportingBasis;
}): Promise<CompareResponse> {
  const res = await fetch(`${API_BASE}/api/research/compare`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(`Comparison failed (${res.status})`);
  return res.json();
}

export async function fetchEvaluationResults(): Promise<{
  results: Array<Record<string, unknown>>;
  note?: string;
}> {
  const res = await fetch(`${API_BASE}/api/evaluation/results`, {
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Failed to fetch eval results (${res.status})`);
  return res.json();
}

export async function fetchSourceEvidence(
  evidenceId: string
): Promise<ChunkEvidence> {
  const res = await fetch(
    `${API_BASE}/api/sources/${encodeURIComponent(evidenceId)}`,
    { cache: "no-store" }
  );
  if (!res.ok) throw new Error(`Failed to load source (${res.status})`);
  return res.json();
}
