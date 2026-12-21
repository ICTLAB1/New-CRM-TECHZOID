import { useEffect, useState } from "react";
import { IS_SAAS } from "../domain/edition";

/**
 * The workspace code — which customer's CRM this browser is using.
 *
 * In the subscription edition every customer has their own CRM behind one
 * address. The code (e.g. "acme") picks which. It arrives three ways:
 *
 *   1. typed on the sign-in screen,
 *   2. on a link — ?w=acme — in a portal email or a shared form,
 *   3. remembered in this browser from last time.
 *
 * Every call to /api then carries it as `X-Workspace`, so the server knows
 * whose database to open. The server does not TRUST it for access: a
 * sign-in token from one workspace is signed with that workspace's own key
 * and fails anywhere else.
 */

const KEY = "saas.workspace";
const CODE = /^[a-z][a-z0-9-]{2,30}$/;

export function normaliseCode(raw: string): string {
  return String(raw ?? "").trim().toLowerCase();
}

export function isValidCode(raw: string): boolean {
  return CODE.test(normaliseCode(raw));
}

function fromUrl(): string {
  if (typeof window === "undefined") return "";
  const w = new URLSearchParams(window.location.search).get("w");
  return w && isValidCode(w) ? normaliseCode(w) : "";
}

export function getWorkspace(): string {
  const url = fromUrl();
  if (url) return url;
  try { return normaliseCode(localStorage.getItem(KEY) ?? ""); } catch { return ""; }
}

export function setWorkspace(code: string): void {
  try {
    if (code) localStorage.setItem(KEY, normaliseCode(code)); else localStorage.removeItem(KEY);
  } catch { /* private mode: the code just isn't remembered */ }
  cached = null;
}

/** Add `?w=<code>` to a link that will be opened by somebody outside the CRM. */
export function withWorkspace(url: string): string {
  if (!IS_SAAS) return url;
  const code = getWorkspace();
  if (!code) return url;
  try {
    const u = new URL(url, typeof window === "undefined" ? "https://x" : window.location.origin);
    u.searchParams.set("w", code);
    return /^https?:\/\//i.test(url) ? u.toString() : `${u.pathname}${u.search}${u.hash}`;
  } catch { return url; }
}

let installed = false;

/**
 * Send the workspace code with every request to this app's own /api.
 * Wraps window.fetch once, at start-up; requests to any other host are
 * passed through untouched, so the code never leaves for a third party.
 */
export function installWorkspaceFetch(): void {
  if (!IS_SAAS || installed || typeof window === "undefined") return;
  installed = true;
  /* Remember a code that arrived on a link. */
  const url = fromUrl();
  if (url) setWorkspace(url);

  const original = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    try {
      const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const target = new URL(raw, window.location.origin);
      const code = getWorkspace();
      if (code && target.origin === window.location.origin && target.pathname.startsWith("/api/")) {
        const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
        headers.set("X-Workspace", code);
        return original(input, { ...init, headers });
      }
    } catch { /* fall through to the untouched call */ }
    return original(input, init);
  };
}

/* ── what the server says about this workspace ───────────────────────── */

export interface ModuleInfo { key: string; label: string; description: string; nav: string[] }
export interface PlanOffer {
  code: string; name: string; price: number; minUsers: number; threeYearDiscount: number;
  features: string[]; modules: string[] | null; description: string;
}

export interface WorkspaceInfo {
  slug: string;
  companyName: string;
  productName: string;
  status: "active" | "trial" | "grace" | "readonly" | "locked" | "suspended" | "pending";
  endsOn: string | null;
  daysLeft: number;
  expiringSoon: boolean;
  graceDaysLeft: number | null;
  lockInDays: number | null;
  plan: string | null;
  planName?: string | null;
  /** Module keys the plan includes; null = everything. */
  modules?: string[] | null;
  plans?: PlanOffer[];
  catalog?: { core: { label: string; description: string }[]; modules: ModuleInfo[] };
  support: string;
  announcements?: { id: string; title: string; body: string; tone: "info" | "success" | "warning" | "critical"; link_label: string; link_url: string }[];
  seats?: { allowed: boolean; limit: number; used: number; free: number };
}

let cached: Promise<WorkspaceInfo | null> | null = null;

export function fetchWorkspaceInfo(token?: string | null, fresh = false): Promise<WorkspaceInfo | null> {
  if (!IS_SAAS || !getWorkspace()) return Promise.resolve(null);
  if (cached && !fresh && !token) return cached;
  const p = fetch("/api/workspace", { headers: token ? { Authorization: `Bearer ${token}` } : {} })
    .then(async (r) => (r.ok ? ((await r.json()) as WorkspaceInfo) : null))
    .catch(() => null);
  if (!token) cached = p;
  return p;
}

/** The workspace info, for screens. Null in TechZoid's own edition. */
export function useWorkspaceInfo(token?: string | null): WorkspaceInfo | null {
  const [info, setInfo] = useState<WorkspaceInfo | null>(null);
  useEffect(() => {
    let live = true;
    void fetchWorkspaceInfo(token, true).then((i) => { if (live) setInfo(i); });
    return () => { live = false; };
  }, [token]);
  return info;
}
