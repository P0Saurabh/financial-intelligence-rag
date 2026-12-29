"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  ApiError, createAccount, fetchAccounts, fetchAdminOverview, fetchDocuments, fetchEvaluationResults, fetchOriginal, fetchPendingFacts, messageOf, restoreFact,
  reviewFact, setAdminKey, toggleAccount, type Account, type AdminOverview, type DocumentMetadata, type EvaluationRun, type PendingFact,
} from "@/lib/api";
import { amount, corpus, label, page } from "@/lib/format";
import { Filings } from "@/components/library";
import { PageHead, Shell, useView } from "@/components/shell";
import { Alert, Brand, Confirm, Scroll } from "@/components/ui";

const VIEWS = ["overview", "filings", "review", "evaluation", "accounts"] as const;
type View = (typeof VIEWS)[number];
const customerUrl = process.env.NEXT_PUBLIC_CUSTOMER_URL ?? "/";
const count = (n: number) => n.toLocaleString("en-US");
const percent = (n: number) => `${(n * 100).toFixed(2)}%`;
/** Run IDs look like "V4_20261218T144259Z". */
const ran = (r: EvaluationRun) => {
  const m = /_(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)/.exec(r.run_id);
  return m ? `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]} UTC` : r.run_id;
};

interface Data { docs: DocumentMetadata[]; runs: EvaluationRun[]; pending: PendingFact[]; accounts: Account[] }
const EMPTY: Data = { docs: [], runs: [], pending: [], accounts: [] };

function Gate({ error, busy, onKey }: { error: ApiError | null; busy: boolean; onKey: (key: string) => void }) {
  const offline = error?.status === 0;
  return (
    <main className="gate">
      <div className="gate-intro"><Brand note="Operator console" /><h1>Run the library behind the answers.</h1><p>Add filings, check extracted figures and manage workspaces.</p></div>
      <form className="gate-form" onSubmit={(e) => { e.preventDefault(); onKey(String(new FormData(e.currentTarget).get("key")).trim()); }}>
        <h2>Operator access</h2>
        {error && (offline || error.status !== 403) && <Alert>{error.message}</Alert>}
        {error && !offline && error.status === 403 && <p className="muted">{error.message}</p>}
        <label>Operator key<input name="key" type="password" autoComplete="off" required={!offline} /></label>
        <button className="btn primary" disabled={busy}>{busy ? "Connecting…" : offline ? "Try again" : "Connect"}</button>
        <p><a href={customerUrl}>Back to the workspace</a></p>
      </form>
    </main>
  );
}

function Review({ pending, total, onDone }: { pending: PendingFact[]; total: number; onDone: () => Promise<void> }) {
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [status, setStatus] = useState<{ text: string; undo?: PendingFact } | null>(null);
  async function original(p: PendingFact) {
    // Opened before the file is fetched, because browsers block a window that opens later.
    const tab = window.open("", "_blank");
    setError("");
    try {
      const url = URL.createObjectURL(await fetchOriginal(p.source!.document_id));
      if (tab) tab.location.href = `${url}#page=${p.source!.pdf_page_index + 1}`;
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (e) { tab?.close(); setError(messageOf(e)); }
  }
  async function undo(p: PendingFact) {
    setBusy(p.fact.fact_id);
    setError("");
    try {
      await restoreFact(p.fact.fact_id);
      setStatus({ text: `Waiting for review again: ${named(p)}.` });
      await onDone();
    } catch (e) { setError(messageOf(e)); } finally { setBusy(""); }
  }
  const named = ({ fact: f }: PendingFact) => `${f.company} ${f.fiscal_year} ${label(f.metric).toLowerCase()}`;
  async function decide(p: PendingFact, approved: boolean) {
    setBusy(p.fact.fact_id);
    setError("");
    try {
      await reviewFact(p.fact.fact_id, approved);
      setStatus({ text: `${approved ? "Approved" : "Rejected"}: ${named(p)}.`, undo: p });
      setChecked((old) => new Set([...old].filter((id) => id !== p.fact.fact_id)));
      await onDone();
    } catch (e) { setError(messageOf(e)); } finally { setBusy(""); }
  }
  return (
    <>
      <PageHead title="Review figures" lede="Figures read automatically from a filing. Answers use one only after you check it against the original." />
      {error && <Alert>{error}</Alert>}
      <div role="status">
        {status && <div className="notice good"><p>{status.text}</p>{status.undo && <button type="button" className="btn small" disabled={!!busy} onClick={() => void undo(status.undo!)}>Undo</button>}</div>}
      </div>
      {total > pending.length && <p className="muted">Showing {pending.length} of {count(total)} waiting.</p>}
      {!pending.length && <section className="empty"><h2>Nothing to review</h2><p>Figures read from new filings will appear here.</p></section>}
      <ul className="reviews">
        {pending.map((p) => {
          const { fact: f, source } = p;
          return (
            <li key={f.fact_id} className="card">
              <div className="split">
                <h2>{f.company}, {label(f.metric).toLowerCase()}, {f.fiscal_year}</h2>
                <p className="review-value">{amount(f.value, f.currency, f.scale_unit)}</p>
              </div>
              {source ? <><blockquote className="record">{source.text}</blockquote><p className="muted">{label(f.reporting_basis)}. {p.filename ? `${p.filename}, ` : ""}{page(source).replace(/^P(?=age)/, "p")}, {source.section}.</p>{p.original_stored ? <button type="button" className="btn small" onClick={() => void original(p)}>Open the original at PDF page {source.pdf_page_index + 1}</button> : <p className="muted">The original file is not stored here, so check your own copy.</p>}</> : <p className="muted">The passage this was read from is no longer stored, so it cannot be approved.</p>}
              <label className="check"><input type="checkbox" disabled={!source} checked={checked.has(f.fact_id)} onChange={(e) => setChecked((old) => { const next = new Set(old); if (e.target.checked) next.add(f.fact_id); else next.delete(f.fact_id); return next; })} />I checked the measure, amount, year, basis, currency and scale in the original filing.</label>
              <div className="actions">
                <button type="button" className="btn primary" disabled={!!busy || !checked.has(f.fact_id)} onClick={() => void decide(p, true)}>{busy === f.fact_id ? "Saving…" : "Approve"}</button>
                <button type="button" className="btn" disabled={!!busy} onClick={() => void decide(p, false)}>Reject</button>
              </div>
            </li>
          );
        })}
      </ul>
    </>
  );
}

function Accounts({ accounts, onDone }: { accounts: Account[]; onDone: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [disabling, setDisabling] = useState<Account | null>(null);
  async function act(work: () => Promise<unknown>, message: string) {
    setBusy(true);
    setError("");
    setStatus("");
    try { await work(); setStatus(message); await onDone(); return true; } catch (e) { setError(messageOf(e)); return false; } finally { setBusy(false); setDisabling(null); }
  }
  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    if (await act(() => createAccount(String(data.get("email")), String(data.get("workspace")), String(data.get("password"))), "Workspace created. Share the first password over a secure channel.")) form.reset();
  }
  return (
    <>
      <PageHead title="Workspaces" lede="Each customer has a separate library that other customers cannot open." />
      {error && <Alert>{error}</Alert>}
      {status && <div role="status" className="notice good"><p>{status}</p></div>}
      <form className="card" onSubmit={(e) => void create(e)}>
        <h2>New workspace</h2>
        <div className="fields">
          <label>Workspace name<input name="workspace" maxLength={100} required /></label>
          <label>Email address<input name="email" type="email" autoComplete="off" required /></label>
          <label>First password, at least 12 characters<input name="password" type="password" autoComplete="new-password" minLength={12} maxLength={128} required /></label>
        </div>
        <button className="btn primary" disabled={busy}>{busy ? "Working…" : "Create workspace"}</button>
      </form>
      {accounts.length > 0 ? (
        <Scroll label="Workspaces">
          <table>
            <thead><tr><th scope="col">Workspace</th><th scope="col">Email</th><th scope="col" className="num">Questions</th><th scope="col">Status</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {accounts.map((a) => (
                <tr key={a.id}>
                  <th scope="row">{a.workspace}</th><td>{a.email}</td><td className="num">{count(a.queries)}</td><td>{a.active ? "Active" : "Disabled"}</td>
                  <td className="num"><button type="button" className="linkish" disabled={busy} aria-label={`${a.active ? "Disable" : "Enable"} ${a.workspace}`} onClick={() => (a.active ? setDisabling(a) : void act(() => toggleAccount(a.id, true), `${a.workspace} is enabled.`))}>{a.active ? "Disable" : "Enable"}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Scroll>
      ) : <p>No workspaces yet.</p>}
      {disabling && (
        <Confirm title="Disable this workspace?" action="Disable" busy={busy} onClose={() => setDisabling(null)} onConfirm={() => void act(() => toggleAccount(disabling.id, false), `${disabling.workspace} is disabled.`)}>
          <p><strong>{disabling.workspace}</strong> will be signed out at once and cannot sign in until you enable it. Its data is kept.</p>
        </Confirm>
      )}
    </>
  );
}

function Evaluation({ runs }: { runs: EvaluationRun[] }) {
  return (
    <>
      <PageHead title="Retrieval evaluation" lede="How often the right passage is found. This does not measure whether answers are correct." />
      {runs.length ? (
        <>
          <p className="muted">Compare runs only when the corpus and question count are the same.</p>
          <Scroll label="Evaluation runs">
            <table>
              <thead><tr><th scope="col">Version</th><th scope="col" className="num">Recall@5</th><th scope="col">Corpus</th><th scope="col">Run</th><th scope="col" className="num">Questions</th><th scope="col" className="num">MRR</th><th scope="col" className="num">p95 latency</th></tr></thead>
              <tbody>
                {runs.map((r) => (
                  <tr key={r.run_id}><th scope="row">{r.version}</th><td className="num">{percent(r.recall_at_5)}</td><td>{corpus(r.track)}</td><td className="nowrap">{ran(r)}</td><td className="num">{r.num_examples}</td><td className="num">{Number(r.mrr).toFixed(4)}</td><td className="num">{r.p95_latency_ms} ms</td></tr>
                ))}
              </tbody>
            </table>
          </Scroll>
        </>
      ) : <section className="empty"><h2>No runs recorded</h2><p>Run <code>evaluation/experiments/runner.py</code> to add one.</p></section>}
    </>
  );
}

function Overview({ summary, runs, onView }: { summary: AdminOverview; runs: EvaluationRun[]; onView: (v: View) => void }) {
  const latest = runs.find((r) => r.version === "V4");
  return (
    <>
      <PageHead title="Overview" />
      {summary.pending_review > 0 && (
        <div className="notice">
          <p><strong>{count(summary.pending_review)} {summary.pending_review === 1 ? "figure is" : "figures are"} waiting for review.</strong> Answers do not use {summary.pending_review === 1 ? "it" : "them"} yet.</p>
          <button type="button" className="btn small" onClick={() => onView("review")}>Review figures</button>
        </div>
      )}
      <dl className="stats">
        <div><dt>Documents</dt><dd>{count(summary.document_count)}</dd></div>
        <div><dt>Searchable passages</dt><dd>{count(summary.chunk_count)}</dd></div>
        <div><dt>Stored figures</dt><dd>{count(summary.fact_count)}</dd></div>
      </dl>
      <div className="home-grid">
        <section aria-labelledby="config">
          <h2 id="config">Configuration</h2>
          <dl className="pairs">
            <dt>Retrieval</dt><dd>{summary.retrieval}</dd>
            <dt>LangGraph</dt><dd>{summary.langgraph_enabled ? "On" : "Off"}</dd>
            <dt>Operator key</dt><dd>{summary.operator_key_required ? "Required" : "Not set. Anyone who can reach this service can use the console."}</dd>
            <dt>Access</dt><dd>{summary.saas_mode ? "Separate customer workspaces" : summary.public_demo ? "Public, read only" : "Single private workspace"}</dd>
          </dl>
        </section>
        <section aria-labelledby="latest">
          <h2 id="latest">Latest retrieval run</h2>
          {latest ? (
            <><p className="key"><b>{percent(latest.recall_at_5)}</b><span>Recall@5: how often the right passage is among the first five. {latest.num_examples} questions, {corpus(latest.track)}. {ran(latest)}</span></p><button type="button" className="linkish" onClick={() => onView("evaluation")}>See every run</button></>
          ) : <p className="muted">No run is recorded for the current version.</p>}
        </section>
      </div>
    </>
  );
}

export default function AdminPage() {
  const [view, go] = useView(VIEWS);
  const [summary, setSummary] = useState<AdminOverview | null>(null);
  const [data, setData] = useState<Data>(EMPTY);
  const [gate, setGate] = useState<ApiError | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const overview = await fetchAdminOverview();
      // Only the overview decides access. A part that fails keeps its last data and says so.
      const [docs, runs, pending, accounts] = await Promise.allSettled([
        fetchDocuments(true), fetchEvaluationResults(), fetchPendingFacts(), overview.saas_mode ? fetchAccounts() : Promise.resolve([]),
      ]);
      const failed = Object.entries({ filings: docs, "evaluation runs": runs, "figures to review": pending, workspaces: accounts })
        .flatMap(([name, r]) => (r.status === "rejected" ? [`Could not load ${name}. ${messageOf(r.reason)}`] : []));
      setData((old) => ({
        docs: docs.status === "fulfilled" ? docs.value : old.docs,
        runs: runs.status === "fulfilled" ? [...runs.value.results].sort((a, b) => b.run_id.slice(3).localeCompare(a.run_id.slice(3))) : old.runs,
        pending: pending.status === "fulfilled" ? pending.value : old.pending,
        accounts: accounts.status === "fulfilled" ? accounts.value : old.accounts,
      }));
      setProblems(failed);
      setSummary(overview);
      setGate(null);
    } catch (e) {
      const error = e instanceof ApiError ? e : new ApiError(messageOf(e), 500);
      if (error.status === 401 || error.status === 403) { setSummary(null); setData(EMPTY); }
      setGate(error);
      setProblems([error.message]);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  if (!summary) return loading && !gate ? <main className="gate"><p role="status">Connecting…</p></main> : <Gate error={gate} busy={loading} onKey={(key) => { if (key) setAdminKey(key); void load(); }} />;

  const shown = view === "accounts" && !summary.saas_mode ? "overview" : view;
  return (
    <Shell
      note="Operator console" view={shown} onView={go}
      nav={[
        { id: "overview", label: "Overview" }, { id: "filings", label: "Library", count: summary.document_count },
        { id: "review", label: "Review", count: summary.pending_review }, { id: "evaluation", label: "Evaluation" },
        ...(summary.saas_mode ? [{ id: "accounts" as const, label: "Workspaces", count: data.accounts.length }] : []),
      ]}
      foot={
        <>
          <button type="button" className="side-link" disabled={loading} onClick={() => void load()}>{loading ? "Refreshing…" : "Refresh"}</button>
          {summary.operator_key_required && <button type="button" className="side-link" onClick={() => { setAdminKey(""); setSummary(null); setData(EMPTY); setGate(null); void load(); }}>Forget operator key</button>}
          <a className="side-link" href={customerUrl}>Open the workspace</a>
        </>
      }
    >
      {problems.map((p) => <Alert key={p} onRetry={() => void load()}>{p}</Alert>)}
      {shown === "overview" && <Overview summary={summary} runs={data.runs} onView={go} />}
      {shown === "filings" && <Filings docs={data.docs} loading={loading && !data.docs.length} operator canEdit onChanged={load} />}
      {shown === "review" && <Review pending={data.pending} total={summary.pending_review} onDone={load} />}
      {shown === "evaluation" && <Evaluation runs={data.runs} />}
      {shown === "accounts" && <Accounts accounts={data.accounts} onDone={load} />}
    </Shell>
  );
}
