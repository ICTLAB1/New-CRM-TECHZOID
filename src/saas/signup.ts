/**
 * Self-service trial sign-up (subscription edition only).
 *
 * A prospective customer registers at app.zoidflow.com, confirms their
 * email, and the server builds them their own CRM on the trial. These call
 * the public /api/signup/* endpoints — no workspace and no token yet.
 */

async function post<T>(action: string, body: unknown): Promise<T> {
  const r = await fetch(`/api/signup/${action}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const j = (await r.json().catch(() => ({}))) as T & { error?: string };
  if (!r.ok) throw new Error(j.error || "Something went wrong. Please try again.");
  return j;
}

export interface StartResult { ok: true; email: string; slug: string }
export interface VerifyResult { ok: true; slug: string; email: string; signInUrl: string; existed?: boolean }

export const startSignup = (b: { companyName: string; name: string; email: string; password: string; slug?: string }) =>
  post<StartResult>("start", b);

export const verifySignup = (token: string) => post<VerifyResult>("verify", { token });

export const checkSlug = (slug: string) => post<{ available: boolean; reason?: string }>("check", { slug });

/** The ?verify=… token from a confirmation link, if this page was opened from one. */
export function verifyTokenFromUrl(): string | null {
  if (typeof window === "undefined") return null;
  return new URLSearchParams(window.location.search).get("verify");
}

/** app.zoidflow.com/?start=trial opens straight on the sign-up form. */
export function wantsSignup(): boolean {
  if (typeof window === "undefined") return false;
  return new URLSearchParams(window.location.search).get("start") === "trial";
}
