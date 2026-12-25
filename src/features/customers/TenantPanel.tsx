import { Layers } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Field, Input, Textarea } from "../../components/primitives";
import { Modal } from "../../components/Modal";
import { useToast } from "../../components/Toast";
import {
  clearPassword, listSubmissions, listTenants, markApplied, markHandedOver,
  previewWelcome, revealPassword, saveTenant, sendWelcome, tenantsAvailable,
  type OnboardingSubmission, type WelcomePreview,
} from "../../data/tenants";
import { issuePortalLink } from "../../data/portalLinks";
import { tenantProblems, type TenantRecord } from "../../domain/onboarding/tenant";
import { DEFAULT_PORTAL_DAYS } from "../../domain/portal/token";

/**
 * The Microsoft tenant for this customer: asking them for what it takes
 * to make one, recording the one we made, and handing it over.
 *
 * ── THE PART THAT NEEDS SAYING OUT LOUD ──────────────────────────────
 *
 * This panel can hold a customer's global-administrator password. That
 * was asked for, with the alternatives offered, and keeping it is what
 * was chosen — so the panel's job is to make the consequence visible
 * rather than comfortable:
 *
 *   · It says, in words, when a live credential is being held, and it
 *     goes on saying it until somebody marks the tenant handed over.
 *     A line of text is the cheapest possible reminder that the thing on
 *     this screen opens somebody else's whole Microsoft estate.
 *
 *   · The password is never on screen until somebody presses Show, and
 *     pressing Show is recorded server-side with who and when. The panel
 *     says that BEFORE the press, not after: a log nobody knows about
 *     deters nothing.
 *
 *   · Clearing it is one button, offered plainly, right next to the
 *     reminder — because the right moment to stop holding a credential
 *     is the moment somebody wonders whether they still need to.
 */

const when = (value: string | number | null | undefined): string => {
  if (!value) return "";
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-IN", {
    day: "numeric", month: "short", year: "numeric",
  });
};

export interface TenantPanelProps {
  customerId: string;
  customerName: string;
  /** Blank while a customer is being created — nothing can be recorded
   *  against a record that has no id yet, and saying so beats a button
   *  that fails. */
  saved: boolean;
  currentUserId: string;
  /** Where the form link should be built, as the portal panel does it. */
  portalHost?: string;
  /** Pushes details the customer sent back onto the customer record. */
  onApply?: (answers: Record<string, string>) => void;
}

export function TenantPanel({
  customerId, customerName, saved, currentUserId, portalHost = "", onApply,
}: TenantPanelProps) {
  const toast = useToast();
  const available = tenantsAvailable();

  const [tenants, setTenants] = useState<TenantRecord[]>([]);
  const [replies, setReplies] = useState<OnboardingSubmission[]>([]);
  const [busy, setBusy] = useState(false);
  const [freshLink, setFreshLink] = useState("");
  const [editing, setEditing] = useState<Partial<TenantRecord> | null>(null);
  const [shown, setShown] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<{ row: TenantRecord; mail: WelcomePreview } | null>(null);

  const reload = useCallback(async () => {
    if (!available || !saved) return;
    try {
      const [t, r] = await Promise.all([listTenants(customerId), listSubmissions(customerId)]);
      setTenants(t);
      setReplies(r);
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not load the tenant details.", "bad");
    }
  }, [available, saved, customerId, toast]);

  useEffect(() => { void reload(); }, [reload]);

  if (!available) {
    return <p className="muted">Tenant details need the database.</p>;
  }
  if (!saved) {
    return <p className="muted">Save this customer first, then you can ask them for their Microsoft details.</p>;
  }

  const askForDetails = async () => {
    setBusy(true);
    try {
      const issued = await issuePortalLink({
        customerId,
        createdBy: currentUserId,
        label: `Microsoft details — ${customerName}`.slice(0, 120),
        days: DEFAULT_PORTAL_DAYS,
        origin: portalHost || undefined,
        purpose: "onboarding",
      });
      /* Shown once, and only here. The database holds a hash — there is no
         "show me that link again", because there is nothing to show. */
      setFreshLink(issued.url);
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not make the link.", "bad");
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    if (!editing) return;
    const problems = tenantProblems(editing);
    if (problems.length) { toast(problems[0]!.message, "bad"); return; }
    setBusy(true);
    try {
      await saveTenant({
        id: editing.id,
        customerId,
        tenantId: String(editing.tenantId ?? "").trim(),
        tenantDomain: String(editing.tenantDomain ?? "").trim(),
        adminUser: String(editing.adminUser ?? "").trim(),
        orderRef: editing.orderRef,
        notes: editing.notes,
        createdBy: currentUserId,
      });
      setEditing(null);
      await reload();
      toast("Tenant recorded.", "good");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not save that.", "bad");
    } finally {
      setBusy(false);
    }
  };

  const reveal = async (row: TenantRecord) => {
    try {
      const { password } = await revealPassword(row.id);
      if (!password) { toast("No password is held for that tenant.", "info"); return; }
      setShown((cur) => ({ ...cur, [row.id]: password }));
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not read that.", "bad");
    }
  };

  const openWelcome = async (row: TenantRecord) => {
    setBusy(true);
    try {
      const mail = await previewWelcome(row.id);
      setPreview({ row, mail });
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not build that email.", "bad");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="stack">
      {/* ── ask the customer ─────────────────────────────────────── */}
      <section className="stack">
        <div className="sec-head">
          {/* The supplied lockup, never a redrawn one. */}
          <span className="sec-mark" aria-hidden="true">
            <img src="/brand/microsoft-365-lockup.png" alt="" />
          </span>
          <div className="sec-head-text"><h3 style={{ margin: 0 }}>Microsoft tenant</h3></div>
        </div>
        <p className="muted" style={{ margin: 0 }}>
          Send the customer a form asking for what Microsoft needs: their
          registered details, and — if they do not already have a tenant —
          three choices of <code>.onmicrosoft.com</code> name. The form explains
          to them why each part is asked for.
        </p>
        <div className="row-tight" style={{ gap: 8 }}>
          <Button tone="default" loading={busy} onClick={() => void askForDetails()}>
            Ask the customer for their details
          </Button>
        </div>

        {freshLink ? (
          <div className="callout">
            <strong>Copy this now — it is shown once.</strong>
            <p className="muted" style={{ margin: "6px 0" }}>
              The link is the password: anyone who has it can fill in this
              customer's details. It lasts {DEFAULT_PORTAL_DAYS} days and can be
              withdrawn from the Portal links panel.
            </p>
            <Input readOnly value={freshLink} onFocus={(e) => e.currentTarget.select()} />
            <div className="row-tight" style={{ gap: 8, marginTop: 8 }}>
              <Button
                size="sm"
                onClick={() => {
                  void navigator.clipboard?.writeText(freshLink);
                  toast("Link copied.", "good");
                }}
              >
                Copy
              </Button>
              <Button size="sm" tone="quiet" onClick={() => setFreshLink("")}>Done</Button>
            </div>
          </div>
        ) : null}
      </section>

      {/* ── what came back ───────────────────────────────────────── */}
      {replies.length ? (
        <section className="stack">
          <h4 style={{ margin: 0 }}>What the customer sent</h4>
          {replies.map((reply) => (
            <div key={reply.id} className="callout">
              <div className="row-tight" style={{ justifyContent: "space-between", gap: 8 }}>
                <strong>
                  {reply.path === "existing" ? "They already have a tenant" : "New tenant wanted"}
                  <span className="muted"> · {when(reply.submittedAt)}</span>
                </strong>
                {reply.appliedAt
                  ? <span className="muted">Used {when(reply.appliedAt)}</span>
                  : (
                    <Button
                      size="sm"
                      onClick={async () => {
                        onApply?.(reply.answers as Record<string, string>);
                        await markApplied(reply.id, currentUserId);
                        await reload();
                        toast("Copied onto the customer. Check it, then save.", "good");
                      }}
                    >
                      Use these details
                    </Button>
                  )}
              </div>
              <dl className="tenant-answers">
                {Object.entries(reply.answers).map(([key, value]) => (
                  <div key={key}>
                    <dt>{key}</dt>
                    <dd>{String(value)}</dd>
                  </div>
                ))}
              </dl>
            </div>
          ))}
        </section>
      ) : null}

      {/* ── the tenants we made ──────────────────────────────────── */}
      <section className="stack">
        <div className="row-tight" style={{ justifyContent: "space-between" }}>
          <span className="sec-head">
            <span className="sec-mark" data-tone="hold" aria-hidden="true"><Layers size={20} /></span>
            <span className="sec-head-text"><h4 style={{ margin: 0 }}>Tenants created</h4></span>
          </span>
          <Button size="sm" tone="default" onClick={() => setEditing({})}>Record a tenant</Button>
        </div>

        {!tenants.length ? <p className="muted" style={{ margin: 0 }}>None recorded yet.</p> : null}

        {tenants.map((row) => (
          <div key={row.id} className="callout">
            <div className="row-tight" style={{ justifyContent: "space-between", gap: 8 }}>
              <strong>{row.tenantDomain}</strong>
              <span className="muted">{when(row.createdAt)}</span>
            </div>
            <dl className="tenant-answers">
              <div><dt>Directory (tenant) ID</dt><dd><code>{row.tenantId}</code></dd></div>
              <div><dt>Administrator</dt><dd><code>{row.adminUser}</code></dd></div>
              {row.orderRef ? <div><dt>Against order</dt><dd>{row.orderRef}</dd></div> : null}
              {row.notes ? <div><dt>Notes</dt><dd>{row.notes}</dd></div> : null}
            </dl>

            {/* THE REMINDER. It stays until somebody says the customer has
                changed it, because until then this CRM is holding a live
                global-administrator credential for a system that is not
                ours. */}
            {row.hasPassword && !row.handedOverAt ? (
              <p className="tenant-warning">
                A live administrator password is held here. Pressing Show is
                recorded with your name. Once the customer has signed in and
                changed it, clear it or mark this handed over.
              </p>
            ) : null}

            <div className="row-tight" style={{ gap: 8, flexWrap: "wrap", marginTop: 8 }}>
              {row.hasPassword ? (
                shown[row.id] ? (
                  <>
                    <Input readOnly value={shown[row.id]} onFocus={(e) => e.currentTarget.select()} />
                    <Button size="sm" tone="quiet" onClick={() => setShown((c) => {
                      const next = { ...c }; delete next[row.id]; return next;
                    })}>Hide</Button>
                  </>
                ) : (
                  <Button size="sm" tone="default" onClick={() => void reveal(row)}>Show password</Button>
                )
              ) : (
                <span className="muted">No password held.</span>
              )}

              <Button size="sm" tone="default" loading={busy} onClick={() => void openWelcome(row)}>
                {row.welcomeSentAt ? "Send the welcome email again" : "Send the welcome email"}
              </Button>
              <Button size="sm" tone="quiet" onClick={() => setEditing(row)}>Edit</Button>

              {row.hasPassword ? (
                <Button
                  size="sm"
                  tone="quiet"
                  onClick={async () => {
                    await clearPassword(row.id);
                    setShown((c) => { const n = { ...c }; delete n[row.id]; return n; });
                    await reload();
                    toast("Password cleared.", "good");
                  }}
                >
                  Clear the password
                </Button>
              ) : null}

              <Button
                size="sm"
                tone="quiet"
                onClick={async () => {
                  await markHandedOver(row.id, !row.handedOverAt);
                  await reload();
                }}
              >
                {row.handedOverAt ? "Not handed over after all" : "Mark handed over"}
              </Button>
            </div>

            {row.welcomeSentAt ? (
              <p className="muted" style={{ margin: "8px 0 0", fontSize: "var(--t-small)" }}>
                Welcome email sent {when(row.welcomeSentAt)}
                {row.welcomeSentTo ? ` to ${row.welcomeSentTo}` : ""}.
              </p>
            ) : null}
          </div>
        ))}
      </section>

      <TenantForm
        value={editing}
        busy={busy}
        onChange={setEditing}
        onSave={() => void save()}
        onClose={() => setEditing(null)}
      />

      <WelcomeDialog
        preview={preview}
        onClose={() => setPreview(null)}
        onSend={async () => {
          if (!preview) return;
          setBusy(true);
          try {
            const sent = await sendWelcome(preview.row.id);
            setPreview(null);
            await reload();
            toast(`Welcome email sent to ${sent.to.join(", ")}.`, "good");
          } catch (err) {
            toast(err instanceof Error ? err.message : "That didn't send.", "bad");
          } finally {
            setBusy(false);
          }
        }}
      />
    </div>
  );
}

function TenantForm({ value, busy, onChange, onSave, onClose }: {
  value: Partial<TenantRecord> | null;
  busy: boolean;
  onChange: (v: Partial<TenantRecord>) => void;
  onSave: () => void;
  onClose: () => void;
}) {
  const [password, setPassword] = useState("");
  const toast = useToast();
  const set = (k: keyof TenantRecord) => (v: string) => onChange({ ...value, [k]: v });

  /**
   * EMPTIED WHENEVER THE DIALOG TURNS TO A DIFFERENT RECORD.
   *
   * This dialog stays mounted between openings — which is what lets the
   * cursor stay put while somebody types — so its own state survives
   * being closed. The one piece of state it holds is a password, and it
   * was still sitting in the box when the NEXT tenant's dialog opened:
   * type one against alpha.onmicrosoft.com, close without storing, open
   * beta, and press Store, and beta gets alpha's credential.
   *
   * Keyed on the record's id, so it also clears between two separate
   * openings of the same record rather than only between different ones.
   */
  const shownFor = useRef<string | null>(null);
  const forId = value?.id ?? null;
  if (shownFor.current !== forId) {
    shownFor.current = forId;
    if (password) setPassword("");
  }

  return (
    <Modal
      open={!!value}
      title={value?.id ? "Edit the tenant" : "Record a Microsoft tenant"}
      description="What was created, so it can be handed over and found again later."
      onClose={onClose}
      onSubmit={onSave}
      canSubmit={!busy}
      footer={<Button tone="primary" loading={busy} onClick={onSave}>Save</Button>}
    >
      <div className="stack">
        <Field label="Directory (tenant) ID" hint="The GUID from the Microsoft 365 admin centre home page.">
          <Input
            value={String(value?.tenantId ?? "")}
            placeholder="00000000-0000-0000-0000-000000000000"
            onChange={(e) => set("tenantId")(e.target.value)}
          />
        </Field>
        <Field label="Tenant domain" hint="The permanent yourname.onmicrosoft.com address.">
          <Input
            value={String(value?.tenantDomain ?? "")}
            placeholder="acme.onmicrosoft.com"
            onChange={(e) => set("tenantDomain")(e.target.value)}
          />
        </Field>
        <Field label="Administrator sign-in name">
          <Input
            value={String(value?.adminUser ?? "")}
            placeholder="admin@acme.onmicrosoft.com"
            onChange={(e) => set("adminUser")(e.target.value)}
          />
        </Field>
        <Field label="Against order" hint="Quotation, sales order or PO number. Optional.">
          <Input value={String(value?.orderRef ?? "")} onChange={(e) => set("orderRef")(e.target.value)} />
        </Field>
        <Field label="Notes" hint="Optional.">
          <Textarea rows={2} value={String(value?.notes ?? "")} onChange={(e) => set("notes")(e.target.value)} />
        </Field>

        {/* Set separately from the rest, and only once the row exists, so the
            password goes through the endpoint that seals it rather than
            through the ordinary save. */}
        {value?.id ? (
          <Field
            label="Administrator password"
            hint="Stored encrypted with a key held outside the database. Every time it is shown afterwards is recorded against your name."
          >
            <div className="row-tight" style={{ gap: 8 }}>
              <Input
                className="grow"
                type="password"
                value={password}
                placeholder="Type it to store or replace it"
                onChange={(e) => setPassword(e.target.value)}
              />
              <Button
                size="sm"
                disabled={!password}
                onClick={async () => {
                  try {
                    const { storePassword } = await import("../../data/tenants");
                    await storePassword(String(value.id), password);
                    setPassword("");
                    toast("Password stored.", "good");
                  } catch (err) {
                    toast(err instanceof Error ? err.message : "Could not store that.", "bad");
                  }
                }}
              >
                Store
              </Button>
            </div>
          </Field>
        ) : (
          <p className="muted">Save this first, then you can store the administrator password against it.</p>
        )}
      </div>
    </Modal>
  );
}

function WelcomeDialog({ preview, onClose, onSend }: {
  preview: { row: TenantRecord; mail: WelcomePreview } | null;
  onClose: () => void;
  onSend: () => void;
}) {
  return (
    <Modal
      open={!!preview}
      title="Welcome email"
      description={preview ? `To ${preview.mail.to.join(", ")} — ${preview.mail.subject}` : ""}
      onClose={onClose}
      onSubmit={onSend}
      footer={<Button tone="primary" onClick={onSend}>Send it</Button>}
    >
      <div className="stack">
        {preview && !preview.mail.hasPassword ? (
          <p className="tenant-warning">
            No password is held for this tenant, so the email will say the
            password is being sent separately. Store one first if it should be
            in the message.
          </p>
        ) : (
          <p className="muted">
            This email carries the administrator password in its body. That was
            the chosen way to send it — it will sit in both mailboxes.
          </p>
        )}
        {/* The preview is rendered by the very call that sends, so what is
            on screen is what goes out. */}
        <iframe
          title="Welcome email preview"
          srcDoc={preview?.mail.html ?? ""}
          style={{ width: "100%", height: "52vh", border: "1px solid var(--rule)", borderRadius: 8, background: "#fff" }}
        />
      </div>
    </Modal>
  );
}
