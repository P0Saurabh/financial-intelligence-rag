import { useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { MEASURES, type Measure } from "../lib/engine.ts";
import { navigate } from "../lib/router.tsx";
import type { Load } from "../lib/data.ts";

export function AskForm({ initial = "", label, autoFocus = false, onAsk }: {
  initial?: string; label: string; autoFocus?: boolean; onAsk?: (q: string) => void;
}) {
  const [q, setQ] = useState(initial);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const text = q.trim();
    if (text.length < 3) return;
    if (onAsk) onAsk(text);
    else navigate(`/?q=${encodeURIComponent(text)}`);
  };
  return (
    <form className="ask" role="search" onSubmit={submit}>
      <label htmlFor="ask-input">{label}</label>
      <div>
        <input
          id="ask-input" type="text" value={q} onChange={(e) => setQ(e.target.value)}
          minLength={3} maxLength={300} required autoComplete="off" autoFocus={autoFocus}
          placeholder="Apple revenue in FY2025?"
        />
        <button type="submit" className="btn primary">Ask</button>
      </div>
    </form>
  );
}

/** The slate band every inner page opens with: one heading rhythm for the whole site. */
export function PageHead({ title, lede, children }: { title: ReactNode; lede?: ReactNode; children?: ReactNode }) {
  return (
    <div className="band on-band page-head">
      <div className="wrap">
        <h1 tabIndex={-1}>{title}</h1>
        {lede && <p className="lede">{lede}</p>}
        {children}
      </div>
    </div>
  );
}

export function MeasureSelect({ id, value, onChange, extra, filter }: {
  id?: string; value: string; onChange: (m: string) => void;
  extra?: { key: string; label: string }[]; filter?: (m: Measure) => boolean;
}) {
  const groups = ["Income", "Balance sheet", "Cash flow", "Per share", "Ratios"] as const;
  return (
    <select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
      {extra && (
        <optgroup label="Growth">
          {extra.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
        </optgroup>
      )}
      {groups.map((g) => (
        <optgroup key={g} label={g}>
          {Object.values(MEASURES)
            .filter((m) => m.group === g && (!filter || filter(m.key)))
            .map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}
        </optgroup>
      ))}
    </select>
  );
}

/** Loading and error states for a static data request. */
export function Loaded<T>({ state, what, children }: { state: Load<T>; what: string; children: (data: T) => ReactNode }) {
  if (state.error !== undefined)
    return (
      <div role="alert" className="notice">
        <p className="neg">Could not load {what}. {state.error}</p>
        <button type="button" className="btn" onClick={() => location.reload()}>Reload the page</button>
      </div>
    );
  if (state.data === undefined) return <p role="status" className="muted loading">Loading {what}…</p>;
  return <>{children(state.data)}</>;
}

/** `end` starts the table scrolled to its last column (the latest year); changing it scrolls again. */
export function Scroll({ label, end, children }: { label: string; end?: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (end !== undefined) ref.current!.scrollLeft = ref.current!.scrollWidth;
  }, [end]);
  return <div ref={ref} className="scroll" role="region" aria-label={label} tabIndex={0}>{children}</div>;
}

export function CopyButton({ text, children }: { text: () => string; children: ReactNode }) {
  const [state, setState] = useState<"" | "Copied" | "Could not copy">("");
  return (
    <>
      <button
        type="button" className="btn"
        onClick={() => {
          (navigator.clipboard?.writeText(text()) ?? Promise.reject()).then(
            () => setState("Copied"),
            () => setState("Could not copy"),
          );
          setTimeout(() => setState(""), 2500);
        }}
      >
        {children}
      </button>
      <span role="status" className="muted copy-status">{state}</span>
    </>
  );
}
