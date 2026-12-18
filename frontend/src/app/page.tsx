"use client";

import { useEffect, useRef, useState } from "react";
import { changePassword, loginAccount, logoutAccount, fetchAccount, fetchResearchRuns, uploadDocument, deleteDocument, type Account, fetchHealth, fetchDocuments, fetchSourceEvidence, runResearchQuery, runCompare, setApiKey, type HealthResponse, type DocumentMetadata, type ResearchQueryResponse, type ChunkEvidence, type CompareResponse, type ReportingBasis } from "@/lib/api";
import "./product.css";

type View = "research" | "compare" | "library";
type Entry = { question: string; result: ResearchQueryResponse };
const suggestions = [
  { label: "Company comparison", question: "Compare TCS and Wipro revenue FY2026", icon: "⇄" },
  { label: "Profitability", question: "What is the TCS net profit margin FY2026?", icon: "％" },
  { label: "Growth analysis", question: "Calculate Wipro revenue growth FY2026", icon: "↗" },
  { label: "Financial results", question: "What is TCS consolidated revenue FY2026?", icon: "▤" },
];
const metrics = [ {key:"revenue",label:"Revenue"}, {key:"operating_profit",label:"Operating profit"}, {key:"net_profit",label:"Net profit"}, {key:"debt", label:"Debt"} ];
const labelMetric = (v: string) => v.replaceAll("_", " ");
function formatAmount(value: string) {
  const n = Number(value); return Number.isFinite(n) ? n.toLocaleString("en-IN", { maximumFractionDigits: 6 }) : value;
}
function readableAnswer(answer: string, citations: ChunkEvidence[]) {
  // Only replace IDs returned by the backend. The original material is kept in the source panel.
  let text = answer;
  citations.forEach((c, i) => { text = text.replaceAll(c.evidence_id, `Source ${i + 1}`); });
  return text;
}
function downloadText(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], {type:"text/plain;charset=utf-8"}));
  const a = document.createElement("a"); a.href=url; a.download=name; a.click(); URL.revokeObjectURL(url);
}
function downloadComparison(c:CompareResponse){
  const cell=(v:unknown)=>{let str=String(v??"");if(/^\s*[=+@-]/.test(str)&&!/^[-+]?\d+(\.\d+)?$/.test(str))str="'"+str;return '"'+str.replaceAll('"','""')+'"';};
  const rows=[["Company","Fiscal year","Reporting basis","Metric","Value","Currency","Scale","Evidence ID"],...c.rows.flatMap(r=>c.metrics.map(metric=>{const f=r[metric] as {value:string;currency:string;scale_unit:string;evidence_id:string}|null;return [r.company,r.fiscal_year,r.reporting_basis,metric,f?.value??"",f?.currency??"",f?.scale_unit??"",f?.evidence_id??""]; }))];
  downloadText("omnifex-comparison.csv",rows.map(r=>r.map(cell).join(",")).join("\r\n"));
}
function ComparisonChart({comparison}: { comparison: CompareResponse }) {
  const [metric,setMetric]=useState(comparison.metrics[0]||"revenue");
  const [year,setYear]=useState(comparison.fiscal_years[0]);
  const scales:Record<string,number>={unit:1,units:1,thousand:1e3,thousands:1e3,lakh:1e5,lakhs:1e5,million:1e6,millions:1e6,crore:1e7,crores:1e7,billion:1e9,billions:1e9};
  const candidates=comparison.rows.filter(r=>String(r.fiscal_year)===year).map(r=>({company:String(r.company),fact:r[metric] as {value:string;currency:string;scale_unit:string}|null}));
  const valid=candidates.filter(c=>c.fact);
  const currencies=new Set(valid.map(c=>c.fact!.currency));
  const chart=valid.map(c=>({company:c.company,amount:Number(c.fact!.value)*scales[c.fact!.scale_unit.toLowerCase()]/1e6}));
  const comparable=valid.length>=2&&currencies.size===1&&chart.every(c=>Number.isFinite(c.amount)&&c.amount>=0)&&chart.some(c=>c.amount>0);
  const max=Math.max(...chart.map(c=>c.amount),1);
  return <div className="comparison-chart"><div className="chart-heading"><div><h3>Compare figures visually</h3><p>Common scale: millions of reported currency</p></div><div className="chart-options"><select aria-label="Chart metric" value={metric} onChange={e=>setMetric(e.target.value)}>{comparison.metrics.map(m=><option key={m} value={m}>{labelMetric(m)}</option>)}</select><select aria-label="Chart period" value={year} onChange={e=>setYear(e.target.value)}>{comparison.fiscal_years.map(y=><option key={y}>{y}</option>)}</select></div></div>{comparable?<div className="comparison-bars">{chart.map((c,i)=><div key={i} className="comparison-bar-row"><strong>{c.company}</strong><div className="comparison-bar-track"><div style={{width:`${c.amount/max*100}%`,background:i%2===0?"#28674f":"#96b78e"}}/></div><b>{c.amount.toLocaleString("en-IN",{maximumFractionDigits:3})} <small>{[...currencies][0]} million</small></b></div>)}</div>:<p className="answer-warning">The selected figures are missing, negative, or use incompatible currencies. Use the exact source table below.</p>}{valid.length<candidates.length&&<p className="chart-missing">Unverified companies are omitted from this chart, not treated as zero.</p>}</div>;
}
function Brand() { return <div className="product-brand"><span className="brand-symbol"><i/><i/><i/></span><span>omnifex<span className="brand-ai">.ai</span><small>FINANCIAL INTELLIGENCE</small></span></div>; }

export default function ProductPage() {
  const [passwordOpen,setPasswordOpen]=useState(false);
  const [oldPassword,setOldPassword]=useState("");
  const [newPassword,setNewPassword]=useState("");
  const [passwordError,setPasswordError]=useState("");
  const [account,setAccount]=useState<Account|null>(null);
  const [email,setEmail]=useState("");
  const [password,setPassword]=useState("");
  const [loginBusy,setLoginBusy]=useState(false);
  const [loginError,setLoginError]=useState("");
  const [uploadBusy,setUploadBusy]=useState(false);
  const [uploadStatus,setUploadStatus]=useState("");
  const [view, setView] = useState<View>("research");
  const [health, setHealth] = useState<HealthResponse|null>(null);
  const [online, setOnline] = useState<boolean|null>(null);
  const [docs, setDocs] = useState<DocumentMetadata[]>([]);
  const [docsError, setDocsError] = useState("");
  const [keyOpen, setKeyOpen] = useState(false);
  const [key, setKey] = useState("");
  const [question, setQuestion] = useState("");
  const [entries, setEntries] = useState<Entry[]>([]);
  const [active, setActive] = useState<number|null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [source, setSource] = useState<ChunkEvidence|null>(null);
  const [sourceBusy, setSourceBusy] = useState(false);
  const [sourceError, setSourceError] = useState("");
  const [librarySearch, setLibrarySearch] = useState("");
  const [companyInput, setCompanyInput] = useState("TCS, Wipro");
  const [yearInput, setYearInput] = useState("FY2026");
  const [basis, setBasis] = useState<ReportingBasis>("consolidated");
  const [selectedMetrics, setSelectedMetrics] = useState(["revenue", "operating_profit"]);
  const [comparison, setComparison] = useState<CompareResponse|null>(null);
  const [compareBusy, setCompareBusy] = useState(false);
  const [compareError, setCompareError] = useState("");
  const [copied, setCopied] = useState(false);
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const current = active === null ? null : entries[active];
  const companies = Array.from(new Set(docs.map(d => d.company))).sort();
  const workspaceSuggestions=account?docs.slice(0,3).map(d=>({label:d.company+" financial results",question:`What is ${d.company} consolidated revenue ${d.fiscal_year}?`,icon:"▤"})):suggestions;
  const filteredDocs = docs.filter(d => `${d.company} ${d.fiscal_year} ${d.filename}`.toLowerCase().includes(librarySearch.toLowerCase()));

  async function connect() {
    try { const h = await fetchHealth(); setHealth(h); setOnline(true); if(h.saas_mode){
      try {const a=await fetchAccount();setAccount(a);const runs=await fetchResearchRuns();setEntries(runs.map(result=>({question:result.question,result}))); }
      catch {setAccount(null);setDocs([]);setEntries([]);setActive(null);sessionStorage.removeItem("omnifex-session");return;}
    }else if(h.auth_required && !sessionStorage.getItem("omnifex-key")) setKeyOpen(true); }
    catch {setOnline(false);}
    try { setDocs(await fetchDocuments()); setDocsError(""); } catch(e) {setDocsError(e instanceof Error?e.message:"Library unavailable");}
  }
  useEffect(() => { void connect(); }, []);
  useEffect(() => { const onKey = (e: KeyboardEvent) => { if(e.key === "Escape") { setSource(null); setKeyOpen(false); } }; window.addEventListener("keydown", onKey); return () => window.removeEventListener("keydown",onKey); }, []);
  async function ask(text: string) {
    const value=text.trim(); if(!value || busy) return;
    setView("research");setBusy(true);setError("");setQuestion(value);
    try { const result=await runResearchQuery({question:value,version:"V4",use_llm:false}); setEntries(prev=>[...prev,{question:value,result}]);setActive(entries.length);setQuestion(""); }
    catch(e) {setError(e instanceof Error?e.message:"Could not complete research.");}
    finally {setBusy(false);}
  }
  async function openSource(c: ChunkEvidence) { setSource(c);setSourceBusy(true);setSourceError("");try{setSource(await fetchSourceEvidence(c.evidence_id));}catch{setSourceError("Could not reload the source. Showing the evidence returned with this answer.");}finally{setSourceBusy(false);} }
  async function compare() {
    setCompareBusy(true); setCompareError(""); setComparison(null);
    const split=(v:string)=>v.split(",").map(x=>x.trim()).filter(Boolean);
    if(split(companyInput).length<2 || !split(yearInput).length || !selectedMetrics.length){setCompareError("Select at least two companies, a fiscal year and one metric.");setCompareBusy(false);return;}
    try {setComparison(await runCompare({companies:split(companyInput),fiscal_years:split(yearInput),metrics:selectedMetrics,reporting_basis:basis}));}catch(e){setCompareError(e instanceof Error?e.message:"Comparison failed");}finally{setCompareBusy(false);}
  }
  function newResearch(){setView("research");setActive(null);setQuestion("");setError("");setTimeout(()=>promptRef.current?.focus(),50);}
  async function signIn(e:React.FormEvent){e.preventDefault();setLoginBusy(true);setLoginError("");try{await loginAccount(email,password);setPassword("");await connect();}catch(e){setLoginError(e instanceof Error?e.message:"Sign in failed");}finally{setLoginBusy(false);}}
  async function updatePassword(e:React.FormEvent){e.preventDefault();setPasswordError("");setLoginBusy(true);try{await changePassword(oldPassword,newPassword);window.location.reload();}catch(e){setPasswordError(e instanceof Error?e.message:"Password change failed");}finally{setLoginBusy(false);}}
  async function signOut(){try{await logoutAccount();}finally{window.location.reload();}}
  async function privateUpload(e:React.FormEvent<HTMLFormElement>){e.preventDefault();const form=e.currentTarget;setUploadBusy(true);setUploadStatus("");try{const doc=await uploadDocument(new FormData(form),false);setUploadStatus(`Indexed ${doc.filename}. Extracted numerical facts require verification.`);form.reset();await connect();}catch(e){setUploadStatus(e instanceof Error?e.message:"Upload failed");}finally{setUploadBusy(false);}}
  async function removePrivate(id:string){if(!window.confirm("Remove this filing and invalidate saved research in this workspace?"))return;try{await deleteDocument(id,false);setActive(null);setSource(null);setComparison(null);await connect();}catch(e){setUploadStatus(e instanceof Error?e.message:"Removal failed");}}
  if(health?.saas_mode&&!account)return <main className="saas-login"><section className="saas-login-intro"><Brand/><h1>Research with confidence.</h1><p>Your private financial intelligence workspace. Search filings, trace evidence and compare reported figures.</p></section><form className="product-dialog saas-login-card" onSubmit={signIn}><h2>Sign in to your workspace</h2><p>Use the account supplied by your organization.</p><label htmlFor="email">Email address</label><input id="email" type="email" autoComplete="username" required value={email} onChange={e=>setEmail(e.target.value)}/><label htmlFor="password">Password</label><input id="password" type="password" autoComplete="current-password" required value={password} onChange={e=>setPassword(e.target.value)}/>{loginError&&<p role="alert" className="product-alert">{loginError}</p>}<button className="product-primary" disabled={loginBusy}>{loginBusy?"Signing in…":"Sign in"}</button></form></main>;
  const titles:Record<View,string>={research:"Research",compare:"Company comparison",library:"Filing library"};
  return <div className="product-shell">
    <aside className="product-sidebar">
      <Brand/>
      <button className="new-research" onClick={newResearch}><span>＋</span> New research</button>
      <div className="nav-caption">WORKSPACE</div>
      <nav className="product-nav" aria-label="Workspace navigation">
        {([ ["research","⌕","Research"], ["compare","⇄","Compare companies"], ["library","▤","Filing library"] ] as const).map(([id,icon,label])=><button className={view===id?"selected":""} key={id} onClick={()=>setView(id)}><span className="nav-icon">{icon}</span>{label}</button>)}
      </nav>
      <div className="nav-caption recent-caption">RECENT RESEARCH</div>
      <div className="recent-list">{entries.length===0?<p>No research yet</p>:entries.map((e,i)=>({e,i})).reverse().map(({e,i})=><button key={e.result.research_id} className={active===i&&view==="research"?"recent-active":""} onClick={()=>{setActive(i);setView("research");}} title={e.question}><span>◷</span>{e.question}</button>)}</div>
      <div className="product-side-bottom"><div className="workspace-avatar">O</div><div><strong>{account?.workspace??"Research workspace"}</strong><small>{health?.auth_required?"Private access":"Research access"}</small></div><button aria-label="Workspace access settings" title="Workspace access" onClick={()=>account?setPasswordOpen(true):setKeyOpen(true)}>⚙</button></div>
    </aside>
    <div className="product-body">
      <header className="product-header"><div className="crumb"><span>Workspace</span><span>/</span><strong>{titles[view]}</strong></div><div className="header-right"><span className={`connection ${online===true?"connected":online===false?"disconnected":""}`}><i/>{online===true?"Service online":online===false?"Service offline":"Connecting"}</span><button className="header-key" onClick={()=>account?void signOut():setKeyOpen(true)}>{account?"Sign out":"Access settings"}</button></div></header>
      <main className="product-main">
        {view==="research"&&<>
          {!current ? <section className="research-home">
            <div className="hero-eyebrow"><span className="mini-spark">✦</span> EVIDENCE-BASED RESEARCH</div>
            <h1>Financial clarity.<br/><em>Backed by evidence.</em></h1>
            <p className="hero-description">Ask questions about corporate filings, compare companies, and inspect the original sources behind every verified figure.</p>
            <form className="product-prompt" onSubmit={e=>{e.preventDefault();void ask(question);}}><textarea ref={promptRef} value={question} onChange={e=>setQuestion(e.target.value)} placeholder="What would you like to research?" maxLength={2000} rows={3} onKeyDown={e=>{if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();void ask(question);}}}/><div className="prompt-footer"><span>⌕ &nbsp; Financial filings</span><button type="submit" disabled={busy||!question.trim()}>{busy?"Researching…":"Research"} <span>↗</span></button></div></form>
            {error&&<div role="alert" className="product-alert">{error}</div>}
            <div className="section-heading"><h2>{account&&!docs.length?"Add your first filing":"Start with a question"}</h2>{account&&!docs.length?<button className="secondary-button" onClick={()=>setView("library")}>Open filing library</button>:<span>Explore verified filings</span>}</div>
            <div className="suggestions">{workspaceSuggestions.map(s=><button key={s.label} onClick={()=>void ask(s.question)} disabled={busy}><span className="suggestion-icon">{s.icon}</span><strong>{s.label}</strong><span>{s.question}</span><b>↗</b></button>)}</div>
            <div className="research-footer"><div><span>▤</span><strong>{health?health.document_count:"—"}</strong><small>Indexed records</small></div><div><span>◎</span><strong>Source-linked</strong><small>Traceable financial figures</small></div><div><span>✓</span><strong>Verified math</strong><small>Deterministic calculations</small></div></div>
            <p className="footer-note">Omnifex is a research assistant, not an investment advisory service. Unverified information is identified rather than guessed.</p>
          </section> : <section className="research-results">
            <button className="back-button" onClick={newResearch}>← New research</button>
            <div className="result-title"><div><div className="nav-caption">RESEARCH RESULT</div><h1>{current.question}</h1></div><button className="secondary-button" onClick={()=>downloadText("omnifex-research.txt",`${current.question}\n\n${current.result.answer}\n\nSources:\n${current.result.citations.map(c=>`${c.evidence_id}: ${c.company} ${c.fiscal_year} ${c.text}`).join("\n\n")}`)}>Export ↓</button></div>
            <div className="report-tools"><button className="secondary-button" onClick={()=>window.print()}>Print / Save PDF</button></div><div className="answer-layout"><div className="answer-main"><article className="answer-card"><div className="answer-card-header"><span className={`result-status ${current.result.abstained?"limited":"verified"}`}>{current.result.abstained?"● Limited evidence":"✓ Verified result"}</span><button className="text-button" onClick={async()=>{try{await navigator.clipboard.writeText(current.result.answer);setCopied(true);setTimeout(()=>setCopied(false),1700);}catch{downloadText("omnifex-answer.txt",current.result.answer);}}}>{copied?"Copied":"Copy answer"}</button></div>
            <div className="answer-text">{readableAnswer(current.result.answer,current.result.citations)}</div>{current.result.warnings.map((w,i)=><p className="answer-warning" key={i}>{w}</p>)}</article>
            {current.result.calculations.length>0&&<article className="answer-card calculation-card"><h2>Calculation details</h2>{current.result.calculations.map((c,i)=><div className="calc-block" key={i}><div><small>{labelMetric(c.formula_name)}</small><strong>{c.error?"Not comparable":`${c.result} ${c.unit}`}</strong><code>{c.expression}</code></div>{c.operands.map((op,j)=><p key={j}><span>{op.company} · {op.fiscal_year} · {op.name}</span><b>{formatAmount(op.raw_value)} {op.currency} {op.scale_unit}</b></p>)}</div>)}</article>}
            <form className="followup" onSubmit={e=>{e.preventDefault();void ask(question);}}><textarea rows={2} value={question} onChange={e=>setQuestion(e.target.value)} placeholder="Ask another financial question…" maxLength={2000}/><button disabled={busy||!question.trim()}>{busy?"Researching…":"Research ↗"}</button></form>{error&&<p className="product-alert" role="alert">{error}</p>}</div>
            <aside className="evidence-panel"><h2>{current.result.abstained?"Research evidence":"Source evidence"} <span>{current.result.citations.length}</span></h2><p>{current.result.abstained?"Available passages do not establish a complete answer.":"Inspect the records supporting this answer."}</p>{current.result.citations.map((c,i)=><button key={c.evidence_id} className="source-card" onClick={()=>void openSource(c)}><div className="source-top"><span>{String(i+1).padStart(2,"0")}</span><strong>{c.company} · {c.fiscal_year}</strong><b>↗</b></div><p>{c.section||"Financial evidence"}</p><small>{c.printed_page?`Page ${c.printed_page}`:`PDF index ${c.pdf_page_index}`} · {c.currency} {c.scale_unit}</small></button>)}{current.result.citations.length===0&&<p>No source coverage available.</p>}</aside></div>
          </section>}
        </>}
        {view==="compare"&&<section className="workspace-section"><div className="section-title"><div><div className="nav-caption">COMPANY INTELLIGENCE</div><h1>Compare companies</h1><p>Explore verified financial figures side by side.</p></div></div><div className="comparison-form"><div className="field"><label htmlFor="companies">Companies</label><input id="companies" value={companyInput} onChange={e=>setCompanyInput(e.target.value)} list="company-options"/><datalist id="company-options">{companies.map(c=><option value={c} key={c}/>)}</datalist><small>Separate companies using commas.</small></div><div className="field"><label htmlFor="years">Fiscal years</label><input id="years" value={yearInput} onChange={e=>setYearInput(e.target.value)}/><small>Example: FY2025, FY2026</small></div><div className="field"><label htmlFor="basis">Reporting basis</label><select id="basis" value={basis} onChange={e=>setBasis(e.target.value as ReportingBasis)}><option value="consolidated">Consolidated</option><option value="standalone">Standalone</option></select></div><div className="metric-options">{metrics.map(m=><label key={m.key}><input type="checkbox" checked={selectedMetrics.includes(m.key)} onChange={()=>setSelectedMetrics(old=>old.includes(m.key)?old.filter(x=>x!==m.key):[...old,m.key])}/>{m.label}</label>)}</div><button className="product-primary" onClick={()=>void compare()} disabled={compareBusy}>{compareBusy?"Comparing…":"Compare companies ↗"}</button></div>{compareError&&<div className="product-alert" role="alert">{compareError}</div>}{comparison&&<div className="product-table-card"><h2>Financial comparison</h2><p>Original reported currencies and units. Missing figures have not been verified.</p><div className="report-tools"><button className="secondary-button" onClick={()=>downloadComparison(comparison)}>Export CSV</button><button className="secondary-button" onClick={()=>window.print()}>Print / Save PDF</button></div><ComparisonChart key={comparison.research_id} comparison={comparison}/><div className="table-scroll"><table><thead><tr><th>Company</th><th>Fiscal year</th>{comparison.metrics.map(m=><th key={m}>{labelMetric(m)}</th>)}</tr></thead><tbody>{comparison.rows.map((r,i)=><tr key={i}><td><b>{String(r.company)}</b></td><td>{String(r.fiscal_year)}</td>{comparison.metrics.map(m=>{const v=r[m] as {value:string;currency:string;scale_unit:string;evidence_id:string}|null;return <td key={m}>{v?<><b>{formatAmount(v.value)}</b><small>{v.currency} {v.scale_unit}</small><button className="table-source" onClick={async()=>{try{const c=await fetchSourceEvidence(v.evidence_id);void openSource(c);}catch{setCompareError("Source unavailable");}}}>View source ↗</button></>:<span className="unavailable">Not verified</span>}</td>})}</tr>)}</tbody></table></div>{comparison.warnings.map((w,i)=><p key={i} className="answer-warning">{w}</p>)}{comparison.missing_data.length>0&&<p className="answer-warning">{comparison.missing_data.length} requested figures are not yet verified.</p>}</div>}</section>}
        {view==="library"&&<section className="workspace-section"><div className="section-title"><div><div className="nav-caption">SOURCE MATERIAL</div><h1>Filing library</h1><p>Browse available annual reports, financial data sheets and extracted evidence records.</p></div><button className="secondary-button" onClick={()=>void connect()}>Refresh</button></div>{account&&<form className="product-table-card private-upload" onSubmit={privateUpload}><h2>Add a private filing</h2><p>Only your workspace can access this file. Extracted financial facts require verification.</p><div className="private-fields"><label>PDF<input name="file" type="file" accept=".pdf,application/pdf" required/></label><label>Company<input name="company" required/></label><label>Fiscal year<input name="fiscal_year" defaultValue="FY2026" required/></label><label>Basis<select name="reporting_basis"><option value="consolidated">Consolidated</option><option value="standalone">Standalone</option></select></label><label>Currency<input name="currency" defaultValue="INR" maxLength={3} required/></label><label>Scale<select name="scale_unit">{["unit","thousand","lakh","million","crore","billion"].map(u=><option key={u}>{u}</option>)}</select></label></div><button className="product-primary" disabled={uploadBusy}>{uploadBusy?"Indexing…":"Add filing"}</button>{uploadStatus&&<p role="status">{uploadStatus}</p>}</form>}<div className="product-table-card"><div className="library-toolbar"><h2>{filteredDocs.length} records</h2><input value={librarySearch} onChange={e=>setLibrarySearch(e.target.value)} placeholder="Search company, year or filing…" aria-label="Search filings"/></div>{docsError&&<p role="alert" className="product-alert">{docsError}</p>}<div className="table-scroll"><table><thead><tr><th>Filing</th><th>Fiscal year</th><th>Basis</th><th>Source type</th>{account&&<th>Actions</th>}</tr></thead><tbody>{filteredDocs.map(d=><tr key={d.document_id}><td><div className="filing-title"><span>▤</span><div><b>{d.company}</b><small>{d.filename}</small></div></div></td><td>{d.fiscal_year}</td><td>{d.reporting_basis}</td><td>{d.parser_version.includes("financebench")?"Extracted evidence":d.filename.endsWith(".xlsx")?"Financial datasheet":"PDF filing"}</td>{account&&<td><button className="secondary-button" onClick={()=>void removePrivate(d.document_id)}>Remove</button></td>}</tr>)}</tbody></table>{!filteredDocs.length&&!docsError&&<p className="empty-table">No records match your search.</p>}</div></div></section>}
      </main>
    </div>
    {passwordOpen&&account&&<div className="product-overlay"><form className="product-dialog" onSubmit={updatePassword}><div className="dialog-header"><h2>Change password</h2><button type="button" onClick={()=>{setPasswordOpen(false);setOldPassword("");setNewPassword("");}} aria-label="Close">×</button></div><p>Changing your password signs out all active sessions.</p><label htmlFor="old-password">Current password</label><input id="old-password" type="password" required autoComplete="current-password" value={oldPassword} onChange={e=>setOldPassword(e.target.value)}/><label htmlFor="new-password">New password (12+ characters)</label><input id="new-password" type="password" required minLength={12} maxLength={128} autoComplete="new-password" value={newPassword} onChange={e=>setNewPassword(e.target.value)}/>{passwordError&&<p className="product-alert">{passwordError}</p>}<button className="product-primary" disabled={loginBusy}>Change password</button></form></div>}
    {keyOpen&&!account&&<div className="product-overlay" onClick={()=>setKeyOpen(false)}><form className="product-dialog" onClick={e=>e.stopPropagation()} onSubmit={e=>{e.preventDefault();setApiKey(key);setKey("");setKeyOpen(false);setEntries([]);setActive(null);setComparison(null);setDocs([]);void connect();}}><div className="dialog-header"><h2>Workspace access</h2><button type="button" onClick={()=>setKeyOpen(false)} aria-label="Close">×</button></div><p>Enter the access key provided by your workspace operator. Leave blank for an open demo.</p><label htmlFor="key">Access key</label><input id="key" type="password" value={key} onChange={e=>setKey(e.target.value)} autoComplete="off" placeholder="Workspace key"/><button className="product-primary" type="submit">Connect workspace</button></form></div>}
    {source&&<div className="product-overlay" onClick={()=>setSource(null)}><article className="source-drawer" onClick={e=>e.stopPropagation()}><div className="dialog-header"><div><small>SOURCE RECORD</small><h2>{source.company} · {source.fiscal_year}</h2></div><button onClick={()=>setSource(null)} aria-label="Close source">×</button></div><p>{source.section} · {source.reporting_basis} · {source.currency} {source.scale_unit}</p><p>{source.printed_page?`Printed page ${source.printed_page}`:`PDF index ${source.pdf_page_index}`}</p>{sourceBusy&&<p>Refreshing evidence…</p>}{sourceError&&<p className="answer-warning">{sourceError}</p>}<pre>{source.text}</pre><small className="source-id">{source.evidence_id}</small></article></div>}
  </div>;
}
