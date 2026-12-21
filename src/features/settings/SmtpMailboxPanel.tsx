import { useCallback, useEffect, useState } from "react";
import { Button, Card, Chip, Field, Input, Select } from "../../components/primitives";
import { Confirm } from "../../components/Modal";
import { useToast } from "../../components/Toast";
import { fnPath, fnToken } from "../../data/functions";

/**
 * Settings → Integrations → "Gmail, Zoho or other email".
 *
 * For people and companies that are not on Microsoft 365. Connecting is by
 * SMTP: pick the provider, give the address and an app password, and the
 * server signs in once to check before anything is saved. The password is
 * stored sealed on the server and is never shown again.
 */

type Scope = "personal" | "company";
interface Preset { id: string; label: string; host: string; port: number; security: "ssl" | "starttls" }
interface Account {
  provider: string; email: string; displayName: string; host: string; port: number;
  security: "ssl" | "starttls"; username: string; connectedAt: string;
}
interface Status {
  presets: Preset[]; canStore: boolean; canEditCompany: boolean;
  personal: Account | null; company: Account | null;
}

async function call<T>(body: Record<string, unknown>): Promise<T> {
  const res = await fetch(fnPath("smtp-mailbox"), {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + ((await fnToken()) ?? "") },
    body: JSON.stringify(body),
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok || payload?.ok === false) throw new Error(String(payload?.error ?? "That didn't work just now."));
  return payload as T;
}

const HELP: Record<string, string> = {
  gmail: "Gmail and Google Workspace need an App Password, not your normal password: Google Account → Security → 2-Step Verification → App passwords.",
  zoho_in: "If two-factor sign-in is on, create an app-specific password in Zoho Accounts → Security.",
  zoho: "If two-factor sign-in is on, create an app-specific password in Zoho Accounts → Security.",
  yahoo: "Yahoo needs an app password: Account security → Generate app password.",
  godaddy: "Use your GoDaddy email address and its password.",
  hostinger: "Use your Hostinger email address and its password.",
  other: "Your email provider's SMTP details are usually in its help pages or your hosting control panel (often mail.yourdomain.com, port 465 with SSL).",
};

export function SmtpMailboxPanel() {
  const [status, setStatus] = useState<Status | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    try { setStatus(await call<Status>({ action: "status" })); setFailed(false); }
    catch { setFailed(true); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const connected = status?.personal || status?.company;
  return (
    <Card
      title="Gmail, Zoho or other email"
      actions={!status ? null : connected ? <Chip tone="good">Connected</Chip> : <Chip tone="neutral">Not connected</Chip>}
    >
      <p className="muted" style={{ marginTop: 0 }}>
        Not on Microsoft 365? Connect Gmail / Google Workspace, Zoho, GoDaddy, Hostinger, Yahoo or any
        email that gives SMTP details, and quotations, invoices and reminders go out from that address.
      </p>
      {failed ? <div className="notice notice-flat muted">Couldn't check this just now.</div> : null}
      {status && !status.canStore ? (
        <div className="notice notice-bad">Email passwords can't be stored on this server yet. Ask support to finish the set-up.</div>
      ) : null}
      {status ? (
        <>
          <MailboxEditor
            scope="personal"
            title="Your own mailbox"
            hint="Everything you send from the CRM goes out from this address."
            presets={status.presets}
            account={status.personal}
            disabled={!status.canStore}
            onChanged={load}
          />
          {status.canEditCompany || status.company ? (
            <div style={{ marginTop: 14, borderTop: "1px solid var(--rule)", paddingTop: 14 }}>
              <MailboxEditor
                scope="company"
                title="Company email"
                hint="Used for automatic reminders and for anyone who hasn't connected their own mailbox — for example info@ or accounts@. Replies still go to the right salesperson."
                presets={status.presets}
                account={status.company}
                disabled={!status.canStore || !status.canEditCompany}
                onChanged={load}
              />
            </div>
          ) : null}
        </>
      ) : null}
    </Card>
  );
}

function MailboxEditor({ scope, title, hint, presets, account, disabled, onChanged }: {
  scope: Scope; title: string; hint: string; presets: Preset[]; account: Account | null; disabled: boolean;
  onChanged: () => Promise<void> | void;
}) {
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState<"" | "save" | "test" | "off">("");
  const [error, setError] = useState("");
  const [confirmOff, setConfirmOff] = useState(false);
  const [form, setForm] = useState(() => blank(account));

  function blank(a: Account | null) {
    return {
      provider: a?.provider ?? "gmail", email: a?.email ?? "", displayName: a?.displayName ?? "",
      host: a?.host ?? "", port: String(a?.port ?? 465), security: a?.security ?? "ssl",
      username: a && a.username !== a.email ? a.username : "", password: "",
    };
  }
  const set = (k: keyof ReturnType<typeof blank>) => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));
  const isOther = form.provider === "other";

  async function save() {
    setError(""); setBusy("save");
    try {
      await call({ action: "save", scope, ...form, port: Number(form.port) });
      toast(`${form.email} connected — the CRM signed in to check it.`, "good");
      setEditing(false);
      await onChanged();
    } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
    setBusy("");
  }
  async function test() {
    setError(""); setBusy("test");
    try {
      const r = await call<{ to: string }>({ action: "test", scope });
      toast(`Test email sent to ${r.to}.`, "good");
    } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
    setBusy("");
  }
  async function disconnect() {
    setConfirmOff(false); setError(""); setBusy("off");
    try { await call({ action: "disconnect", scope }); toast("Disconnected"); await onChanged(); }
    catch (err) { setError(err instanceof Error ? err.message : String(err)); }
    setBusy("");
  }

  return (
    <div>
      <div className="spread wrap" style={{ gap: 10 }}>
        <div>
          <strong>{title}</strong>
          <div className="field-hint">{hint}</div>
        </div>
        {!editing && !disabled ? (
          <Button size="sm" tone={account ? "default" : "primary"} onClick={() => { setForm(blank(account)); setEditing(true); }}>
            {account ? "Change" : "Connect email"}
          </Button>
        ) : null}
      </div>

      {account && !editing ? (
        <div className="notice notice-flat" style={{ marginTop: 10 }}>
          <div className="spread wrap" style={{ width: "100%", gap: 10 }}>
            <span>Sending as <strong>{account.displayName ? `${account.displayName} <${account.email}>` : account.email}</strong></span>
            {!disabled ? (
              <span className="row-tight" style={{ gap: 8 }}>
                <Button size="sm" tone="default" loading={busy === "test"} onClick={() => void test()}>Send a test</Button>
                <Button size="sm" tone="quiet" disabled={!!busy} onClick={() => setConfirmOff(true)}>Disconnect</Button>
              </span>
            ) : null}
          </div>
        </div>
      ) : null}

      {editing ? (
        <div style={{ marginTop: 10 }}>
          <div className="grid grid-2">
            <Field label="Email provider">
              <Select value={form.provider} onChange={set("provider")}>
                {presets.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
              </Select>
            </Field>
            <Field label="Email address">
              <Input type="email" value={form.email} onChange={set("email")} placeholder="you@yourcompany.com" autoComplete="off" />
            </Field>
            <Field label={form.provider === "gmail" ? "App password" : "Password"} hint={account ? "Leave blank to keep the saved one." : undefined}>
              <Input type="password" value={form.password} onChange={set("password")} autoComplete="new-password" />
            </Field>
            <Field label="Name people see (optional)">
              <Input value={form.displayName} onChange={set("displayName")} placeholder={scope === "company" ? "Your Company Sales" : "Your name"} />
            </Field>
          </div>
          {isOther ? (
            <div className="grid grid-2" style={{ marginTop: 8 }}>
              <Field label="SMTP server">
                <Input value={form.host} onChange={set("host")} placeholder="mail.yourcompany.com" />
              </Field>
              <Field label="Port and security">
                <Select
                  value={`${form.port}:${form.security}`}
                  onChange={(e) => { const [p = "465", s = "ssl"] = e.target.value.split(":"); setForm((f) => ({ ...f, port: p, security: s as "ssl" | "starttls" })); }}
                >
                  <option value="465:ssl">465 — SSL</option>
                  <option value="587:starttls">587 — STARTTLS</option>
                </Select>
              </Field>
              <Field label="Login name (if different from the email)">
                <Input value={form.username} onChange={set("username")} autoComplete="off" />
              </Field>
            </div>
          ) : null}
          <p className="field-hint" style={{ marginTop: 8 }}>{HELP[form.provider] ?? HELP.other}</p>
          <div className="row-tight" style={{ gap: 8, marginTop: 10 }}>
            <Button size="sm" tone="primary" loading={busy === "save"} loadingLabel="Signing in to check…" onClick={() => void save()}>
              Check and save
            </Button>
            <Button size="sm" tone="quiet" disabled={!!busy} onClick={() => { setEditing(false); setError(""); }}>Cancel</Button>
          </div>
        </div>
      ) : null}

      {error ? <div className="notice notice-bad" style={{ marginTop: 10 }}>{error}</div> : null}

      <Confirm
        open={confirmOff}
        title="Disconnect this email?"
        body={scope === "company"
          ? "Automatic reminders will stop going out from this address until another one is connected."
          : "Your emails will go out from the company email instead, if one is set."}
        confirmLabel="Disconnect"
        tone="danger"
        onConfirm={() => void disconnect()}
        onCancel={() => setConfirmOff(false)}
      />
    </div>
  );
}
