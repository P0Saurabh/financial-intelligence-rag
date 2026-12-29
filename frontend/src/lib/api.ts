export const API_BASE = process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:8000";

const KEYS = { workspace: "omnifex-key", operator: "omnifex-admin-key", session: "omnifex-session" } as const;

function stored(name: keyof typeof KEYS) {
  try { return sessionStorage.getItem(KEYS[name]); } catch { return null; }
}
function store(name: keyof typeof KEYS, value: string) {
  try {
    if (value) sessionStorage.setItem(KEYS[name], value);
    else sessionStorage.removeItem(KEYS[name]);
  } catch { /* storage blocked: the key lasts for this request only */ }
}
export const hasApiKey = () => !!stored("workspace");
export const setApiKey = (key: string) => store("workspace", key);
export const setAdminKey = (key: string) => store("operator", key);
export const clearSession = () => store("session", "");

export class ApiError extends Error {
  /** 0 when the service could not be reached. */
  constructor(message: string, readonly status: number) { super(message); }
}
export const messageOf = (e: unknown, fallback = "Something went wrong.") => (e instanceof Error && e.message ? e.message : fallback);

/** FastAPI sends a sentence for its own errors and a list for validation errors. */
function detailOf(body: unknown, status: number) {
  const detail = (body as { detail?: unknown } | null)?.detail;
  if (typeof detail === "string" && status !== 503) return detail;
  if (Array.isArray(detail) && typeof detail[0]?.msg === "string") {
    const field = Array.isArray(detail[0].loc) ? String(detail[0].loc.at(-1)).replaceAll("_", " ") : "";
    return `${field ? `${field[0].toUpperCase()}${field.slice(1)}: ` : ""}${detail[0].msg}.`;
  }
  if (status === 503) return "The service is busy. Try again in a few seconds.";
  if (status === 429) return "Too many requests. Wait a moment, then try again.";
  return `The service refused the request (${status}).`;
}

async function fetchFrom(path: string, init: RequestInit, operator: boolean): Promise<Response> {
  const headers = new Headers(init.headers);
  if (operator) {
    const key = stored("operator");
    if (key) headers.set("X-Admin-Key", key);
  } else {
    const [key, token] = [stored("workspace"), stored("session")];
    if (key) headers.set("X-API-Key", key);
    if (token) headers.set("Authorization", `Bearer ${token}`);
  }
  let res: Response;
  try {
    res = await fetch(API_BASE + path, { cache: "no-store", ...init, headers });
  } catch {
    throw new ApiError(`The research service at ${API_BASE} is not responding.`, 0);
  }
  if (!res.ok) throw new ApiError(detailOf(await res.json().catch(() => null), res.status), res.status);
  return res;
}
async function request<T>(path: string, init: RequestInit = {}, operator = false): Promise<T> {
  return await (await fetchFrom(path, init, operator)).json().catch(() => null) as T;
}
const send = (method: string, body: unknown): RequestInit => ({
  method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
});

export type ReportingBasis = "consolidated" | "standalone" | "unknown";
export type VerificationLabel = "supported" | "conflicting" | "insufficient" | "noncomparable";

export interface HealthResponse {
  status: string; app_version: string; document_count: number;
  admin_enabled: boolean; auth_required: boolean; saas_mode: boolean; public_demo: boolean;
}
export interface DocumentMetadata {
  document_id: string; company: string; ticker: string; fiscal_year: string; reporting_basis: ReportingBasis;
  currency: string; scale_unit: string; filename: string; sha256_checksum: string; parser_version: string;
  page_count: number; created_at: string;
}
export interface ChunkEvidence {
  evidence_id: string; document_id: string; company: string; fiscal_year: string; reporting_basis: ReportingBasis;
  currency: string; scale_unit: string; pdf_page_index: number; printed_page: string | null;
  section: string; chunk_type: string; text: string;
}
export interface Fact {
  fact_id: string; company: string; fiscal_year: string; metric: string; value: string; currency: string;
  scale_unit: string; reporting_basis: ReportingBasis; evidence_id: string;
}
export interface CalculationOperand {
  name: string; raw_value: string; currency: string; scale_unit: string; company: string; fiscal_year: string;
  evidence_id: string;
}
export interface CalculationTrace {
  formula_name: string; expression: string; result: string | null; unit: string;
  operands: CalculationOperand[]; error: string | null; comparable: boolean;
}
export interface ResearchQueryResponse {
  research_id: string; question: string; answer: string; verification_label: VerificationLabel;
  /** Missing from research saved before the service returned them. */
  facts?: Fact[];
  citations: ChunkEvidence[]; calculations: CalculationTrace[]; abstained: boolean; warnings: string[];
}
export interface CompareCell { value: string; currency: string; scale_unit: string; evidence_id: string }
export interface CompareRow { company: string; fiscal_year: string; reporting_basis: string; [metric: string]: string | CompareCell | null }
export interface CompareResponse {
  research_id: string; companies: string[]; fiscal_years: string[]; metrics: string[];
  rows: CompareRow[]; missing_data: string[]; missing_reasons?: string[]; warnings: string[];
}
export interface AdminOverview {
  document_count: number; chunk_count: number; fact_count: number; pending_review: number; retrieval: string;
  langgraph_enabled: boolean; operator_key_required: boolean; public_demo: boolean; saas_mode: boolean;
}
export interface Account { id: string; email: string; workspace: string; active: number; queries: number }
export interface PendingFact { fact: Fact; source: ChunkEvidence | null; filename: string | null; original_stored: boolean }
export interface EvaluationRun {
  run_id: string; version: string; track: string; num_examples: number; recall_at_5: number; mrr: number; p95_latency_ms: number;
}

export const fetchHealth = () => request<HealthResponse>("/api/health");
export const fetchDocuments = (operator = false) => request<DocumentMetadata[]>("/api/documents", {}, operator);
export const uploadDocument = (form: FormData, operator: boolean) =>
  request<DocumentMetadata>("/api/documents/upload", { method: "POST", body: form }, operator);
export const deleteDocument = (id: string, operator: boolean) =>
  request<unknown>(`/api/documents/${encodeURIComponent(id)}`, { method: "DELETE" }, operator);
export const runResearchQuery = (question: string) =>
  request<ResearchQueryResponse>("/api/research/query", send("POST", { question, version: "V4", use_llm: false }));
export const fetchResearchRuns = () => request<ResearchQueryResponse[]>("/api/research/runs");
export const fetchResearchRun = (id: string) => request<ResearchQueryResponse>(`/api/research/${encodeURIComponent(id)}`);
export const runCompare = (body: { companies: string[]; fiscal_years: string[]; metrics: string[]; reporting_basis: ReportingBasis }) =>
  request<CompareResponse>("/api/research/compare", send("POST", body));
export const fetchSourceEvidence = (id: string) => request<ChunkEvidence>(`/api/sources/${encodeURIComponent(id)}`);

export async function loginAccount(email: string, password: string) {
  store("session", (await request<{ token: string }>("/api/auth/login", send("POST", { email, password }))).token);
}
export async function logoutAccount() {
  try { await request("/api/auth/logout", { method: "POST" }); } finally { clearSession(); }
}
export async function changePassword(current_password: string, new_password: string) {
  await request("/api/auth/password", send("POST", { current_password, new_password }));
  clearSession();
}
export const fetchAccount = () => request<Account>("/api/auth/me");

export const fetchAdminOverview = () => request<AdminOverview>("/api/admin/overview", {}, true);
export const fetchEvaluationResults = () => request<{ results: EvaluationRun[] }>("/api/evaluation/results", {}, true);
export const fetchAccounts = () => request<Account[]>("/api/admin/accounts", {}, true);
export const createAccount = (email: string, workspace: string, password: string) =>
  request<Account>("/api/admin/accounts", send("POST", { email, workspace, password }), true);
export const toggleAccount = (id: string, active: boolean) =>
  request<Account>(`/api/admin/accounts/${encodeURIComponent(id)}`, send("PATCH", { active }), true);
export const fetchPendingFacts = () => request<PendingFact[]>("/api/admin/facts/pending", {}, true);
export const reviewFact = (id: string, approved: boolean) =>
  request<unknown>(`/api/admin/facts/${encodeURIComponent(id)}/review`, send("POST", { approved, source_checked: approved }), true);
export const restoreFact = (id: string) =>
  request<unknown>(`/api/admin/facts/${encodeURIComponent(id)}/restore`, { method: "POST" }, true);
/** The key travels in a header, so the file is fetched here and not linked to. */
export const fetchOriginal = async (documentId: string) =>
  (await fetchFrom(`/api/admin/documents/${encodeURIComponent(documentId)}/file`, {}, true)).blob();
