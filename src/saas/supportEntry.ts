import { IS_SAAS } from "../domain/edition";
import { getSupabase } from "../data/supabase";

/**
 * ZoidFlow Support opening a customer's CRM from the owner's console.
 *
 * The console opens  app.zoidflow.com/?w=<code>#zf-support=<one-time code>.
 * Before the CRM draws anything, the code is traded at /api/support/exchange
 * for a session of the hidden support account — an Admin that is never
 * counted as a seat, has no password, and whose session ends on the minute
 * the console chose. The code is wiped from the address bar first, so it
 * never sits in history or gets shared by accident.
 */

export const SUPPORT_EMAIL = "support@zoidflow.support";
const UNTIL = "zf.support.until";

export async function takeSupportCode(): Promise<void> {
  if (!IS_SAAS || typeof window === "undefined") return;
  const m = /(?:^#|&)zf-support=([A-Za-z0-9_-]{20,200})/.exec(window.location.hash);
  if (!m) return;
  history.replaceState(null, "", window.location.pathname + window.location.search);
  try {
    const r = await fetch("/api/support/exchange", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code: m[1] }),
    });
    const body = await r.json().catch(() => ({}));
    if (!r.ok) { sessionStorage.setItem("zf.support.error", body.error || "That support link didn't work."); return; }
    await getSupabase().auth.setSession({ access_token: body.access_token, refresh_token: body.refresh_token });
    sessionStorage.setItem(UNTIL, String(body.expires_at ?? ""));
  } catch {
    sessionStorage.setItem("zf.support.error", "Couldn't reach ZoidFlow to start the support session.");
  }
}

export function supportError(): string {
  try { const e = sessionStorage.getItem("zf.support.error"); sessionStorage.removeItem("zf.support.error"); return e ?? ""; } catch { return ""; }
}
