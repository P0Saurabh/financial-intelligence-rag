"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Brand, ThemeToggle } from "./ui";

/** The view, and the item open in it, live in the address: "#research/res_12". Refresh, back and links all work. */
export function useView<V extends string>(views: readonly V[]): [V, (v: V, id?: string) => void, string] {
  const [[view, id], setView] = useState<[V, string]>([views[0], ""]);
  useEffect(() => {
    const read = () => {
      const [name, item = ""] = location.hash.slice(1).split("/") as [V, string?];
      setView(views.includes(name) ? [name, item] : [views[0], ""]);
    };
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, [views]);
  const go = useCallback((v: V, item = "") => {
    const hash = item ? `${v}/${item}` : v;
    if (location.hash.slice(1) !== hash) location.hash = hash;
    setView([v, item]);
    window.scrollTo(0, 0);
  }, []);
  return [view, go, id];
}

export function Shell<V extends string>({ title, note, nav, view, onView, side, foot, children }: {
  /** What the browser tab says. The name of the view when left out. */
  title?: string; note: string; nav: { id: V; label: string; count?: number }[]; view: V; onView: (v: V) => void;
  side?: ReactNode; foot: ReactNode; children: ReactNode;
}) {
  const page = title ?? nav.find((n) => n.id === view)?.label;
  useEffect(() => { document.title = page ? `${page} | Omnifex` : "Omnifex, private edition"; }, [page]);
  return (
    <div className="shell">
      <a className="skip" href="#content" onClick={(e) => { e.preventDefault(); document.getElementById("content")?.focus(); }}>Skip to content</a>
      <aside className="side">
        <Brand note={note} />
        <nav aria-label="Main">
          {nav.map((n) => (
            <button type="button" key={n.id} aria-current={view === n.id ? "page" : undefined} onClick={() => onView(n.id)}>
              {n.label}{n.count ? <span className="count">{n.count.toLocaleString("en-US")}</span> : null}
            </button>
          ))}
        </nav>
        {side}
        <div className="side-foot">{foot}<ThemeToggle /></div>
      </aside>
      <main id="content" tabIndex={-1}>{children}</main>
    </div>
  );
}

export function PageHead({ title, lede, children }: { title: ReactNode; lede?: ReactNode; children?: ReactNode }) {
  return (
    <header className="page-head">
      <div><h1>{title}</h1>{lede && <p className="lede">{lede}</p>}</div>
      {children && <div className="actions">{children}</div>}
    </header>
  );
}
