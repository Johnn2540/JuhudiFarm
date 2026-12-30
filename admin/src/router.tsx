/** Tiny path router for /admin/* (no dependency needed). */
import { createContext, useContext, useEffect, useState, type ReactNode, type MouseEvent } from "react";

const BASE = "/admin";
const Ctx = createContext<{ path: string; query: URLSearchParams; go: (to: string) => void }>({ path: "/", query: new URLSearchParams(), go: () => {} });

const current = () => ({ path: location.pathname.replace(BASE, "") || "/", query: new URLSearchParams(location.search) });

export function Router({ children }: { children: ReactNode }) {
  const [loc, setLoc] = useState(current);
  useEffect(() => {
    const on = () => setLoc(current());
    addEventListener("popstate", on);
    return () => removeEventListener("popstate", on);
  }, []);
  const go = (to: string) => {
    history.pushState(null, "", BASE + to);
    setLoc(current());
    scrollTo(0, 0);
  };
  return <Ctx.Provider value={{ ...loc, go }}>{children}</Ctx.Provider>;
}

export const useRouter = () => useContext(Ctx);

/** Matches "/orders/:id" style patterns. */
export function match(pattern: string, path: string): Record<string, string> | null {
  const p = pattern.split("/");
  const a = path.split("/");
  if (p.length !== a.length) return null;
  const out: Record<string, string> = {};
  for (let i = 0; i < p.length; i++) {
    if (p[i]!.startsWith(":")) out[p[i]!.slice(1)] = decodeURIComponent(a[i]!);
    else if (p[i] !== a[i]) return null;
  }
  return out;
}

export function Link({ to, children, className }: { to: string; children: ReactNode; className?: string }) {
  const { go } = useRouter();
  return (
    <a
      href={BASE + to}
      className={className}
      onClick={(e: MouseEvent) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
        e.preventDefault();
        go(to);
      }}
    >
      {children}
    </a>
  );
}
