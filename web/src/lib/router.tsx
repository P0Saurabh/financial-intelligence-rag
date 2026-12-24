import { useEffect, useSyncExternalStore, type AnchorHTMLAttributes, type MouseEvent } from "react";
import { fullTitle } from "./meta.ts";

const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
/** True after the first in-app navigation, so new pages move focus but the first load does not. */
export let navigated = false;

window.addEventListener("popstate", () => { navigated = true; emit(); });

export function navigate(to: string, opts: { replace?: boolean } = {}) {
  const samePath = new URL(to, location.origin).pathname === location.pathname;
  history[opts.replace ? "replaceState" : "pushState"](null, "", to);
  navigated = true;
  if (!samePath) window.scrollTo(0, 0);
  emit();
}

const subscribe = (l: () => void) => { listeners.add(l); return () => void listeners.delete(l); };

export function useLocation() {
  const href = useSyncExternalStore(subscribe, () => location.pathname + location.search);
  const url = new URL(href, location.origin);
  return { path: url.pathname, params: url.searchParams };
}

export function Link({ to, onClick, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { to: string }) {
  return (
    <a
      {...rest}
      href={to}
      onClick={(e: MouseEvent<HTMLAnchorElement>) => {
        onClick?.(e);
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        navigate(to);
      }}
    />
  );
}

/** Title, meta description, and focus on the page heading after an in-app navigation. */
export function usePage(title: string, description: string) {
  useEffect(() => {
    document.title = fullTitle(title);
    document.querySelector('meta[name="description"]')?.setAttribute("content", description);
  }, [title, description]);
  useEffect(() => {
    if (navigated) document.querySelector<HTMLElement>("main h1")?.focus({ preventScroll: true });
  }, []);
}
