import { useCallback, useEffect, useState } from "react";
import { PageHead } from "../../app/AppShell";
import { Button, Card, Chip, Field, Input, Select } from "../../components/primitives";
import { Confirm } from "../../components/Modal";
import { useToast } from "../../components/Toast";
import { diagnosticLines, isReady, nextAction, type Diagnostics } from "../../domain/integrations/diagnostics";
import { IntegrationError, type IntegrationsApi, type MailboxConnection } from "../../integrations/api";
import {
  integrationStatus, sendWhatsAppCheck, testGstinConnection, testVerificationConnection,
  type IntegrationStatus, type WhatsAppCheck,
} from "../../data/verification";
import { fnPath, fnToken, fnUrl } from "../../data/functions";
import { fmtDate } from "../../domain/dates";
import { defaultAccountsMailbox, readInvoiceFrom } from "../../domain/customers/invoiceSender";
import { POPUP_BLOCKED, openPendingTab } from "../../app/openTab";

/**
 * Settings → Integrations.
 *
 * Three connections, each with the same shape: what it does, whether it is
 * on, and — for whoever has to set it up — exactly what to do next. The
 * setup instructions are here rather than in a manual because the person
 * following them is already in this screen with the Azure portal in the
 * next tab.
 */

export interface IntegrationsScreenProps {
  api: IntegrationsApi;
  user: { id: string; name: string; role: string };
  /** The team, for choosing who owns a lead the website creates. */
  users: { id: string; name: string; role?: string }[];
  settings: Record<string, unknown>;
  onSettingsChange: (next: Record<string, unknown>) => void;
}

const isAdmin = (role: string) => role === "Admin";

export function IntegrationsScreen({ api, user, users, settings, onSettingsChange }: IntegrationsScreenProps) {
  /* Which keys are set, asked once when the screen opens. Null while it is
     still being asked, and null for good when it cannot be — a panel
     showing nothing beats one claiming "not connected" because it could not
     reach the server to find out. */
  const [status, setStatus] = useState<IntegrationStatus | null>(null);
  useEffect(() => { void integrationStatus().then(setStatus); }, []);

  return (
    <main className="page">
      <PageHead
        title="Integrations"
        sub="Email, WhatsApp and the assistant. Each one is optional — nothing here blocks the CRM."
      />
      <div className="stack" style={{ maxWidth: 760 }}>
        <MailboxPanel api={api} user={user} />
        <SharedMailboxPanel api={api} canEdit={isAdmin(user.role) || user.role === "Manager"} />
        <WhatsAppPanel status={status} />
        <VerificationPanel status={status} />
        <AssistantPanel />
        <InvoicingPanel settings={settings} onChange={onSettingsChange} canEdit={isAdmin(user.role)} />
        <WebhooksPanel
          api={api}
          settings={settings}
          users={users}
          onChange={onSettingsChange}
          canEdit={isAdmin(user.role) || user.role === "Manager"}
          isAdmin={isAdmin(user.role)}
        />
      </div>
    </main>
  );
}

/* ── Microsoft 365 ─────────────────────────────────────────────────── */

function MailboxPanel({ api, user }: { api: IntegrationsApi; user: { role: string } }) {
  const toast = useToast();
  const [mailbox, setMailbox] = useState<MailboxConnection | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [showSetup, setShowSetup] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setMailbox(await api.mailbox());
    } catch {
      /* Not being able to read the connection is not worth an alarm: the
         panel simply shows "not connected", which is also the safe default. */
      setMailbox(null);
    }
    setLoading(false);
  }, [api]);

  useEffect(() => { void load(); }, [load]);

  const connect = async () => {
    setError(""); setBusy(true);
    try {
      const url = await api.startMailboxConnection();
      /* A full redirect, not a popup. Popups are blocked often enough that
         the support cost outweighs keeping the page. */
      window.location.href = url;
    } catch (err) {
      setError(err instanceof IntegrationError ? err.message : "Couldn't start the connection.");
      setBusy(false);
    }
  };

  const disconnect = async () => {
    setConfirmDisconnect(false);
    setError(""); setBusy(true);
    try {
      await api.disconnectMailbox();
      setMailbox(null);
      toast("Microsoft 365 mailbox disconnected");
    } catch (err) {
      setError(err instanceof IntegrationError ? err.message : "Couldn't disconnect the mailbox.");
    }
    setBusy(false);
  };

  return (
    <Card
      title="Microsoft 365 mailbox"
      actions={loading ? null : mailbox ? <Chip tone="good">Connected</Chip> : <Chip tone="neutral">Not connected</Chip>}
    >
      <p className="muted" style={{ marginTop: 0 }}>
        Connect your own Microsoft 365 account and quotations, proformas and reminders go out from your
        address — customers reply straight to you, and a copy lands in your Sent Items. Everyone connects
        their own mailbox; this is not a shared setting.
      </p>

      <div className="notice notice-flat" style={{ marginTop: 12 }}>
        {loading ? (
          <span className="muted">Checking…</span>
        ) : mailbox ? (
          <div className="spread wrap" style={{ width: "100%", gap: 10 }}>
            <span>
              Sending as <strong>{mailbox.email || mailbox.displayName || "your Microsoft account"}</strong>
            </span>
            <Button size="sm" tone="quiet" disabled={busy} onClick={() => setConfirmDisconnect(true)}>
              Disconnect
            </Button>
          </div>
        ) : (
          <div className="spread wrap" style={{ width: "100%", gap: 10 }}>
            <span className="muted">Emails send from the shared company address.</span>
            <Button loading={busy} loadingLabel="Opening Microsoft…" size="sm" tone="primary" disabled={busy} onClick={() => void connect()}>
              Connect Microsoft 365
            </Button>
          </div>
        )}
      </div>

      {error ? <div className="notice notice-bad" style={{ marginTop: 10 }}>{error}</div> : null}

      <p className="field-hint" style={{ marginTop: 12 }}>
        The CRM asks for permission to <strong>send</strong> mail as you, and nothing else. It cannot read
        your inbox — the consent screen will say the same.
      </p>

      {isAdmin(user.role) ? (
        <div style={{ marginTop: 14, borderTop: "1px solid var(--rule)", paddingTop: 14 }}>
          <AdminConsent />
          <div style={{ marginTop: 14 }}>
            <Button size="sm" tone="default" onClick={() => setShowSetup((v) => !v)}>
              {showSetup ? "Hide the one-time setup" : "One-time setup for the company"}
            </Button>
          </div>
          {showSetup ? <AzureSetup api={api} /> : null}
        </div>
      ) : null}

      <Confirm
        open={confirmDisconnect}
        title="Disconnect your mailbox?"
        body="Your quotations will go out from the shared company address instead. You can reconnect at any time."
        confirmLabel="Disconnect"
        tone="danger"
        onConfirm={() => void disconnect()}
        onCancel={() => setConfirmDisconnect(false)}
      />
    </Card>
  );
}

/* ── shared mailboxes ──────────────────────────────────────────────── */

/**
 * Company mailboxes — accounts@, billing@ — as opposed to each person's own.
 *
 * The distinction is not cosmetic. A personal mailbox answers "who is this
 * person", so there is exactly one and disconnecting it is their own business.
 * A shared one answers "what does the company send from": payment reminders
 * and campaigns pick it, more than one person relies on it, and it has to
 * outlast whoever happened to connect it. They are different tables for that
 * reason, and this panel exists because the screen previously offered no way
 * to create the second kind at all.
 */
function SharedMailboxPanel({ api, canEdit }: { api: IntegrationsApi; canEdit: boolean }) {
  const [boxes, setBoxes] = useState<{ id: string; email: string }[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    void (async () => {
      try {
        const { mySendingAccounts } = await import("../../data/outreach");
        const rows = await mySendingAccounts();
        setBoxes(rows.map((r) => ({ id: r.id, email: r.email })));
      } catch {
        /* Same reasoning as the panel above: showing nothing beats claiming
           there are none because the list could not be fetched. */
        setBoxes(null);
      }
    })();
  }, []);

  const connect = async () => {
    setError(""); setBusy(true);
    try {
      window.location.href = await api.startMailboxConnection("shared");
    } catch (err) {
      setError(err instanceof IntegrationError ? err.message : "Couldn't start the connection.");
      setBusy(false);
    }
  };

  return (
    <Card
      title="Shared mailboxes"
      actions={boxes && boxes.length > 0 ? <Chip tone="good">{boxes.length} connected</Chip> : <Chip tone="neutral">None</Chip>}
    >
      <p className="muted">
        A mailbox the company sends from rather than a person — accounts@ for payment
        reminders, or a campaign address. Anyone authorised can send from it, replies go
        to whoever is covering it, and it keeps working when the person who set it up is
        away.
      </p>

      {boxes && boxes.length > 0 ? (
        <ul className="plain-list">
          {boxes.map((b) => <li key={b.id}><strong>{b.email}</strong></li>)}
        </ul>
      ) : (
        <p className="muted">No shared mailbox is connected yet.</p>
      )}

      {canEdit ? (
        <>
          <Button onClick={connect} disabled={busy}>
            {busy ? "Opening Microsoft…" : "Connect a shared mailbox"}
          </Button>
          <p className="muted">
            {/* The one thing people get wrong here, said before they click. */}
            Microsoft will ask you to sign in. Sign in <strong>as the shared mailbox
            itself</strong> (accounts@techzoidtechnologies.com and its password), not as
            yourself — whichever account you sign in as is the address mail will come
            from. You will be signed out of Microsoft in this tab afterwards.
          </p>
        </>
      ) : (
        <p className="muted">An Admin or Manager can connect one.</p>
      )}

      {error ? <p className="bad">{error}</p> : null}
    </Card>
  );
}

/* ── the guided Azure registration ─────────────────────────────────── */

function useCopy() {
  const toast = useToast();
  return async (value: string, label = value) => {
    try {
      await navigator.clipboard.writeText(value);
      toast(label + " copied");
    } catch {
      /* Denied permission, or an insecure origin. Say what to do instead. */
      toast("Couldn't copy — select the text and copy it manually", "warn");
    }
  };
}

function CopyRow({ label, value }: { label: string; value: string }) {
  const copyText = useCopy();
  const copy = () => void copyText(value, label);
  return (
    <div className="copy-row">
      <code>{value}</code>
      <Button size="sm" tone="quiet" onClick={copy} aria-label={"Copy " + label}>Copy</Button>
    </div>
  );
}

function AzureSetup({ api }: { api: IntegrationsApi }) {
  const copyText = useCopy();
  const [diag, setDiag] = useState<Diagnostics | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState("");

  /* The value Azure must be given, derived from where this page is actually
     running. The path is fixed: the deployed app registration points at it,
     and changing it breaks every existing connection. */
  const redirectUri = fnUrl("ms-oauth-callback");

  const check = useCallback(async () => {
    setError(""); setChecking(true);
    try {
      setDiag(await api.diagnostics());
    } catch (err) {
      setError(err instanceof IntegrationError ? err.message : "Couldn't run the check.");
      setDiag(null);
    }
    setChecking(false);
  }, [api]);

  useEffect(() => { void check(); }, [check]);

  const todo = diag ? nextAction(diag) : null;

  return (
    <div style={{ marginTop: 14 }}>
      <p className="muted" style={{ marginTop: 0 }}>
        Done once for the whole company, by someone with admin access to Azure. After this, everyone else
        just presses Connect.
      </p>

      <ol className="steps" style={{ marginTop: 16 }}>
        <li className="step">
          <div className="step-body">
            <div className="step-title">Create the app registration</div>
            <div>
              Open <a href="https://portal.azure.com" target="_blank" rel="noopener noreferrer">portal.azure.com</a> →
              Microsoft Entra ID → App registrations → <strong>New registration</strong>. Name it anything.
              Under supported account types choose <strong>Accounts in this organizational directory only</strong>,
              which stops anyone outside the company connecting.
            </div>
          </div>
        </li>

        <li className="step">
          <div className="step-body">
            <div className="step-title">Set the redirect URI</div>
            <div>Platform <strong>Web</strong>, and this address exactly:</div>
            <CopyRow label="Redirect URI" value={redirectUri} />
            <div className="field-hint">
              Character for character. Microsoft compares the whole string and refuses on any difference.
            </div>
          </div>
        </li>

        <li className="step">
          <div className="step-body">
            <div className="step-title">Add the send permission</div>
            <div>
              API permissions → Add a permission → Microsoft Graph → <strong>Delegated permissions</strong>.
              Tick <code className="mono">Mail.Send</code>, <code className="mono">User.Read</code> and{" "}
              <code className="mono">offline_access</code>, then Add.
            </div>
            <div className="field-hint">
              Delegated, not Application. The CRM sends as the signed-in person, never as the whole tenant.
            </div>
            <div className="field-hint">
              <strong>Not Mail.Read.</strong> It was on this list and has been taken off. Reply
              detection — noticing when a prospect answers, so a sequence stops chasing them — is not
              built yet, so asking for it now would be a permission granted and never used. Worse,
              every change to this list sends everybody back to “Need admin approval”, including
              people an administrator had already approved. It will be asked for at the point that
              feature is switched on, by the person switching it on.
            </div>
          </div>
        </li>

        <li className="step">
          <div className="step-body">
            <div className="step-title">Create a client secret</div>
            <div>
              Certificates &amp; secrets → New client secret. Copy the <strong>Value</strong> immediately —
              it is shown once and never again.
            </div>
            <div className="field-hint">
              The Value, not the Secret ID. Pasting the ID is the single most common mistake here, and the
              check below will tell you if you have.
            </div>
          </div>
        </li>

        <li className="step">
          <div className="step-body">
            <div className="step-title">Add the settings in Azure</div>
            <div>Azure portal → Function App techzoid-fn-web7gna6q5rns → Settings → Environment variables:</div>
            <div className="stack" style={{ gap: 6 }}>
              {[
                ["MS_CLIENT_ID", "the Application (client) ID from the app's Overview page"],
                ["MS_TENANT_ID", "the Directory (tenant) ID from the same page"],
                ["MS_CLIENT_SECRET", "the secret Value from step 4"],
                ["MS_REDIRECT_URI", "the address from step 2"],
              ].map(([name, what]) => (
                <div className="copy-row compact" key={name}>
                  <code>{name}</code>
                  <span className="field-hint">= {what}</span>
                  <Button size="sm" tone="quiet" onClick={() => void copyText(name!)} aria-label={"Copy " + name}>Copy</Button>
                </div>
              ))}
            </div>
          </div>
        </li>

        <li className="step">
          <div className="step-body">
            <div className="step-title">Apply</div>
            <div>
              Press Apply on that page. The Function App restarts with the new settings in about a minute — then re-check below.
            </div>
          </div>
        </li>
      </ol>

      <Card
        title="Setup status"
        className="stack"
        actions={<Button size="sm" tone="quiet" disabled={checking} onClick={() => void check()}>
          {checking ? "Checking…" : "Re-check"}
        </Button>}
      >
        {error ? <div className="notice notice-bad">{error}</div> : null}
        {!error && !diag ? <span className="muted">Checking…</span> : null}
        {diag ? (
          <>
            {diagnosticLines(diag).map((line) => (
              <div className="status-line" key={line.label}>
                <span className={"status-mark " + (line.ok ? "is-good" : "is-bad")} aria-hidden="true">
                  {line.ok ? "✓" : "✕"}
                </span>
                <span>
                  <span className="mono">{line.label}</span>
                  {line.detail ? <span className="status-detail"> — {line.detail}</span> : null}
                </span>
              </div>
            ))}

            {todo ? (
              <div className="notice" style={{ marginTop: 12 }}>
                <span><strong>Next:</strong> {todo}</span>
              </div>
            ) : null}

            {isReady(diag) ? (
              <div className="notice notice-good" style={{ marginTop: 12 }}>
                Setup complete — everyone can now press <strong>Connect Microsoft 365</strong>.
              </div>
            ) : null}
          </>
        ) : null}
      </Card>

      <p className="field-hint" style={{ marginTop: 12 }}>
        Welcome emails for brand-new team members still go through the shared sender: a new account has no
        mailbox connected yet.
      </p>
    </div>
  );
}

/* ── WhatsApp ──────────────────────────────────────────────────────── */

/* ── 3 · proving it ──────────────────────────────────────────────────
   Every other line on this panel says whether a setting is present. None
   of them can say the key is right, that the Sender accepted it, that
   Meta approved the template, or that the message arrived — four
   different failures that look identical from a settings screen.

   So this sends one. A REAL message, to a number typed in here, down the
   same path as everything else. A check that stubs what it is testing
   proves nothing, and every failure worth catching only happens against
   the real Sender. */
function WhatsAppProof({ ready, docsReady }: { ready: boolean; docsReady: boolean }) {
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState<"" | "plain" | "document">("");
  const [result, setResult] = useState<{ check: string; out: WhatsAppCheck } | null>(null);

  const run = async (check: "plain" | "document") => {
    setBusy(check);
    setResult(null);
    const out = await sendWhatsAppCheck(check, phone, "");
    setResult({ check, out });
    setBusy("");
  };

  /* Ten digits is a bare Indian mobile with no country code, which the
     sender would have to guess at. Asking for the full number here is
     cheaper than a message that silently went nowhere. */
  const usable = phone.replace(/[^0-9]/g, "").length >= 11;

  return (
    <div style={{ marginTop: 24 }}>
      <span className="eyebrow">3 &middot; Prove it works &mdash; send one to yourself</span>
      <p className="muted" style={{ marginTop: 8 }}>
        A <strong>real message</strong> to your own WhatsApp, through the Sender, exactly as a customer&rsquo;s
        would go. Nothing here is simulated: a wrong key, a blocked host, a template Meta has not approved and
        a PDF link that cannot be built all look the same from this page until something is actually sent.
      </p>
      <Field
        label="Your own WhatsApp number"
        hint="With the country code and no plus or spaces — 9198XXXXXXXX. Only your own: this sends a real message."
      >
        <Input
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          placeholder="9198XXXXXXXX"
          inputMode="numeric"
          /* NO BROWSER AUTOFILL. The box is empty every time on purpose.
             A browser that remembers the last number offers it back greyed
             out, which reads as though the field is already filled in —
             and the one thing this button must never do is send a real
             message to a number somebody did not look at. The risk is not
             hypothetical: whoever tested last may have used a customer's
             number, and the next person would send them a test message.
             "off" alone is ignored by Chrome on anything phone-shaped, so
             name a field it has no saved values for. */
          autoComplete="off"
          name="wa-proof-number"
          data-lpignore="true"
        />
      </Field>
      <div className="row-tight" style={{ marginTop: 10 }}>
        <Button
          size="sm"
          onClick={() => run("plain")}
          disabled={!ready || !usable || !!busy}
        >
          {busy === "plain" ? "Sending…" : "Send a plain message"}
        </Button>
        <Button
          size="sm"
          tone="quiet"
          onClick={() => run("document")}
          disabled={!ready || !docsReady || !usable || !!busy}
        >
          {busy === "document" ? "Sending…" : "Send one with the PDF"}
        </Button>
      </div>
      {!ready ? (
        <p className="muted" style={{ marginTop: 8 }}>
          The relay key has to be set first — nothing can be sent without it.
        </p>
      ) : !docsReady ? (
        <p className="muted" style={{ marginTop: 8 }}>
          The PDF check needs both document settings above. The plain one works without them.
        </p>
      ) : null}

      {result ? (
        <div
          className={result.out.ok ? "notice notice-good" : "notice notice-warn"}
          style={{ marginTop: 12 }}
        >
          <span>
            {result.out.ok ? (
              <>
                <strong>Sent.</strong> Template <code className="mono">{result.out.template}</code>, message id{" "}
                <code className="mono">{result.out.wamid}</code>. It is on your phone within a few seconds if
                Meta accepted it — <strong>that</strong> is the proof, not this line. Delivery is recorded
                against the message either way.
              </>
            ) : (
              <>
                <strong>
                  {result.out.stage === "link"
                    ? "The PDF link could not be built, so nothing was sent."
                    : "WhatsApp did not send it."}
                </strong>{" "}
                {result.out.error}
              </>
            )}
          </span>
        </div>
      ) : null}
    </div>
  );
}

function WhatsAppPanel({ status }: { status: IntegrationStatus | null }) {
  return (
    <Card title="WhatsApp" actions={<Chip tone="neutral" dot={false}>Optional</Chip>}>
      <p className="muted" style={{ marginTop: 0 }}>
        Every WhatsApp message the CRM sends &mdash; a quotation, a follow-up, a receipt, a reminder, the
        company profile, or something typed by hand &mdash; goes out through the <strong>WhatsApp
        Sender</strong>. That is deliberate: the Sender keeps every customer conversation in one chat panel,
        so an admin can see what was said. A message sent straight to Meta would reach the customer and
        appear nowhere internally.
      </p>
      <p className="muted">
        Not required. Every WhatsApp dialog still offers <strong>Open in WhatsApp instead</strong>, which
        needs no setup at all.
      </p>

      {/* ── WHAT IS ACTUALLY SET, READ LIVE ───────────────────────────
          This used to be reachable only by opening /api/integration-status
          in a browser, which always answered "Sign in required." — the
          address bar sends no bearer token. The answer belongs on the page
          that asks the question. */}
      <div style={{ marginTop: 18 }}>
        <span className="eyebrow">What is set right now</span>
        <div className="stack" style={{ marginTop: 10 }}>
          <div className="row-tight">
            <span>WhatsApp relay</span>
            {status ? (
              <Chip tone={status.whatsappRelay ? "good" : "warn"}>
                {status.whatsappRelay ? "ready" : "not set"}
              </Chip>
            ) : <Chip tone="neutral">cannot be read</Chip>}
          </div>
          <div className="row-tight">
            <span>PDF links</span>
            {status ? (
              <Chip tone={status.whatsappDocLinks ? "good" : "warn"}>
                {status.whatsappDocLinks ? "ready" : "not set"}
              </Chip>
            ) : <Chip tone="neutral">cannot be read</Chip>}
          </div>
        </div>
        <p className="muted" style={{ marginTop: 10 }}>
          Read from the Function App each time this page loads, so reload after changing anything.
          <strong> Ready</strong> means the setting is present &mdash; not that WhatsApp has accepted it.
        </p>
      </div>

      <div style={{ marginTop: 24 }}>
        <span className="eyebrow">1 &middot; The relay key &mdash; without it nothing sends</span>
        <ol className="steps" style={{ marginTop: 10 }}>
          <li className="step">
            <div className="step-body">
              <div className="step-title">Add the key in Azure</div>
              <div>
                Function App techzoid-fn-web7gna6q5rns &rarr; Environment variables &rarr;{" "}
                <code className="mono">WA_SENDER_API_KEY</code>, then press <strong>Apply</strong>, which
                restarts the app. The value is the Sender&rsquo;s own API key, from the Sender&rsquo;s
                settings &mdash; it is sent as the <code className="mono">x-api-key</code> header and is
                never stored in the CRM or shown on any screen.
              </div>
            </div>
          </li>
          <li className="step">
            <div className="step-body">
              <div className="step-title">Let the Function App reach the Sender</div>
              <div>
                Outbound access to <code className="mono">wa.techzoidtechnologies.com</code>. If the key is
                right and messages still fail with &ldquo;could not be reached&rdquo;, this is why.
              </div>
            </div>
          </li>
        </ol>
        {status && !status.whatsappRelay ? (
          <div className="notice notice-warn" style={{ marginTop: 12 }}>
            <span>
              <strong>Set it and this still says not set?</strong> Reload the page first &mdash; this is read
              live. Then check the variable is on <strong>techzoid-fn-web7gna6q5rns</strong> and not on the
              Static Web App; that <strong>Apply</strong> was pressed afterwards; that the name is exactly{" "}
              <code className="mono">WA_SENDER_API_KEY</code> with no stray space or lowercase letter; and
              that the value is not blank. A variable set to an empty string reads as not set here, on
              purpose &mdash; it is the commonest way to believe a key is set when nothing will send.
            </span>
          </div>
        ) : null}
      </div>

      <div style={{ marginTop: 24 }}>
        <span className="eyebrow">2 &middot; PDF links &mdash; needed by anything carrying a document</span>
        <p className="muted" style={{ marginTop: 8 }}>
          A quotation, proforma, receipt voucher, tax invoice or company profile carries its PDF at the top of
          the message. The Sender is given a <strong>link</strong> that Meta fetches the file from, so the CRM
          has to be able to mint one and serve it. Without both settings below, those five are refused before
          anything goes out &mdash; which is right, but it is not obvious from anywhere else. Plain messages
          with no attachment are unaffected.
        </p>
        <ol className="steps" style={{ marginTop: 10 }}>
          <li className="step">
            <div className="step-body">
              <div className="step-title">Both on the same Function App</div>
              <div>
                <code className="mono">JWT_SECRET</code> signs the link, and{" "}
                <code className="mono">CRM_PUBLIC_URL</code> is where it is served from &mdash; for this CRM{" "}
                <code className="mono">https://crm.ttpldelhi.com</code>. It must start with{" "}
                <code className="mono">https://</code>: over plain http the customer&rsquo;s document would
                cross the open internet in the clear, so the CRM refuses to mint the link at all.
              </div>
            </div>
          </li>
        </ol>
        <div className="notice" style={{ marginTop: 12 }}>
          <span>
            <strong>How safe the link is.</strong> It is unguessable, names one document, and stops working
            after 48 hours &mdash; after which the file is deleted. What protects it is the signature, not the
            fact that nobody knows the address. Changing <code className="mono">JWT_SECRET</code> revokes every
            outstanding link at once.
          </span>
        </div>
      </div>

      <WhatsAppProof ready={!!status?.whatsappRelay} docsReady={!!status?.whatsappDocLinks} />

      <div style={{ marginTop: 24 }}>
        <span className="eyebrow">4 &middot; Before a customer receives anything</span>
        <div className="notice" style={{ marginTop: 10 }}>
          <span>
            A customer only ever receives a message if <strong>they have agreed to be contacted on
            WhatsApp</strong> is ticked on their record. An unticked box is not consent, and neither is a
            record that predates the question.
          </span>
        </div>
        <div className="notice" style={{ marginTop: 12 }}>
          <span>
            Messages sent more than 24 hours after the customer last wrote must use a <strong>template
            approved by Meta in advance</strong>. That is Meta&rsquo;s rule, not this CRM&rsquo;s. The
            templates and their blanks are listed in Settings &rarr; Follow-ups; a template awaiting approval
            is reported as such rather than sent.
          </span>
        </div>
      </div>

      {/* THE OLD CHANNELS. Reported only while they are still set, so that
          somebody who configured them years ago is told they are no longer
          used, rather than left wondering why the panel stopped mentioning
          a key they can still see in Azure. */}
      {status && (status.whatsappDirect || status.whatsappTemplates) ? (
        <div className="notice" style={{ marginTop: 24 }}>
          <span>
            <strong>Two old keys are still set and no longer used.</strong>{" "}
            {status.whatsappDirect ? <code className="mono">WHATSAPP_API_TOKEN</code> : null}
            {status.whatsappDirect && status.whatsappTemplates ? " and " : null}
            {status.whatsappTemplates ? <code className="mono">INTERAKT_API_KEY</code> : null}
            {" "}were the Whapi and Interakt channels this CRM used before everything moved to the Sender.
            Nothing reads them now. They can be removed from the Function App whenever convenient; leaving
            them does no harm.
          </span>
        </div>
      ) : null}

      <div className="notice" style={{ marginTop: 18 }}>
        <span>
          WhatsApp cannot be tested without sending a real message to a real person, so the CRM doesn&rsquo;t
          pretend to: the first send is the test. The message and its delivery &mdash; sent, delivered, read or
          failed &mdash; are recorded against the record it was about.
        </span>
      </div>
    </Card>
  );
}

/* ── tax & KYC verification ────────────────────────────────────────── */

function VerificationPanel({ status }: { status: IntegrationStatus | null }) {
  const [gstinTest, setGstinTest] = useState<{ busy: boolean; result: { ok: boolean; message: string } | null }>(
    { busy: false, result: null },
  );
  const [panTest, setPanTest] = useState<{ busy: boolean; result: { ok: boolean; message: string } | null }>(
    { busy: false, result: null },
  );

  const runGstin = async () => {
    setGstinTest({ busy: true, result: null });
    setGstinTest({ busy: false, result: await testGstinConnection() });
  };
  const runPan = async () => {
    setPanTest({ busy: true, result: null });
    setPanTest({ busy: false, result: await testVerificationConnection() });
  };

  /* Two providers, two lights. Merging them into one "Connected" chip
     would be wrong whenever only one of them is — which, with GSTIN on
     Clear IRP and PAN still on Sandbox, is the normal case. */
  const gstinOn = !!status?.gstinRegister;
  const panOn = !!status?.verification;

  return (
    <Card
      title="GSTIN &amp; PAN verification"
      actions={status
        ? <Chip tone={gstinOn ? "good" : "neutral"}>{gstinOn ? "GSTIN connected" : "GSTIN not connected"}</Chip>
        : <Chip tone="neutral" dot={false}>Optional</Chip>}
    >
      <p className="muted" style={{ marginTop: 0 }}>
        Reads a customer&rsquo;s GSTIN straight from the GST register and fills in the legal name, trade name,
        address, pincode, state and whether the registration is still active &mdash; on the customer sheet, the
        quotation forms, and the public registration link. The checksum shown beside the field only says the
        number is well formed: <strong>a cancelled registration passes it perfectly</strong>, and an invoice
        raised against one comes back after the goods have shipped.
      </p>

      <div style={{ marginTop: 16 }}>
        <span className="eyebrow">What is set right now</span>
        <div className="stack" style={{ marginTop: 10 }}>
          <div className="row-tight">
            <span style={{ minWidth: 190 }}>GSTIN register (Clear IRP)</span>
            {status
              ? <Chip tone={gstinOn ? "good" : "warn"}>{gstinOn ? "ready" : "not set"}</Chip>
              : <Chip tone="neutral">cannot be read</Chip>}
          </div>
          <div className="row-tight">
            <span style={{ minWidth: 190 }}>PAN verification (Sandbox)</span>
            {status
              ? <Chip tone={panOn ? "good" : "warn"}>{panOn ? "ready" : "not set"}</Chip>
              : <Chip tone="neutral">cannot be read</Chip>}
          </div>
        </div>
      </div>

      {/* ── 1 · the GSTIN register ─────────────────────────────────── */}
      <div style={{ marginTop: 24 }}>
        <span className="eyebrow">1 &middot; GSTIN, through TechZoid&rsquo;s own Clear IRP login</span>
        <p className="muted" style={{ marginTop: 8 }}>
          Clear IRP is IRP 4, at <code className="mono">einvoice4.gst.gov.in</code>. The login is TechZoid&rsquo;s
          own, so lookups are not billed per check by a reseller &mdash; but they are made <em>as the company</em>,
          against the company&rsquo;s GSTIN, which is why they happen only on our own screens and behind a rate
          limit.
        </p>
        <div className="notice" style={{ marginTop: 12 }}>
          <span>
            Only two calls are ever made: authenticate, and read a GSTIN.{" "}
            <strong>Nothing here can generate or cancel an IRN.</strong> An IRN is a filed legal document, and a
            bug in a CRM auto-fill must not be able to file one &mdash; so the e-invoice calls are not wired up at
            all, rather than wired up and left unused.
          </span>
        </div>
        <p className="muted" style={{ marginTop: 12 }}>
          Seven settings on Function App <code className="mono">techzoid-fn-web7gna6q5rns</code> &rarr; Environment
          variables: <code className="mono">CLEARIRP_USERNAME</code>, <code className="mono">CLEARIRP_PASSWORD</code>,{" "}
          <code className="mono">CLEARIRP_CLIENT_ID</code>, <code className="mono">CLEARIRP_CLIENT_SECRET</code>,{" "}
          <code className="mono">CLEARIRP_GSTIN</code>, <code className="mono">CLEARIRP_BASE_URL</code> and{" "}
          <code className="mono">CLEARIRP_PUBLIC_KEY</code>. <strong>None</strong> prefixed{" "}
          <code className="mono">VITE_</code> &mdash; anything with that prefix is compiled into the JavaScript
          every visitor downloads, and this password signs in to a government portal.
        </p>
        <p className="muted" style={{ marginTop: 8 }}>
          The last two are the ones people miss. <code className="mono">CLEARIRP_BASE_URL</code> is the{" "}
          <em>API</em> host, not the web portal &mdash; <code className="mono">einvoice4.gst.gov.in</code> itself
          sits behind a CDN that refuses the POST and answers with an HTML error page.{" "}
          <code className="mono">CLEARIRP_PUBLIC_KEY</code> is the e-Invoice system&rsquo;s RSA certificate: the
          password is encrypted with it and never crosses the wire in readable form. Both come from the ClearIRP
          portal, under Settings &rarr; API Credentials.
        </p>

        <div className="row-tight" style={{ marginTop: 16 }}>
          <Button size="sm" onClick={() => void runGstin()} loading={gstinTest.busy} loadingLabel="Asking…">
            Test the GSTIN connection
          </Button>
          {gstinTest.result ? (
            <Chip tone={gstinTest.result.ok ? "good" : "bad"}>{gstinTest.result.message}</Chip>
          ) : null}
        </div>
        <p className="muted" style={{ marginTop: 8 }}>
          It authenticates and stops there, so it costs no lookup and can be pressed as often as you like. It
          proves four things a settings page cannot: the password is right, the client secret is right, the
          certificate matches, and the Function App can actually reach the portal.
        </p>
      </div>

      {/* ── 2 · caching ────────────────────────────────────────────── */}
      <div style={{ marginTop: 24 }}>
        <span className="eyebrow">2 &middot; Each number is remembered for 30 days</span>
        <p className="muted" style={{ marginTop: 8 }}>
          The same customer is quoted, invoiced, then quoted again, and every one of those screens wants the same
          answer. The register is asked once and the answer kept for 30 days, so a busy Monday is not a few
          hundred identical calls to a government portal. <strong>Refresh</strong> on the customer sheet forces a
          fresh reading when you need one.
        </p>
        <div className="notice" style={{ marginTop: 12 }}>
          <span>
            If the portal cannot be reached, the last answer is shown anyway and labelled with its date rather
            than left blank &mdash; but a reading older than 30 days is never presented as a live one.
          </span>
        </div>
      </div>

      {/* ── 3 · PAN ────────────────────────────────────────────────── */}
      <div style={{ marginTop: 24 }}>
        <span className="eyebrow">3 &middot; PAN is a different provider</span>
        <p className="muted" style={{ marginTop: 8 }}>
          Clear IRP has no PAN call &mdash; it is an invoice portal, not a PAN register &mdash; so standalone PAN
          verification still runs on Sandbox (<code className="mono">SANDBOX_API_KEY</code> and{" "}
          <code className="mono">SANDBOX_API_SECRET</code>), and is billed per check. The PAN <em>inside</em> a
          GSTIN needs no provider at all: characters 3&ndash;12 of the number are the holder&rsquo;s PAN, and the
          CRM reads them off it offline.
        </p>
        <div className="row-tight" style={{ marginTop: 16 }}>
          <Button size="sm" tone="quiet" onClick={() => void runPan()} loading={panTest.busy} loadingLabel="Asking…">
            Test the PAN connection
          </Button>
          {panTest.result ? (
            <Chip tone={panTest.result.ok ? "good" : "bad"}>{panTest.result.message}</Chip>
          ) : null}
        </div>
      </div>
    </Card>
  );
}

/* ── assistant ─────────────────────────────────────────────────────── */

function AssistantPanel() {
  return (
    <Card title="Assistant" actions={<Chip tone="neutral" dot={false}>Optional</Chip>}>
      <p className="muted" style={{ marginTop: 0 }}>
        Answers questions about what is in the CRM — overdue follow-ups, quotations awaiting a reply,
        renewals coming up. It is given a summary of your own records, never the records themselves, and it
        is told to say when it doesn't know rather than produce a number.
      </p>
      <div className="notice notice-flat" style={{ marginTop: 12 }}>
        <span>
          Add <code className="mono">ANTHROPIC_API_KEY</code> in Azure portal → Function App techzoid-fn-web7gna6q5rns → Settings → Environment variables, then press Apply. Each question is billed to that key, so the CRM only answers signed-in
          users and caps how many questions each person can ask per hour.
        </span>
      </div>
    </Card>
  );
}

/* ── invoicing addresses ───────────────────────────────────────────── */

function InvoicingPanel({
  settings, onChange, canEdit,
}: {
  settings: Record<string, unknown>;
  onChange: (next: Record<string, unknown>) => void;
  canEdit: boolean;
}) {
  const toast = useToast();
  const [to, setTo] = useState(String(settings["invoicingEmail"] ?? ""));
  const [cc, setCc] = useState(String(settings["invoicingCc"] ?? ""));
  const [quoteCc, setQuoteCc] = useState(
    String(settings["quoteCcEmail"] ?? "abhinav.jain@techzoidtechnologies.com"),
  );
  /* WHICH MAILBOX AN INVOICE LEAVES FROM. Reported: "why invoice is
     getting send from my email.. it must go through accounts email". An
     invoice carries the company's bank details and it is what an
     accounts department replies to, so it should not go out under
     whoever happened to be signed in. */
  const [fromAccountId, setFromAccountId] = useState(readInvoiceFrom(settings));
  const [mailboxes, setMailboxes] = useState<{ id: string; email: string; isMine?: boolean }[]>([]);
  useEffect(() => {
    void (async () => {
      try {
        const { mySendingAccounts } = await import("../../data/outreach");
        const rows = await mySendingAccounts();
        setMailboxes(rows.map((r) => ({ id: r.id, email: r.email, isMine: r.isMine })));
      } catch {
        setMailboxes([]);
      }
    })();
  }, []);

  /* What the automatic choice lands on, so the screen says it rather
     than leaving somebody to wonder what "default" means here. */
  const autoPick = defaultAccountsMailbox(mailboxes);

  const save = () => {
    onChange({
      ...settings,
      invoicingEmail: to.trim(),
      invoicingCc: cc.trim(),
      quoteCcEmail: quoteCc.trim(),
      /* Kept beside the invoice email's wording, which is the other half
         of the same decision: what the letter says and who it is from. */
      invoiceEmail: { ...(settings["invoiceEmail"] as object ?? {}), fromAccountId },
    });
    toast("Email addresses saved");
  };

  const dirty =
    fromAccountId !== readInvoiceFrom(settings) ||
    to.trim() !== String(settings["invoicingEmail"] ?? "") ||
    cc.trim() !== String(settings["invoicingCc"] ?? "") ||
    quoteCc.trim() !== String(settings["quoteCcEmail"] ?? "abhinav.jain@techzoidtechnologies.com");

  return (
    <Card
      title="Outgoing email"
      actions={dirty && canEdit ? <Button size="sm" tone="primary" onClick={save}>Save</Button> : null}
    >
      <p className="muted" style={{ marginTop: 0 }}>
        Who gets copied on what leaves the CRM. Everyone can use the buttons; only an admin sets the
        addresses.
      </p>

      <div style={{ marginTop: 14 }}>
        <span className="eyebrow">Quotations and proformas</span>
        <div className="grid grid-2" style={{ marginTop: 8 }}>
          <Field
            label="Always copy"
            hint="Filled in on every quotation sent to a customer. The sender can still clear it before sending."
          >
            <Input type="email" value={quoteCc} disabled={!canEdit} onChange={(e) => setQuoteCc(e.target.value)}
              placeholder="manager@example.com" />
          </Field>
        </div>
      </div>

      <div style={{ marginTop: 18, borderTop: "1px solid var(--rule)", paddingTop: 14 }}>
        <span className="eyebrow">Invoices and receipts to the customer</span>
        <div className="grid grid-2" style={{ marginTop: 8 }}>
          <Field
            label="Sent from"
            hint="The customer sees this address and replies to it. Leave it as the sender's own mailbox only if there is no accounts mailbox."
          >
            <Select
              value={fromAccountId}
              disabled={!canEdit || mailboxes.length === 0}
              onChange={(e) => setFromAccountId(e.target.value)}
            >
              <option value="">
                {autoPick
                  ? `The accounts mailbox — ${autoPick.email}`
                  : "Whoever is signed in"}
              </option>
              {mailboxes.map((m) => <option key={m.id} value={m.id}>{m.email}</option>)}
            </Select>
          </Field>
        </div>
        {mailboxes.length === 0 ? (
          <p className="field-msg">
            No shared mailbox is connected. Connect accounts@ under Shared mailboxes above, and it
            can be chosen here.
          </p>
        ) : !fromAccountId && autoPick ? (
          <p className="field-msg">
            Invoices already go out from <strong>{autoPick.email}</strong> — it is recognised as the
            accounts mailbox, so nothing needs setting. Choose one here to override that.
          </p>
        ) : !fromAccountId ? (
          <p className="field-msg">
            Invoices go out from whoever presses Send, so the customer replies to that person.
            Nothing here is named like an accounts mailbox, so one has to be chosen.
          </p>
        ) : (
          <p className="field-msg">
            Anyone who sends an invoice must be granted this mailbox, or the CRM will refuse the
            send rather than fall back to their own address.
          </p>
        )}
      </div>

      <div style={{ marginTop: 18, borderTop: "1px solid var(--rule)", paddingTop: 14 }}>
        <span className="eyebrow">Send for invoicing</span>
        <div className="grid grid-2" style={{ marginTop: 8 }}>
          <Field label="Accounts address" hint="The tax invoice request goes here, with the PDF attached.">
            <Input type="email" value={to} disabled={!canEdit} onChange={(e) => setTo(e.target.value)}
              placeholder="accounts@example.com" />
          </Field>
          <Field label="Copy to" hint="Optional. Comma-separate more than one.">
            <Input value={cc} disabled={!canEdit} onChange={(e) => setCc(e.target.value)}
              placeholder="finance@example.com" />
          </Field>
        </div>
        {!to.trim() ? (
          <div className="notice" style={{ marginTop: 12 }}>
            <span>No address is set, so "Send for invoicing" will tell people to ask an admin rather than fail quietly.</span>
          </div>
        ) : null}
      </div>
    </Card>
  );
}

/* ── two-way website sync ─────────────────────────────────────────── */

interface WebhookSettings {
  endpointUrl?: string;
  enabled?: boolean;
  inboundOwnerId?: string;
}

const EVENT_KINDS = "deal.created, deal.stage_changed, deal.won, deal.lost, activity.logged";

/** A generated secret, shown once and never again. */
function SecretOnce({ secret }: { secret: string }) {
  return (
    <div className="notice notice-good" style={{ marginTop: 10 }}>
      <div className="stack" style={{ gap: 8, width: "100%" }}>
        <span><strong>Copy this now — it won't be shown again:</strong></span>
        <CopyRow label="Signing secret" value={secret} />
      </div>
    </div>
  );
}

function WebhooksPanel({
  api, settings, users, onChange, canEdit, isAdmin,
}: {
  api: IntegrationsApi;
  settings: Record<string, unknown>;
  users: { id: string; name: string; role?: string }[];
  onChange: (next: Record<string, unknown>) => void;
  canEdit: boolean;
  isAdmin: boolean;
}) {
  const toast = useToast();
  const webhook = (settings["webhook"] ?? {}) as WebhookSettings;
  const [endpointUrl, setEndpointUrl] = useState(webhook.endpointUrl ?? "");
  const [enabled, setEnabled] = useState(webhook.enabled === true);
  const [ownerId, setOwnerId] = useState(webhook.inboundOwnerId ?? "");
  const [busy, setBusy] = useState<"outbound" | "inbound" | null>(null);
  const [outSecret, setOutSecret] = useState<string | null>(null);
  const [inSecret, setInSecret] = useState<string | null>(null);
  const [error, setError] = useState("");

  const dirty =
    endpointUrl.trim() !== (webhook.endpointUrl ?? "") ||
    enabled !== (webhook.enabled === true) ||
    ownerId !== (webhook.inboundOwnerId ?? "");

  const save = () => {
    onChange({
      ...settings,
      webhook: { endpointUrl: endpointUrl.trim(), enabled, inboundOwnerId: ownerId },
    });
    toast("Website sync settings saved");
  };

  const generate = async (kind: "outbound" | "inbound") => {
    setError(""); setBusy(kind);
    try {
      const secret = await api.regenerateWebhookSecret(kind);
      if (kind === "outbound") setOutSecret(secret);
      else setInSecret(secret);
    } catch (err) {
      setError(err instanceof IntegrationError ? err.message : "Couldn't generate a new secret.");
    }
    setBusy(null);
  };

  /* Where the website should POST to, derived from where this page is
     actually running rather than hardcoded — a preview deploy and the live
     site need different values and both are legitimate. */
  const receiveUrl = fnUrl("webhook-receive");

  return (
    <Card
      title="Website sync"
      actions={dirty && canEdit ? <Button size="sm" tone="primary" onClick={save}>Save</Button> : null}
    >
      <p className="muted" style={{ marginTop: 0 }}>
        Keeps this CRM and your website in step, both ways. Every delivery in either direction is signed, so
        each side can tell a real event from anyone who guessed the address, and is retried automatically if
        the far end doesn't answer.
      </p>

      {error ? <div className="notice notice-bad" style={{ marginTop: 12 }}>{error}</div> : null}

      {/* ── CRM → website ── */}
      <div style={{ marginTop: 16, borderTop: "1px solid var(--rule)", paddingTop: 14 }}>
        <span className="eyebrow">This CRM → your website</span>
        <p className="field-hint" style={{ marginTop: 4 }}>
          When someone here creates a deal, moves it along, wins or loses it, or logs an activity, your
          website is told.
        </p>

        <div className="stack" style={{ marginTop: 12 }}>
          <Field label="Your website's endpoint URL" hint="Must be HTTPS. Leave blank to send nothing.">
            <Input
              value={endpointUrl}
              disabled={!canEdit}
              onChange={(e) => setEndpointUrl(e.target.value)}
              placeholder="https://www.ttpldelhi.com/hooks/crm"
            />
          </Field>

          <label className="row-tight" style={{ cursor: canEdit ? "pointer" : "default" }}>
            <input
              type="checkbox"
              disabled={!canEdit}
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
            />
            <span>Send events</span>
          </label>
        </div>

        {outSecret ? <SecretOnce secret={outSecret} /> : null}

        {isAdmin ? (
          <Button
            size="sm"
            tone={outSecret ? "quiet" : "default"}
            disabled={busy !== null}
            onClick={() => void generate("outbound")}
            style={{ marginTop: 10 }}
          >
            {busy === "outbound" ? "Generating…" : outSecret ? "Generate another" : "Generate sending secret"}
          </Button>
        ) : null}
        <p className="field-hint" style={{ marginTop: 8 }}>
          Paste that secret into your website so it can verify what this CRM sends it.
        </p>
      </div>

      {/* ── website → CRM ── */}
      <div style={{ marginTop: 18, borderTop: "1px solid var(--rule)", paddingTop: 14 }}>
        <span className="eyebrow">Your website → this CRM</span>
        <p className="field-hint" style={{ marginTop: 4 }}>
          A new enquiry on your website becomes a real lead here, and changes made there keep it up to date.
          Give your website these two values.
        </p>

        <div className="stack" style={{ marginTop: 12, gap: 10 }}>
          <div>
            <span className="field-hint">Endpoint URL — the address your website should send to:</span>
            <CopyRow label="Receiving URL" value={receiveUrl} />
          </div>

          {inSecret ? <SecretOnce secret={inSecret} /> : null}

          {isAdmin ? (
            <div>
              <Button
                size="sm"
                tone={inSecret ? "quiet" : "default"}
                disabled={busy !== null}
                onClick={() => void generate("inbound")}
              >
                {busy === "inbound" ? "Generating…" : inSecret ? "Generate another" : "Generate receiving secret"}
              </Button>
              <p className="field-hint" style={{ marginTop: 8 }}>
                Paste this into your website's <strong>Signing secret</strong> box. It is a different secret
                from the sending one above, on purpose — changing one never silently breaks the other
                direction.
              </p>
            </div>
          ) : (
            <p className="field-hint">Only an Admin can generate or rotate a signing secret.</p>
          )}

          <Field
            label="Website leads belong to"
            hint="Who owns a customer record created from your website. They can always reassign it afterwards."
          >
            <Select value={ownerId} disabled={!canEdit} onChange={(e) => setOwnerId(e.target.value)}>
              <option value="">— first Admin —</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>{u.name}{u.role ? ` (${u.role})` : ""}</option>
              ))}
            </Select>
          </Field>
        </div>
      </div>

      <div className="notice" style={{ marginTop: 16 }}>
        <span>
          Event kinds, both directions: <code className="mono">{EVENT_KINDS}</code>. The tables this needs are already in the Azure database.
        </span>
      </div>
    </Card>
  );
}

/**
 * Approving the CRM for the whole organisation, in one click.
 *
 * WHY THIS IS A BUTTON AND NOT A PARAGRAPH. The paragraph existed — open
 * Entra, find App registrations, find TechZoid CRM, API permissions, Grant
 * admin consent — and it sent an administrator to a blade where the app was
 * not listed, because an app registered in one tenant does not appear under
 * App registrations in another. They looked, found nothing, and concluded
 * the app did not exist, while colleagues kept hitting "Need admin
 * approval".
 *
 * Microsoft's /adminconsent endpoint has none of that problem: it takes the
 * client id and grants for the whole tenant, wherever the registration
 * lives. The server builds the link, because only the server knows the
 * client id.
 */
/** What the server knows about the tenant-wide approval. */
interface ConsentInfo {
  url: string;
  scopes: string[];
  granted: { grantedAt: string; scopes: string[]; covers: boolean } | null;
  grantUnknown: boolean;
}

/**
 * THE ONE-TIME SETUP THAT COULD NOT SAY IT WAS DONE.
 *
 * This was a button and three paragraphs, with no state behind it at all.
 * An admin approved, got Microsoft's confirmation page, came back — and
 * found the panel exactly as they had left it. So they did it again, and
 * again, because nothing here could tell them otherwise. The approval was
 * working every time; the screen simply had no memory of it.
 *
 * It now asks the server, which has recorded the grant since the callback
 * started writing it down. Three states, and the difference between the
 * last two is the one that matters: approved and still covering what the
 * app asks for, versus approved for a smaller set than the app now asks for
 * — which is not a stale note but a live problem, because it means
 * everybody is about to be stopped by "Need admin approval" again.
 */
function AdminConsent() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState<ConsentInfo | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const res = await fetch(fnPath("ms-admin-consent"), {
        credentials: "include",
        headers: { Authorization: "Bearer " + ((await fnToken()) ?? "") },
      });
      const payload = await res.json().catch(() => ({}));
      if (res.ok && payload?.url) setInfo(payload as ConsentInfo);
    } catch {
      /* Left as unknown. A panel that cannot reach the server must not
         announce that nothing was ever approved. */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function open() {
    /* Claimed on the click, before the fetch below: see openTab.ts. */
    const tab = openPendingTab();
    setBusy(true);
    try {
      /* Re-fetched rather than reusing what was loaded: the link carries a
         signed state that expires in fifteen minutes, and a panel left open
         over lunch would otherwise hand the admin a dead link. */
      const res = await fetch(fnPath("ms-admin-consent"), { credentials: "include", headers: { Authorization: "Bearer " + ((await fnToken()) ?? "") } });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok || !payload?.url) {
        throw new Error(String(payload?.error ?? "Could not build the approval link."));
      }
      /* A new tab, so nothing half-filled on this screen is lost, and so the
         admin can come back and read the rest. Claimed on the click —
         the fetch above costs this call its permission otherwise. */
      if (!tab.opened) { toast(POPUP_BLOCKED, "warn"); return; }
      tab.go(String(payload.url));
    } catch (err) {
      tab.close();
      toast(err instanceof Error ? err.message : "Could not build the approval link.", "bad");
    } finally {
      setBusy(false);
    }
  }

  const granted = info?.granted ?? null;
  const settled = granted !== null && granted.covers;

  return (
    <div>
      <div className="row-tight wrap" style={{ gap: 10 }}>
        <Button size="sm" tone={settled ? "default" : "primary"} loading={busy} onClick={() => void open()}>
          {settled ? "Approve again" : "Approve for the whole organisation"}
        </Button>
        {loading ? null : settled ? (
          <Chip tone="good">Approved</Chip>
        ) : granted ? (
          <Chip tone="warn">Approved for fewer permissions</Chip>
        ) : null}
      </div>

      {settled ? (
        <>
          <p className="field-hint" style={{ marginTop: 8 }}>
            Approved for the whole organisation on <strong>{fmtDate(granted.grantedAt.slice(0, 10))}</strong>, for
            exactly what the CRM asks for today. <strong>There is nothing to do here.</strong> Everyone can
            connect their own mailbox, and approving again changes nothing.
          </p>
          <p className="field-hint">
            Approving again is only needed if the permissions change — the button is left here for that.
          </p>
        </>
      ) : granted ? (
        <p className="field-hint" style={{ marginTop: 8 }}>
          Approved on <strong>{fmtDate(granted.grantedAt.slice(0, 10))}</strong>, but for fewer permissions than
          the CRM now asks for. Colleagues will hit <strong>“Need admin approval”</strong> until this is approved
          again. Missing: <code className="mono">{info?.scopes.filter((x) => !granted.scopes.includes(x)).join(", ") || "—"}</code>
        </p>
      ) : (
        <p className="field-hint" style={{ marginTop: 8 }}>
          Opens Microsoft's approval screen. Sign in there as a Global Administrator and accept once —
          after that nobody here sees <strong>“Need admin approval”</strong> again, and everyone can
          connect their own mailbox.
        </p>
      )}

      {!settled ? (
        <>
          <p className="field-hint">
            You are approving the same three things a single person would approve for themselves: send
            mail as themselves, read their own name and address, and stay signed in. Nothing reads
            anybody else's mailbox, and nothing is tenant-wide.
          </p>
          <p className="field-hint">
            Needed because this app is not a Microsoft-verified publisher, and most tenants only let
            people approve verified apps for themselves. It is one screen, and it does not need repeating
            unless the permissions change.
          </p>
        </>
      ) : null}

      {!loading && !granted && !info?.grantUnknown ? (
        <p className="field-hint">
          Nothing recorded here yet. An approval granted before this screen could remember it will not show
          up — approve once more and it will, and a second approval costs nothing.
        </p>
      ) : null}
    </div>
  );
}
