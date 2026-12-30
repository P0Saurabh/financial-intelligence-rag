import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { MEASURES, type Measure } from "../lib/engine.ts";
import { navigate } from "../lib/router.tsx";
import type { Load } from "../lib/data.ts";

export function AskForm({ initial = "", label, autoFocus = false, answered = 0, onAsk }: {
  initial?: string; label: string; autoFocus?: boolean; onAsk?: (q: string) => void;
  /** Goes up with each answer, which empties the box for the next question. */
  answered?: number;
}) {
  const [q, setQ] = useState(initial);
  // Whatever was typed while the answer loaded is kept.
  useEffect(() => { if (answered) setQ((text) => (text.trim() === initial ? "" : text)); }, [answered]);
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
          placeholder={answered ? "Ask another question" : "Apple revenue over the last 5 years"}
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

/**
 * A table that may be wider than its space.
 * It shows an edge shadow where more columns are hidden, sizes figure columns so none is cut in
 * half, and is one tab stop: arrow keys move between the figures.
 * `end` starts it scrolled to the last column (the latest year); changing it scrolls again.
 */
export function Scroll({ label, end, children }: { label: string; end?: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const el = ref.current!;
    const edges = () => {
      el.toggleAttribute("data-before", el.scrollLeft > 1);
      el.toggleAttribute("data-after", el.scrollLeft + el.clientWidth < el.scrollWidth - 1);
    };
    const fit = () => {
      el.removeAttribute("data-wide");
      el.style.removeProperty("--col");
      const wide = el.scrollWidth > el.clientWidth + 1;
      el.toggleAttribute("data-wide", wide);
      if (wide && end !== undefined) {
        const cells = [...el.querySelectorAll<HTMLElement>("thead th.num")];
        const space = el.clientWidth - (el.querySelector<HTMLElement>("thead .stick")?.offsetWidth ?? 0);
        const widest = Math.max(...cells.map((c) => c.offsetWidth));
        const count = Math.max(1, Math.floor(space / widest));
        if (cells.length >= count) el.style.setProperty("--col", `${Math.floor(space / count)}px`);
        el.scrollLeft = el.scrollWidth;
      }
      if (wide) el.tabIndex = 0;
      else el.removeAttribute("tabindex");
      edges();
    };
    fit();
    let width = el.clientWidth;
    const ro = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      fit();
    });
    ro.observe(el);
    el.addEventListener("scroll", edges, { passive: true });
    return () => { ro.disconnect(); el.removeEventListener("scroll", edges); };
  }, [end]);

  // One figure takes the tab stop. New rows arrive with a stop of their own, so this runs each time.
  useLayoutEffect(() => {
    const ticks = [...ref.current!.querySelectorAll<HTMLElement>("td .tick")];
    const current = ticks.find((t) => t === document.activeElement) ?? ticks[0];
    ticks.forEach((t) => { t.tabIndex = t === current ? 0 : -1; });
  });

  const onKey = (e: KeyboardEvent) => {
    const from = (e.target as HTMLElement).closest<HTMLElement>("td .tick");
    const move = ({ ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] } as Record<string, [number, number]>)[e.key];
    if (!from || !move) return;
    e.preventDefault();
    const cell = from.closest("td")!;
    const rows = [...ref.current!.querySelectorAll("tr")];
    let row = rows.indexOf(cell.parentElement as HTMLTableRowElement);
    let column = cell.cellIndex;
    for (;;) {
      row += move[0];
      column += move[1];
      const next = rows[row]?.cells[column];
      if (!rows[row] || (move[1] && !next)) return;
      const tick = next?.querySelector<HTMLElement>("td .tick");
      if (!tick) continue;
      from.tabIndex = -1;
      tick.tabIndex = 0;
      tick.focus();
      return;
    }
  };

  return (
    <>
      <div ref={ref} className="scroll" role="region" aria-label={label} onKeyDown={onKey}>{children}</div>
      <p className="scroll-hint">{end !== undefined ? "Scroll the table left for earlier years." : "Scroll the table sideways for more columns."}</p>
    </>
  );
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
