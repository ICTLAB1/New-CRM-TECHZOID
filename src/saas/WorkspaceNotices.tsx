import { useEffect, useState } from "react";
import { getSupabase } from "../data/supabase";
import { signOut } from "../data/session";
import { LicenceBanner } from "./LicenceBanner";
import { SUPPORT_EMAIL } from "./supportEntry";
import type { WorkspaceInfo } from "./workspace";

/**
 * What sits above every screen of a customer's CRM: the licence banner,
 * announcements from ZoidFlow, and — when ZoidFlow Support has opened this
 * CRM from the console — a bar that says so and when it ends.
 */

const SEEN = "zf.announcements.dismissed";
function dismissed(): string[] { try { return JSON.parse(localStorage.getItem(SEEN) ?? "[]"); } catch { return []; } }

export function WorkspaceNotices({ info }: { info: WorkspaceInfo | null }) {
  const [hidden, setHidden] = useState<string[]>(dismissed);
  const list = (info?.announcements ?? []).filter((a) => !hidden.includes(a.id));
  const hide = (id: string) => {
    const next = [...hidden, id].slice(-50);
    setHidden(next);
    try { localStorage.setItem(SEEN, JSON.stringify(next)); } catch { /* fine */ }
  };
  return (
    <>
      <SupportSessionBar companyName={info?.companyName ?? ""} />
      {list.map((a) => (
        <div key={a.id} className={`page-banner notice notice-${a.tone === "critical" ? "bad" : a.tone === "warning" ? "warn" : a.tone === "success" ? "good" : "info"}`} role="status">
          <span><strong>{a.title}</strong>{a.body ? ` — ${a.body}` : ""}</span>
          <span style={{ display: "flex", gap: 8 }}>
            {a.link_url ? <a className="btn btn-sm btn-primary" href={a.link_url} target="_blank" rel="noreferrer">{a.link_label || "Learn more"}</a> : null}
            {a.tone !== "critical" ? <button className="btn btn-sm btn-quiet" onClick={() => hide(a.id)}>Dismiss</button> : null}
          </span>
        </div>
      ))}
      <LicenceBanner info={info} />
    </>
  );
}

function SupportSessionBar({ companyName }: { companyName: string }) {
  const [until, setUntil] = useState<Date | null>(null);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    let live = true;
    void getSupabase().auth.getSession().then(({ data }) => {
      const s = data.session;
      if (!live || !s || (s.user.email ?? "").toLowerCase() !== SUPPORT_EMAIL) return;
      const stored = Number(sessionStorage.getItem("zf.support.until") ?? "");
      setUntil(new Date((stored || s.expires_at || 0) * 1000));
    });
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => { live = false; clearInterval(t); };
  }, []);
  useEffect(() => { if (until && now >= until.getTime()) void signOut(); }, [now, until]);
  if (!until) return null;
  const mins = Math.max(0, Math.round((until.getTime() - now) / 60000));
  return (
    <div className="page-banner notice notice-warn zf-support-bar" role="status">
      <span>🛟 You're inside <strong>{companyName || "this customer's"}</strong> CRM as <strong>ZoidFlow Support</strong> · full Admin view · ends at {until.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} ({mins} min left). Everything you do here is recorded.</span>
      <button className="btn btn-sm btn-primary" onClick={() => { sessionStorage.removeItem("zf.support.until"); void signOut().then(() => window.close()); }}>End support session</button>
    </div>
  );
}
