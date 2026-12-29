"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  ApiError, clearSession, fetchAccount, fetchDocuments, fetchHealth, fetchResearchRun, fetchResearchRuns, hasApiKey, logoutAccount, messageOf, runResearchQuery,
  type Account, type ChunkEvidence, type DocumentMetadata, type HealthResponse, type ResearchQueryResponse,
} from "@/lib/api";
import { AccessKey, ChangePassword, SignIn } from "@/components/access";
import { Compare } from "@/components/compare";
import { Filings } from "@/components/library";
import { ResearchHome, ResearchResult } from "@/components/research";
import { Shell, useView } from "@/components/shell";
import { SourcePanel, type About, type SourceRequest } from "@/components/source";
import { Alert } from "@/components/ui";

const VIEWS = ["research", "compare", "library"] as const;

export default function WorkspacePage() {
  const [view, go, active] = useView(VIEWS);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [account, setAccount] = useState<Account | null>(null);
  const [docs, setDocs] = useState<DocumentMetadata[]>([]);
  const [loading, setLoading] = useState(true);
  const [problem, setProblem] = useState("");
  const [entries, setEntries] = useState<ResearchQueryResponse[]>([]);
  const [busy, setBusy] = useState("");
  /** A failure belongs to the page it happened on, so it is gone after moving elsewhere. */
  const [failed, setFailed] = useState({ at: "", text: "", retry: true });
  const [source, setSource] = useState<SourceRequest | null>(null);
  const [dialog, setDialog] = useState<"key" | "password" | null>(null);
  const asking = useRef(false);
  const asked = useRef("");
  /** Where the reader is, so a late answer is listed under Recent but does not take over another page. */
  const here = `${view}/${active}`;
  const place = useRef(here);
  useEffect(() => { place.current = here; }, [here]);

  const connect = useCallback(async () => {
    setLoading(true);
    setProblem("");
    try {
      const h = await fetchHealth();
      if (h.saas_mode) {
        try {
          setAccount(await fetchAccount());
        } catch (e) {
          if (!(e instanceof ApiError) || e.status !== 401) throw e;
          clearSession();
          setAccount(null); setDocs([]); setEntries([]); setHealth(h);
          return;
        }
        const [saved, list] = await Promise.all([fetchResearchRuns(), fetchDocuments()]);
        // The service lists the newest first; this page keeps them in the order they were asked.
        setEntries([...saved].reverse());
        setDocs(list);
      } else if (h.auth_required && !hasApiKey()) setDialog("key");
      else setDocs(await fetchDocuments());
      setHealth(h);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) setDialog("key");
      setProblem(messageOf(e));
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void connect(); }, [connect]);

  const ask = useCallback(async (question: string) => {
    if (asking.current) return;
    asking.current = true;
    asked.current = question;
    const from = place.current;
    setBusy(question);
    setFailed({ at: "", text: "", retry: true });
    try {
      const r = await runResearchQuery(question);
      setEntries((old) => [...old, r]);
      if (from === place.current) go("research", r.research_id);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) void connect();
      setFailed({ at: from, text: messageOf(e), retry: true });
    } finally {
      asking.current = false;
      setBusy("");
    }
  }, [connect, go]);

  const open = useCallback((id: string, known?: ChunkEvidence, about?: About) => setSource({ id, known, about }), []);
  const current = entries.find((r) => r.research_id === active);
  const error = failed.at === here ? failed.text : "";

  // An answer opened from its address, or with Back after a refresh, is read from the saved runs.
  const missing = view === "research" && !!active && !current && !loading && !problem && !(health?.saas_mode && !account);
  useEffect(() => {
    if (!missing) return;
    let gone = false;
    fetchResearchRun(active)
      .then((r) => { if (!gone) setEntries((old) => (old.some((o) => o.research_id === r.research_id) ? old : [r, ...old])); })
      .catch(() => {
        if (gone) return;
        setFailed({ at: "research/", text: "That answer is no longer saved. Ask the question again.", retry: false });
        go("research");
      });
    return () => { gone = true; };
  }, [missing, active, go]);

  if (health?.saas_mode && !account) return <SignIn onDone={connect} />;

  return (
    <Shell
      title={view === "research" ? current?.question : undefined}
      note={health?.public_demo ? "Public demo" : "Private edition"} view={view} onView={go}
      nav={[{ id: "research", label: "Ask" }, { id: "compare", label: "Compare" }, { id: "library", label: "Library", count: docs.length }]}
      side={entries.length > 0 && (
        <section className="recent" aria-labelledby="recent">
          <h2 id="recent">Recent</h2>
          <ul>
            {[...entries].reverse().slice(0, 30).map((r) => (
              <li key={r.research_id}>
                <button type="button" title={r.question} aria-current={view === "research" && active === r.research_id ? "true" : undefined} onClick={() => go("research", r.research_id)}>{r.question}</button>
              </li>
            ))}
          </ul>
        </section>
      )}
      foot={
        <>
          <p className="state"><i className={problem ? "off" : health ? "on" : ""} aria-hidden="true" />{problem ? "Not connected" : health ? account?.workspace ?? "Connected" : "Connecting…"}</p>
          {account ? (
            <>
              <button type="button" className="side-link" onClick={() => setDialog("password")}>Change password</button>
              <button type="button" className="side-link" onClick={() => void logoutAccount().catch(() => {}).finally(() => location.reload())}>Sign out</button>
            </>
          ) : !health?.public_demo && <button type="button" className="side-link" onClick={() => setDialog("key")}>Access key</button>}
        </>
      }
    >
      {problem && <Alert onRetry={() => void connect()}>{problem}</Alert>}
      {view === "research" && (current
        ? <ResearchResult entry={current} docs={docs} onRetry={() => void ask(asked.current)} busy={busy} error={error} onAsk={(q) => void ask(q)} onOpen={open} />
        : missing || (active && loading) ? <p role="status" className="muted">Opening the saved answer…</p>
        : <ResearchHome onRetry={failed.retry ? () => void ask(asked.current) : undefined} docs={docs} loading={loading || !!problem} busy={busy} error={error} onAsk={(q) => void ask(q)} onLibrary={() => go("library")} canUpload={!!account} />)}
      {/* Kept mounted so a comparison survives a visit to another view. */}
      <div hidden={view !== "compare"}>{!loading && <Compare docs={docs} onOpen={open} />}</div>
      {view === "library" && <Filings docs={docs} loading={loading} operator={false} canEdit={!!account} onChanged={connect} />}
      {health?.public_demo && <p className="fine">This is a read-only demo with a few public filings. Questions are not saved, so an answer is gone after a refresh.</p>}
      <p className="fine">A research tool, not investment advice. Unverified figures are named, never guessed.</p>

      {source && <SourcePanel key={source.id} request={source} docs={docs} onClose={() => setSource(null)} />}
      {dialog === "password" && account && <ChangePassword onClose={() => setDialog(null)} />}
      {dialog === "key" && !account && (
        <AccessKey required={!!health?.auth_required || !!problem} onClose={() => setDialog(null)}
          onSaved={() => { setDialog(null); setEntries([]); setDocs([]); void connect(); }} />
      )}
    </Shell>
  );
}
