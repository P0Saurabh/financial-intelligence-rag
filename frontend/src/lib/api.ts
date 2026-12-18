export const API_BASE =
  process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:8000";

export function setApiKey(key: string) {
  if (typeof window !== "undefined") {
    if (key) sessionStorage.setItem("omnifex-key", key);
    else sessionStorage.removeItem("omnifex-key");
  }
}

export function setAdminKey(key: string) {
  if (typeof window !== "undefined") {
    if (key) sessionStorage.setItem("omnifex-admin-key", key);
    else sessionStorage.removeItem("omnifex-admin-key");
  }
}
function apiFetch(url: string, init: RequestInit = {}, operator = false) {
  const headers = new Headers(init.headers);
  const key = typeof window !== "undefined" ? sessionStorage.getItem("omnifex-key") : null;
  if (key && !operator) headers.set("X-API-Key", key);
  const token = !operator && typeof window !== "undefined" ? sessionStorage.getItem("omnifex-session") : null;
  if (token) headers.set("Authorization", `Bearer ${token}`);
  const admin = operator && typeof window !== "undefined" ? sessionStorage.getItem("omnifex-admin-key") : null;
  if (admin) headers.set("X-Admin-Key", admin);
  return fetch(url, { ...init, headers });
}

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
  admin_enabled: boolean;
  auth_required: boolean;
  saas_mode: boolean;
  dense_enabled: boolean;
  langgraph_enabled: boolean;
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
  const res = await apiFetch(`${API_BASE}/api/health`, { cache: "no-store" });
  if (!res.ok) throw new Error(`Health check failed (${res.status})`);
  return res.json();
}

export async function fetchDocuments(operator = false): Promise<DocumentMetadata[]> {
  const res = await apiFetch(`${API_BASE}/api/documents`, { cache: "no-store" }, operator);
  if (!res.ok) throw new Error(`Failed to load documents (${res.status})`);
  return res.json();
}

export async function uploadDocument(formData: FormData, operator = true): Promise<DocumentMetadata> {
  const res = await apiFetch(`${API_BASE}/api/documents/upload`, {
    method: "POST",
    body: formData,
  }, operator);
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }));
    throw new Error(err.detail ?? "Upload failed");
  }
  return res.json();
}

export async function deleteDocument(docId: string, operator = true): Promise<void> {
  const res = await apiFetch(`${API_BASE}/api/documents/${docId}`, {
    method: "DELETE",
  }, operator);
  if (!res.ok) throw new Error(`Delete failed (${res.status})`);
}

export async function runResearchQuery(payload: {
  question: string;
  version: RagVersion;
  companies?: string[];
  fiscal_years?: string[];
  use_llm?: boolean;
}): Promise<ResearchQueryResponse> {
  const res = await apiFetch(`${API_BASE}/api/research/query`, {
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
  const res = await apiFetch(`${API_BASE}/api/research/compare`, {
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
  const res = await apiFetch(`${API_BASE}/api/evaluation/results`, {
    cache: "no-store",
  }, true);
  if (!res.ok) throw new Error(`Failed to fetch eval results (${res.status})`);
  return res.json();
}

export async function fetchSourceEvidence(
  evidenceId: string
): Promise<ChunkEvidence> {
  const res = await apiFetch(
    `${API_BASE}/api/sources/${encodeURIComponent(evidenceId)}`,
    { cache: "no-store" }
  );
  if (!res.ok) throw new Error(`Failed to load source (${res.status})`);
  return res.json();
}

export interface AdminOverview { document_count: number; chunk_count: number; fact_count: number; pending_review: number; retrieval: string; langgraph_enabled: boolean; operator_key_required: boolean; public_demo: boolean; saas_mode: boolean }
export async function fetchAdminOverview(): Promise<AdminOverview> {
  const res = await apiFetch(`${API_BASE}/api/admin/overview`, {cache:"no-store"}, true);
  if (!res.ok) throw new Error(res.status === 403 || res.status === 401 ? "Operator access is restricted. Enter the administrator key." : `Connection failed (${res.status})`);
  return res.json();
}

export interface Account { id:string; email:string; workspace:string; active:number; queries:number; created_at:string }
async function requestJson<T>(path:string, init:RequestInit={}, operator=false):Promise<T>{
  const res=await apiFetch(API_BASE+path,init,operator);
  if(!res.ok){const data=await res.json().catch(()=>({}));throw new Error(typeof data.detail==="string"?data.detail:`Request failed (${res.status})`);}
  return res.json();
}
function jsonBody(method:string, body:unknown):RequestInit {return {method,headers:{"Content-Type":"application/json"},body:JSON.stringify(body)};}
export async function loginAccount(email:string,password:string){const result=await requestJson<{token:string}>("/api/auth/login",jsonBody("POST",{email,password}));sessionStorage.setItem("omnifex-session",result.token);}
export async function logoutAccount(){try{await requestJson("/api/auth/logout",{method:"POST"});}finally{sessionStorage.removeItem("omnifex-session");}}
export const fetchAccount=()=>requestJson<Account>("/api/auth/me");
export const fetchAccounts=()=>requestJson<Account[]>("/api/admin/accounts",{},true);
export const createAccount=(email:string,workspace:string,password:string)=>requestJson<Account>("/api/admin/accounts",jsonBody("POST",{email,workspace,password}),true);
export const toggleAccount=(id:string,active:boolean)=>requestJson<Account>("/api/admin/accounts/"+encodeURIComponent(id),jsonBody("PATCH",{active}),true);
export const fetchResearchRuns=()=>requestJson<ResearchQueryResponse[]>("/api/research/runs");

export interface PendingFact {fact:{fact_id:string;company:string;fiscal_year:string;metric:string;value:string;currency:string;scale_unit:string;reporting_basis:string;evidence_id:string};source:ChunkEvidence|null}
export const fetchPendingFacts=()=>requestJson<PendingFact[]>("/api/admin/facts/pending",{},true);
export const reviewFact=(id:string,approved:boolean,source_checked:boolean)=>requestJson("/api/admin/facts/"+encodeURIComponent(id)+"/review",jsonBody("POST",{approved,source_checked}),true);

export async function changePassword(current_password:string,new_password:string){await requestJson("/api/auth/password",jsonBody("POST",{current_password,new_password}));sessionStorage.removeItem("omnifex-session");}
