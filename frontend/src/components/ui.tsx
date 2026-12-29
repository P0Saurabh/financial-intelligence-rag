"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";

export function Brand({ note }: { note: string }) {
  return (
    <div className="brand">
      <svg viewBox="0 0 12 12" width="18" height="18" aria-hidden="true"><path d="M1.5 6.5 4.6 9.6 10.8 1.8" /></svg>
      <span>Omnifex<small>{note}</small></span>
    </div>
  );
}

/** The tick beside a figure opens the record it was read from. */
export function Tick({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" className="tick" aria-label={label} title="Show source" aria-haspopup="dialog" onClick={onClick}>
      <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M1.5 6.5 4.6 9.6 10.8 1.8" /></svg>
    </button>
  );
}

/** A native modal: focus stays inside, Escape closes it, and focus returns to what opened it. */
export function Dialog({ title, onClose, side, busy, children }: {
  title: ReactNode; onClose: () => void; side?: boolean; busy?: boolean; children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const dialog = ref.current!;
    const opener = document.activeElement as HTMLElement | null;
    dialog.showModal();
    // A form starts at its first field, not at the Close button.
    dialog.querySelector<HTMLElement>("form input")?.focus();
    return () => {
      dialog.close();
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);
  return (
    <dialog
      ref={ref} className={side ? "panel" : "dialog"} aria-labelledby={id}
      onCancel={(e) => { e.preventDefault(); if (!busy) onClose(); }}
      onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}
    >
      <div className="dialog-body">
        <div className="dialog-head">
          <h2 id={id}>{title}</h2>
          <button type="button" className="btn small" onClick={onClose} disabled={busy}>Close</button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

export function Confirm({ title, action, busy, onConfirm, onClose, children }: {
  title: string; action: string; busy: boolean; onConfirm: () => void; onClose: () => void; children: ReactNode;
}) {
  return (
    <Dialog title={title} onClose={onClose} busy={busy}>
      {children}
      <div className="actions end">
        <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
        <button type="button" className="btn danger" onClick={onConfirm} disabled={busy}>{busy ? "Working…" : action}</button>
      </div>
    </Dialog>
  );
}

export const Alert = ({ children, onRetry }: { children: ReactNode; onRetry?: () => void }) => (
  <div role="alert" className="notice bad">
    <p>{children}</p>
    {onRetry && <button type="button" className="btn small" onClick={onRetry}>Try again</button>}
  </div>
);

/** A table wider than its space scrolls, shows which side has more, and takes keyboard focus only then. */
export function Scroll({ label, children }: { label: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [edge, setEdge] = useState({ before: false, after: false });
  useEffect(() => {
    const el = ref.current!;
    const read = () => setEdge((old) => {
      const before = el.scrollLeft > 1;
      const after = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
      return old.before === before && old.after === after ? old : { before, after };
    });
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    el.addEventListener("scroll", read, { passive: true });
    return () => { ro.disconnect(); el.removeEventListener("scroll", read); };
  }, []);
  const wide = edge.before || edge.after;
  return (
    <>
      <div ref={ref} className="scroll" role="region" aria-label={label} tabIndex={wide ? 0 : undefined} data-before={edge.before || undefined} data-after={edge.after || undefined}>{children}</div>
      {wide && <p className="scroll-hint">Scroll the table sideways for more columns.</p>}
    </>
  );
}

export function CopyButton({ text, children }: { text: () => string; children: ReactNode }) {
  const [state, setState] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const say = (message: string) => {
    setState(message);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setState(""), 2500);
  };
  return (
    <>
      <button
        type="button" className="btn"
        onClick={() => (navigator.clipboard?.writeText(text()) ?? Promise.reject()).then(() => say("Copied"), () => say("Could not copy"))}
      >
        {children}
      </button>
      <span role="status" className="muted copied">{state}</span>
    </>
  );
}

export function ThemeToggle() {
  const [theme, setTheme] = useState<"light" | "dark" | null>(null);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const read = () => {
      const chosen = document.documentElement.getAttribute("data-theme");
      setTheme(chosen === "light" || chosen === "dark" ? chosen : mq.matches ? "dark" : "light");
    };
    read();
    mq.addEventListener("change", read);
    return () => mq.removeEventListener("change", read);
  }, []);
  const next = theme === "dark" ? "light" : "dark";
  return (
    <button
      type="button" className="side-link"
      onClick={() => {
        document.documentElement.setAttribute("data-theme", next);
        try { localStorage.setItem("omnifex-theme", next); } catch { /* not kept */ }
        setTheme(next);
      }}
    >
      {theme === null ? "Theme" : next === "dark" ? "Dark theme" : "Light theme"}
    </button>
  );
}

export function UploadFields({ company, scale }: { company?: string; scale: string }) {
  return (
    <div className="fields">
      <label className="span">PDF document<input name="file" type="file" accept=".pdf,application/pdf" required /></label>
      <label>Company<input name="company" defaultValue={company} maxLength={150} required /></label>
      <label>Fiscal year<input name="fiscal_year" placeholder="FY2026" pattern="[Ff][Yy][0-9]{4}" title="FY and four digits, such as FY2026" required /></label>
      <label>Reporting basis<select name="reporting_basis"><option value="consolidated">Consolidated</option><option value="standalone">Standalone</option></select></label>
      <label>Currency<input name="currency" defaultValue="INR" pattern="[A-Za-z]{3}" title="A three-letter code, such as INR" maxLength={3} required /></label>
      <label>Amounts are in<select name="scale_unit" defaultValue={scale}>{["unit", "thousand", "lakh", "million", "crore", "billion"].map((u) => <option key={u}>{u}</option>)}</select></label>
    </div>
  );
}
