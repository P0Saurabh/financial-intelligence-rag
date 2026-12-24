import { Component, Suspense, lazy, useEffect, useState, type ComponentType, type ReactNode } from "react";
import { SourceProvider } from "./components/source.tsx";
import { Link, useLocation } from "./lib/router.tsx";
import AskPage from "./pages/ask.tsx";

const RELOADED = "omnifex-reloaded";

/** A page file can vanish when a new version is deployed. Reload once; if it still fails, say so. */
function page<P extends object>(load: () => Promise<{ default: ComponentType<P> }>) {
  return lazy(() =>
    load().catch((error: unknown) => {
      try {
        if (Date.now() - Number(sessionStorage.getItem(RELOADED) ?? 0) > 60_000) {
          sessionStorage.setItem(RELOADED, String(Date.now()));
          location.reload();
          return new Promise<never>(() => {});
        }
      } catch { /* storage blocked: no reload, because a loop could not be detected */ }
      throw error;
    }),
  );
}

const Companies = page(() => import("./pages/companies.tsx"));
const Company = page(() => import("./pages/company.tsx"));
const Compare = page(() => import("./pages/compare.tsx"));
const Screen = page(() => import("./pages/screen.tsx"));
const Method = page(() => import("./pages/method.tsx"));
const Missing = page(() => import("./pages/not-found.tsx"));

const NAV = [["/", "Ask"], ["/companies", "Companies"], ["/compare", "Compare"], ["/screen", "Screen"], ["/method", "Method"]];

const systemDark = () => window.matchMedia("(prefers-color-scheme: dark)").matches;

function ThemeToggle() {
  const [theme, setTheme] = useState(() => document.documentElement.getAttribute("data-theme") ?? (systemDark() ? "dark" : "light"));
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const follow = () => {
      if (!document.documentElement.hasAttribute("data-theme")) setTheme(mq.matches ? "dark" : "light");
    };
    mq.addEventListener("change", follow);
    return () => mq.removeEventListener("change", follow);
  }, []);
  useEffect(() => {
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", theme === "dark" ? "#153A35" : "#112F2C");
  }, [theme]);
  const next = theme === "dark" ? "light" : "dark";
  return (
    <button
      type="button" className="linkish theme"
      onClick={() => {
        document.documentElement.setAttribute("data-theme", next);
        try { localStorage.setItem("omnifex-theme", next); } catch { /* not persisted */ }
        setTheme(next);
      }}
    >
      {next === "dark" ? "Dark theme" : "Light theme"}
    </button>
  );
}

function route(path: string): ReactNode {
  const company = /^\/company\/([A-Za-z0-9.-]{1,12})\/?$/.exec(path);
  if (company) return <Company key={company[1].toUpperCase()} ticker={company[1].toUpperCase()} />;
  switch (path.replace(/\/+$/, "") || "/") {
    case "/": return <AskPage />;
    case "/companies": return <Companies />;
    case "/compare": return <Compare />;
    case "/screen": return <Screen />;
    case "/method": return <Method />;
    default: return <Missing />;
  }
}

class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div role="alert" className="wrap page-body">
        <h1>This page could not be shown</h1>
        <p>The site may have been updated, or the connection dropped.</p>
        <p><button type="button" className="btn" onClick={() => location.reload()}>Reload the page</button></p>
      </div>
    );
  }
}

export function App() {
  const { path } = useLocation();
  const current = (to: string) => (to === "/" ? path === "/" : path.startsWith(to) || (to === "/companies" && path.startsWith("/company/")));
  return (
    <SourceProvider>
      <a className="skip" href="#main">Skip to content</a>
      <header className="site on-band">
        <div className="wrap">
          <Link to="/" className="brand">
            <svg viewBox="0 0 12 12" width="18" height="18" aria-hidden="true"><path d="M1.5 6.5 4.6 9.6 10.8 1.8" /></svg>
            Omnifex
          </Link>
          <nav aria-label="Main">
            {NAV.map(([to, text]) => <Link key={to} to={to} aria-current={current(to) ? "page" : undefined}>{text}</Link>)}
          </nav>
          <ThemeToggle />
        </div>
      </header>
      <main id="main" tabIndex={-1}>
        <Boundary key={path}>
          <Suspense fallback={<div className="band on-band page-head"><div className="wrap"><p role="status" className="loading">Loading the page…</p></div></div>}>{route(path)}</Suspense>
        </Boundary>
      </main>
      <footer className="site on-band">
        <div className="wrap">
          <nav aria-label="Footer">
            {NAV.map(([to, text]) => <Link key={to} to={to}>{text}</Link>)}
          </nav>
          <p>Figures are XBRL values that companies filed with the SEC, not audited here. Not investment advice.</p>
        </div>
      </footer>
    </SourceProvider>
  );
}
