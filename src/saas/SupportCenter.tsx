import { useCallback, useEffect, useState } from "react";
import { Modal } from "../components/Modal";
import { Button, Field, Input, Select, Textarea } from "../components/primitives";
import { getToken } from "../data/backend";
import { IS_SAAS } from "../domain/edition";

/**
 * Help & support — the customer's side of the ticket system.
 *
 * A "Help" button on every screen of the subscription edition. Anyone can
 * raise a ticket (with up to two screenshots); admins and managers see the
 * whole company's tickets, everyone else their own. Replies from support
 * arrive here and by email. Tickets live with the provider, not in the
 * customer's CRM, so this works even when the subscription has lapsed.
 */

interface Ticket {
  id: string; ref: string; subject: string; category: string; priority: string;
  status: "open" | "in_progress" | "waiting_customer" | "resolved" | "closed";
  raisedBy: string; createdAt: string; updatedAt: string; unread: boolean;
}
interface Message { author_kind: "customer" | "support" | "system"; author_name: string; body: string; attachments: { name: string; data: string }[]; at: string }
interface Shot { name: string; data: string }

const STATUS: Record<Ticket["status"], string> = {
  open: "Open", in_progress: "In progress", waiting_customer: "Waiting for your reply", resolved: "Resolved", closed: "Closed",
};
const TONE: Record<Ticket["status"], string> = {
  open: "warn", in_progress: "flat", waiting_customer: "bad", resolved: "good", closed: "good",
};

async function call<T>(action: string, body: Record<string, unknown> = {}): Promise<T> {
  const token = await getToken()();
  const r = await fetch(`/api/support/${action}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  const j = (await r.json().catch(() => ({}))) as { error?: string } & T;
  if (!r.ok) throw new Error(j.error || "Support isn't reachable just now.");
  return j;
}

const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** Screenshots, shrunk in the browser so a 4K capture stays well under the limit. */
async function toShot(file: File): Promise<Shot | null> {
  if (!file.type.startsWith("image/")) return null;
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const scale = Math.min(1, 1600 / Math.max(img.width, img.height));
    const c = document.createElement("canvas");
    c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
    c.getContext("2d")?.drawImage(img, 0, 0, c.width, c.height);
    return { name: file.name, data: c.toDataURL("image/jpeg", 0.82) };
  } catch { return null; } finally { URL.revokeObjectURL(url); }
}

function Shots({ shots, onChange }: { shots: Shot[]; onChange: (s: Shot[]) => void }) {
  return (
    <div className="stack" style={{ gap: 6 }}>
      <label className="field-hint" style={{ cursor: "pointer" }}>
        <input type="file" accept="image/*" multiple hidden onChange={async (e) => {
          const files = Array.from(e.target.files ?? []).slice(0, 2 - shots.length);
          const added = (await Promise.all(files.map(toShot))).filter((s): s is Shot => !!s);
          onChange([...shots, ...added].slice(0, 2));
          e.target.value = "";
        }} />
        {shots.length < 2 ? "📎 Attach a screenshot (up to 2)" : "Two screenshots attached"}
      </label>
      {shots.length ? (
        <div className="row" style={{ gap: 8 }}>
          {shots.map((s, i) => (
            <span key={i} className="notice notice-flat" style={{ padding: "4px 8px" }}>
              {s.name} <Button size="sm" tone="quiet" onClick={() => onChange(shots.filter((_, j) => j !== i))}>×</Button>
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function SupportCenter({ screen }: { screen?: string }) {
  const [open, setOpen] = useState(() => typeof window !== "undefined" && new URLSearchParams(window.location.search).get("support") === "1");
  const [view, setView] = useState<"list" | "new" | { id: string }>("list");
  const [tickets, setTickets] = useState<Ticket[] | null>(null);
  const [unread, setUnread] = useState(0);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const r = await call<{ tickets: Ticket[] }>("list");
      setTickets(r.tickets);
      setUnread(r.tickets.filter((t) => t.unread).length);
      setError("");
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }, []);

  /* Check for replies on load and every five minutes, for the badge. */
  useEffect(() => {
    if (!IS_SAAS) return;
    void load();
    const t = window.setInterval(() => void load(), 5 * 60_000);
    return () => window.clearInterval(t);
  }, [load]);

  if (!IS_SAAS) return null;

  return (
    <>
      <button
        type="button"
        onClick={() => { setOpen(true); setView("list"); void load(); }}
        aria-label="Help and support"
        style={{
          position: "fixed", right: 20, bottom: 20, zIndex: 40, border: 0, borderRadius: 999,
          padding: "11px 18px", background: "var(--brand, #f58220)", color: "#fff", fontWeight: 700,
          boxShadow: "0 8px 24px rgba(0,0,0,.18)", cursor: "pointer", display: "flex", alignItems: "center", gap: 8,
        }}
      >
        <span aria-hidden>?</span> Help
        {unread ? <span style={{ background: "#fff", color: "#c0392b", borderRadius: 999, padding: "0 7px", fontSize: 12 }}>{unread}</span> : null}
      </button>

      <Modal open={open} side title="Help & support" description="Ask a question, report a problem or request a feature. Our team replies here and by email."
        onClose={() => setOpen(false)}>
        {error ? <div className="notice notice-bad"><span>{error}</span></div> : null}
        {view === "list" ? (
          <TicketList tickets={tickets} onNew={() => setView("new")} onOpen={(id) => setView({ id })} />
        ) : view === "new" ? (
          <NewTicket screen={screen} onCancel={() => setView("list")} onDone={async (id) => { await load(); setView({ id }); }} />
        ) : (
          <Thread id={view.id} onBack={() => { setView("list"); void load(); }} />
        )}
      </Modal>
    </>
  );
}

function TicketList({ tickets, onNew, onOpen }: { tickets: Ticket[] | null; onNew: () => void; onOpen: (id: string) => void }) {
  return (
    <div className="stack">
      <Button tone="primary" onClick={onNew}>+ New support ticket</Button>
      {tickets === null ? <p className="field-hint">Loading…</p> : !tickets.length ? (
        <p className="field-hint">No tickets yet. Anything not working as expected? Raise one — it reaches our support team straight away.</p>
      ) : tickets.map((t) => (
        <button key={t.id} type="button" onClick={() => onOpen(t.id)} className="card"
          style={{ textAlign: "left", padding: "10px 12px", cursor: "pointer", border: "1px solid var(--line, #e3e8ef)", borderRadius: 10, background: "#fff" }}>
          <div className="spread">
            <strong>{t.unread ? "● " : ""}{t.subject}</strong>
            <span className={`notice notice-${TONE[t.status]}`} style={{ padding: "1px 8px", fontSize: 12 }}>{STATUS[t.status]}</span>
          </div>
          <div className="field-hint">{t.ref} · {t.category} · {t.raisedBy} · updated {when(t.updatedAt)}</div>
        </button>
      ))}
    </div>
  );
}

function NewTicket({ screen, onCancel, onDone }: { screen?: string; onCancel: () => void; onDone: (id: string) => void }) {
  const [subject, setSubject] = useState("");
  const [category, setCategory] = useState("bug");
  const [priority, setPriority] = useState("normal");
  const [body, setBody] = useState("");
  const [shots, setShots] = useState<Shot[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async () => {
    setBusy(true); setError("");
    try {
      const r = await call<{ ticket: Ticket }>("create", {
        subject, category, priority, body, attachments: shots,
        context: { screen: screen ?? document.title, url: window.location.pathname },
      });
      onDone(r.ticket.id);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); setBusy(false); }
  };
  return (
    <div className="stack">
      <Field label="Subject"><Input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="e.g. Quotation PDF shows the wrong tax" autoFocus /></Field>
      <div className="row" style={{ gap: 12 }}>
        <Field label="Type">
          <Select value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="bug">Something isn't working</option>
            <option value="question">How do I…?</option>
            <option value="feature">Feature request / customisation</option>
            <option value="data">Data import or correction</option>
            <option value="billing">Subscription & billing</option>
            <option value="other">Other</option>
          </Select>
        </Field>
        <Field label="How urgent?">
          <Select value={priority} onChange={(e) => setPriority(e.target.value)}>
            <option value="low">Low — whenever you can</option>
            <option value="normal">Normal</option>
            <option value="high">High — slowing us down</option>
            <option value="urgent">Urgent — we can't work</option>
          </Select>
        </Field>
      </div>
      <Field label="What happened?" hint="Steps you took, what you expected, what you saw. The screen you're on is attached automatically.">
        <Textarea rows={6} value={body} onChange={(e) => setBody(e.target.value)} />
      </Field>
      <Shots shots={shots} onChange={setShots} />
      {error ? <div className="notice notice-bad"><span>{error}</span></div> : null}
      <div className="row" style={{ justifyContent: "flex-end" }}>
        <Button tone="quiet" onClick={onCancel}>Cancel</Button>
        <Button tone="primary" loading={busy} loadingLabel="Sending…" disabled={busy || !subject.trim() || !body.trim()} onClick={() => void submit()}>Raise ticket</Button>
      </div>
    </div>
  );
}

function Thread({ id, onBack }: { id: string; onBack: () => void }) {
  const [data, setData] = useState<{ ticket: Ticket; messages: Message[] } | null>(null);
  const [reply, setReply] = useState("");
  const [shots, setShots] = useState<Shot[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try { setData(await call("get", { id })); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }, [id]);
  useEffect(() => { void load(); }, [load]);

  const act = async (action: "reply" | "close") => {
    setBusy(true); setError("");
    try {
      await call(action, { id, body: reply, attachments: shots });
      setReply(""); setShots([]);
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    setBusy(false);
  };

  if (!data) return <p className="field-hint">{error || "Loading…"}</p>;
  const t = data.ticket;
  const done = t.status === "closed";
  return (
    <div className="stack">
      <div className="spread">
        <Button tone="quiet" size="sm" onClick={onBack}>← All tickets</Button>
        <span className={`notice notice-${TONE[t.status]}`} style={{ padding: "2px 10px" }}>{STATUS[t.status]}</span>
      </div>
      <div><strong>{t.subject}</strong><div className="field-hint">{t.ref} · {t.category} · priority {t.priority}</div></div>
      <div className="stack" style={{ gap: 8 }}>
        {data.messages.map((m, i) => m.author_kind === "system" ? (
          <p key={i} className="field-hint" style={{ textAlign: "center", margin: 0 }}>{m.body} · {when(m.at)}</p>
        ) : (
          <div key={i} style={{
            alignSelf: m.author_kind === "support" ? "flex-start" : "flex-end", maxWidth: "88%",
            background: m.author_kind === "support" ? "#eef3fa" : "#fff", border: "1px solid var(--line, #e3e8ef)",
            borderRadius: 12, padding: "8px 12px",
          }}>
            <div className="field-hint">{m.author_kind === "support" ? `Support · ${m.author_name}` : m.author_name} · {when(m.at)}</div>
            <div style={{ whiteSpace: "pre-wrap" }}>{m.body}</div>
            {(m.attachments ?? []).map((a, j) => <img key={j} src={a.data} alt={a.name} style={{ maxWidth: "100%", marginTop: 6, borderRadius: 8 }} />)}
          </div>
        ))}
      </div>
      {done ? <p className="field-hint">This ticket is closed. Raise a new one if you need anything else.</p> : (
        <>
          <Field label={t.status === "resolved" ? "Still not right? Reply to re-open it" : "Reply"}>
            <Textarea rows={3} value={reply} onChange={(e) => setReply(e.target.value)} />
          </Field>
          <Shots shots={shots} onChange={setShots} />
          {error ? <div className="notice notice-bad"><span>{error}</span></div> : null}
          <div className="row" style={{ justifyContent: "space-between" }}>
            <Button tone="quiet" size="sm" disabled={busy} onClick={() => void act("close")}>Close ticket — it's sorted</Button>
            <Button tone="primary" loading={busy} disabled={busy || !reply.trim()} onClick={() => void act("reply")}>Send reply</Button>
          </div>
        </>
      )}
    </div>
  );
}
